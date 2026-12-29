#!/usr/bin/env node
// Bundles the MV3 extension: React side panel, module service worker, isolated
// content script, module kernel worker, WASM asset and manifest.
import { build, context } from "esbuild";
import { cp, mkdir, rm, access } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { writeIcons } from "./icons.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "dist");
const watch = process.argv.includes("--watch");
const wasm =
  process.env.GLYPHIBE_WASM ??
  resolve(root, "../../target/wasm32-unknown-unknown/release/glyphibe_browser.wasm");

async function assertWasm() {
  try {
    await access(wasm);
  } catch {
    throw new Error(
      `Graph API WASM not found at ${wasm}. Build it first: cargo build --release --target wasm32-unknown-unknown -p glyphibe-browser (set GLYPHIBE_WASM to override).`,
    );
  }
}

const common = {
  bundle: true,
  target: "chrome116",
  logLevel: "info",
  sourcemap: watch ? "inline" : false,
  minify: !watch,
  define: { "process.env.NODE_ENV": '"production"' },
};

const entries = [
  { ...common, entryPoints: [join(root, "src/panel/sidepanel.tsx")], outdir: dist, format: "esm", jsx: "automatic",
    splitting: true, chunkNames: "chunks/[name]" },
  { ...common, entryPoints: [join(root, "src/background/background.ts")], outfile: join(dist, "background.js"), format: "esm" },
  { ...common, entryPoints: [join(root, "src/content/content.ts")], outfile: join(dist, "content.js"), format: "iife" },
  { ...common, entryPoints: [join(root, "src/worker/kernel.worker.ts")], outfile: join(dist, "kernel.worker.js"), format: "esm" },
];

async function copyStatic() {
  await mkdir(join(dist, "icons"), { recursive: true });
  await cp(join(root, "manifest.json"), join(dist, "manifest.json"));
  await cp(join(root, "static/sidepanel.html"), join(dist, "sidepanel.html"));
  await cp(wasm, join(dist, "kernel.wasm"));
  await writeIcons(join(dist, "icons"));
}

async function main() {
  await assertWasm();
  await rm(dist, { recursive: true, force: true });
  await mkdir(dist, { recursive: true });
  await copyStatic();
  if (watch) {
    for (const options of entries) {
      const runner = await context(options);
      await runner.watch();
    }
    console.log("watching extension sources");
    return;
  }
  await Promise.all(entries.map((options) => build(options)));
  console.log(`extension built in ${dist}`);
}

await main();
