import { isTargetVessel } from "@/lib/turkishPorts";
import { useEffect, useMemo, useState, useCallback } from "react";
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";
import Header from "@/components/Header";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription,
} from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toast } from "sonner";
import {
  Loader2, Mail, RefreshCw, Send, CheckCircle2, AlertTriangle, Eye,
  ArrowUp, ArrowDown, ArrowUpDown,
} from "lucide-react";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { buildOutreachEmail, OUTREACH_BRAND } from "@/lib/outreachTemplate";

type VesselRow = Database["public"]["Tables"]["vessels"]["Row"];

interface EmailObj {
  company?: string;
  value: string;
  type?: string;
  confidence?: number;
  first_name?: string;
  last_name?: string;
  position?: string;
}

interface OutreachCandidate {
  key: string; // mmsi + email
  mmsi: string;
  imo: string | null;
  vesselName: string | null;
  company: string | null;
  email: string;
  contactName?: string;
  firstName?: string;
  position?: string;
  confidence?: number;
  alreadySent: boolean;
  failedBefore: boolean;
  sentAt?: string | null;
}


type SortKey = "vessel" | "imo" | "company" | "contact" | "email" | "confidence" | "status";
type StatusFilter = "all" | "ready" | "sent" | "failed";

const PAGE_STEP = 100;

interface SortableHeadProps {
  label: string;
  k: SortKey;
  sortKey: SortKey;
  sortDir: "asc" | "desc";
  onClick: (k: SortKey) => void;
  className?: string;
}

function SortableHead({ label, k, sortKey, sortDir, onClick, className }: SortableHeadProps) {
  const active = sortKey === k;
  const Icon = !active ? ArrowUpDown : sortDir === "asc" ? ArrowUp : ArrowDown;
  return (
    <TableHead className={className}>
      <button
        type="button"
        onClick={() => onClick(k)}
        className={`inline-flex items-center gap-1 hover:text-foreground transition-colors ${active ? "text-foreground" : "text-muted-foreground"}`}
      >
        {label}
        <Icon className="h-3 w-3" />
      </button>
    </TableHead>
  );
}

