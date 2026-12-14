import { lazy, Suspense, useState } from "react";
import { Pause, Play, Radio, RefreshCw } from "lucide-react";
import Header from "@/components/Header";
import VesselTable from "@/components/VesselTable";
import { useVessels } from "@/hooks/useVessels";
import PortSchedules from "@/components/PortSchedules";

const ShipScene = lazy(() => import("@/components/ShipScene"));

export default function Index() {
  const { vessels: ships, loading, status, startCollection, updated } = useVessels();
  const [paused, setPaused] = useState(() => matchMedia("(prefers-reduced-motion: reduce)").matches);
  const [program, setProgram] = useState(false);
  const stats = [
    ["Türkiye varışlı", ships.length],
    ["Son 24 saat", ships.filter((v) => Date.parse(v.lastUpdate) >= Date.now() - 86400000).length],
    ["Firması bilinen", ships.filter((v) => v.owner || v.manager || v.docCompany).length],
  ];
  return (
    <>
      <Header />
      <main className="wrap dashboard">
        <section className="bridge">
          <Suspense fallback={null}>
            <ShipScene paused={paused} />
          </Suspense>
          <div className="intro">
            <div className="region">
              <Radio size={17} /> Dünya geneli · Türkiye varışlı
            </div>
            <h1>Gemi takibi</h1>
            <dl>
              {stats.map(([label, count]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{updated ? count.toLocaleString("tr-TR") : "—"}</dd>
                </div>
              ))}
            </dl>
          </div>
          <button
            className="motion"
            aria-label={paused ? "Animasyonu oynat" : "Animasyonu duraklat"}
            onClick={() => setPaused(!paused)}
          >
            {paused ? <Play size={14} /> : <Pause size={14} />}
          </button>
        </section>
        <div className="source-switch">
          <button aria-pressed={!program} onClick={() => setProgram(false)}>AIS gemileri</button>
          <button aria-pressed={program} onClick={() => setProgram(true)}>Liman programları</button>
        </div>
        {program ? <PortSchedules /> : <>
          <div className="stream">
            <div role="status" className={status === "error" ? "problem" : ""}>
              <i />
              {status === "error"
                ? "Veri alınamadı"
                : loading || status === "collecting"
                ? "Veriler alınıyor…"
                : "AIS kayıtları"}
              {updated && <span>Son güncelleme {updated.toLocaleTimeString("tr-TR")}</span>}
            </div>
            <button onClick={startCollection} disabled={loading || status === "collecting"}>
              <RefreshCw size={15} className={status === "collecting" ? "animate-spin" : ""} /> Yenile
            </button>
          </div>
          {status === "error" && (
            <p className="notice">
              {updated
                ? "Son alınan kayıtlar gösteriliyor."
                : "Gemi listesi yüklenemedi. Bağlantınızı ve oturumunuzu kontrol edin."}
            </p>
          )}
          {updated && <VesselTable vessels={ships} onRefresh={startCollection} />}
        </>}
      </main>
    </>
  );
}
