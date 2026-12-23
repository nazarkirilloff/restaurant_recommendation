#!/usr/bin/env node
// Draws the app icon and writes it, as data: URLs, into public/manifest.webmanifest
// and index.html (the page's CSP allows no image files). Run after changing it:
//   npm run icons
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";

const { chromium } = createRequire(import.meta.url)("playwright");
// Full-bleed background; the drawing stays inside the central 80% that "maskable" icons keep.
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#0f766e"/><path d="M14 35h9l5-14 8 23 5-9h9" fill="none" stroke="#fff" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const browser = await chromium.launch();
const png = async (size) => {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  await page.setContent(`<style>*{margin:0}svg{display:block;width:100vw}</style>${svg}`);
  const b = await page.screenshot();
  await page.close();
  return `data:image/png;base64,${b.toString("base64")}`;
};
const at = (path) => new URL(path, import.meta.url);
const manifest = {
  // name and short_name are added by the build, from src/brand.json
  description: "Read your lab results on your own device.",
  id: "./",
  start_url: "./",
  scope: "./",
  display: "standalone",
  background_color: "#f8fafc",
  theme_color: "#0f766e",
  icons: [
    ...(await Promise.all([192, 512].map(async (s) => ({ src: await png(s), sizes: `${s}x${s}`, type: "image/png", purpose: "any" })))),
    { src: await png(512), sizes: "512x512", type: "image/png", purpose: "maskable" },
  ],
};
writeFileSync(at("../public/manifest.webmanifest"), JSON.stringify(manifest, null, 2) + "\n");
const html = readFileSync(at("../index.html"), "utf8").replace(/\n    <link rel="(?:icon|apple-touch-icon)"[^>]*>/g, "");
const links = `\n    <link rel="icon" href="data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}" />\n    <link rel="apple-touch-icon" href="${await png(180)}" />`;
writeFileSync(at("../index.html"), html.replace("</title>", (m) => m + links));
await browser.close();
