import {
  classifyMailboxType,
  crawlCompanyWebsite,
  decodeCfEmail,
  extractEmailsFromHtml,
  hasValidMx,
  isAcceptableCompanyWebmail,
  isIgnoredEmailDomain,
  isLikelySharedMailbox,
  isPublicHostname,
} from "./website-crawler.ts";

function encodeCfEmail(email: string, key = 0x2a): string {
  let hex = key.toString(16).padStart(2, "0");
  for (let i = 0; i < email.length; i++) {
    hex += (email.charCodeAt(i) ^ key).toString(16).padStart(2, "0");
  }
  return hex;
}

Deno.test("decodeCfEmail ve extractEmailsFromHtml mailto, cfemail ve [at] çözer", () => {
  const cfHex = encodeCfEmail("technical@atlasmarine.com");
  if (decodeCfEmail(cfHex) !== "technical@atlasmarine.com") {
    throw new Error("Cloudflare email decode başarısız");
  }

  const html = `
    <html><body>
      <img src="logo@2x.png">
      <a href="mailto:purchasing@atlasmarine.com">Purchasing Department</a>
      <span class="__cf_email__" data-cfemail="${cfHex}">[email protected]</span>
      <p>Operations desk: ops [at] atlasmarine [dot] com</p>
      <p>Crewing: crew@atlasmarine.com</p>
    </body></html>
  `;
  const extracted = extractEmailsFromHtml(html, "https://atlasmarine.com/contact");
  const values = extracted.map((e) => e.value);
  for (const expected of ["purchasing@atlasmarine.com", "technical@atlasmarine.com", "ops@atlasmarine.com"]) {
    if (!values.includes(expected)) {
      throw new Error(`${expected} çıkarılamadı: ${values.join(", ")}`);
    }
  }
  if (values.some((v) => v.includes("2x.png"))) {
    throw new Error("Görsel dosya adı e-posta sanıldı");
  }
});

Deno.test("departman sınıflandırma ve kişisel/ilgisiz adres eleme çalışır", () => {
  if (classifyMailboxType("purchasing@atlasmarine.com") !== "Satın alma") {
    throw new Error("Satın alma sınıflandırması hatalı");
  }
  if (classifyMailboxType("superintendent@atlasmarine.com") !== "Teknik") {
    throw new Error("Teknik sınıflandırması hatalı");
  }
  if (classifyMailboxType("ops@atlasmarine.com") !== "Operasyon") {
    throw new Error("Operasyon sınıflandırması hatalı");
  }
  if (isLikelySharedMailbox("ahmet.yilmaz@atlasmarine.com")) {
    throw new Error("Kişisel ad.soyad adresi elenmeliydi");
  }
  if (isLikelySharedMailbox("hr@atlasmarine.com") || isLikelySharedMailbox("legal@atlasmarine.com")) {
    throw new Error("HR/Legal elenmeliydi");
  }
  if (!isLikelySharedMailbox("info@atlasmarine.com")) {
    throw new Error("Paylaşımlı info adresi kabul edilmeliydi");
  }
});

Deno.test("isPublicHostname yerel ve özel ağ adreslerini engeller (SSRF koruması)", () => {
  for (const bad of ["localhost", "127.0.0.1", "169.254.169.254", "10.0.0.1", "db.internal", "::1"]) {
    if (isPublicHostname(bad)) {
      throw new Error(`SSRF koruması '${bad}' adresini engellemeliydi`);
    }
  }
  if (!isPublicHostname("atlasmarine.com")) {
    throw new Error("Geçerli alan adı engellendi");
  }
});

Deno.test("hasValidMx MX ve NotFound durumlarını doğru ayırt eder", async () => {
  const ok = await hasValidMx("atlasmarine.com", async (_d, type) => {
    return type === "MX" ? [{ exchange: "mail.atlasmarine.com", preference: 10 }] : [];
  });
  if (ok !== true) throw new Error("MX var iken true dönmeliydi");

  const dead = await hasValidMx("olmayan-domain-test.invalid", async () => {
    throw new Deno.errors.NotFound("NXDOMAIN");
  });
  if (dead !== false) throw new Error("NotFound için false dönmeliydi");

  const tempErr = await hasValidMx("gecici-hata.com", async () => {
    throw new Error("DNS timeout");
  });
  if (tempErr !== undefined) throw new Error("Geçici hata için undefined dönmeliydi");
});

