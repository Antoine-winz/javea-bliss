import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import test from "node:test";
import express from "express";
import { compressResponses, contentSecurityPolicy, publicFileCacheControl } from "./http-hardening";

test("production CSP allows only what the sale site loads", () => {
  const csp = contentSecurityPolicy({ production: true, rentalsEnabled: false });
  for (const forbidden of ["'unsafe-eval'", "https://replit.com", "ws:", "emailjs", "open-meteo"]) {
    assert.ok(!csp.includes(forbidden), `production CSP must not allow ${forbidden}`);
  }
  for (const required of [
    "default-src 'self'",
    "https://www.googletagmanager.com",
    "https://fonts.gstatic.com",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'self'",
  ]) {
    assert.ok(csp.includes(required), `production CSP must keep ${required}`);
  }
});

test("development and rental sources are added only when in use", () => {
  const dev = contentSecurityPolicy({ production: false, rentalsEnabled: false });
  assert.ok(dev.includes("'unsafe-eval'") && dev.includes("wss:"));
  assert.ok(!dev.includes("emailjs"));
  const rentals = contentSecurityPolicy({ production: true, rentalsEnabled: true });
  assert.ok(rentals.includes("https://cdn.emailjs.com") && rentals.includes("https://api.open-meteo.com"));
  assert.ok(!rentals.includes("'unsafe-eval'"));
});

test("public images are cached for a week, crawler files for an hour", () => {
  assert.equal(publicFileCacheControl("/x/javeabliss-floor-plan-bathroom.jpg"), "public, max-age=604800");
  assert.equal(publicFileCacheControl("/x/favicon.svg"), "public, max-age=604800");
  for (const fresh of ["robots.txt", "sitemap.xml", "llms.txt", "BingSiteAuth.xml", "google-site-verification.html"]) {
    assert.equal(publicFileCacheControl(`/x/${fresh}`), "public, max-age=3600", fresh);
  }
});

function get(port: number, path: string, acceptEncoding?: string) {
  return new Promise<{ encoding: string | undefined; bytes: number }>((resolve, reject) => {
    const headers: Record<string, string> = acceptEncoding ? { "accept-encoding": acceptEncoding } : {};
    http.get({ port, path, headers }, (res) => {
      let bytes = 0;
      res.on("data", (chunk: Buffer) => { bytes += chunk.length; });
      res.on("end", () => resolve({ encoding: res.headers["content-encoding"], bytes }));
    }).on("error", reject);
  });
}

test("large text responses are compressed, small and binary ones are not", async () => {
  const body = "const javeaBliss = 'apartment for sale';\n".repeat(500);
  const app = express();
  app.use(compressResponses);
  app.get("/app.js", (_req, res) => res.type("application/javascript").send(body));
  app.get("/tiny", (_req, res) => res.type("text/plain").send("OK"));
  app.get("/brochure.pdf", (_req, res) => res.type("application/pdf").send(Buffer.alloc(5000, 1)));
  const server = app.listen(0);
  try {
    const { port } = server.address() as AddressInfo;
    const compressed = await get(port, "/app.js", "gzip, br");
    assert.ok(compressed.encoding === "br" || compressed.encoding === "gzip", `got ${compressed.encoding}`);
    assert.ok(compressed.bytes < body.length / 5, "compressed body should be far smaller");
    assert.equal((await get(port, "/app.js", "gzip")).encoding, "gzip");
    assert.equal((await get(port, "/app.js")).encoding, undefined);
    assert.equal((await get(port, "/tiny", "gzip, br")).encoding, undefined);
    assert.equal((await get(port, "/brochure.pdf", "gzip, br")).encoding, undefined);
  } finally {
    server.close();
  }
});
