import { createHash } from "node:crypto";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { defineConfig, minifySync, type Plugin } from "vite";

/**
 * Content-Security-Policy of the built page: only the site's own files run, and
 * the page can talk only to its own server (connect-src 'self'; the one module
 * that does is src/cabinet/api.ts, scripts/check-dist.mjs verifies that). No
 * other scripts, images, frames, forms or <base>; inline script and style only
 * by hash; Trusted Types block DOM injection.
 * (Top-level navigation can't be restricted by CSP; there is no code that does it.)
 */
export const csp = (script: string[], style: string[]) =>
  [
    "default-src 'none'",
    `script-src 'self' ${script.join(" ")}`,
    `style-src 'self' ${style.join(" ")}`,
    "img-src 'self' data:",
    "font-src 'self'",
    "connect-src 'self'",
    "worker-src 'self'",
    "manifest-src 'self'",
    "frame-src 'none'",
    "object-src 'none'",
    "media-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "require-trusted-types-for 'script'",
    "trusted-types default",
  ].join("; ");

/**
 * HTTP response headers for hosting the page (written to dist/_headers, the
 * format Cloudflare and Netlify read).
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

/** Licence notices of bundled libraries, kept in the page people receive. */
const NOTICES =
  "<!-- Bundled software: Preact (MIT, Jason Miller); noble-hashes (MIT, Paul Miller); SheetJS CE (Apache-2.0, SheetJS LLC); " +
  "pdf.js (Apache-2.0, Copyright Mozilla Foundation; modified: network code removed); fonts Golos Text and Mulish (SIL OFL 1.1). " +
  "Apache-2.0: https://www.apache.org/licenses/LICENSE-2.0 -->";

const sha = (text: string) => `'sha256-${createHash("sha256").update(text).digest("base64")}'`;

/**
 * Finishes the built page: stylesheet inlined (one round trip to the first
 * paint), fonts and the first screen's code requested at once, CSP, hosting
 * headers, and the list of files for the offline copy.
 */
function finish(): Plugin {
  let outDir = "dist";
  return {
    name: "finish-page",
    apply: "build",
    enforce: "post",
    configResolved(config) {
      outDir = config.build.outDir;
    },
    writeBundle(_, bundle) {
      const file = join(outDir, "index.html");
      const names = Object.keys(bundle);
      const fonts = names.filter((n) => /\/(golos-text|mulish)-.*\.woff2$/.test(n));
      const preload = fonts.map((n) => `<link rel="preload" href="/${n}" as="font" type="font/woff2" crossorigin>`).join("");
      let html = readFileSync(file, "utf8")
        .replace(/<script>([\s\S]*?)<\/script>/, (_, code: string) => {
          const out = minifySync("inline.js", code);
          if (out.errors?.length) throw new Error(`minify inline script: ${out.errors[0].message}`);
          return `<script>${out.code.trim()}</script>`;
        })
        .replace(/<!--[\s\S]*?-->/g, "")
        .replace(/>\s+</g, "><")
        .replace(/<link rel="stylesheet"[^>]*href="\/([^"]+)"[^>]*>/, (_, css: string) => {
          const text = readFileSync(join(outDir, css), "utf8").trim();
          rmSync(join(outDir, css));
          names.splice(names.indexOf(css), 1);
          return `${preload}<style>${text}</style>`;
        });
      const styles = [...html.matchAll(/<style>([\s\S]*?)<\/style>/g)].map((m) => sha(m[1]));
      const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => sha(m[1]));
      if (styles.length !== 1 || scripts.length !== 1) throw new Error("the page must have one inline style and one inline script");
      const policy = csp(scripts, styles);
      const charset = /<meta charset="UTF-8"\s*\/?>/i;
      if (!charset.test(html)) throw new Error("CSP: <meta charset> not found");
      html = html.replace(charset, (m) => `${m}<meta http-equiv="Content-Security-Policy" content="${policy}">${NOTICES}`);
      writeFileSync(file, html);

      const rule = (path: string, h: Record<string, string>) => `${path}\n${Object.entries(h).map(([k, v]) => `  ${k}: ${v}`).join("\n")}\n`;
      writeFileSync(
        join(outDir, "_headers"),
        `# Generated by the build; scripts/check-headers.mjs verifies a deployment.\n${rule("/*", securityHeaders(policy))}${rule("/assets/*", { "Cache-Control": "public, max-age=31536000, immutable" })}`,
      );

      // Kept on the first visit: everything but the file readers, which are kept when first used.
      const heavy = /(parse|pdf)[.\w-]*\.js$/;
      const list = ["/", "/icon.svg", ...names.filter((n) => n.startsWith("assets/") && !heavy.test(n)).map((n) => `/${n}`).sort()];
      const sw = readFileSync(join(outDir, "sw.js"), "utf8")
        .replace("/* files */ []", JSON.stringify(list))
        .replace("/* version */", createHash("sha256").update(html).digest("hex").slice(0, 12));
      writeFileSync(join(outDir, "sw.js"), sw);
    },
  };
}

export default defineConfig({
  plugins: [brandName(), withoutNetworkCode(), finish()],
  // The code is written for React; Preact runs it with a third of the size.
  resolve: {
    alias: { "react-dom/client": "preact/compat/client", "react-dom": "preact/compat", "react/jsx-runtime": "preact/jsx-runtime", react: "preact/compat" },
  },
  worker: { plugins: () => [withoutNetworkCode()], format: "es" },
  server: {
    port: 5173,
    // Localhost only: never expose the dev server (and the project folder) to the network.
    host: "127.0.0.1",
    strictPort: true,
    // The cabinet's server: `npm run server`.
    proxy: { "/api": "http://127.0.0.1:8787" },
  },
  build: {
    target: "es2022",
    assetsInlineLimit: 0,
    cssCodeSplit: false,
    // The polyfill would use fetch(); browsers without modulepreload just load a little later.
    modulePreload: { polyfill: false },
  },
});
