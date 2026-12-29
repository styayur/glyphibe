#!/usr/bin/env node
// Packs dist/ plus legal notices into the release zip with manifest.json at the
// archive root.
import { execFileSync } from "node:child_process";
import { copyFile, cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const project = resolve(root, "../..");
const manifest = JSON.parse(await readFile(join(root, "dist/manifest.json"), "utf8"));
const artifacts = join(root, "artifacts");
const stage = join(artifacts, "stage");
const target = join(artifacts, `Glyphibe-${manifest.version_name}-chrome-extension.zip`);
await mkdir(artifacts, { recursive: true });
await rm(stage, { recursive: true, force: true });
await rm(target, { force: true });
await cp(join(root, "dist"), stage, { recursive: true });
for (const file of ["LICENSE", "THIRD_PARTY_NOTICES", "PLATFORM_NOTICES"]) {
  await copyFile(join(project, file), join(stage, file));
}
for (const folder of ["third-party/licenses", "third-party/toolchain-licenses"]) {
  await cp(join(project, folder), join(stage, folder), { recursive: true });
}
const sevenZip = process.env.SEVEN_ZIP ?? "C:\\Program Files\\7-Zip\\7z.exe";
execFileSync(sevenZip, ["a", "-tzip", "-mx=9", target, "."], { cwd: stage, stdio: "inherit" });
await rm(stage, { recursive: true, force: true });
const bytes = await readFile(target);
const digest = createHash("sha256").update(bytes).digest("hex");
await writeFile(join(artifacts, "SHA256SUMS"), `${digest}  ${target.split(/[\\/]/).pop()}\n`, "ascii");
console.log(`${target}`);
console.log(`sha256 ${digest}`);
