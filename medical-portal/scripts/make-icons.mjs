#!/usr/bin/env node
// Draws the app icons into public/. Run after changing the drawing:
//   npm run icons
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";

const { chromium } = createRequire(import.meta.url)("playwright");
// Full-bleed background; the drawing stays inside the central 80% that "maskable" icons keep.
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><path fill="#33203A" d="M0 0h64v64H0z"/><path d="M20 52V30a12 12 0 0 1 24 0v22" fill="none" stroke="#F6F0F4" stroke-width="9"/><circle cx="32" cy="43" r="4.6" fill="#F6C93A"/></svg>`;
const at = (name) => new URL(`../public/${name}`, import.meta.url);
const browser = await chromium.launch();
writeFileSync(at("icon.svg"), svg);
for (const size of [180, 192, 512]) {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  await page.setContent(`<style>*{margin:0}svg{display:block;width:100vw}</style>${svg}`);
  writeFileSync(at(`icon-${size}.png`), await page.screenshot());
}
await browser.close();
