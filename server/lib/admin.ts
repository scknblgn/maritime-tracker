// Ayarlar sayfası (/admin): API anahtarlarını girme, otomatik işleri açıp kapatma,
// parola değiştirme ve sistem durumu. Giriş yapılmış olmak gerekir (Caddy kontrol eder,
// burada da ayrıca kontrol edilir). Kayıtlı değerler asla sayfada gösterilmez.

import type { SupabaseClient } from "npm:@supabase/supabase-js@2.104.0";
import { changePassword, esc, freshSessionCookie, isLoggedIn, page, sameOrigin } from "./auth.ts";
import { getSetting, saveSetting, SETTINGS } from "./settings.ts";
import { backfillCompaniesFromDb } from "./company-store.ts";
import { importMrvRows, parseMrvCsv } from "./mrv-import.ts";

const MAX_MRV_BYTES = 25 * 1024 * 1024;

interface AdminCounts {
  mrvVessels: number;
  companies: number;
}

async function fetchAdminCounts(db: SupabaseClient): Promise<AdminCounts> {
  try {
    const [mrvRes, compRes] = await Promise.all([
      db.from("mrv_vessels").select("imo", { count: "exact", head: true }),
      db.from("companies").select("id", { count: "exact", head: true }),
    ]);
    return {
      mrvVessels: mrvRes.count ?? 0,
      companies: compRes.count ?? 0,
    };
  } catch {
    return { mrvVessels: 0, companies: 0 };
  }
}

function render(status: unknown, counts: AdminCounts, msg = "", err = ""): Response {
  const rows = SETTINGS.map((s) => {
    const val = getSetting(s.key);
    if (s.kind === "flag") {
      const on = val === "true";
      return `<label><input type="checkbox" name="${s.key}" value="true" ${on ? "checked" : ""}> ${esc(s.label)}
<span class="tag ${on ? "on" : "off"}">${on ? "açık" : "kapalı"}</span><small>${esc(s.help)}</small></label>
<input type="hidden" name="__flags" value="${s.key}">`;
    }
    const tag = val ? `<span class="tag on">kayıtlı</span>` : `<span class="tag off">boş</span>`;
    const shown = s.kind === "text" && val ? ` <small>Şu an: ${esc(val)}</small>` : "";
    return `<label>${esc(s.label)} ${tag}<small>${esc(s.help)}</small>${shown}
<input type="${s.kind === "secret" ? "password" : "text"}" name="${s.key}" autocomplete="off" placeholder="${
      val ? "Değiştirmek için yeni değeri yazın" : "Değer girin"
    }"></label>`;
  }).join("\n");

  return page(
    "Ayarlar",
    `<div class="card"><h1>Ayarlar</h1><p><a href="/">← Gemi listesine dön</a> · <a href="/auth/logout">Çıkış</a></p>
${msg ? `<p class="ok">${esc(msg)}</p>` : ""}${err ? `<p class="err">${esc(err)}</p>` : ""}
<form method="POST" action="/admin/settings">
<h2>API anahtarları ve otomatik işler</h2>
<p>Boş bıraktığınız alanlar değişmez. Kayıtlı değerler güvenlik için gösterilmez.</p>
${rows}
<button type="submit">Kaydet</button>
</form></div>
<div class="card"><form method="POST" action="/admin/mrv-import" enctype="multipart/form-data">
<h2>AB Resmi Gemi Listesi (EMSA THETIS-MRV) Yükle</h2>
<p>Kayıtlı MRV gemisi: <strong>${counts.mrvVessels}</strong>. Bu liste IMO numarasından resmi DOC şirketini API harcamadan bulur.</p>
<p><small><code>https://mrv.emsa.europa.eu/#public</code> adresinden indirdiğiniz resmi gemi listesini CSV olarak kaydedip seçin (en fazla 25 MB).</small></p>
<label>MRV CSV dosyası<input type="file" name="mrv_file" accept=".csv,.tsv,.txt,text/csv" required></label>
<button type="submit">Listeyi içe aktar</button>
</form></div>
<div class="card"><form method="POST" action="/admin/companies-backfill">
<h2>Firma Havuzunu Mevcut Kayıtlardan Güncelle</h2>
<p>Kayıtlı firma sayısı: <strong>${counts.companies}</strong>. Mevcut gemi ve gönderilmiş mail kayıtlarındaki firma bilgilerini ortak havuzda toplar.</p>
<button type="submit">Firma havuzunu güncelle</button>
</form></div>
<div class="card"><form method="POST" action="/admin/password">
<h2>Giriş parolasını değiştir</h2>
<label>Mevcut parola<input type="password" name="current" required autocomplete="current-password"></label>
<label>Yeni parola<input type="password" name="password" required minlength="10" autocomplete="new-password"></label>
<label>Yeni parola (tekrar)<input type="password" name="password2" required minlength="10" autocomplete="new-password"></label>
<button type="submit">Parolayı değiştir</button>
</form></div>
<div class="card"><h2>Sistem durumu</h2><pre style="font-size:12px;white-space:pre-wrap">${
      esc(JSON.stringify(status, null, 2))
    }</pre></div>`,
  );
}

