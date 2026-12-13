import { Ship, Clock, Search, X, ArrowUpDown, ArrowUp, ArrowDown, Filter, Anchor, ExternalLink, Building2 } from "lucide-react";
import { getFlagFromMMSI } from "@/lib/midFlags";
import CompanyEnrichmentDialog from "@/components/CompanyEnrichmentDialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { useState, useMemo } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import type { TrackedVessel } from "@/hooks/useVessels";
import { isCommercialVessel } from "@/lib/shipTypes";
import { isTurkishDestination } from "@/lib/turkishPorts";

interface VesselTableProps {
  vessels: TrackedVessel[];
  onRefresh?: () => void;
}

type SortKey = "name" | "imo" | "mmsi" | "shipType" | "destination" | "eta" | "lastUpdate";
type SortDir = "asc" | "desc";

const PAGE_SIZE = 50;

const TYPE_FILTERS: { id: string; label: string; check: (type: number) => boolean }[] = [
  { id: "tanker", label: "Tanker", check: (t) => t >= 80 && t < 90 },
  { id: "kargo", label: "Kargo / Konteyner / Dökme Yük", check: (t) => t >= 70 && t < 80 },
  { id: "diger_ticari", label: "Diğer Ticari", check: (t) => t >= 90 && t < 100 },
  { id: "bilinmiyor", label: "Bilinmiyor", check: (t) => t === 0 || t == null },
];

