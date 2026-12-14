import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Building2,
  Check,
  Copy,
  Download,
  ExternalLink,
  Globe,
  Loader2,
  Mail,
  MessageCircle,
  Phone,
  Play,
  RefreshCw,
  RotateCcw,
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
import {
  buildWhatsappLink,
  buildWhatsappMessage,
  normalizeWhatsappNumber,
} from "@/lib/whatsapp";

type CompanyRow = Database["public"]["Tables"]["companies"]["Row"];

interface CompanyEmailItem {
  value: string;
  type?: string;
}

interface CompanyVesselItem {
  mmsi: string;
  imo?: string | null;
  name?: string | null;
  last_seen_at?: string | null;
}

interface WhatsappScanStatus {
  running: boolean;
  stopRequested: boolean;
  total: number;
  processed: number;
  found: number;
  currentCompany: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  lastError: string | null;
  recent: Array<{
    id: string;
    name: string;
    website: string;
    whatsapp: string | null;
  }>;
}

type TabMode = "whatsapp" | "phone";

function csvCell(val: string): string {
  const safe = /^[=+\-@]/.test(val) ? `'${val}` : val;
  return `"${safe.replace(/"/g, '""')}"`;
}

export default function WhatsappPage() {
  const [companies, setCompanies] = useState<CompanyRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<TabMode>("whatsapp");
  const [query, setQuery] = useState("");
  const [copied, setCopied] = useState<string | null>(null);
  const [customIntro, setCustomIntro] = useState("");
  const [scan, setScan] = useState<WhatsappScanStatus | null>(null);
  const [startingScan, setStartingScan] = useState(false);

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

  const loadScanStatus = useCallback(async () => {
    const { data, error } = await supabase.functions.invoke("scan-whatsapp", {
      body: { action: "status" },
    });
    if (!error && data) {
      setScan(data as WhatsappScanStatus);
    }
  }, []);

  useEffect(() => {
    void loadCompanies();
    void loadScanStatus();
  }, [loadCompanies, loadScanStatus]);

  useEffect(() => {
    if (!scan?.running) return;
    const timer = setInterval(() => {
      void loadScanStatus();
      void loadCompanies(true);
    }, 3000);
    return () => clearInterval(timer);
  }, [scan?.running, loadScanStatus, loadCompanies]);

  const startScan = async () => {
    setStartingScan(true);
    try {
      const { data, error } = await supabase.functions.invoke("scan-whatsapp", {
        body: { action: "start", limit: 150 },
      });
      if (error) {
        toast.error("WhatsApp taraması başlatılamadı: " + error.message);
        return;
      }
      const st = data as WhatsappScanStatus;
      setScan(st);
      if (st.total === 0) {
        toast.info("Web sitesi olup WhatsApp'ı eksik bekleyen firma yok.");
      } else {
        toast.success(`${st.total} firmanın web sitesinden WhatsApp taraması başlatıldı.`);
      }
    } finally {
      setStartingScan(false);
    }
  };

  const stopScan = async () => {
    const { data, error } = await supabase.functions.invoke("scan-whatsapp", {
      body: { action: "stop" },
    });
    if (!error && data) {
      setScan(data as WhatsappScanStatus);
      toast.info("Tarama mevcut firma bitince durdurulacak.");
    }
  };

  const parsed = useMemo(() => {
    return companies.map((row) => {
      const emails = (Array.isArray(row.emails) ? row.emails : []) as unknown as CompanyEmailItem[];
      const vessels = (Array.isArray(row.vessels) ? row.vessels : []) as unknown as CompanyVesselItem[];
      const sortedVessels = [...vessels].sort((a, b) =>
        String(b.last_seen_at ?? "").localeCompare(String(a.last_seen_at ?? ""))
      );
      const primaryVessel = sortedVessels[0] ?? null;
      const verifiedWa = normalizeWhatsappNumber(row.whatsapp, { fromWhatsappUrl: true });
      const phoneWa = normalizeWhatsappNumber(row.phone);
      return {
        row,
        emails,
        vessels: sortedVessels,
        primaryVessel,
        verifiedWa,
        phoneWa,
      };
    });
  }, [companies]);

  const counts = useMemo(() => {
    const verifiedList = parsed.filter((c) => !!c.verifiedWa);
    const phoneOnlyList = parsed.filter((c) => !!c.phoneWa);
    const linkedVessels = verifiedList.reduce((acc, c) => acc + c.vessels.length, 0);
    return {
      verified: verifiedList.length,
      phone: phoneOnlyList.length,
      linkedVessels,
    };
  }, [parsed]);

  const activeRows = useMemo(() => {
    const base = parsed.filter((c) => (tab === "whatsapp" ? !!c.verifiedWa : !!c.phoneWa));
    const q = query.trim().toLowerCase();
    if (!q) return base;
    return base.filter(({ row, emails, vessels, verifiedWa, phoneWa }) =>
      [
        row.display_name,
        row.country ?? "",
        row.website ?? "",
        verifiedWa ?? "",
        phoneWa ?? "",
        ...emails.map((e) => e.value),
        ...vessels.map((v) => `${v.name ?? ""} ${v.imo ?? ""} ${v.mmsi}`),
      ]
        .join(" ")
        .toLowerCase()
        .includes(q)
    );
  }, [parsed, tab, query]);

  const sampleTarget = activeRows[0] ?? parsed[0] ?? null;
  const previewMessage = useMemo(() => {
    return buildWhatsappMessage({
      companyName: sampleTarget?.row.display_name || "Sample Shipping Co.",
      vesselName: sampleTarget?.primaryVessel?.name || "M/V SAMPLE VESSEL",
      imo: sampleTarget?.primaryVessel?.imo || "9319478",
      customIntro: customIntro || undefined,
    });
  }, [sampleTarget, customIntro]);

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
      "Firma Adi",
      "Ulke",
      "WhatsApp / Tel",
      "Web Sitesi",
      "Bagli Gemi / IMO",
      "E-posta",
      "WhatsApp Linki",
    ];
    const lines = [headers.map(csvCell).join(";")];
    for (const item of activeRows) {
      const num = tab === "whatsapp" ? item.verifiedWa : item.phoneWa;
      if (!num) continue;
      const waUrl = buildWhatsappLink(
        num,
        {
          companyName: item.row.display_name,
          vesselName: item.primaryVessel?.name,
          imo: item.primaryVessel?.imo,
          customIntro: customIntro || undefined,
        },
        { fromWhatsappUrl: tab === "whatsapp" },
      ) ?? "";
      lines.push(
        [
          item.row.display_name,
          item.row.country ?? "",
          num,
          item.row.website ?? "",
          item.primaryVessel
            ? `${item.primaryVessel.name || item.primaryVessel.mmsi}${item.primaryVessel.imo ? ` (IMO ${item.primaryVessel.imo})` : ""}`
            : "",
          item.emails[0]?.value ?? "",
          waUrl,
        ]
          .map(csvCell)
          .join(";"),
      );
    }
    const blob = new Blob(["\uFEFF" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `sb-marine-whatsapp-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const progressPct = scan && scan.total > 0 ? Math.min(100, Math.round((scan.processed / scan.total) * 100)) : 0;

  return (
    <div className="min-h-screen bg-background">
      <Header />
      <main className="wrap py-6 space-y-6">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold flex items-center gap-2">
              <MessageCircle className="h-6 w-6 text-emerald-400" /> WhatsApp İletişim
            </h1>
            <p className="text-sm text-muted-foreground mt-1">
              Web sitelerinden ve aramalardan bulunan şirket WhatsApp numaraları — üzerine tıklayınca kısa mesaj hazır şekilde WhatsApp açılır.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {scan?.running ? (
              <Button variant="destructive" onClick={stopScan}>
                <Square className="h-4 w-4 mr-1.5" /> Taramayı Durdur
              </Button>
            ) : (
              <Button onClick={startScan} disabled={startingScan}>
                {startingScan ? (
                  <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />
                ) : (
                  <Play className="h-4 w-4 mr-1.5" />
                )}
                Web Sitelerinden WhatsApp Tara
              </Button>
            )}
            <Button variant="outline" onClick={downloadCsv} disabled={activeRows.length === 0}>
              <Download className="h-4 w-4 mr-1.5" /> CSV İndir
            </Button>
            <Button
              variant="outline"
              onClick={() => {
                void loadCompanies();
                void loadScanStatus();
              }}
              disabled={loading}
            >
              <RefreshCw className={`h-4 w-4 mr-1.5 ${loading ? "animate-spin" : ""}`} /> Yenile
            </Button>
          </div>
        </div>

        {scan && (scan.running || scan.total > 0 || scan.lastError) && (
          <div className="border border-border rounded-xl p-4 bg-card space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <div className="font-semibold flex items-center gap-2">
                {scan.running && <Loader2 className="h-4 w-4 animate-spin text-emerald-400" />}
                {scan.running
                  ? `Web sitelerinden WhatsApp taranıyor (${scan.processed}/${scan.total})`
                  : `Son WhatsApp taraması tamamlandı (${scan.processed}/${scan.total})`}
                {scan.currentCompany && (
                  <span className="font-normal text-muted-foreground">· {scan.currentCompany}</span>
                )}
              </div>
              <div className="text-xs text-muted-foreground">
                Bulunan yeni WhatsApp: <strong className="text-emerald-400">{scan.found}</strong>
              </div>
            </div>
            {scan.total > 0 && (
              <div className="w-full h-2 bg-muted rounded-full overflow-hidden">
                <div
                  className="h-full bg-emerald-500 transition-all duration-300"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            )}
            {scan.lastError && <p className="text-xs text-destructive">{scan.lastError}</p>}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="border border-border rounded-xl p-3.5 bg-card">
            <div className="text-xs text-muted-foreground">Doğrulanmış WhatsApp Hattı</div>
            <div className="text-2xl font-bold mt-1 text-emerald-400 font-mono">{counts.verified}</div>
          </div>
          <div className="border border-border rounded-xl p-3.5 bg-card">
            <div className="text-xs text-muted-foreground">Uluslararası Telefonu Olan Firma</div>
            <div className="text-2xl font-bold mt-1 font-mono">{counts.phone}</div>
          </div>
          <div className="border border-border rounded-xl p-3.5 bg-card">
            <div className="text-xs text-muted-foreground">WhatsApp&apos;lı Bağlı Gemi</div>
            <div className="text-2xl font-bold mt-1 font-mono">{counts.linkedVessels}</div>
          </div>
        </div>

        {/* Otomatik Kısa WhatsApp Mesajı Önizleme ve Düzenleme */}
        <section className="border border-border rounded-xl p-4 bg-card space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold">Otomatik Hazırlanan WhatsApp Mesajı</h2>
              <p className="text-xs text-muted-foreground">
                Bir numaraya tıkladığınızda WhatsApp açılır ve mesaj kutusuna firmanın adı ile son gemisi otomatik yazılır. İsterseniz özel metin yazabilirsiniz (<code className="text-[11px]">{"{company}"}</code>, <code className="text-[11px]">{"{vessel}"}</code>, <code className="text-[11px]">{"{imo}"}</code> destekler).
              </p>
            </div>
            {customIntro && (
              <Button size="sm" variant="ghost" onClick={() => setCustomIntro("")}>
                <RotateCcw className="h-3.5 w-3.5 mr-1" /> Varsayılana Dön
              </Button>
            )}
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            <textarea
              rows={4}
              value={customIntro}
              onChange={(e) => setCustomIntro(e.target.value)}
              placeholder="Varsayılan kısa mesajı kullanmak için boş bırakın veya kendi İngilizce mesajınızı yazın..."
              className="flex min-h-[80px] w-full rounded-md border border-input bg-background px-3 py-2 text-xs ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            />
            <pre className="whitespace-pre-wrap text-xs bg-muted/30 border border-border rounded-md p-3 text-muted-foreground font-sans leading-relaxed">
              {previewMessage}
            </pre>
          </div>
        </section>

        <div className="flex flex-col sm:flex-row gap-3 sm:items-center sm:justify-between">
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant={tab === "whatsapp" ? "default" : "outline"}
              onClick={() => setTab("whatsapp")}
            >
              <MessageCircle className="h-3.5 w-3.5 mr-1.5" /> Doğrulanmış WhatsApp ({counts.verified})
            </Button>
            <Button
              size="sm"
              variant={tab === "phone" ? "default" : "outline"}
              onClick={() => setTab("phone")}
            >
              <Phone className="h-3.5 w-3.5 mr-1.5" /> Telefonu Olan Firmalar ({counts.phone})
            </Button>
          </div>

          <div className="relative flex-1 max-w-sm">
            <Search className="h-4 w-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <Input
              placeholder="Firma, numara, gemi veya IMO ara..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="pl-9 h-9 text-sm"
            />
          </div>
        </div>

        <div className="border border-border rounded-xl bg-card overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Firma &amp; Ülke</TableHead>
                <TableHead>Son Bağlı Gemi / IMO</TableHead>
                <TableHead>{tab === "whatsapp" ? "WhatsApp Hattı" : "Telefon (WhatsApp Dene)"}</TableHead>
                <TableHead>Web &amp; E-posta</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableRow>
                  <TableCell colSpan={4} className="text-center py-10 text-muted-foreground">
                    <Loader2 className="h-5 w-5 animate-spin inline mr-2" /> Yükleniyor...
                  </TableCell>
                </TableRow>
              ) : activeRows.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={4} className="text-center py-10 text-muted-foreground text-sm">
                    {tab === "whatsapp"
                      ? 'Henüz doğrulanmış WhatsApp numarası yok. Üstten "Web Sitelerinden WhatsApp Tara" butonunu çalıştırabilir veya "Telefonu Olan Firmalar" sekmesini kullanabilirsiniz.'
                      : "Bu filtrede uluslararası telefon numarası bulunamadı."}
                  </TableCell>
                </TableRow>
              ) : (
                activeRows.map(({ row, emails, vessels, primaryVessel, verifiedWa, phoneWa }) => {
                  const num = tab === "whatsapp" ? verifiedWa : phoneWa;
                  const waHref = num
                    ? buildWhatsappLink(
                      num,
                      {
                        companyName: row.display_name,
                        vesselName: primaryVessel?.name,
                        imo: primaryVessel?.imo,
                        customIntro: customIntro || undefined,
                      },
                      { fromWhatsappUrl: tab === "whatsapp" },
                    )
                    : null;

                  return (
                    <TableRow key={row.id}>
                      <TableCell className="align-top min-w-[200px]">
                        <div className="font-semibold text-sm flex items-center gap-1.5">
                          <Building2 className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                          <span>{row.display_name}</span>
                        </div>
                        {row.country && (
                          <div className="text-xs text-muted-foreground mt-0.5">{row.country}</div>
                        )}
                      </TableCell>
                      <TableCell className="align-top min-w-[190px]">
                        {primaryVessel ? (
                          <div className="text-xs space-y-0.5">
                            <div className="flex items-center gap-1.5 font-medium">
                              <Ship className="h-3 w-3 text-muted-foreground shrink-0" />
                              <span>{primaryVessel.name || primaryVessel.mmsi}</span>
                            </div>
                            <div className="font-mono text-muted-foreground">
                              {primaryVessel.imo ? `IMO ${primaryVessel.imo}` : `MMSI ${primaryVessel.mmsi}`}
                              {vessels.length > 1 ? ` · +${vessels.length - 1} gemi` : ""}
                            </div>
                          </div>
                        ) : (
                          <span className="text-xs text-muted-foreground">—</span>
                        )}
                      </TableCell>
                      <TableCell className="align-top min-w-[230px]">
                        {num && waHref ? (
                          <div className="flex items-center gap-2 flex-wrap">
                            <a
                              href={waHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold transition-colors"
                              title="Mesaj hazır şekilde WhatsApp'ı aç"
                            >
                              <MessageCircle className="h-3.5 w-3.5" />
                              <span className="font-mono">{num}</span>
                              <span>· WhatsApp Aç</span>
                            </a>
                            <button
                              type="button"
                              onClick={() => copyText(num)}
                              className="text-muted-foreground hover:text-foreground p-1.5 rounded border border-border"
                              title="Numarayı kopyala"
                            >
                              {copied === num ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                            </button>
                          </div>
                        ) : (
                          <span className="text-xs text-muted-foreground">—</span>
                        )}
                      </TableCell>
                      <TableCell className="align-top min-w-[220px] text-xs space-y-1">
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
                        {emails[0]?.value && (
                          <div className="flex items-center gap-1.5">
                            <Mail className="h-3 w-3 text-muted-foreground shrink-0" />
                            <span className="font-mono text-muted-foreground truncate max-w-[200px]">
                              {emails[0].value}
                            </span>
                            {emails.length > 1 && (
                              <Badge variant="secondary" className="text-[10px]">+{emails.length - 1}</Badge>
                            )}
                          </div>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </div>
      </main>
    </div>
  );
}