const OutreachPage = () => {
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [filter, setFilter] = useState("");
  const [candidates, setCandidates] = useState<OutreachCandidate[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [showSent, setShowSent] = useState(false);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [sortKey, setSortKey] = useState<SortKey>("vessel");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [visibleCount, setVisibleCount] = useState(PAGE_STEP);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir("asc");
    }
  };

  const load = useCallback(async () => {
    setLoading(true);
    // 1) IMO + emails dolu olan tüm gemiler
    const { data: vessels, error } = await supabase
      .from("vessels")
      .select("mmsi, imo, name, ship_type, dimension_a, dimension_b, destination, owner, manager, doc_company, emails, enrichment_status")
      .not("emails", "is", null)
      .order("last_seen_at", { ascending: false })
      .limit(1000);

    if (error) {
      toast.error("Gemiler yüklenemedi: " + error.message);
      setLoading(false);
      return;
    }

    // 2) Mevcut mail geçmişi (tüm sayfalar — cursor pagination)
    const PAGE_SIZE = 1000;
    const logs: Array<{
      id: string;
      mmsi: string;
      imo: string | null;
      vessel_name: string | null;
      recipient_email: string;
      recipient_company: string | null;
      status: string;
      sent_at: string;
    }> = [];
    let lastLogId: string | null = null;
    while (true) {
      let logQuery = supabase
        .from("email_outreach_log")
        .select("id, mmsi, imo, vessel_name, recipient_email, recipient_company, status, sent_at")
        .order("id", { ascending: true })
        .limit(PAGE_SIZE);
      if (lastLogId) logQuery = logQuery.gt("id", lastLogId);
      const { data: logPage, error: logErr } = await logQuery;
      if (logErr) {
        toast.error("Mail geçmişi yüklenemedi: " + logErr.message);
        break;
      }
      if (!logPage || logPage.length === 0) break;
      logs.push(...logPage);
      if (logPage.length < PAGE_SIZE) break;
      lastLogId = logPage[logPage.length - 1].id;
    }

    const sentSet = new Set<string>();
    const failedSet = new Set<string>();
    const sentAtMap = new Map<string, string>();
    const sentMetaMap = new Map<string, {
      mmsi: string;
      imo: string | null;
      vesselName: string | null;
      company: string | null;
      email: string;
      sentAt: string | null;
    }>();

    logs.forEach((l) => {
      const email = String(l.recipient_email || "").trim().toLowerCase();
      if (!email) return;
      const k = `${l.mmsi}::${email}`;
      if (l.status === "sent") {
        sentSet.add(k);
        const prevTs = sentAtMap.get(k);
        const nextMs = l.sent_at ? new Date(l.sent_at).getTime() : 0;
        const prevMs = prevTs ? new Date(prevTs).getTime() : 0;
        const isNewer = !prevTs || nextMs >= prevMs;
        if (isNewer && l.sent_at) sentAtMap.set(k, l.sent_at);

        const existing = sentMetaMap.get(k);
        if (!existing) {
          sentMetaMap.set(k, {
            mmsi: l.mmsi,
            imo: l.imo,
            vesselName: l.vessel_name,
            company: l.recipient_company,
            email,
            sentAt: l.sent_at || null,
          });
        } else {
          sentMetaMap.set(k, {
            mmsi: l.mmsi,
            imo: (isNewer ? l.imo : existing.imo) || existing.imo || l.imo,
            vesselName: (isNewer ? l.vessel_name : existing.vesselName) || existing.vesselName || l.vessel_name,
            company: (isNewer ? l.recipient_company : existing.company) || existing.company || l.recipient_company,
            email,
            sentAt: isNewer && l.sent_at ? l.sent_at : existing.sentAt,
          });
        }
      } else if (l.status === "failed") {
        failedSet.add(k);
      }
    });

    const out: OutreachCandidate[] = [];
    const seenKeys = new Set<string>();
    (vessels as Pick<VesselRow, "mmsi"|"imo"|"name"|"ship_type"|"dimension_a"|"dimension_b"|"destination"|"owner"|"manager"|"doc_company"|"emails"|"enrichment_status">[] || []).forEach((v) => {
      if(!isTargetVessel(v))return;
      const arr = Array.isArray(v.emails) ? (v.emails as unknown as EmailObj[]) : [];
      const company = v.owner || v.manager || v.doc_company || null;
      arr.forEach((e) => {
        const email = String(e?.value || "").trim().toLowerCase();
        if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return;
        const key = `${v.mmsi}::${email}`;
        if (seenKeys.has(key)) return;
        seenKeys.add(key);
        out.push({
          key,
          mmsi: v.mmsi,
          imo: v.imo,
          vesselName: v.name,
          company: e.company || company,
          email,
          contactName: [e.first_name, e.last_name].filter(Boolean).join(" ").trim() || undefined,
          firstName: e.first_name || undefined,
          position: e.position,
          confidence: e.confidence,
          alreadySent: sentSet.has(key),
          failedBefore: failedSet.has(key),
          sentAt: sentAtMap.get(key) || null,
        });
      });
    });

    // Aktif gemi listesinden düşmüş (veya adresi değişmiş) geçmiş gönderimler
    sentMetaMap.forEach((meta, key) => {
      if (seenKeys.has(key)) return;
      seenKeys.add(key);
      out.push({
        key,
        mmsi: meta.mmsi,
        imo: meta.imo,
        vesselName: meta.vesselName,
        company: meta.company,
        email: meta.email,
        alreadySent: true,
        failedBefore: failedSet.has(key),
        sentAt: meta.sentAt,
      });
    });

    setCandidates(out);
    setSelected(new Set());
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load]);

  const sentTotalCount = useMemo(
    () => candidates.filter((c) => c.alreadySent).length,
    [candidates],
  );

  const handleShowSentChange = (v: boolean | "indeterminate") => {
    const checked = Boolean(v);
    setShowSent(checked);
    if (checked && statusFilter === "ready") {
      setStatusFilter("all");
    } else if (!checked && statusFilter === "sent") {
      setStatusFilter("all");
    }
  };

  const handleStatusFilterChange = (next: StatusFilter) => {
    setStatusFilter(next);
    if (next === "sent") {
      setShowSent(true);
    }
  };

  const filtered = useMemo(() => {
    const f = filter.trim().toLowerCase();
    const base = candidates.filter((c) => {
      if (!showSent && statusFilter !== "sent" && c.alreadySent) return false;
      // Durum filtresi
      if (statusFilter === "sent" && !c.alreadySent) return false;
      if (statusFilter === "failed" && !(c.failedBefore && !c.alreadySent)) return false;
      if (statusFilter === "ready" && (c.alreadySent || c.failedBefore)) return false;
      if (!f) return true;
      return (
        c.email.includes(f) ||
        (c.vesselName || "").toLowerCase().includes(f) ||
        (c.company || "").toLowerCase().includes(f) ||
        c.mmsi.includes(f) ||
        (c.imo || "").includes(f)
      );
    });

    // Hazır = 0, Hatalı = 1, Gönderildi = 2 (asc: Hazır → Hatalı → Gönderildi)
    const statusRank = (c: OutreachCandidate) => {
      if (c.alreadySent) return 2;
      if (c.failedBefore) return 1;
      return 0;
    };

    const cmp = (a: OutreachCandidate, b: OutreachCandidate): number => {
      const dir = sortDir === "asc" ? 1 : -1;
      const s = (x?: string | null) => (x || "").toLowerCase();
      switch (sortKey) {
        case "vessel": return s(a.vesselName).localeCompare(s(b.vesselName)) * dir;
        case "imo": return s(a.imo || a.mmsi).localeCompare(s(b.imo || b.mmsi)) * dir;
        case "company": return s(a.company).localeCompare(s(b.company)) * dir;
        case "contact": return s(a.contactName).localeCompare(s(b.contactName)) * dir;
        case "email": return a.email.localeCompare(b.email) * dir;
        case "confidence": return ((a.confidence ?? -1) - (b.confidence ?? -1)) * dir;
        case "status": {
          // Önce duruma göre, eşitse gönderildi olanlar zamanına göre sırala
          const r = statusRank(a) - statusRank(b);
          if (r !== 0) return r * dir;
          // Aynı durumdaysa: gönderildiler için tarih, diğerlerinde 0
          if (a.alreadySent && b.alreadySent) {
            const ta = a.sentAt ? new Date(a.sentAt).getTime() : 0;
            const tb = b.sentAt ? new Date(b.sentAt).getTime() : 0;
            return (tb - ta) * dir; // en yeni önce (asc içinde bile)
          }
          return 0;
        }
        default: return 0;
      }
    };
    // Eğer "Gönderildi" filtresi aktifse: tarihe göre en yeni üstte sırala
    if (statusFilter === "sent") {
      return [...base].sort((a, b) => {
        const ta = a.sentAt ? new Date(a.sentAt).getTime() : 0;
        const tb = b.sentAt ? new Date(b.sentAt).getTime() : 0;
        return tb - ta;
      });
    }
    return [...base].sort(cmp);
  }, [candidates, filter, showSent, statusFilter, sortKey, sortDir]);

  useEffect(() => {
    setVisibleCount(PAGE_STEP);
  }, [filter, showSent, statusFilter, sortKey, sortDir, candidates]);

  const visibleRows = useMemo(
    () => filtered.slice(0, visibleCount),
    [filtered, visibleCount],
  );

  const sendableFiltered = useMemo(
    () => filtered.filter((c) => !c.alreadySent),
    [filtered],
  );

  const allSelected = sendableFiltered.length > 0 &&
    sendableFiltered.every((c) => selected.has(c.key));

  const toggleAll = () => {
    if (allSelected) setSelected(new Set());
    else setSelected(new Set(sendableFiltered.map((c) => c.key)));
  };

  const toggleOne = (key: string) => {
    const next = new Set(selected);
    if (next.has(key)) next.delete(key); else next.add(key);
    setSelected(next);
  };

  const handleSend = async () => {
    const items = candidates.filter((c) => selected.has(c.key) && !c.alreadySent);
    if (items.length === 0) {
      toast.warning("Gönderilecek alıcı seçili değil.");
      return;
    }
    setSending(true);
    try {
      // 50'şer chunk
      const chunks: typeof items[] = [];
      for (let i = 0; i < items.length; i += 50) chunks.push(items.slice(i, i + 50));

      let sent = 0, failed = 0, dup = 0;
      for (const ch of chunks) {
        const { data, error } = await supabase.functions.invoke("send-outreach-email", {
          body: {
            sends: ch.map((c) => ({
              mmsi: c.mmsi,
              imo: c.imo || undefined,
              vessel_name: c.vesselName || undefined,
              recipient_email: c.email,
              recipient_company: c.company || undefined,
              recipient_first_name: c.firstName || undefined,
            })),
          },
        });
        if (error) {
          toast.error("Gönderim hatası: " + error.message);
          break;
        }
        const results = (data as { results?: Array<{ status: string }> })?.results || [];
        results.forEach((r) => {
          if (r.status === "sent") sent++;
          else if (r.status === "duplicate") dup++;
          else failed++;
        });
      }
      toast.success(`Tamamlandı — Gönderildi: ${sent}, Tekrar (atlandı): ${dup}, Hata: ${failed}`);
      await load();
    } finally {
      setSending(false);
    }
  };

  const selectedCount = Array.from(selected).filter((k) =>
    candidates.find((c) => c.key === k && !c.alreadySent),
  ).length;

  // Önizleme modal state
  const [previewKey, setPreviewKey] = useState<string | null>(null);
  const [testEmail, setTestEmail] = useState("");
  const [testSending, setTestSending] = useState(false);
  const previewCandidate = useMemo(
    () => candidates.find((c) => c.key === previewKey) || null,
    [candidates, previewKey],
  );

  const handleSendTest = async () => {
    if (!previewCandidate) return;
    const addr = testEmail.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(addr)) {
      toast.error("Geçerli bir test e-posta adresi girin.");
      return;
    }
    setTestSending(true);
    try {
      const { data, error } = await supabase.functions.invoke("send-outreach-email", {
        body: {
          test_only: true,
          sends: [
            {
              mmsi: previewCandidate.mmsi,
              imo: previewCandidate.imo || undefined,
              vessel_name: previewCandidate.vesselName || undefined,
              recipient_email: addr,
              recipient_company: previewCandidate.company || undefined,
              recipient_first_name: previewCandidate.firstName || undefined,
            },
          ],
        },
      });
      if (error) {
        toast.error("Test gönderim hatası: " + error.message);
        return;
      }
      const first = (data as { results?: Array<{ status: string; error?: string }> })?.results?.[0];
      if (first?.status === "sent") {
        toast.success(`Test maili gönderildi: ${addr}`);
      } else {
        toast.error(`Test maili gönderilemedi: ${first?.error || first?.status || "Bilinmeyen hata"}`);
      }
    } finally {
      setTestSending(false);
    }
  };
  const previewEmail = useMemo(() => {
    if (!previewCandidate) return null;
    return buildOutreachEmail({
      vessel_name: previewCandidate.vesselName,
      imo: previewCandidate.imo,
      recipient_company: previewCandidate.company,
      recipient_first_name: previewCandidate.firstName,
    });
  }, [previewCandidate]);

  return (
    <div className="min-h-screen bg-background">
      <Header />
      <main className="wrap py-8 space-y-6 outreach">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <Mail className="h-5 w-5 text-primary" />
            <h2 className="text-lg font-semibold">E-posta kuyruğu</h2>
          </div>
          <Badge variant="secondary">{filtered.length.toLocaleString("tr-TR")} aday</Badge>
          {selectedCount > 0 && (
            <Badge>{selectedCount} seçili</Badge>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <Input
              placeholder="Ara: gemi, IMO, firma, mail..."
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              className="w-full sm:w-64"
            />
            <Select value={statusFilter} onValueChange={(v) => handleStatusFilterChange(v as StatusFilter)}>
              <SelectTrigger className="w-36">
                <SelectValue placeholder="Durum" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Tümü</SelectItem>
                <SelectItem value="ready">Hazır</SelectItem>
                <SelectItem value="sent">Gönderildi</SelectItem>
                <SelectItem value="failed">Hatalı</SelectItem>
              </SelectContent>
            </Select>
            <label className="flex items-center gap-2 text-sm text-muted-foreground cursor-pointer select-none">
              <Checkbox
                checked={showSent}
                onCheckedChange={handleShowSentChange}
              />
              Gönderilmişleri göster ({sentTotalCount.toLocaleString("tr-TR")})
            </label>
            <Button variant="outline" size="sm" aria-label="Kuyruğu yenile" onClick={load} disabled={loading}>
              <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
            </Button>
            <Button onClick={handleSend} disabled={sending || selectedCount === 0}>
              {sending ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Send className="h-4 w-4 mr-2" />}
              Seçilenlere Gönder ({selectedCount})
            </Button>
          </div>
        </div>

        <div className="rounded-lg border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-10">
                  <Checkbox
                    checked={allSelected}
                    onCheckedChange={toggleAll}
                    disabled={sendableFiltered.length === 0}
                  />
                </TableHead>
                <SortableHead label="Gemi" k="vessel" sortKey={sortKey} sortDir={sortDir} onClick={toggleSort} />
                <SortableHead label="IMO / MMSI" k="imo" sortKey={sortKey} sortDir={sortDir} onClick={toggleSort} />
                <SortableHead label="Firma" k="company" sortKey={sortKey} sortDir={sortDir} onClick={toggleSort} />
                <SortableHead label="Kişi" k="contact" sortKey={sortKey} sortDir={sortDir} onClick={toggleSort} />
                <SortableHead label="E-posta" k="email" sortKey={sortKey} sortDir={sortDir} onClick={toggleSort} />
                <SortableHead label="Güven" k="confidence" sortKey={sortKey} sortDir={sortDir} onClick={toggleSort} />
                <SortableHead label="Durum" k="status" sortKey={sortKey} sortDir={sortDir} onClick={toggleSort} />
                <TableHead className="w-20 text-right">Önizle</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableRow>
                  <TableCell colSpan={9} className="text-center py-10 text-muted-foreground">
                    <Loader2 className="h-5 w-5 animate-spin inline mr-2" /> Yükleniyor...
                  </TableCell>
                </TableRow>
              ) : filtered.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={9} className="text-center py-10 text-muted-foreground">
                    Bu görünümde kayıtlı e-posta adresi yok.
                  </TableCell>
                </TableRow>
              ) : (
                visibleRows.map((c) => (
                  <TableRow key={c.key} className={c.alreadySent ? "opacity-60" : ""}>
                    <TableCell>
                      <Checkbox
                        checked={selected.has(c.key)}
                        onCheckedChange={() => toggleOne(c.key)}
                        disabled={c.alreadySent}
                      />
                    </TableCell>
                    <TableCell className="font-medium">{c.vesselName || "—"}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {c.imo || "—"} / {c.mmsi}
                    </TableCell>
                    <TableCell className="max-w-[220px] truncate" title={c.company || ""}>
                      {c.company || "—"}
                    </TableCell>
                    <TableCell className="text-sm">
                      {c.contactName ? (
                        <div>
                          <div>{c.contactName}</div>
                          {c.position && <div className="text-xs text-muted-foreground">{c.position}</div>}
                        </div>
                      ) : "—"}
                    </TableCell>
                    <TableCell className="font-mono text-xs">{c.email}</TableCell>
                    <TableCell className="text-xs">
                      {typeof c.confidence === "number" ? `${c.confidence}` : "—"}
                    </TableCell>
                    <TableCell>
                      {c.alreadySent ? (
                        <div className="flex flex-col gap-1 items-start">
                          <Badge variant="secondary" className="gap-1">
                            <CheckCircle2 className="h-3 w-3" /> Gönderildi
                          </Badge>
                          {c.sentAt && (
                            <span className="text-[10px] text-muted-foreground font-mono">
                              {new Date(c.sentAt).toLocaleString("tr-TR", {
                                day: "2-digit",
                                month: "2-digit",
                                year: "numeric",
                                hour: "2-digit",
                                minute: "2-digit",
                              })}
                            </span>
                          )}
                        </div>
                      ) : c.failedBefore ? (
                        <Badge variant="destructive" className="gap-1">
                          <AlertTriangle className="h-3 w-3" /> Önceden hata
                        </Badge>
                      ) : (
                        <Badge variant="outline">Bekliyor</Badge>
                      )}
                    </TableCell>
                    <TableCell className="text-right">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setPreviewKey(c.key)}
                        title="Bu alıcıya gidecek mailin önizlemesi"
                      >
                        <Eye className="h-4 w-4" />
                      </Button>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>

        {!loading && filtered.length > visibleRows.length && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card px-4 py-3 text-sm text-muted-foreground">
            <span>
              {visibleRows.length.toLocaleString("tr-TR")} / {filtered.length.toLocaleString("tr-TR")} kayıt gösteriliyor
            </span>
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setVisibleCount((n) => n + PAGE_STEP)}
              >
                {PAGE_STEP} daha göster
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setVisibleCount(filtered.length)}
              >
                Tümünü göster
              </Button>
            </div>
          </div>
        )}
      </main>

      {/* Mail önizleme modal */}
      <Dialog open={!!previewKey} onOpenChange={(o) => !o && setPreviewKey(null)}>
        <DialogContent className="max-w-3xl max-h-[90vh] overflow-hidden flex flex-col">
          <DialogHeader>
            <DialogTitle>Mail Önizlemesi</DialogTitle>
            <DialogDescription>
              {previewCandidate && (
                <>
                  Bu mail <strong>{previewCandidate.email}</strong> adresine gönderilecek.
                  Şablonu değiştirmek için <code className="text-xs">src/lib/outreachTemplate.ts</code> dosyasını düzenle.
                </>
              )}
            </DialogDescription>
          </DialogHeader>

          {previewEmail && previewCandidate && (
            <div className="flex-1 overflow-y-auto space-y-3">
              {/* Mail başlık bilgileri */}
              <div className="rounded-md border bg-muted/30 p-3 text-sm space-y-1">
                <div><span className="text-muted-foreground">From:</span> {OUTREACH_BRAND.fromName} &lt;{OUTREACH_BRAND.fromEmail}&gt;</div>
                <div><span className="text-muted-foreground">To:</span> {previewCandidate.email}{previewCandidate.contactName ? ` (${previewCandidate.contactName})` : ""}</div>
                <div><span className="text-muted-foreground">Reply-To:</span> {OUTREACH_BRAND.replyTo}</div>
                <div><span className="text-muted-foreground">Subject:</span> <strong>{previewEmail.subject}</strong></div>
              </div>

              <div className="flex flex-wrap items-center gap-2 rounded-md border bg-muted/20 p-2.5">
                <Input
                  type="email"
                  aria-label="Test alıcı e-postası"
                  placeholder="info@sbmarine.tr"
                  value={testEmail}
                  onChange={(e) => setTestEmail(e.target.value)}
                  className="flex-1 min-w-[200px] h-9 text-sm"
                />
                <Button size="sm" variant="secondary" onClick={handleSendTest} disabled={testSending || !testEmail.trim()}>
                  {testSending ? <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" /> : <Send className="h-3.5 w-3.5 mr-1.5" />}
                  Test Gönder
                </Button>
              </div>

              <Tabs defaultValue="rendered">
                <TabsList>
                  <TabsTrigger value="rendered">Görsel (HTML)</TabsTrigger>
                  <TabsTrigger value="text">Düz metin</TabsTrigger>
                  <TabsTrigger value="raw">HTML kaynak</TabsTrigger>
                </TabsList>
                <TabsContent value="rendered">
                  <iframe
                    title="Email preview"
                    srcDoc={previewEmail.html}
                    className="w-full h-[55vh] rounded-md border bg-white"
                    sandbox=""
                  />
                </TabsContent>
                <TabsContent value="text">
                  <pre className="whitespace-pre-wrap text-xs bg-muted/30 p-4 rounded-md border h-[55vh] overflow-y-auto">
                    {previewEmail.text}
                  </pre>
                </TabsContent>
                <TabsContent value="raw">
                  <pre className="whitespace-pre-wrap text-xs bg-muted/30 p-4 rounded-md border h-[55vh] overflow-y-auto font-mono">
                    {previewEmail.html}
                  </pre>
                </TabsContent>
              </Tabs>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default OutreachPage;