Deno.test("crawlCompanyWebsite yerel sunucudan iletişim sayfasını takip edip önceliklendirir", async () => {
  const cfHex = encodeCfEmail("supply@atlasmarine.example");
  const server = Deno.serve({ port: 0, hostname: "127.0.0.1", onListen: () => {} }, (req) => {
    const path = new URL(req.url).pathname;
    if (path === "/") {
      return new Response(
        `<html><body>
          <a href="/contact">Contact Us</a>
          <a href="mailto:info@atlasmarine.example">General</a>
        </body></html>`,
        { headers: { "content-type": "text/html; charset=utf-8" } },
      );
    }
    if (path === "/contact") {
      return new Response(
        `<html><body>
          <h1>Contact</h1>
          <p>Purchasing: <span data-cfemail="${cfHex}"></span></p>
          <p>Technical: <a href="mailto:technical@atlasmarine.example">Tech</a></p>
          <p>Crew: <a href="mailto:crewing@atlasmarine.example">Crewing</a></p>
          <p>Staff: john.doe@atlasmarine.example</p>
        </body></html>`,
        { headers: { "content-type": "text/html; charset=utf-8" } },
      );
    }
    return new Response("Not Found", { status: 404 });
  });

  try {
    const addr = server.addr as Deno.NetAddr;
    const baseUrl = `http://127.0.0.1:${addr.port}`;
    const contacts = await crawlCompanyWebsite(baseUrl, "Atlas Marine", {
      allowLocalTest: true,
      dnsResolver: async () => [{ exchange: "mail.atlasmarine.example", preference: 10 }],
    });

    const values = contacts.map((c) => c.value);
    if (
      contacts.length !== 3 ||
      contacts[0].value !== "supply@atlasmarine.example" ||
      contacts[0].type !== "Satın alma" ||
      contacts[0].verified_mx !== true ||
      !values.includes("technical@atlasmarine.example") ||
      !values.includes("info@atlasmarine.example") ||
      values.includes("crewing@atlasmarine.example") ||
      values.includes("john.doe@atlasmarine.example")
    ) {
      throw new Error(`Beklenmeyen tarama sonucu: ${JSON.stringify(contacts)}`);
    }
  } finally {
    await server.shutdown();
  }
});

Deno.test("isAcceptableCompanyWebmail kurumsal webmail'i kabul eder, kişisel/ilgisizleri eler", () => {
  if (!isAcceptableCompanyWebmail("bluebayimanagement@gmail.com", "Blue Bay Investments Ltd")) {
    throw new Error("bluebayimanagement@gmail.com kabul edilmeliydi");
  }
  if (!isAcceptableCompanyWebmail("ops.marmara@gmail.com", "Marmara Denizcilik A.Ş.")) {
    throw new Error("ops.marmara@gmail.com kabul edilmeliydi");
  }
  if (isAcceptableCompanyWebmail("john.doe@gmail.com", "Blue Bay Investments Ltd")) {
    throw new Error("Kişisel ad.soyad@gmail.com elenmeliydi");
  }
  if (isAcceptableCompanyWebmail("crewing.bluebay@gmail.com", "Blue Bay Investments Ltd")) {
    throw new Error("Crewing adresi elenmeliydi");
  }
  if (isAcceptableCompanyWebmail("info@atlasmarine.com", "Atlas Marine")) {
    throw new Error("Kurumsal domain webmail sayılmamalı");
  }
});

Deno.test("isIgnoredEmailDomain çöp ve arama motoru alan adlarını yakalar", () => {
  for (const junk of ["drew@duckduckgo.com", "anon@duck.com", "help@outerknown.com"]) {
    if (!isIgnoredEmailDomain(junk)) throw new Error(`${junk} engellenmeliydi`);
  }
  if (isIgnoredEmailDomain("nwens@medlog.com")) {
    throw new Error("Geçerli şirket domaini engellenmemeli");
  }
});
