import { Ship, Search, X, ArrowUpDown, ArrowUp, ArrowDown, Filter, Anchor, ExternalLink, Building2, CalendarClock } from "lucide-react";
import { getFlagFromMMSI } from "@/lib/midFlags";
import type { EtaCategory } from "@/lib/eta";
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
import { coastalPorts, holidayPorts, isYardDestination, portRegion, turkishPort } from "@/lib/turkishPorts";

interface VesselTableProps {
  vessels: TrackedVessel[];
  onRefresh?: () => void;
}

type SortKey = "name" | "imo" | "mmsi" | "shipType" | "destination" | "eta" | "lastUpdate";
type SortDir = "asc" | "desc";
type EtaFilter = "all" | EtaCategory;

const ETA_RANK: Record<EtaCategory, number> = {
  current: 0,
  missing: 1,
  stale: 2,
};

const PAGE_SIZE = 50;

const TYPE_FILTERS: { id: string; label: string; check: (type: number) => boolean }[] = [
  { id: "tanker", label: "Tanker", check: (t) => t >= 80 && t < 90 },
  { id: "kargo", label: "Kargo / Konteyner / Dökme Yük", check: (t) => t >= 70 && t < 80 },
  { id: "diger_ticari", label: "Diğer Ticari", check: (t) => t >= 90 && t < 100 },
  { id: "yolcu", label: "Yolcu", check: t => t >= 60 && t < 70 },
  { id: "diger", label: "Diğer türler", check: t => (t>0 && t<60)|| t>=100 },
  { id: "bilinmiyor", label: "Bilinmiyor", check: (t) => t === 0 || t == null },
];

