import { useCallback, useEffect, useMemo, useState } from "react";
import {
  BarChart3,
  Building2,
  Calendar,
  CheckCircle2,
  Download,
  ExternalLink,
  Loader2,
  Mail,
  RefreshCw,
  Repeat,
  Search,
  Ship,
  XCircle,
} from "lucide-react";
import Header from "@/components/Header";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { toast } from "sonner";

interface PeriodMetrics {
  label: string;
  visitsCount: number;
  uniqueVessels: number;
  enrichedVessels: number;
  newCompanies: number;
  emailsSent: number;
  emailsFailed: number;
  uniqueRecipients: number;
  uniqueCompaniesEmailed: number;
}

interface DailySeriesRow {
  date: string;
  label: string;
  visits: number;
  uniqueVessels: number;
  enriched: number;
  newCompanies: number;
  emailsSent: number;
  emailsFailed: number;
  uniqueRecipients: number;
}

interface RepeatVesselItem {
  key: string;
  mmsi: string;
  imo: string | null;
  vesselName: string | null;
  flag: string | null;
  visitCount: number;
  ports: string[];
  firstVisitAt: string;
  lastVisitAt: string;
  company: string | null;
  hasEmail: boolean;
  emailsSentCount: number;
}

interface RepeatWindowReport {
  windowDays: number;
  totalVisits: number;
  totalUniqueVessels: number;
  repeatCount: number;
  vessels: RepeatVesselItem[];
}

interface RecentEmailItem {
  sentAt: string;
  dateKey: string;
  mmsi: string;
  imo: string | null;
  vesselName: string | null;
  recipientCompany: string | null;
  recipientEmail: string;
  status: string;
  errorMessage: string | null;
}

interface ReportResponse {
  generatedAt: string;
  todayKey: string;
  yesterdayKey: string;
  totals: {
    activeVessels: number;
    totalCompanies: number;
    companiesWithEmail: number;
    totalEmailsSentAllTime: number;
    totalVisitsRecorded: number;
  };
  periods: {
    today: PeriodMetrics;
    yesterday: PeriodMetrics;
    last7Days: PeriodMetrics;
    last30Days: PeriodMetrics;
  };
  dailySeries: DailySeriesRow[];
  repeatVessels: {
    days30: RepeatWindowReport;
    days60: RepeatWindowReport;
    days90: RepeatWindowReport;
  };
  recentEmails: RecentEmailItem[];
}

type PeriodKey = "today" | "yesterday" | "last7Days" | "last30Days";
type RepeatTab = "days30" | "days60" | "days90";
type EmailFilterKey = "yesterday" | "last7Days" | "all";

