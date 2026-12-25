import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { defineConfig, minifySync, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { viteSingleFile } from "vite-plugin-singlefile";

/**
 * Content-Security-Policy for the built single-file page. It is what makes
 * "nothing leaves your browser" enforced rather than promised: no network
 * connections of any kind (fetch/XHR/WebSocket/beacons), no external images,
 * scripts, styles, fonts, frames, forms or <base>. Scripts are allowed only by
 * hash, workers only as blob: (plus sw.js, the offline copy), and Trusted Types block DOM injection.
 * (Top-level navigation can't be restricted by CSP; there is no code that does it.)
 */
function csp(scriptHashes: string[]): string {
  return [
    "default-src 'none'",
    `script-src ${scriptHashes.join(" ")}`,
    "style-src 'unsafe-inline'", // React/Recharts style attributes and the inlined stylesheet
    "img-src data: blob:",
    "font-src data:",
    "connect-src 'none'",
    // blob: the page's own inlined workers; 'self': only sw.js (offline copy), see src/security/trustedTypes.ts
    "worker-src blob: 'self'",
    "frame-src 'none'",
    "object-src 'none'",
    "media-src 'none'",
    "manifest-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "require-trusted-types-for 'script'",
    "trusted-types default",
  ].join("; ");
}

/**
 * HTTP response headers for hosting the page (written to dist/_headers, the
 * format Netlify and Cloudflare Pages read; see README → Hosting for others).
 * The CSP repeats the meta tag and adds what only a header can do:
 * frame-ancestors (clickjacking). The rest close remaining browser side doors.
 */
export function securityHeaders(policy: string): Record<string, string> {
  return {
    "Content-Security-Policy": `${policy}; frame-ancestors 'none'`,
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Strict-Transport-Security": "max-age=63072000; includeSubDomains",
    "Permissions-Policy":
      "camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), hid=(), midi=(), display-capture=(), clipboard-read=()",
    // Results never leave the browser, but don't let caches keep stale builds around.
    "Cache-Control": "no-cache",
  };
}

/**
 * pdf.js can load PDFs, fonts and its own worker from URLs. The portal only
 * ever gives it bytes, so every network name in its files is renamed to one
 * that doesn't exist: that code can't run, and check-dist can keep insisting
 * that no network API appears anywhere in the page or its workers. ("fetch" is
 * also pdf.js's name for looking up objects inside the PDF; renaming it
 * everywhere keeps those calls consistent.)
 */
function withoutNetworkCode(): Plugin {
  return {
    name: "without-network-code",
    enforce: "pre",
    transform(code, id) {
      if (!/pdfjs-dist\/build\/pdf(\.worker)?\.min\.mjs/.test(id)) return;
      if (id.includes("pdf.worker")) {
        // In a worker, pdf.js attaches itself to the worker's own message channel,
        // which is ours (src/workers/pdf.worker.ts). Keep it off.
        const start = "&&this.initializeFromPort(self)";
        if (!code.includes(start)) throw new Error("pdf.js changed: its worker self-start was not found");
        code = code.replace(start, "&&0");
      }
      return {
        code: code.replace(/\bfetch\b/g, "pdfLookup").replace(/\bXMLHttpRequest\b/g, "NoNetwork").replace(/\bnew Worker\(/g, "new NoNetwork("),
        map: null,
      };
    },
  };
}

/** Puts the portal's name (src/brand.json, the only place it is written) into the page title and the app manifest. */
function brandName(): Plugin {
  const brand = JSON.parse(readFileSync(new URL("./src/brand.json", import.meta.url), "utf8")) as { en: string; short: string };
  let outDir = "dist";
  return {
    name: "brand-name",
    configResolved(config) {
      outDir = config.build.outDir;
    },
    transformIndexHtml: { order: "pre", handler: (html) => html.replace("%PORTAL_NAME%", () => brand.en) },
    writeBundle() {
      const file = join(outDir, "manifest.webmanifest");
      const manifest = JSON.parse(readFileSync(file, "utf8")) as object;
      writeFileSync(file, JSON.stringify({ name: brand.en, short_name: brand.short, ...manifest }, null, 2) + "\n");
    },
  };
}

/** Licence notices of bundled libraries, kept in the file people receive. */
const NOTICES =
  "<!-- Bundled software: React (MIT, Meta Platforms); Lucide icons (ISC); SheetJS CE (Apache-2.0, SheetJS LLC); " +
  "pdf.js (Apache-2.0, Copyright Mozilla Foundation; modified: network code removed). " +
  "Apache-2.0: https://www.apache.org/licenses/LICENSE-2.0 -->";

/** After the single-file plugin has inlined everything, hash every inline script and add the CSP. */
function contentSecurityPolicy(): Plugin {
  let outDir = "dist";
  return {
    name: "content-security-policy",
    apply: "build",
    enforce: "post",
    configResolved(config) {
      outDir = config.build.outDir;
    },
    writeBundle() {
      const file = join(outDir, "index.html");
      // Minify what the bundler doesn't touch: the small inline head script and
      // the markup (comments, indentation). Done before hashing, so the CSP
      // hashes match the final bytes.
      // Only the <head> is touched: the bundle's own code (in <body>) is already
      // minified and contains "<script>" strings of its own.
      // The HTML parser turns NUL into U+FFFD and CR into LF, which would change a
      // script after it was hashed. The minifier may emit both raw inside string
      // and template literals, where an escape means the same.
      const raw = readFileSync(file, "utf8").replace(/\0/g, "\\x00").replace(/\r/g, "\\r");
      const headEnd = raw.indexOf("</head>");
      if (headEnd < 0) throw new Error("CSP: </head> not found");
      const head = raw
        .slice(0, headEnd)
        .replace(/<script>([\s\S]*?)<\/script>/g, (_, code: string) => {
          const out = minifySync("inline.js", code);
          if (out.errors?.length) throw new Error(`minify inline script: ${out.errors[0].message}`);
          return `<script>${out.code.trim()}</script>`;
        })
        .replace(/<!--[\s\S]*?-->/g, "")
        .replace(/>\s+</g, "><");
      const html = head + raw.slice(headEnd);
      const hashes = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map(
        (m) => `'sha256-${createHash("sha256").update(m[1]).digest("base64")}'`,
      );
      if (hashes.length === 0) throw new Error("CSP: no inline scripts found");
      const meta = `<meta http-equiv="Content-Security-Policy" content="${csp(hashes)}" />`;
      const charset = /<meta charset="UTF-8"\s*\/?>/i;
      if (!charset.test(html)) throw new Error("CSP: <meta charset> not found");
      writeFileSync(file, html.replace(charset, (m) => `${m}${meta}${NOTICES}`));
      const headers = Object.entries(securityHeaders(csp(hashes)))
        .map(([k, v]) => `  ${k}: ${v}`)
        .join("\n");
      writeFileSync(join(outDir, "_headers"), `# Generated by the build; scripts/check-headers.mjs verifies a deployment.\n/*\n${headers}\n`);
    },
  };
}

export default defineConfig({
  plugins: [brandName(), withoutNetworkCode(), react(), viteSingleFile(), contentSecurityPolicy()],
  worker: { plugins: () => [withoutNetworkCode()] },
  server: {
    port: 5173,
    // Localhost only: never expose the dev server (and the project folder) to the network.
    host: "127.0.0.1",
    strictPort: true,
  },
  build: {
    assetsInlineLimit: 100_000_000,
    cssCodeSplit: false,
    // No <link rel="modulepreload"> exists in a single file; drop the fetch()-based polyfill.
    modulePreload: false,
    // (vite-plugin-singlefile turns code splitting off, so everything lands in one file.)
  },
});