export async function handleAdmin(
  req: Request,
  url: URL,
  db: SupabaseClient,
  getStatus: () => unknown,
  onSettingsChanged: () => void,
): Promise<Response | null> {
  if (!url.pathname.startsWith("/admin")) return null;
  if (!(await isLoggedIn(req))) {
    return new Response(null, { status: 302, headers: { Location: "/auth/login?next=/admin" } });
  }
  if (req.method === "GET" && (url.pathname === "/admin" || url.pathname === "/admin/")) {
    const counts = await fetchAdminCounts(db);
    const msg = url.searchParams.get("msg") || (url.searchParams.get("ok") ? "Kaydedildi." : "");
    const err = url.searchParams.get("err") || "";
    return render(getStatus(), counts, msg, err);
  }
  if (req.method !== "POST") return new Response("Not found", { status: 404 });
  if (!sameOrigin(req)) return new Response("Forbidden", { status: 403 });
  const form = await req.formData();

  if (url.pathname === "/admin/settings") {
    const flags = new Set(form.getAll("__flags").map(String));
    for (const s of SETTINGS) {
      if (s.kind === "flag") {
        if (!flags.has(s.key)) continue;
        const v = form.get(s.key) === "true" ? "true" : "false";
        if (v !== (getSetting(s.key) ?? "false")) await saveSetting(db, s.key, v);
        continue;
      }
      const v = String(form.get(s.key) ?? "").trim();
      if (v) await saveSetting(db, s.key, v);
    }
    onSettingsChanged();
    return new Response(null, { status: 303, headers: { Location: "/admin?ok=1" } });
  }

  if (url.pathname === "/admin/mrv-import") {
    const file = form.get("mrv_file");
    if (!(file instanceof File) || file.size === 0) {
      return render(getStatus(), await fetchAdminCounts(db), "", "Lütfen geçerli bir CSV dosyası seçin.");
    }
    if (file.size > MAX_MRV_BYTES) {
      return render(getStatus(), await fetchAdminCounts(db), "", "Dosya boyutu 25 MB sınırını aşıyor.");
    }
    try {
      const content = await file.text();
      const parsed = parseMrvCsv(content);
      if (parsed.length === 0) {
        return render(
          getStatus(),
          await fetchAdminCounts(db),
          "",
          "Dosyada geçerli IMO ve şirket sütunu bulunamadı. Lütfen EMSA THETIS-MRV CSV dosyasını yükleyin.",
        );
      }
      const res = await importMrvRows(db, parsed);
      const info = encodeURIComponent(`EMSA MRV içe aktarıldı: ${res.imported} gemi kaydedildi/güncellendi.`);
      return new Response(null, { status: 303, headers: { Location: `/admin?msg=${info}` } });
    } catch (e) {
      return render(
        getStatus(),
        await fetchAdminCounts(db),
        "",
        e instanceof Error ? e.message : "MRV içe aktarma başarısız.",
      );
    }
  }

  if (url.pathname === "/admin/companies-backfill") {
    try {
      const res = await backfillCompaniesFromDb(db);
      const info = encodeURIComponent(
        `Firma havuzu güncellendi: ${res.companiesSaved} firma (${res.vesselsScanned} gemi, ${res.logsScanned} mail kaydı tarandı).`,
      );
      return new Response(null, { status: 303, headers: { Location: `/admin?msg=${info}` } });
    } catch (e) {
      return render(
        getStatus(),
        await fetchAdminCounts(db),
        "",
        e instanceof Error ? e.message : "Firma havuzu güncellenemedi.",
      );
    }
  }

  if (url.pathname === "/admin/password") {
    const err = await changePassword(
      db,
      String(form.get("current") ?? ""),
      String(form.get("password") ?? ""),
      String(form.get("password2") ?? ""),
    );
    if (err) return render(getStatus(), await fetchAdminCounts(db), "", err);
    // Parola değişince eski oturumlar düşer; bu tarayıcıya yeni oturum ver
    return new Response(null, {
      status: 303,
      headers: { Location: "/admin?ok=1", "Set-Cookie": await freshSessionCookie() },
    });
  }

  return new Response("Not found", { status: 404 });
}
