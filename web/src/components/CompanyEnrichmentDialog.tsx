import { forwardRef, useState } from "react";
import { FunctionsFetchError, FunctionsHttpError, FunctionsRelayError } from "@supabase/supabase-js";
import { Building2, Mail, Globe, Loader2, RefreshCw, AlertCircle, ExternalLink, Copy, Check, Hash, Phone, MapPin, MessageCircle } from "lucide-react";
import { Input } from "@/components/ui/input";
import { buildWhatsappLink, normalizeWhatsappNumber } from "@/lib/whatsapp";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import type { TrackedVessel, VesselEmail } from "@/hooks/useVessels";

interface CompanyEnrichmentDialogProps {
  vessel: TrackedVessel | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onUpdated?: () => void;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const isEnrichmentPayload = (payload: any) => {
  if (!payload || typeof payload !== "object") return false;
  return [
    "enrichment_status",
    "enrichment_error",
    "owner",
    "manager",
    "doc_company",
    "company_website",
    "emails",
  ].some((key) => key in payload);
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const getInvokeErrorMessage = async (error: any) => {
  if (!error) return null;

  if (error instanceof FunctionsHttpError) {
    try {
      const payload = await error.context.json();
      return payload?.enrichment_error || payload?.error || error.message;
    } catch {
      return error.message;
    }
  }

  const raw = error?.message || (error ? String(error) : "");
  if (!raw) return null;

  if (error instanceof FunctionsFetchError || error instanceof FunctionsRelayError || raw.includes("Failed to fetch")) {
    return "Zenginleştirme servisine ulaşılamadı. Sunucudaki fonksiyon servisi çalışmıyor olabilir.";
  }

  return raw;
};

const CompanyEnrichmentDialog = ({ vessel, open, onOpenChange, onUpdated }: CompanyEnrichmentDialogProps) => {
  const { toast } = useToast();
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const [manualImo, setManualImo] = useState("");

  if (!vessel) return null;

  const hasData = !!(vessel.owner || vessel.manager || vessel.docCompany || vessel.companyWebsite || vessel.companyPhone || vessel.companyWhatsapp || vessel.companyAddress || (vessel.emails?.length ?? 0) > 0);
  const waCompanyName = vessel.manager || vessel.docCompany || vessel.owner;
  const verifiedWaHref = buildWhatsappLink(
    vessel.companyWhatsapp,
    { companyName: waCompanyName, vesselName: vessel.name, imo: vessel.imo },
    { fromWhatsappUrl: true },
  );
  const phoneWaHref = !verifiedWaHref
    ? buildWhatsappLink(vessel.companyPhone, { companyName: waCompanyName, vesselName: vessel.name, imo: vessel.imo })
    : null;
  const formattedWa = normalizeWhatsappNumber(vessel.companyWhatsapp, { fromWhatsappUrl: true });
  const normalizedImo = String(vessel.imo || "").trim();
  const normalizedMmsi = String(vessel.mmsi || "").trim();
  const hasValidImo = /^\d{6,8}$/.test(normalizedImo);
  const hasValidMmsi = /^\d{7,9}$/.test(normalizedMmsi);
  const effectiveImo = manualImo.trim() || normalizedImo;
  const hasValidManualImo = /^\d{7}$/.test(manualImo.trim());
  const canEnrich = hasValidManualImo || hasValidImo || hasValidMmsi;
  const imoMissing = !hasValidImo;

  const handleEnrich = async (contactsOnly = false) => {
    if (!canEnrich) {
      toast({ title: "Geçersiz tanımlayıcı", description: "Bu gemi için geçerli IMO veya MMSI bulunmuyor.", variant: "destructive" });
      return;
    }
    setLoading(true);
    try {
      const { data, error } = await supabase.functions.invoke("enrich-vessel", {
        body: { imo: effectiveImo, mmsi: normalizedMmsi, name: vessel.name, contacts_only: contactsOnly },
      });
      if (error) throw new Error(await getInvokeErrorMessage(error) || "Veri alınamadı.");
      if (!data) throw new Error("Boş cevap");
      if (!isEnrichmentPayload(data)) {
        throw new Error("Fonksiyon cevap verdi ama zenginleştirme verisi dönmedi.");
      }

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const d = data as any;
      const status = d?.enrichment_status;
      if (status === "ok") {
        toast({ title: "✓ Bilgi alındı", description: d?.contact_summary ? `Satın alma ${d.contact_summary.procurement} · Teknik ${d.contact_summary.technical} · Operasyon ${d.contact_summary.operations} · Genel ${d.contact_summary.general}` : "Gemini araştırması güncellendi." });
      } else if (status === "partial") {
        toast({
          title: "Kısmi başarı",
          description: d?.enrichment_error || "Bazı bilgiler bulunamadı.",
        });
      } else {
        toast({
          title: "Hata",
          description: d?.enrichment_error || d?.error || "Veri alınamadı.",
          variant: "destructive",
        });
      }
      onUpdated?.();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } catch (e: any) {
      console.error("[enrich]", e);
      toast({
        title: "İstek başarısız",
        description: e?.message || String(e),
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  };

  const copyEmail = async (email: string) => {
    try {
      await navigator.clipboard.writeText(email);
      setCopied(email);
      setTimeout(() => setCopied(null), 1500);
    } catch {
      /* pano erişimi yok */
    }
  };

  const copyAllEmails = async () => {
    const all = (vessel.emails ?? []).map((e) => e.value).join(", ");
    if (!all) return;
    await navigator.clipboard.writeText(all);
    toast({ title: "Kopyalandı", description: `${vessel.emails?.length} mail panoya kopyalandı.` });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[94vw] max-w-2xl break-words max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Building2 className="h-5 w-5 text-ocean" />
            {vessel.name || "Gemi"} — Firma bilgileri
          </DialogTitle>
          <DialogDescription>
            IMO: <span className="font-mono">{vessel.imo || "—"}</span> · MMSI: <span className="font-mono">{vessel.mmsi}</span>
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {imoMissing && (
            <div className="bg-muted/40 border border-border rounded-lg px-3 py-2.5 space-y-2">
              <p className="text-xs text-foreground font-medium flex items-center gap-1.5">
                <Hash className="h-3.5 w-3.5" />
                IMO numarası bulunamadı — Gemini ile araştırabilir veya elle girebilirsin
              </p>
              <div className="flex gap-2 items-center">
                <Input
                  placeholder="IMO numarası (7 hane, örn: 9359715)"
                  value={manualImo}
                  onChange={(e) => setManualImo(e.target.value.replace(/\D/g, "").slice(0, 7))}
                  className="h-8 text-sm font-mono"
                  maxLength={7}
                />
                {hasValidManualImo && (
                  <span className="text-xs text-foreground font-medium shrink-0">✓ Geçerli</span>
                )}
              </div>
            </div>
          )}

          <div className="flex items-center justify-between bg-muted/30 rounded-lg px-3 py-2">
            <div className="text-xs text-muted-foreground">
              {vessel.enrichedAt
                ? <>Son güncelleme: {new Date(vessel.enrichedAt).toLocaleString("tr-TR")}</>
                : "Henüz sorgulanmadı"}
            </div>
            <Button size="sm" onClick={() => handleEnrich()} disabled={loading || !canEnrich}>
              {loading ? (
                <><Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" /> Sorgulanıyor…</>
              ) : hasData ? (
                <><RefreshCw className="h-3.5 w-3.5 mr-1.5" /> Yenile</>
              ) : (
                <><RefreshCw className="h-3.5 w-3.5 mr-1.5" /> Bilgileri çek</>
              )}
            </Button>
          </div>

          {vessel.enrichmentError && (
            <div className="flex items-start gap-2 text-xs bg-destructive/10 text-destructive rounded p-2">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{vessel.enrichmentError}</span>
            </div>
          )}

          <div>
            <h3 className="text-sm font-semibold mb-2 flex items-center gap-1.5">
              <Building2 className="h-4 w-4" /> Şirketler
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-sm">
              <InfoBox label="Kayıtlı armatör" value={vessel.owner} sub={vessel.ownerCountry} />
              <InfoBox label="İşletmeci" value={vessel.manager} />
              <InfoBox label="DOC şirketi" value={vessel.docCompany} />
            </div>
          </div>

          <Separator />

          <div>
            <h3 className="text-sm font-semibold mb-2 flex items-center gap-1.5">
              <Globe className="h-4 w-4" /> İletişim Bilgileri
            </h3>
            <div className="space-y-1.5 text-sm">
              <div className="flex items-center gap-2">
                <Globe className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                {vessel.companyWebsite ? (
                  <a
                    href={/^https?:\/\//i.test(vessel.companyWebsite) ? vessel.companyWebsite : `https://${vessel.companyWebsite}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 text-ocean hover:underline"
                  >
                    {vessel.companyWebsite.replace(/^https?:\/\//i, "")} <ExternalLink className="h-3 w-3" />
                  </a>
                ) : (
                  <span className="text-xs text-muted-foreground">Web sitesi —</span>
                )}
              </div>
              {vessel.companyPhone && (
                <div className="flex items-center gap-2 flex-wrap">
                  <Phone className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                  <a href={`tel:${vessel.companyPhone.replace(/[^\d+]/g, "")}`} className="font-mono text-ocean hover:underline">
                    {vessel.companyPhone}
                  </a>
                  {phoneWaHref && (
                    <a
                      href={phoneWaHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-600/20 text-emerald-400 border border-emerald-500/40 hover:bg-emerald-600/30 text-[11px] font-medium"
                    >
                      <MessageCircle className="h-3 w-3" /> WhatsApp dene
                    </a>
                  )}
                </div>
              )}
              {verifiedWaHref && formattedWa && (
                <div className="flex items-center gap-2">
                  <MessageCircle className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                  <a
                    href={verifiedWaHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold transition-colors"
                  >
                    <MessageCircle className="h-3.5 w-3.5" />
                    <span className="font-mono">{formattedWa}</span>
                    <span>· WhatsApp Aç</span>
                  </a>
                </div>
              )}
              {vessel.companyAddress && (
                <div className="flex items-start gap-2">
                  <MapPin className="h-3.5 w-3.5 text-muted-foreground shrink-0 mt-0.5" />
                  <span className="text-xs text-foreground">{vessel.companyAddress}</span>
                </div>
              )}
            </div>
          </div>

          <Separator />

          <div>
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-sm font-semibold flex items-center gap-1.5">
                <Mail className="h-4 w-4" /> Mail Adresleri
                {vessel.emails && vessel.emails.length > 0 && (
                  <Badge variant="secondary" className="text-[10px]">{vessel.emails.length}</Badge>
                )}
              </h3>
              {(vessel.owner || vessel.manager || vessel.docCompany) && (
                <Button size="sm" variant="outline" onClick={() => handleEnrich(true)} disabled={loading || !hasValidMmsi}>
                  E-posta ara
                </Button>
              )}
              {vessel.emails && vessel.emails.length > 0 && (
                <Button size="sm" variant="outline" onClick={copyAllEmails} className="h-7 text-xs">
                  <Copy className="h-3 w-3 mr-1" /> Hepsini kopyala
                </Button>
              )}
            </div>
            {vessel.emails && vessel.emails.length > 0 ? (
              <div className="border border-border rounded-lg divide-y divide-border">
                {vessel.emails.map((e: VesselEmail) => (
                  <div key={e.value} className="flex items-center justify-between gap-3 px-3 py-2 hover:bg-muted/30">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <a href={`mailto:${e.value}`} className="text-sm font-mono text-ocean hover:underline truncate">
                          {e.value}
                        </a>
                        {e.type && <Badge variant="outline" className="text-[10px]">{e.type}</Badge>}
                        {e.verified_mx && (
                          <Badge variant="secondary" className="text-[10px]">
                            MX ✓
                          </Badge>
                        )}
                        {typeof e.confidence === "number" && (
                          <Badge variant={e.confidence >= 80 ? "default" : "secondary"} className="text-[10px]">
                            %{e.confidence}
                          </Badge>
                        )}
                      </div>
                      {e.source?.startsWith("https://") && (
                        <a className="text-xs text-muted-foreground hover:underline" href={e.source} target="_blank" rel="noreferrer">
                          {e.company ? `${e.company} · Kaynak` : "Kaynak"}
                        </a>
                      )}
                      {(e.first_name || e.last_name || e.position) && (
                        <p className="text-[11px] text-muted-foreground mt-0.5 truncate">
                          {[e.first_name, e.last_name].filter(Boolean).join(" ")}
                          {e.position ? ` · ${e.position}` : ""}
                        </p>
                      )}
                    </div>
                    <button
                      onClick={() => copyEmail(e.value)}
                      className="text-muted-foreground hover:text-foreground p-1 rounded shrink-0"
                      title="Kopyala"
                    >
                      {copied === e.value ? <Check className="h-3.5 w-3.5 text-foreground" /> : <Copy className="h-3.5 w-3.5" />}
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">
                Kayıtlı e-posta adresi yok.
              </p>
            )}
            <p className="text-[10px] text-muted-foreground mt-2">
              ⚠️ B2B mail iletişiminde KVKK/GDPR'a dikkat — soğuk mail riskli olabilir.
            </p>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};

const InfoBox = forwardRef<HTMLDivElement, { label: string; value?: string | null; sub?: string | null }>(
  ({ label, value, sub }, ref) => (
    <div ref={ref} className="border border-border rounded-lg p-2.5 bg-card">
      <p className="text-[10px] uppercase tracking-wider text-muted-foreground mb-1">{label}</p>
      <p className="text-sm font-medium leading-tight">{value || "—"}</p>
      {sub && <p className="text-[10px] text-muted-foreground mt-1">{sub}</p>}
    </div>
  ),
);

InfoBox.displayName = "InfoBox";

export default CompanyEnrichmentDialog;
