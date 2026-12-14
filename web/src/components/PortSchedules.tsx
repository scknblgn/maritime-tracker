import { useState } from "react";
import { useQuery } from "@tanstack/react-query";

type Program = {
  port: string;
  url: string;
  kind: string;
  updated: number;
  status: "loading" | "ok" | "error";
  calls: { name: string; time: string; berth: string; imo: string }[];
};

const clock = new Intl.DateTimeFormat("tr-TR", {
  timeZone: "Europe/Istanbul", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit",
});

export default function PortSchedules() {
  const [port, setPort] = useState("");
  const [query, setQuery] = useState("");
  const { data = [], isError, isLoading, refetch } = useQuery<Program[]>({
    queryKey: ["port-schedules"],
    queryFn: async () => {
      const r = await fetch("/functions/v1/port-schedules");
      if (!r.ok) throw Error();
      return r.json();
    },
    refetchInterval: 30000,
  });

  const q = query.trim().toUpperCase();
  const calls = data.filter(p => !port || port === p.port)
    .flatMap(p => p.calls.map(c => ({ ...c, port: p.port, kind: p.kind })))
    .filter(c => c.name.toUpperCase().includes(q) || c.imo.includes(q))
    .sort((a, b) => a.time.localeCompare(b.time));
  const pending = isLoading || data.some(p => p.status === "loading");
  const failed = data.filter(p => p.status === "error");

  return (
    <section className="fleet schedules">
      <div className="tools">
        <h2>Beklenen seferler <span>{calls.length}</span></h2>
        <div className="controls">
          <select aria-label="Terminal" value={port} onChange={e => setPort(e.target.value)}>
            <option value="">Tüm terminaller</option>
            {data.map(p => <option key={p.port} value={p.port}>{p.port} ({p.status === "ok" || p.calls.length ? p.calls.length : "—"})</option>)}
          </select>
          <input type="search" aria-label="Gemi adı veya IMO" placeholder="Gemi adı veya IMO" value={query}
            onChange={e => setQuery(e.target.value)} />
        </div>
      </div>
      <div className="schedule-info">
        <p>Bugünden itibaren tahmini saatler · Türkiye saati · 30 dakikada bir kontrol edilir.</p>
        <p>Bu seferler AIS sayısına ve e-posta listesine eklenmez.</p>
        {isError && <p role="alert">Programlara bağlanılamadı. <button onClick={() => refetch()}>Tekrar dene</button></p>}
        {pending && <p role="status">Terminal programları alınıyor…</p>}
        {failed.length > 0 && <p role="alert">Güncellenemedi — {failed.map(p => p.port).join(", ")}. Varsa son 24 saatte alınan liste gösterilir.</p>}
        <details>
          <summary>Kaynaklar ve son kontrol saatleri</summary>
          {data.map(p => <p key={p.port}><a href={p.url} target="_blank" rel="noreferrer">{p.port} ↗</a>
            {" · "}{p.updated ? clock.format(p.updated) : "Henüz veri yok"}</p>)}
          <p><a href="https://eport.kumport.com.tr/login" target="_blank" rel="noreferrer">Kumport ↗</a> · Giriş gerekli</p>
          <p>Zeytinburnu, Dilovası, Yalova, Altınova ve Tuzla için AIS kayıtlarına bakın.</p>
        </details>
      </div>
      {!pending && !isError && !calls.length && <p className="schedule-info">Gösterilecek sefer yok.</p>}
      <ul>
        {calls.map(c => <li key={c.port + c.name + c.time}>
          <div><strong>{c.name}</strong><small>{c.imo && "IMO " + c.imo}</small></div>
          <div>{c.port}<small>{c.berth && (c.port === "Marport" ? "Terminal " : "") + c.berth}</small></div>
          <div>{clock.format(new Date(c.time + ":00+03:00"))}<small>{c.kind}</small></div>
        </li>)}
      </ul>
    </section>
  );
}