const VesselTable = ({ vessels, onRefresh }: VesselTableProps) => {
  const [page, setPage] = useState(0);
  const [search, setSearch] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("lastUpdate");
  const [sortDir, setSortDir] = useState<SortDir>("desc");
  const [onlyTurkey, setOnlyTurkey] = useState(false);
  const [activeTypes, setActiveTypes] = useState<Set<string>>(
    new Set(["tanker", "kargo", "diger_ticari", "bilinmiyor"])
  );
  const [enrichVessel, setEnrichVessel] = useState<TrackedVessel | null>(null);

  const handleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir(d => d === "asc" ? "desc" : "asc");
    } else {
      setSortKey(key);
      setSortDir("asc");
    }
    setPage(0);
  };

  const toggleType = (id: string) => {
    setActiveTypes(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    setPage(0);
  };

  const selectAllTypes = () => {
    setActiveTypes(new Set(TYPE_FILTERS.map(f => f.id)));
    setPage(0);
  };

  const clearAllTypes = () => {
    setActiveTypes(new Set());
    setPage(0);
  };

  const SortIcon = ({ col }: { col: SortKey }) => {
    if (sortKey !== col) return <ArrowUpDown className="h-3 w-3 ml-1 opacity-40" />;
    return sortDir === "asc"
      ? <ArrowUp className="h-3 w-3 ml-1 text-ocean" />
      : <ArrowDown className="h-3 w-3 ml-1 text-ocean" />;
  };

  // Step 1: Exclude non-commercial vessels
  const commercialVessels = useMemo(
    () => (vessels || []).filter(v => isCommercialVessel(v.type)),
    [vessels]
  );

  // Step 2: Apply Turkey destination filter
  const destFiltered = useMemo(() => {
    if (!onlyTurkey) return commercialVessels;
    return commercialVessels.filter(v => isTurkishDestination(v.destination));
  }, [commercialVessels, onlyTurkey]);

  // Step 3: Apply type filter
  const typeFiltered = useMemo(() => {
    if (activeTypes.size === TYPE_FILTERS.length) return destFiltered;
    return destFiltered.filter(v => {
      const code = v.type || 0;
      return TYPE_FILTERS.some(f => activeTypes.has(f.id) && f.check(code));
    });
  }, [destFiltered, activeTypes]);

  // Step 4: Apply text search
  const filtered = useMemo(() => {
    if (!search.trim()) return typeFiltered;
    const q = search.toLowerCase().trim();
    return typeFiltered.filter(v =>
      v.name?.toLowerCase().includes(q) ||
      v.mmsi?.toLowerCase().includes(q) ||
      v.imo?.toLowerCase().includes(q) ||
      v.callSign?.toLowerCase().includes(q) ||
      v.destination?.toLowerCase().includes(q) ||
      v.shipType?.toLowerCase().includes(q)
    );
  }, [typeFiltered, search]);

  const sorted = useMemo(() => {
    return [...filtered].sort((a, b) => {
      const valA = a[sortKey] ?? "";
      const valB = b[sortKey] ?? "";
      if (sortKey === "lastUpdate") {
        const diff = new Date(valA).getTime() - new Date(valB).getTime();
        return sortDir === "asc" ? diff : -diff;
      }
      const cmp = String(valA).localeCompare(String(valB), "tr", { numeric: true });
      return sortDir === "asc" ? cmp : -cmp;
    });
  }, [filtered, sortKey, sortDir]);

  const totalPages = Math.ceil(sorted.length / PAGE_SIZE);
  const paged = sorted.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);

  const handleSearch = (value: string) => {
    setSearch(value);
    setPage(0);
  };

  const sortableHead = (label: string, key: SortKey) => (
    <TableHead
      className="font-semibold text-xs uppercase tracking-wider cursor-pointer select-none hover:text-foreground transition-colors"
      onClick={() => handleSort(key)}
    >
      <span className="inline-flex items-center">
        {label}
        <SortIcon col={key} />
      </span>
    </TableHead>
  );

  const activeFilterCount = activeTypes.size < TYPE_FILTERS.length
    ? TYPE_FILTERS.length - activeTypes.size
    : 0;

  const turkeyCount = useMemo(
    () => commercialVessels.filter(v => isTurkishDestination(v.destination)).length,
    [commercialVessels]
  );

  return (
    <div className="bg-card border border-border rounded-xl overflow-hidden shadow-sm flex flex-col">
      <div className="px-5 py-4 border-b border-border flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Ship className="h-5 w-5 text-ocean" />
            <h2 className="font-semibold text-base">
              {onlyTurkey ? "Türkiye Varışlı Gemiler" : "Tüm Ticari Gemiler"}
            </h2>
            <Badge variant="secondary" className="text-xs font-mono">
              {filtered.length}
            </Badge>
          </div>
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Clock className="h-3.5 w-3.5" />
            <span>Canlı veri</span>
          </div>
        </div>

        <div className="flex gap-2 items-center">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              placeholder="IMO, MMSI, gemi adı, varış veya tip ile filtrele..."
              value={search}
              onChange={(e) => handleSearch(e.target.value)}
              className="pl-9 pr-9 text-sm"
            />
            {search && (
              <button
                onClick={() => handleSearch("")}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          {/* Turkey destination toggle */}
          <Button
            variant={onlyTurkey ? "default" : "outline"}
            size="sm"
            className="gap-1.5 shrink-0"
            onClick={() => { setOnlyTurkey(v => !v); setPage(0); }}
          >
            <Anchor className="h-4 w-4" />
            🇹🇷 Türkiye
            <Badge variant={onlyTurkey ? "secondary" : "outline"} className="text-[10px] px-1.5 py-0 min-w-0">
              {turkeyCount}
            </Badge>
          </Button>

          {/* Type filter */}
          <Popover>
            <PopoverTrigger asChild>
              <Button variant="outline" size="sm" className="gap-1.5 shrink-0">
                <Filter className="h-4 w-4" />
                Tip
                {activeFilterCount > 0 && (
                  <Badge variant="default" className="text-[10px] px-1.5 py-0 min-w-0">
                    {activeFilterCount}
                  </Badge>
                )}
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-64 p-3" align="end">
              <div className="flex items-center justify-between mb-3">
                <span className="text-sm font-semibold">Gemi Tipi</span>
                <div className="flex gap-2">
                  <button onClick={selectAllTypes} className="text-xs text-ocean hover:underline">Tümü</button>
                  <button onClick={clearAllTypes} className="text-xs text-muted-foreground hover:underline">Temizle</button>
                </div>
              </div>
              <div className="flex flex-col gap-2">
                {TYPE_FILTERS.map(f => (
                  <label key={f.id} className="flex items-center gap-2 cursor-pointer text-sm hover:bg-muted/50 rounded px-2 py-1.5 -mx-1">
                    <Checkbox
                      checked={activeTypes.has(f.id)}
                      onCheckedChange={() => toggleType(f.id)}
                    />
                    <span>{f.label}</span>
                    <span className="ml-auto text-xs text-muted-foreground font-mono">
                      {destFiltered.filter(v => f.check(v.type || 0)).length}
                    </span>
                  </label>
                ))}
              </div>
            </PopoverContent>
          </Popover>
        </div>
      </div>

      <div className="w-full overflow-x-hidden">
        <Table className="w-full table-fixed text-sm">
          <colgroup>
            <col className="w-10" />
            <col />
            <col className="w-[96px]" />
            <col className="w-[104px]" />
            <col className="w-[120px]" />
            <col className="w-[180px]" />
            <col className="w-[88px]" />
            <col className="w-[96px]" />
            <col className="w-[160px]" />
          </colgroup>
          <TableHeader>
            <TableRow className="bg-muted/40 hover:bg-muted/40">
              <TableHead className="font-semibold text-xs uppercase tracking-wider px-2">Bayrak</TableHead>
              {sortableHead("Gemi Adı", "name")}
              {sortableHead("IMO", "imo")}
              {sortableHead("MMSI", "mmsi")}
              {sortableHead("Tip", "shipType")}
              {sortableHead("Varış", "destination")}
              {sortableHead("ETA", "eta")}
              {sortableHead("Güncelleme", "lastUpdate")}
              <TableHead className="font-semibold text-xs uppercase tracking-wider text-right px-2">Linkler</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {paged.map((vessel) => {
              const isTR = isTurkishDestination(vessel.destination);
              const flag = getFlagFromMMSI(vessel.mmsi);
              const hasImo = vessel.imo && vessel.imo !== "0";
              const mtUrl = hasImo
                ? `https://www.marinetraffic.com/en/ais/details/ships/imo:${vessel.imo}`
                : `https://www.marinetraffic.com/en/ais/details/ships/mmsi:${vessel.mmsi}`;
              const equasisUrl = hasImo
                ? `https://www.equasis.org/EquasisWeb/restricted/ShipInfo?fs=Search&P_IMO=${vessel.imo}`
                : null;
              return (
                <TableRow key={vessel.mmsi} className="group cursor-pointer hover:bg-ocean-light/30 transition-colors">
                  <TableCell className="text-lg leading-none px-2" title={flag?.name || "Bilinmiyor"}>
                    {flag?.emoji || "🏳️"}
                  </TableCell>
                  <TableCell className="font-semibold truncate" title={vessel.name || ""}>
                    {vessel.name || "—"}
                  </TableCell>
                  <TableCell className="font-mono text-xs text-muted-foreground whitespace-nowrap">
                    {hasImo ? vessel.imo : "—"}
                  </TableCell>
                  <TableCell className="font-mono text-xs text-muted-foreground whitespace-nowrap">{vessel.mmsi}</TableCell>
                  <TableCell className="truncate">
                    <Badge variant="outline" className="text-[10px] truncate max-w-full" title={vessel.shipType}>
                      {vessel.shipType}
                    </Badge>
                  </TableCell>
                  <TableCell className="font-mono text-xs truncate" title={vessel.destination || ""}>
                    <span className="inline-flex items-center gap-1 max-w-full">
                      {isTR && <span title="Türkiye varışlı">🇹🇷</span>}
                      <span className="truncate">{vessel.destination || "—"}</span>
                    </span>
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground truncate">{vessel.eta || "—"}</TableCell>
                  <TableCell className="text-xs text-muted-foreground truncate">
                    {vessel.lastUpdate ? new Date(vessel.lastUpdate).toLocaleTimeString("tr-TR") : "—"}
                  </TableCell>
                  <TableCell className="text-right px-2">
                    <div className="inline-flex items-center gap-1 justify-end">
                      <a
                        href={mtUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={(e) => e.stopPropagation()}
                        title="MarineTraffic'te aç"
                        className="inline-flex items-center gap-0.5 text-[10px] px-1.5 py-0.5 rounded bg-ocean/10 text-ocean hover:bg-ocean/20 transition-colors font-medium"
                      >
                        MT <ExternalLink className="h-2.5 w-2.5" />
                      </a>
                      {equasisUrl && (
                        <a
                          href={equasisUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          title="Equasis'te aç"
                          className="inline-flex items-center gap-0.5 text-[10px] px-1.5 py-0.5 rounded bg-muted text-foreground/80 hover:bg-muted/70 transition-colors font-medium"
                        >
                          EQ <ExternalLink className="h-2.5 w-2.5" />
                        </a>
                      )}
                      <button
                        onClick={(e) => { e.stopPropagation(); setEnrichVessel(vessel); }}
                        title={vessel.enrichedAt ? `Firma+Mail (son: ${new Date(vessel.enrichedAt).toLocaleDateString("tr-TR")})` : "Firma & mail bilgilerini çek"}
                        className={`inline-flex items-center gap-0.5 text-[10px] px-1.5 py-0.5 rounded transition-colors font-medium ${
                          vessel.owner || (vessel.emails?.length ?? 0) > 0
                            ? "bg-green-500/15 text-green-700 hover:bg-green-500/25"
                            : "bg-muted text-foreground/80 hover:bg-muted/70"
                        }`}
                      >
                        <Building2 className="h-2.5 w-2.5" />
                        {vessel.emails?.length ? `${vessel.emails.length}` : "Firma"}
                      </button>
                    </div>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>

      {totalPages > 1 && (
        <div className="px-5 py-3 border-t border-border flex items-center justify-between">
          <span className="text-xs text-muted-foreground">
            {page * PAGE_SIZE + 1}-{Math.min((page + 1) * PAGE_SIZE, sorted.length)} / {sorted.length} gemi
          </span>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" disabled={page === 0} onClick={() => setPage(p => p - 1)}>
              Önceki
            </Button>
            <Button variant="outline" size="sm" disabled={page >= totalPages - 1} onClick={() => setPage(p => p + 1)}>
              Sonraki
            </Button>
          </div>
        </div>
      )}

      {filtered.length === 0 && commercialVessels.length > 0 && (
        <div className="flex flex-col items-center justify-center py-12 text-muted-foreground">
          <Search className="h-8 w-8 mb-3 opacity-40" />
          <p className="text-sm font-medium">
            {search ? `"${search}" ile eşleşen gemi bulunamadı` : "Seçili filtrelere uygun gemi bulunamadı"}
          </p>
          <div className="flex gap-3 mt-2">
            {search && (
              <button onClick={() => handleSearch("")} className="text-xs text-ocean hover:underline">
                Aramayı temizle
              </button>
            )}
            {onlyTurkey && (
              <button onClick={() => { setOnlyTurkey(false); setPage(0); }} className="text-xs text-ocean hover:underline">
                Tüm gemileri göster
              </button>
            )}
            <button onClick={selectAllTypes} className="text-xs text-ocean hover:underline">
              Tüm tipleri göster
            </button>
          </div>
        </div>
      )}

      {vessels.length === 0 && (
        <div className="flex flex-col items-center justify-center py-16 text-muted-foreground">
          <Ship className="h-10 w-10 mb-3 opacity-40" />
          <p className="text-sm font-medium">Henüz gemi verisi yok</p>
          <p className="text-xs mt-1">Sunucu ilk taramayı yaptığında gemiler burada görünecek</p>
        </div>
      )}

      <CompanyEnrichmentDialog
        vessel={enrichVessel}
        open={!!enrichVessel}
        onOpenChange={(o) => !o && setEnrichVessel(null)}
        onUpdated={() => { onRefresh?.(); }}
      />
    </div>
  );
};

export default VesselTable;
