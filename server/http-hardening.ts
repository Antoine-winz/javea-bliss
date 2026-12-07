import type { ServerResponse } from "node:http";
import type { Server } from "node:http";
import compression from "compression";

// Response compression. The JavaScript bundle is ~430 kB raw and ~130 kB
// compressed; nothing in front of the app compresses it for us.
export const compressResponses = compression({ threshold: 1024 });

export interface CspOptions {
  production: boolean;
  rentalsEnabled: boolean;
}

// One place for the Content-Security-Policy. Production allows only what the
// live site loads: the dev-only sources (Vite's eval and websocket, Replit's
// dev banner) and the rental-only services (EmailJS, Open-Meteo) are added
// only when they are actually in use.
export function contentSecurityPolicy({ production, rentalsEnabled }: CspOptions): string {
  const script = ["'self'", "'unsafe-inline'", "https://www.googletagmanager.com"];
  const connect = ["'self'", "https://www.google.com", "https://www.google-analytics.com", "https://*.google-analytics.com"];
  if (!production) {
    script.push("'unsafe-eval'", "https://replit.com");
    connect.push("wss:", "ws:");
  }
  if (rentalsEnabled) {
    script.push("https://cdn.emailjs.com");
    connect.push("https://api.emailjs.com", "https://api.open-meteo.com");
  }
  return [
    "default-src 'self'",
    `script-src ${script.join(" ")}`,
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "img-src 'self' data: https:",
    "font-src 'self' data: https://fonts.gstatic.com",
    `connect-src ${connect.join(" ")}`,
    "frame-src https://www.google.com",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'self' https://*.replit.com https://*.replit.dev https://*.repl.co",
  ].join("; ") + ";";
}

const ONE_HOUR = 60 * 60;
const ONE_WEEK = 7 * 24 * ONE_HOUR;

// Cache lifetime for the unhashed files in client/public. Images change
// rarely (and carry a ?v= when they do); robots.txt, the sitemap and the
// verification files must stay fresh for crawlers.
export function publicFileCacheControl(filePath: string): string {
  return /\.(?:jpe?g|png|webp|avif|svg|ico|woff2?)$/i.test(filePath)
    ? `public, max-age=${ONE_WEEK}`
    : `public, max-age=${ONE_HOUR}`;
}

export function setPublicFileHeaders(res: ServerResponse, filePath: string): void {
  res.setHeader("Cache-Control", publicFileCacheControl(filePath));
}

// A rejected promise nobody awaited must not take the whole site down: log it
// and keep serving. On SIGTERM (a redeploy) finish the requests in flight
// instead of cutting them.
export function installProcessGuards(server: Server): void {
  process.on("unhandledRejection", (reason) => {
    console.error("[unhandledRejection]", reason instanceof Error ? reason.stack || reason.message : reason);
  });
  process.on("SIGTERM", () => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 10_000).unref();
  });
}