const VesselTable = ({ vessels, onRefresh }: VesselTableProps) => {
  const [page, setPage] = useState(0);
  const [search, setSearch] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("lastUpdate");
  const [sortDir, setSortDir] = useState<SortDir>("desc");
  const [region, setRegion] = useState("");
  const [yardsOnly, setYardsOnly] = useState(false);
  const [port, setPort] = useState("");
  const [etaFilter, setEtaFilter] = useState<EtaFilter>("all");
  const [activeTypes, setActiveTypes] = useState<Set<string>>(
    new Set(TYPE_FILTERS.map(f=>f.id))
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

  const destinations = useMemo(() => vessels.map(vessel => {
    const target = turkishPort(vessel.destination) ?? "";
    return { vessel, target, coast: portRegion(target), yard: isYardDestination(vessel.destination, target) };
  }), [vessels]);

  const regions = useMemo(() => {
    const counts = new Map(Object.keys(coastalPorts).map(key => [key, 0]));
    for (const { coast } of destinations) counts.set(coast, (counts.get(coast) ?? 0) + 1);
    return [...counts];
  }, [destinations]);
  const local = useMemo(() => destinations.filter(d => !region || region === d.coast), [destinations, region]);
  const scoped = useMemo(() => local.filter(d => !yardsOnly || d.yard), [local, yardsOnly]);
  const ports = useMemo(() => {
    const counts = new Map<string, number>();
    const listed = region ? coastalPorts[region] ?? [] : Object.values(coastalPorts).flat();
    if (!yardsOnly) for (const name of listed) if (!holidayPorts.has(name)) counts.set(name, 0);
    for (const { target } of scoped) counts.set(target, (counts.get(target) ?? 0) + 1);
    return [...counts.entries()].sort(([a, n], [b, m]) => Number(!n) - Number(!m) || a.localeCompare(b, "tr"));
  }, [scoped, region]);
  const destFiltered = useMemo(() => scoped.filter(d => !port || d.target === port).map(d => d.vessel), [port, scoped]);
  const resetPort = () => { setPort(""); setPage(0); };

  // Step 3: Apply type filter
  const typeFiltered = useMemo(() => {
    if (activeTypes.size === TYPE_FILTERS.length) return destFiltered;
    return destFiltered.filter(v => {
      const code = v.type || 0;
      return TYPE_FILTERS.some(f => activeTypes.has(f.id) && f.check(code));
    });
  }, [destFiltered, activeTypes]);

  const etaCounts = useMemo(() => {
    const counts = { all: typeFiltered.length, current: 0, stale: 0, missing: 0 };
    for (const v of typeFiltered) {
      counts[v.etaCategory]++;
    }
    return counts;
  }, [typeFiltered]);

  const etaFiltered = useMemo(() => {
    if (etaFilter === "all") return typeFiltered;
    return typeFiltered.filter(v => v.etaCategory === etaFilter);
  }, [typeFiltered, etaFilter]);

  // Step 4: Apply text search
  const filtered = useMemo(() => {
    if (!search.trim()) return etaFiltered;
    const q = search.toLowerCase().trim();
    return etaFiltered.filter(v =>
      v.name?.toLowerCase().includes(q) ||
      v.mmsi?.toLowerCase().includes(q) ||
      v.imo?.toLowerCase().includes(q) ||
      v.callSign?.toLowerCase().includes(q) ||
      v.destination?.toLowerCase().includes(q) || turkishPort(v.destination)?.toLowerCase().includes(q) ||
      [v.shipType,v.owner,v.manager,v.docCompany].some(value=>value?.toLowerCase().includes(q))
    );
  }, [etaFiltered, search]);

  const sorted = useMemo(() => {
    return [...filtered].sort((a, b) => {
      if (sortKey === "lastUpdate") {
        // Eski ETA'lı (30+ gün) gemileri kapatma, listenin sonuna al
        const staleCmp = (a.etaCategory === "stale" ? 1 : 0) - (b.etaCategory === "stale" ? 1 : 0);
        if (staleCmp !== 0) return staleCmp;
        const diff = new Date(a.lastUpdate ?? "").getTime() - new Date(b.lastUpdate ?? "").getTime();
        return sortDir === "asc" ? diff : -diff;
      }
      if (sortKey === "eta") {
        const rankCmp = ETA_RANK[a.etaCategory] - ETA_RANK[b.etaCategory];
        if (rankCmp !== 0) return rankCmp;
        const tA = a.etaTimestamp ?? 0;
        const tB = b.etaTimestamp ?? 0;
        if (tA !== tB) return sortDir === "asc" ? tA - tB : tB - tA;
        return new Date(b.lastUpdate ?? "").getTime() - new Date(a.lastUpdate ?? "").getTime();
      }
      const valA = a[sortKey] ?? "";
      const valB = b[sortKey] ?? "";
      const cmp = String(valA).localeCompare(String(valB), "tr", { numeric: true });
      return sortDir === "asc" ? cmp : -cmp;
    });
  }, [filtered, sortKey, sortDir]);

  const totalPages = Math.ceil(sorted.length / PAGE_SIZE);
  const current = Math.min(page, Math.max(0,totalPages-1));
  const paged = sorted.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE);

  const handleSearch = (value: string) => {
    setSearch(value);
    setPage(0);
  };

  const sortableHead = (label: string, key: SortKey) => (
    <TableHead
      className="font-semibold text-xs uppercase tracking-wider cursor-pointer select-none hover:text-foreground transition-colors"
      aria-sort={sortKey===key?(sortDir==="asc"?"ascending":"descending"):"none"}
    >
      <button onClick={()=>handleSort(key)} className="inline-flex items-center">
        {label}
        <SortIcon col={key} />
      </button>
    </TableHead>
  );

  const activeFilterCount = activeTypes.size < TYPE_FILTERS.length
    ? TYPE_FILTERS.length - activeTypes.size
    : 0;

  return (
    <div className="fleet">
      <div className="tools">
        <h2>Türkiye varışlı <span>{filtered.length}</span></h2>
        <div className="controls">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              aria-label="Gemi ara" placeholder="Gemi, IMO, MMSI veya firma ara"
              value={search}
              onChange={(e) => handleSearch(e.target.value)}
              className="pl-9 pr-9 text-sm"
            />
            {search && (
              <button
                aria-label="Aramayı temizle" onClick={() => handleSearch("")}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          <label className="port-filter">
            <Anchor size={15}/>
            <select aria-label="Varış limanı" value={port} onChange={event=>{setPort(event.target.value);setPage(0)}}>
              <option value="">Tüm limanlar</option>
              {port && !ports.some(([p])=>p===port) && <option value={port}>{port} (0)</option>}
              {ports.map(([p,n])=><option value={p} key={p}>{p} ({n})</option>)}
            </select>
          </label>

          <label className="port-filter">
            <CalendarClock size={15}/>
            <select
              aria-label="ETA durumu"
              value={etaFilter}
              onChange={(event) => {
                setEtaFilter(event.target.value as EtaFilter);
                setPage(0);
              }}
            >
              <option value="all">Tüm ETA&apos;lar ({etaCounts.all})</option>
              <option value="current">Güncel ETA ({etaCounts.current})</option>
              <option value="stale">Eski ETA 30+ gün ({etaCounts.stale})</option>
              <option value="missing">ETA yok ({etaCounts.missing})</option>
            </select>
          </label>

          {/* Type filter */}
          <Popover>
            <PopoverTrigger asChild>
              <Button variant="outline" size="sm" className="gap-1.5 shrink-0">
                <Filter className="h-4 w-4" />
                Gemi tipi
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

      <div className="coast-filter" role="group" aria-label="Varış bölgesi">
        {([["", destinations.length], ...regions] as [string, number][]).map(([key, count]) => (
          <button key={key} aria-pressed={region === key} onClick={() => { setRegion(key); resetPort(); }}>
            {key || "Tümü"} <span>{count}</span>
          </button>
        ))}
        <button aria-pressed={yardsOnly} title="AIS varışında tersane adı veya tersane ifadesi olanlar"
          onClick={() => { setYardsOnly(!yardsOnly); resetPort(); }}>
          <Anchor size={14} /> Yalnız tersaneler <span>{local.filter(d => d.yard).length}</span>
        </button>
      </div>
      <div className="mobile-sort">Sırala
        <select aria-label="Sıralama" value={sortKey} onChange={e=>handleSort(e.target.value as SortKey)}>
          {Object.entries({lastUpdate:"Son sinyal",name:"Gemi adı",imo:"IMO",mmsi:"MMSI",shipType:"Tip",destination:"Varış",eta:"ETA"}).map(([k,n])=><option value={k} key={k}>{n}</option>)}
        </select>
        <button aria-label="Sıralamayı ters çevir" onClick={()=>handleSort(sortKey)}><SortIcon col={sortKey}/></button>
      </div>
      <div>
        <Table className="ships">
          <TableHeader>
            <TableRow className="bg-muted/40 hover:bg-muted/40">
              <TableHead className="font-semibold text-xs uppercase tracking-wider px-2"><span className="sr-only">Bayrak</span></TableHead>
              {sortableHead("Gemi Adı", "name")}
              {sortableHead("IMO", "imo")}
              {sortableHead("MMSI", "mmsi")}
              {sortableHead("Tip", "shipType")}
              {sortableHead("Varış", "destination")}
              {sortableHead("ETA", "eta")}
              {sortableHead("Son sinyal", "lastUpdate")}
              <TableHead className="font-semibold text-xs uppercase tracking-wider text-right px-2">Detay</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {paged.map((vessel) => {
              const target = turkishPort(vessel.destination);
              const flag = getFlagFromMMSI(vessel.mmsi);
              const hasImo = vessel.imo && vessel.imo !== "0";
              const mtUrl = hasImo
                ? `https://www.marinetraffic.com/en/ais/details/ships/imo:${vessel.imo}`
                : `https://www.marinetraffic.com/en/ais/details/ships/mmsi:${vessel.mmsi}`;
              const equasisUrl = hasImo
                ? `https://www.equasis.org/EquasisWeb/restricted/ShipInfo?fs=Search&P_IMO=${vessel.imo}`
                : null;
              return (
                <TableRow
                  key={vessel.mmsi}
                  onClick={()=>setEnrichVessel(vessel)}
                  className={`group cursor-pointer hover:bg-ocean-light/30 transition-colors ${vessel.etaCategory === "stale" ? "opacity-80" : ""}`}
                >
                  <TableCell className="text-lg leading-none px-2" title={flag?.name || "Bilinmiyor"}>
                    {flag?.emoji || "🏳️"}
                  </TableCell>
                  <TableCell className="font-semibold truncate" title={vessel.name || ""}>
                    <button className="truncate max-w-full" onClick={()=>setEnrichVessel(vessel)}>{vessel.name || vessel.mmsi}</button>
                  </TableCell>
                  <TableCell className="font-mono text-xs text-muted-foreground whitespace-nowrap">
                    {hasImo ? vessel.imo : "—"}
                  </TableCell>
                  <TableCell className="font-mono text-xs text-muted-foreground whitespace-nowrap">{vessel.mmsi}</TableCell>
                  <TableCell className="truncate">
                    <Badge variant="outline" className="text-[10px] truncate max-w-full" data-type={Math.floor(vessel.type/10)} title={vessel.shipType}>
                      {vessel.shipType}
                    </Badge>
                  </TableCell>
                  <TableCell className="font-mono text-xs truncate" title={vessel.destination || ""}>
                    <span className="inline-flex items-center gap-1 max-w-full">
                      {target && <span title="Türkiye varışlı">🇹🇷</span>}
                      <span className="truncate">{target || vessel.destination || "—"}</span>
                    </span>
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    <div className="flex flex-col gap-0.5 min-w-0">
                      <span className="truncate">{vessel.eta || "—"}</span>
                      {vessel.etaCategory === "stale" && (
                        <Badge
                          variant="outline"
                          title="ETA tarihi 30+ gün öncesine ait (tersanede bekleyen gemi olabilir veya AIS ETA güncellenmemiş)"
                          className="w-fit text-[9px] px-1.5 py-0 h-4 bg-amber-500/15 text-amber-700 border-amber-500/30 dark:text-amber-400"
                        >
                          Eski ETA
                        </Badge>
                      )}
                      {vessel.etaCategory === "current" && (
                        <Badge
                          variant="outline"
                          className="w-fit text-[9px] px-1.5 py-0 h-4 bg-emerald-500/15 text-emerald-700 border-emerald-500/30 dark:text-emerald-400"
                        >
                          Güncel
                        </Badge>
                      )}
                    </div>
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground truncate">
                    {vessel.lastUpdate ? new Date(vessel.lastUpdate).toLocaleString("tr-TR",{day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit"}) : "—"}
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
                        className={vessel.owner||vessel.manager?"known":""}
                        aria-label={vessel.name+" firma bilgileri"}>
                        <Building2 size={14}/> Firma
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
            {current * PAGE_SIZE + 1}-{Math.min((current + 1) * PAGE_SIZE, sorted.length)} / {sorted.length} gemi
          </span>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" disabled={current === 0} onClick={() => setPage(current - 1)}>
              Önceki
            </Button>
            <Button variant="outline" size="sm" disabled={current >= totalPages - 1} onClick={() => setPage(current + 1)}>
              Sonraki
            </Button>
          </div>
        </div>
      )}

      {filtered.length === 0 && vessels.length > 0 && (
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
            {(port || region || yardsOnly || etaFilter !== "all") && (
              <button onClick={() => { setRegion(""); setYardsOnly(false); setEtaFilter("all"); resetPort(); }} className="text-xs text-ocean hover:underline">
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
          <p className="text-sm font-medium">Henüz Türkiye varışlı gemi yok</p>
          <p className="text-xs mt-1">AIS varış bildirimi alındığında liste güncellenir.</p>
        </div>
      )}

      <CompanyEnrichmentDialog
        key={enrichVessel?.mmsi} vessel={vessels.find(v=>v.mmsi===enrichVessel?.mmsi)??enrichVessel}
        open={!!enrichVessel}
        onOpenChange={(o) => !o && setEnrichVessel(null)}
        onUpdated={() => { onRefresh?.(); }}
      />
    </div>
  );
};

export default VesselTable;
