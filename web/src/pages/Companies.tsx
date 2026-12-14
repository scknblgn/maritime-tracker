import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Building2,
  Check,
  Copy,
  Download,
  ExternalLink,
  Globe,
  Loader2,
  MapPin,
  MessageCircle,
  Phone,
  Play,
  RefreshCw,
  Search,
  Ship,
  Square,
} from "lucide-react";
import Header from "@/components/Header";
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { toast } from "sonner";
import { buildWhatsappLink, normalizeWhatsappNumber } from "@/lib/whatsapp";

type CompanyRow = Database["public"]["Tables"]["companies"]["Row"];

interface CompanyEmailItem {
  value: string;
  type?: string;
  source?: string;
  verified_mx?: boolean;
}

interface CompanyVesselItem {
  mmsi: string;
  imo?: string | null;
  name?: string | null;
  flag?: string | null;
  role?: string;
}

interface BatchStatus {
  running: boolean;
  stopRequested: boolean;
  total: number;
  processed: number;
  foundEmails: number;
  localMatched: number;
  partial: number;
  failed: number;
  currentVessel: { mmsi: string; imo: string | null; name: string | null } | null;
  startedAt: string | null;
  finishedAt: string | null;
  lastError: string | null;
  recent: Array<{
    mmsi: string;
    imo: string | null;
    name: string | null;
    status: string;
    company: string | null;
    emailCount: number;
    error?: string | null;
  }>;
}

type FilterMode = "all" | "with_email" | "without_email" | "with_phone" | "with_whatsapp";

function csvCell(val: string): string {
  const safe = /^[=+\-@]/.test(val) ? `'${val}` : val;
  return `"${safe.replace(/"/g, '""')}"`;
}