function formatTrDateTime(iso: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return "—";
  return d.toLocaleString("tr-TR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatTrDate(iso: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return "—";
  return d.toLocaleDateString("tr-TR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

function csvCell(v: unknown): string {
  const s = String(v ?? "").replace(/\r?\n/g, " ");
  return `"${s.replace(/"/g, '""')}"`;
}

export default function ReportsPage() {
  const [report, setReport] = useState<ReportResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [periodKey, setPeriodKey] = useState<PeriodKey>("yesterday");
  const [dailyRange, setDailyRange] = useState<7 | 30>(7);
  const [repeatTab, setRepeatTab] = useState<RepeatTab>("days30");
  const [repeatSearch, setRepeatSearch] = useState("");
  const [emailFilter, setEmailFilter] = useState<EmailFilterKey>("last7Days");

  const loadReport = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const { data, error } = await supabase.functions.invoke("reports");
      if (error) throw new Error(error.message);
      setReport(data as ReportResponse);
    } catch (e) {
      toast.error("Rapor yüklenemedi: " + (e instanceof Error ? e.message : String(e)));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadReport();
  }, [loadReport]);

  const activePeriod = report?.periods[periodKey];

  const visibleDaily = useMemo(() => {
    if (!report) return [];
    return report.dailySeries.slice(0, dailyRange);
  }, [report, dailyRange]);

  const maxDailyMetric = useMemo(() => {
    let maxVal = 1;
    for (const d of visibleDaily) {
      maxVal = Math.max(maxVal, d.visits, d.emailsSent, d.enriched);
    }
    return maxVal;
  }, [visibleDaily]);

  const activeRepeat = report?.repeatVessels[repeatTab];
  const filteredRepeatVessels = useMemo(() => {
    const list = activeRepeat?.vessels ?? [];
    const q = repeatSearch.trim().toLowerCase();
    if (!q) return list;
    return list.filter((v) =>
      [v.vesselName, v.imo, v.mmsi, v.company, ...v.ports]
        .some((x) => x?.toLowerCase().includes(q))
    );
  }, [activeRepeat, repeatSearch]);

  const filteredEmails = useMemo(() => {
    if (!report) return [];
    if (emailFilter === "yesterday") {
      return report.recentEmails.filter((e) => e.dateKey === report.yesterdayKey);
    }
    if (emailFilter === "last7Days") {
      const allowedDates = new Set(report.dailySeries.slice(0, 7).map((d) => d.date));
      return report.recentEmails.filter((e) => allowedDates.has(e.dateKey));
    }
    return report.recentEmails;
  }, [report, emailFilter]);

  const downloadRepeatCsv = () => {
    if (!activeRepeat) return;
    const header = [
      "Gemi Adi",
      "IMO",
      "MMSI",
      "Gelis Sayisi",
      "Limanlar",
      "Ilk Gelis",
      "Son Gelis",
      "Firma",
      "Mail Var",
      "Atilan Mail Sayisi",
    ];
    const lines = [
      header.map(csvCell).join(","),
      ...filteredRepeatVessels.map((v) =>
        [
          v.vesselName || v.mmsi,
          v.imo || "",
          v.mmsi,
          v.visitCount,
          v.ports.join(" | "),
          formatTrDate(v.firstVisitAt),
          formatTrDate(v.lastVisitAt),
          v.company || "",
          v.hasEmail ? "Evet" : "Hayir",
          v.emailsSentCount,
        ].map(csvCell).join(",")
      ),
    ];
    const blob = new Blob(["\uFEFF" + lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `tekrar-gelen-gemiler-${activeRepeat.windowDays}gun.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="min-h-screen bg-background">
      <Header />
      <main className="wrap py-8 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <BarChart3 className="h-5 w-5 text-primary" />
            <div>
              <h1 className="text-xl font-bold tracking-tight">Raporlar ve Performans</h1>
              <p className="text-xs text-muted-foreground">
                Günlük gemi yakalama, firma bulma, e-posta gönderimi ve Türkiye tekrar ziyaret geçmişi
                {report?.generatedAt ? ` · Güncelleme: ${formatTrDateTime(report.generatedAt)}` : ""}
              </p>
            </div>
          </div>

          <Button variant="outline" size="sm" onClick={() => loadReport()} disabled={loading}>
            {loading ? <Loader2 className="h-4 w-4 animate-spin mr-1.5" /> : <RefreshCw className="h-4 w-4 mr-1.5" />}
            Yenile
          </Button>
        </div>

        {loading && !report ? (
          <div className="rounded-xl border bg-card p-12 text-center text-muted-foreground">
            <Loader2 className="h-6 w-6 animate-spin inline mr-2" /> Rapor verileri hesaplanıyor...
          </div>
        ) : report && activePeriod ? (
          <>
            {/* Genel Havuz Özeti */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              <div className="rounded-lg border bg-card/70 px-4 py-3 flex items-center justify-between">
                <span className="text-muted-foreground">Aktif Takip Edilen Gemi</span>
                <strong className="text-base font-mono">{report.totals.activeVessels}</strong>
              </div>
              <div className="rounded-lg border bg-card/70 px-4 py-3 flex items-center justify-between">
                <span className="text-muted-foreground">Kalıcı Firma Havuzu (Mailli)</span>
                <strong className="text-base font-mono">
                  {report.totals.totalCompanies} <span className="text-xs text-emerald-400">({report.totals.companiesWithEmail})</span>
                </strong>
              </div>
              <div className="rounded-lg border bg-card/70 px-4 py-3 flex items-center justify-between">
                <span className="text-muted-foreground">Kayıtlı Türkiye Seferi</span>
                <strong className="text-base font-mono">{report.totals.totalVisitsRecorded}</strong>
              </div>
              <div className="rounded-lg border bg-card/70 px-4 py-3 flex items-center justify-between">
                <span className="text-muted-foreground">Toplam Giden Mail</span>
                <strong className="text-base font-mono">{report.totals.totalEmailsSentAllTime}</strong>
              </div>
            </div>

            {/* Dönem Seçici + Özet Kartları */}
            <section className="rounded-xl border bg-card p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Calendar className="h-4 w-4 text-primary" />
                  <h2 className="font-semibold text-base">Dönem Özeti</h2>
                </div>
                <div className="flex flex-wrap gap-1.5" role="group" aria-label="Rapor dönemi">
                  {([
                    ["today", "Bugün"],
                    ["yesterday", "Dün"],
                    ["last7Days", "Son 7 Gün"],
                    ["last30Days", "Son 30 Gün"],
                  ] as [PeriodKey, string][]).map(([key, label]) => (
                    <Button
                      key={key}
                      size="sm"
                      variant={periodKey === key ? "default" : "outline"}
                      onClick={() => setPeriodKey(key)}
                    >
                      {label}
                    </Button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="rounded-lg border bg-muted/20 p-4 space-y-1">
                  <div className="flex items-center justify-between text-xs text-muted-foreground">
                    <span>Yakalanan Türkiye Seferi</span>
                    <Ship className="h-4 w-4 text-primary" />
                  </div>
                  <div className="text-3xl font-bold font-mono">{activePeriod.visitsCount}</div>
                  <div className="text-xs text-muted-foreground">{activePeriod.uniqueVessels} tekil gemi</div>
                </div>

                <div className="rounded-lg border bg-muted/20 p-4 space-y-1">
                  <div className="flex items-center justify-between text-xs text-muted-foreground">
                    <span>Araştırılan / Mail Bulunan</span>
                    <Search className="h-4 w-4 text-emerald-400" />
                  </div>
                  <div className="text-3xl font-bold font-mono">{activePeriod.enrichedVessels}</div>
                  <div className="text-xs text-muted-foreground">aktif gemi listesinden</div>
                </div>

                <div className="rounded-lg border bg-muted/20 p-4 space-y-1">
                  <div className="flex items-center justify-between text-xs text-muted-foreground">
                    <span>Havuza Eklenen Yeni Firma</span>
                    <Building2 className="h-4 w-4 text-sky-400" />
                  </div>
                  <div className="text-3xl font-bold font-mono">{activePeriod.newCompanies}</div>
                  <div className="text-xs text-muted-foreground">kalıcı CRM kaydı</div>
                </div>

                <div className="rounded-lg border bg-muted/20 p-4 space-y-1">
                  <div className="flex items-center justify-between text-xs text-muted-foreground">
                    <span>Gönderilen Mail</span>
                    <Mail className="h-4 w-4 text-amber-400" />
                  </div>
                  <div className="text-3xl font-bold font-mono">{activePeriod.emailsSent}</div>
                  <div className="text-xs text-muted-foreground">
                    {activePeriod.uniqueRecipients} tekil alıcı · {activePeriod.uniqueCompaniesEmailed} firma
                    {activePeriod.emailsFailed > 0 && (
                      <span className="text-destructive ml-1">({activePeriod.emailsFailed} hata)</span>
                    )}
                  </div>
                </div>
              </div>
            </section>

            {/* Gün-Gün Performans Tablosu */}
            <section className="rounded-xl border bg-card overflow-hidden">
              <div className="p-5 border-b border-border flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-semibold text-base">Günlük Çalışma Raporu</h2>
                  <p className="text-xs text-muted-foreground">Dün ve son günlerde sistemin gün gün bulduğu gemiler ve attığı mailler</p>
                </div>
                <div className="flex gap-1.5">
                  <Button size="sm" variant={dailyRange === 7 ? "default" : "outline"} onClick={() => setDailyRange(7)}>
                    Son 7 Gün
                  </Button>
                  <Button size="sm" variant={dailyRange === 30 ? "default" : "outline"} onClick={() => setDailyRange(30)}>
                    Son 30 Gün
                  </Button>
                </div>
              </div>

              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow className="bg-muted/30">
                      <TableHead>Tarih</TableHead>
                      <TableHead className="text-right">Yakalanan Sefer</TableHead>
                      <TableHead className="text-right">Araştırılan Gemi</TableHead>
                      <TableHead className="text-right">Yeni Firma</TableHead>
                      <TableHead className="text-right">Gönderilen Mail</TableHead>
                      <TableHead className="text-right">Tekil Alıcı</TableHead>
                      <TableHead className="hidden md:table-cell w-44">Aktivite</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {visibleDaily.map((d) => {
                      const isToday = d.date === report.todayKey;
                      const isYesterday = d.date === report.yesterdayKey;
                      const barWidth = Math.min(100, Math.round((Math.max(d.visits, d.emailsSent) / maxDailyMetric) * 100));
                      return (
                        <TableRow key={d.date}>
                          <TableCell className="font-mono text-xs whitespace-nowrap">
                            {d.date}
                            {isToday && <Badge variant="secondary" className="ml-2 text-[10px]">Bugün</Badge>}
                            {isYesterday && <Badge variant="outline" className="ml-2 text-[10px]">Dün</Badge>}
                          </TableCell>
                          <TableCell className="text-right font-mono">{d.visits}</TableCell>
                          <TableCell className="text-right font-mono">{d.enriched}</TableCell>
                          <TableCell className="text-right font-mono">{d.newCompanies}</TableCell>
                          <TableCell className="text-right font-mono font-semibold">
                            {d.emailsSent}
                            {d.emailsFailed > 0 && (
                              <span className="text-xs text-destructive ml-1">({d.emailsFailed}!)</span>
                            )}
                          </TableCell>
                          <TableCell className="text-right font-mono text-muted-foreground">{d.uniqueRecipients}</TableCell>
                          <TableCell className="hidden md:table-cell">
                            <div className="h-2 w-full rounded-full bg-muted overflow-hidden">
                              <div
                                className="h-full bg-primary transition-all"
                                style={{ width: `${barWidth}%` }}
                              />
                            </div>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            </section>

            {/* 1, 2, 3 Ayda Tekrar Gelen Gemiler */}
            <section className="rounded-xl border bg-card overflow-hidden">
              <div className="p-5 border-b border-border space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <Repeat className="h-4 w-4 text-primary" />
                    <div>
                      <h2 className="font-semibold text-base">Türkiye&apos;ye Birden Fazla Kez Gelen Gemiler</h2>
                      <p className="text-xs text-muted-foreground">
                        7+ gün ara verip tekrar Türkiye varışlı sinyal veren gemiler (sürekli uğrayan düzenli hat / armatörler)
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {([
                      ["days30", `Son 1 Ay (${report.repeatVessels.days30.repeatCount})`],
                      ["days60", `Son 2 Ay (${report.repeatVessels.days60.repeatCount})`],
                      ["days90", `Son 3 Ay (${report.repeatVessels.days90.repeatCount})`],
                    ] as [RepeatTab, string][]).map(([key, label]) => (
                      <Button
                        key={key}
                        size="sm"
                        variant={repeatTab === key ? "default" : "outline"}
                        onClick={() => setRepeatTab(key)}
                      >
                        {label}
                      </Button>
                    ))}
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="relative flex-1 min-w-[220px] max-w-sm">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                    <Input
                      placeholder="Gemi, IMO, liman veya firma ara..."
                      value={repeatSearch}
                      onChange={(e) => setRepeatSearch(e.target.value)}
                      className="pl-9 h-9 text-sm"
                    />
                  </div>
                  <div className="flex items-center gap-3 text-xs text-muted-foreground">
                    <span>
                      Penceredeki toplam sefer: <strong className="text-foreground">{activeRepeat?.totalVisits ?? 0}</strong> ({activeRepeat?.totalUniqueVessels ?? 0} gemi)
                    </span>
                    <Button variant="outline" size="sm" onClick={downloadRepeatCsv} disabled={filteredRepeatVessels.length === 0}>
                      <Download className="h-3.5 w-3.5 mr-1.5" /> CSV İndir
                    </Button>
                  </div>
                </div>
              </div>

              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow className="bg-muted/30">
                      <TableHead>Gemi / IMO</TableHead>
                      <TableHead className="text-center">Geliş</TableHead>
                      <TableHead>Uğradığı Limanlar</TableHead>
                      <TableHead>İlk / Son Geliş</TableHead>
                      <TableHead>İşletmeci Firma</TableHead>
                      <TableHead className="text-right">Durum</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filteredRepeatVessels.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={6} className="text-center py-10 text-muted-foreground text-sm">
                          {repeatSearch.trim()
                            ? `"${repeatSearch}" ile eşleşen tekrar ziyaret bulunamadı.`
                            : "Sefer geçmişi kaydı yeni devreye alındı — aynı gemiler 7+ gün sonra tekrar Türkiye'ye döndükçe burada otomatik birikecektir."}
                        </TableCell>
                      </TableRow>
                    ) : (
                      filteredRepeatVessels.map((v) => (
                        <TableRow key={v.key}>
                          <TableCell>
                            <div className="font-semibold">{v.vesselName || v.mmsi}</div>
                            <div className="text-xs font-mono text-muted-foreground">
                              IMO {v.imo || "—"} · MMSI {v.mmsi}
                            </div>
                          </TableCell>
                          <TableCell className="text-center">
                            <Badge className="font-mono">{v.visitCount}x</Badge>
                          </TableCell>
                          <TableCell className="text-xs max-w-[240px]">
                            <div className="flex flex-wrap gap-1">
                              {v.ports.map((p) => (
                                <Badge key={p} variant="outline" className="text-[10px]">
                                  {p}
                                </Badge>
                              ))}
                            </div>
                          </TableCell>
                          <TableCell className="text-xs font-mono whitespace-nowrap">
                            <div>İlk: {formatTrDate(v.firstVisitAt)}</div>
                            <div className="text-muted-foreground">Son: {formatTrDate(v.lastVisitAt)}</div>
                          </TableCell>
                          <TableCell className="text-xs max-w-[240px] truncate" title={v.company || ""}>
                            {v.company || "—"}
                          </TableCell>
                          <TableCell className="text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              {v.emailsSentCount > 0 ? (
                                <Badge variant="secondary" className="text-[10px] gap-1">
                                  <CheckCircle2 className="h-3 w-3" /> {v.emailsSentCount} mail
                                </Badge>
                              ) : v.hasEmail ? (
                                <Badge variant="outline" className="text-[10px] text-emerald-400 border-emerald-500/40">
                                  Mail hazır
                                </Badge>
                              ) : (
                                <Badge variant="outline" className="text-[10px] text-muted-foreground">
                                  Mail yok
                                </Badge>
                              )}
                              {v.imo && (
                                <a
                                  href={`https://www.marinetraffic.com/en/ais/details/ships/imo:${v.imo}`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  title="MarineTraffic'te aç"
                                  className="text-muted-foreground hover:text-foreground"
                                >
                                  <ExternalLink className="h-3.5 w-3.5" />
                                </a>
                              )}
                            </div>
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </div>
            </section>

            {/* Son Gönderilen Mailler */}
            <section className="rounded-xl border bg-card overflow-hidden">
              <div className="p-5 border-b border-border flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-semibold text-base">Son Gönderilen Mailler</h2>
                  <p className="text-xs text-muted-foreground">Dün veya son günlerde kimlere mail gönderildi ({filteredEmails.length} kayıt)</p>
                </div>
                <div className="flex gap-1.5">
                  <Button size="sm" variant={emailFilter === "yesterday" ? "default" : "outline"} onClick={() => setEmailFilter("yesterday")}>
                    Dün
                  </Button>
                  <Button size="sm" variant={emailFilter === "last7Days" ? "default" : "outline"} onClick={() => setEmailFilter("last7Days")}>
                    Son 7 Gün
                  </Button>
                  <Button size="sm" variant={emailFilter === "all" ? "default" : "outline"} onClick={() => setEmailFilter("all")}>
                    Son 120 Kayıt
                  </Button>
                </div>
              </div>

              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow className="bg-muted/30">
                      <TableHead>Tarih / Saat</TableHead>
                      <TableHead>Gemi / IMO</TableHead>
                      <TableHead>Firma</TableHead>
                      <TableHead>Alıcı E-posta</TableHead>
                      <TableHead className="text-right">Durum</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filteredEmails.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={5} className="text-center py-8 text-muted-foreground text-sm">
                          Bu aralıkta gönderilmiş mail kaydı yok.
                        </TableCell>
                      </TableRow>
                    ) : (
                      filteredEmails.map((item, idx) => (
                        <TableRow key={`${item.mmsi}-${item.recipientEmail}-${item.sentAt}-${idx}`}>
                          <TableCell className="text-xs font-mono whitespace-nowrap">{formatTrDateTime(item.sentAt)}</TableCell>
                          <TableCell className="text-xs">
                            <span className="font-medium">{item.vesselName || item.mmsi}</span>
                            {item.imo && <span className="text-muted-foreground ml-1 font-mono">({item.imo})</span>}
                          </TableCell>
                          <TableCell className="text-xs max-w-[220px] truncate" title={item.recipientCompany || ""}>
                            {item.recipientCompany || "—"}
                          </TableCell>
                          <TableCell className="text-xs font-mono">{item.recipientEmail}</TableCell>
                          <TableCell className="text-right whitespace-nowrap">
                            {item.status === "sent" ? (
                              <Badge variant="secondary" className="gap-1 text-[10px]">
                                <CheckCircle2 className="h-3 w-3 text-emerald-400" /> Gönderildi
                              </Badge>
                            ) : (
                              <Badge variant="destructive" className="gap-1 text-[10px]" title={item.errorMessage || ""}>
                                <XCircle className="h-3 w-3" /> Hata
                              </Badge>
                            )}
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </div>
            </section>
          </>
        ) : null}
      </main>
    </div>
  );
}