export default function Companies() {
  const [companies, setCompanies] = useState<CompanyRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<FilterMode>("all");
  const [copied, setCopied] = useState<string | null>(null);
  const [batch, setBatch] = useState<BatchStatus | null>(null);
  const [startingBatch, setStartingBatch] = useState(false);

  const loadCompanies = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const PAGE = 1000;
      let all: CompanyRow[] = [];
      for (let page = 0; page < 10; page++) {
        const from = page * PAGE;
        const { data, error } = await supabase
          .from("companies")
          .select("*")
          .order("updated_at", { ascending: false })
          .range(from, from + PAGE - 1);
        if (error) {
          toast.error("Firmalar yüklenemedi: " + error.message);
          return;
        }
        if (!data || data.length === 0) break;
        all = all.concat(data as CompanyRow[]);
        if (data.length < PAGE) break;
      }
      setCompanies(all);
    } finally {
      setLoading(false);
    }
  }, []);

  const loadBatchStatus = useCallback(async () => {
    const { data, error } = await supabase.functions.invoke("batch-enrich", {
      body: { action: "status" },
    });
    if (!error && data && typeof data === "object") {
      setBatch(data as BatchStatus);
    }
  }, []);

  useEffect(() => {
    loadCompanies();
    loadBatchStatus();
  }, [loadCompanies, loadBatchStatus]);

  useEffect(() => {
    if (!batch?.running) return;
    const t = setInterval(() => {
      loadBatchStatus();
      loadCompanies(true);
    }, 3000);
    return () => clearInterval(t);
  }, [batch?.running, loadBatchStatus, loadCompanies]);

  const startBatch = async () => {
    setStartingBatch(true);
    try {
      const { data, error } = await supabase.functions.invoke("batch-enrich", {
        body: { action: "start", limit: 50 },
      });
      if (error) {
        toast.error("Tarama başlatılamadı: " + error.message);
        return;
      }
      const next = data as BatchStatus & { started?: boolean; alreadyRunning?: boolean };
      setBatch(next);
      if (next.alreadyRunning) {
        toast.info("Toplu tarama zaten arka planda devam ediyor.");
      } else if (next.total === 0) {
        toast.info("E-postası eksik yeni gemi bulunamadı.");
      } else {
        toast.success(`${next.total} gemi için arka plan taraması başlatıldı.`);
      }
    } finally {
      setStartingBatch(false);
    }
  };

  const stopBatch = async () => {
    const { data, error } = await supabase.functions.invoke("batch-enrich", {
      body: { action: "stop" },
    });
    if (error) {
      toast.error("Durdurma isteği gönderilemedi: " + error.message);
      return;
    }
    setBatch(data as BatchStatus);
    toast.info("Tarama mevcut gemi bittiğinde durdurulacak.");
  };

  const parsedCompanies = useMemo(() => {
    return companies.map((c) => {
      const emails = (Array.isArray(c.emails) ? c.emails : []) as unknown as CompanyEmailItem[];
      const vessels = (Array.isArray(c.vessels) ? c.vessels : []) as unknown as CompanyVesselItem[];
      return { row: c, emails, vessels };
    });
  }, [companies]);

  const stats = useMemo(() => {
    const total = parsedCompanies.length;
    const withEmail = parsedCompanies.filter((c) => c.emails.length > 0).length;
    const emailCount = parsedCompanies.reduce((acc, c) => acc + c.emails.length, 0);
    const withPhone = parsedCompanies.filter((c) => !!c.row.phone).length;
    const withWhatsapp = parsedCompanies.filter((c) => !!c.row.whatsapp).length;
    return { total, withEmail, emailCount, withPhone, withWhatsapp };
  }, [parsedCompanies]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return parsedCompanies.filter(({ row, emails, vessels }) => {
      if (filter === "with_email" && emails.length === 0) return false;
      if (filter === "without_email" && emails.length > 0) return false;
      if (filter === "with_phone" && !row.phone) return false;
      if (filter === "with_whatsapp" && !row.whatsapp) return false;
      if (!q) return true;

      const haystack = [
        row.display_name,
        row.country ?? "",
        row.website ?? "",
        row.phone ?? "",
        row.whatsapp ?? "",
        row.address ?? "",
        ...emails.map((e) => e.value),
        ...vessels.map((v) => `${v.name ?? ""} ${v.imo ?? ""} ${v.mmsi}`),
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [parsedCompanies, query, filter]);

  const copyText = async (val: string) => {
    try {
      await navigator.clipboard.writeText(val);
      setCopied(val);
      setTimeout(() => setCopied(null), 1500);
    } catch {
      /* pano izni yok */
    }
  };

  const downloadCsv = () => {
    const headers = [
      "Firma Adı",
      "Ülke",
      "Web Sitesi",
      "Telefon",
      "WhatsApp",
      "Adres",
      "E-postalar",
      "Bağlı Gemiler (Ad / IMO)",
      "Kaynak",
      "Son Güncelleme",
    ];
    const lines = [headers.map(csvCell).join(";")];
    for (const { row, emails, vessels } of filtered) {
      lines.push(
        [
          row.display_name,
          row.country ?? "",
          row.website ?? "",
          row.phone ?? "",
          row.whatsapp ?? "",
          row.address ?? "",
          emails.map((e) => e.value).join(", "),
          vessels.map((v) => `${v.name || v.mmsi}${v.imo ? ` (IMO ${v.imo})` : ""}`).join(", "),
          row.source ?? "",
          row.updated_at ? new Date(row.updated_at).toLocaleString("tr-TR") : "",
        ]
          .map(csvCell)
          .join(";"),
      );
    }
    const blob = new Blob(["\uFEFF" + lines.join("\r\n")], {
      type: "text/csv;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `sb-marine-firmalar-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const progressPct = batch && batch.total > 0
    ? Math.min(100, Math.round((batch.processed / batch.total) * 100))
    : 0;

  return (
    <>
      <Header />
      <main className="wrap py-6 space-y-6">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold flex items-center gap-2">
              <Building2 className="h-6 w-6 text-ocean" /> Kalıcı Firma Rehberi
            </h1>
            <p className="text-sm text-muted-foreground mt-1">
              Buradaki firma, gemi ve iletişim kayıtları kalıcıdır; gemiler canlı AIS listesinden 7 gün sonra düşse bile buradan silinmez.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {batch?.running ? (
              <Button variant="destructive" onClick={stopBatch}>
                <Square className="h-4 w-4 mr-1.5" /> Taramayı Durdur
              </Button>
            ) : (
              <Button onClick={startBatch} disabled={startingBatch}>
                {startingBatch ? (
                  <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />
                ) : (
                  <Play className="h-4 w-4 mr-1.5" />
                )}
                İlk 50 Gemiyi Tara
              </Button>
            )}
            <Button variant="outline" onClick={downloadCsv} disabled={filtered.length === 0}>
              <Download className="h-4 w-4 mr-1.5" /> CSV İndir
            </Button>
            <Button
              variant="outline"
              onClick={() => {
                loadCompanies();
                loadBatchStatus();
              }}
              disabled={loading}
            >
              <RefreshCw className={`h-4 w-4 mr-1.5 ${loading ? "animate-spin" : ""}`} /> Yenile
            </Button>
          </div>
        </div>

        {batch && (batch.running || batch.total > 0 || batch.lastError) && (
          <div className="border border-border rounded-xl p-4 bg-card space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <div className="font-semibold flex items-center gap-2">
                {batch.running && <Loader2 className="h-4 w-4 animate-spin text-ocean" />}
                {batch.running
                  ? `Arka plan taraması sürüyor (${batch.processed}/${batch.total})`
                  : `Son tarama tamamlandı (${batch.processed}/${batch.total})`}
                {batch.currentVessel && (
                  <span className="font-normal text-muted-foreground">
                    · Şu an: {batch.currentVessel.name || batch.currentVessel.mmsi}
                    {batch.currentVessel.imo ? ` (IMO ${batch.currentVessel.imo})` : ""}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap gap-3 text-xs text-muted-foreground">
                <span>E-posta bulundu: <strong className="text-foreground">{batch.foundEmails}</strong></span>
                <span>Yerel eşleşme: <strong className="text-foreground">{batch.localMatched}</strong></span>
                <span>Kısmi: <strong className="text-foreground">{batch.partial}</strong></span>
                <span>Hata: <strong className="text-foreground">{batch.failed}</strong></span>
              </div>
            </div>
            {batch.total > 0 && (
              <div className="w-full h-2 bg-muted rounded-full overflow-hidden">
                <div
                  className="h-full bg-ocean transition-all duration-300"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            )}
            {batch.lastError && (
              <p className="text-xs text-destructive">{batch.lastError}</p>
            )}
            {batch.recent.length > 0 && (
              <div className="max-h-36 overflow-y-auto border-t border-border pt-2 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5 text-xs">
                {batch.recent.slice(0, 12).map((item) => (
                  <div
                    key={item.mmsi}
                    className="flex items-center justify-between gap-2 px-2 py-1 rounded bg-muted/40"
                  >
                    <span className="truncate font-medium">
                      {item.name || item.mmsi}
                      {item.imo ? ` (${item.imo})` : ""}
                    </span>
                    <Badge
                      variant={item.emailCount > 0 ? "default" : "secondary"}
                      className="text-[10px] shrink-0"
                    >
                      {item.emailCount > 0
                        ? `${item.emailCount} mail`
                        : item.company
                        ? "Firma var"
                        : "Bulunamadı"}
                    </Badge>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
          <StatCard label="Toplam Kalıcı Firma" value={stats.total} />
          <StatCard label="E-postalı Firma" value={stats.withEmail} />
          <StatCard label="Toplam E-posta" value={stats.emailCount} />
          <StatCard label="Telefonu Olan" value={stats.withPhone} />
          <StatCard label="WhatsApp'ı Olan" value={stats.withWhatsapp} />
        </div>

        <div className="flex flex-col sm:flex-row gap-3 sm:items-center sm:justify-between">
          <div className="relative flex-1 max-w-md">
            <Search className="h-4 w-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <Input
              placeholder="Firma, gemi adı, IMO, e-posta, ülke veya telefon ara…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="pl-9"
            />
          </div>
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                ["all", "Tümü"],
                ["with_email", "E-postası olanlar"],
                ["without_email", "E-postası olmayanlar"],
                ["with_phone", "Telefonu olanlar"],
                ["with_whatsapp", "WhatsApp'ı olanlar"],
              ] as const
            ).map(([key, label]) => (
              <Button
                key={key}
                size="sm"
                variant={filter === key ? "default" : "outline"}
                onClick={() => setFilter(key)}
              >
                {label}
              </Button>
            ))}
          </div>
        </div>

        <div className="border border-border rounded-xl bg-card overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Firma &amp; Ülke</TableHead>
                <TableHead>Bağlı Gemiler</TableHead>
                <TableHead>E-postalar</TableHead>
                <TableHead>İletişim</TableHead>
                <TableHead className="text-right">Güncelleme</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableRow>
                  <TableCell colSpan={5} className="text-center py-10 text-muted-foreground">
                    <Loader2 className="h-5 w-5 animate-spin inline mr-2" />
                    Firmalar yükleniyor…
                  </TableCell>
                </TableRow>
              ) : filtered.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={5} className="text-center py-10 text-muted-foreground">
                    Kayıt bulunamadı. Sağ üstten <strong>İlk 50 Gemiyi Tara</strong> butonuna basabilirsiniz.
                  </TableCell>
                </TableRow>
              ) : (
                filtered.map(({ row, emails, vessels }) => (
                  <TableRow key={row.id}>
                    <TableCell className="align-top min-w-[200px]">
                      <div className="font-semibold text-sm">{row.display_name}</div>
                      {row.country && (
                        <div className="text-xs text-muted-foreground mt-0.5">{row.country}</div>
                      )}
                      {row.source && (
                        <div className="text-[10px] text-muted-foreground mt-1">{row.source}</div>
                      )}
                    </TableCell>
                    <TableCell className="align-top min-w-[200px]">
                      {vessels.length > 0 ? (
                        <div className="space-y-1">
                          {vessels.slice(0, 5).map((v) => (
                            <div key={`${v.imo || v.mmsi}`} className="text-xs flex items-center gap-1.5">
                              <Ship className="h-3 w-3 text-muted-foreground shrink-0" />
                              <span className="font-medium">{v.name || v.mmsi}</span>
                              {v.imo && <span className="font-mono text-muted-foreground">IMO {v.imo}</span>}
                            </div>
                          ))}
                          {vessels.length > 5 && (
                            <div className="text-[11px] text-muted-foreground">
                              +{vessels.length - 5} gemi daha
                            </div>
                          )}
                        </div>
                      ) : (
                        <span className="text-xs text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell className="align-top min-w-[260px]">
                      {emails.length > 0 ? (
                        <div className="space-y-1.5">
                          {emails.map((e) => (
                            <div key={e.value} className="flex items-center justify-between gap-2 text-xs">
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <a
                                    href={`mailto:${e.value}`}
                                    className="font-mono text-ocean hover:underline truncate"
                                  >
                                    {e.value}
                                  </a>
                                  {e.type && (
                                    <Badge variant="outline" className="text-[10px]">
                                      {e.type}
                                    </Badge>
                                  )}
                                  {e.verified_mx && (
                                    <Badge variant="secondary" className="text-[10px]">
                                      MX ✓
                                    </Badge>
                                  )}
                                </div>
                                {e.source?.startsWith("https://") && (
                                  <a
                                    href={e.source}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="text-[10px] text-muted-foreground hover:underline"
                                  >
                                    Kaynak
                                  </a>
                                )}
                              </div>
                              <button
                                onClick={() => copyText(e.value)}
                                className="text-muted-foreground hover:text-foreground p-1 rounded shrink-0"
                                title="Kopyala"
                              >
                                {copied === e.value ? (
                                  <Check className="h-3.5 w-3.5" />
                                ) : (
                                  <Copy className="h-3.5 w-3.5" />
                                )}
                              </button>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <span className="text-xs text-muted-foreground">Henüz e-posta yok</span>
                      )}
                    </TableCell>
                    <TableCell className="align-top min-w-[220px]">
                      <div className="space-y-1 text-xs">
                        {row.website && (
                          <div className="flex items-center gap-1.5">
                            <Globe className="h-3 w-3 text-muted-foreground shrink-0" />
                            <a
                              href={/^https?:\/\//i.test(row.website) ? row.website : `https://${row.website}`}
                              target="_blank"
                              rel="noreferrer"
                              className="text-ocean hover:underline inline-flex items-center gap-1 truncate max-w-[200px]"
                            >
                              {row.website.replace(/^https?:\/\//i, "")}
                              <ExternalLink className="h-2.5 w-2.5 shrink-0" />
                            </a>
                          </div>
                        )}
                        {row.phone && (
                          <div className="flex items-center gap-1.5">
                            <Phone className="h-3 w-3 text-muted-foreground shrink-0" />
                            <a
                              href={`tel:${row.phone.replace(/[^\d+]/g, "")}`}
                              className="font-mono text-ocean hover:underline"
                            >
                              {row.phone}
                            </a>
                          </div>
                        )}
                        {(() => {
                          const waNum = normalizeWhatsappNumber(row.whatsapp, { fromWhatsappUrl: true });
                          const primaryV = vessels[0];
                          const waHref = waNum
                            ? buildWhatsappLink(
                              waNum,
                              { companyName: row.display_name, vesselName: primaryV?.name, imo: primaryV?.imo },
                              { fromWhatsappUrl: true },
                            )
                            : null;
                          if (!waNum || !waHref) return null;
                          return (
                            <div className="flex items-center gap-1.5 pt-0.5">
                              <a
                                href={waHref}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold transition-colors"
                              >
                                <MessageCircle className="h-3 w-3" />
                                <span className="font-mono">{waNum}</span>
                              </a>
                            </div>
                          );
                        })()}
                        {row.address && (
                          <div className="flex items-start gap-1.5 text-muted-foreground">
                            <MapPin className="h-3 w-3 shrink-0 mt-0.5" />
                            <span>{row.address}</span>
                          </div>
                        )}
                        {!row.website && !row.phone && !row.whatsapp && !row.address && (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </div>
                    </TableCell>
                    <TableCell className="align-top text-right text-xs text-muted-foreground whitespace-nowrap">
                      {row.updated_at ? new Date(row.updated_at).toLocaleDateString("tr-TR") : "—"}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
      </main>
    </>
  );
}

function StatCard({ label, value }: { label: string; value: number }) {
  return (
    <div className="border border-border rounded-xl p-3 bg-card">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="text-2xl font-bold mt-1">{value.toLocaleString("tr-TR")}</div>
    </div>
  );
}
