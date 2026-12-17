#!/usr/bin/env node
// External MCP stdio client check: spawns the real CLI server as a separate
// process and drives initialize -> tools/list -> tools/call over JSON-RPC.
// No private data is used; the repository is a temporary copy of the Python
// fixture. Evidence is printed line by line for the assurance record.
import { spawn, spawnSync } from "node:child_process";
import { appendFile, cp, mkdtemp, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const binary = process.env.GLYPHIBE_BIN ?? join(root, "target", "debug", process.platform === "win32" ? "glyphibe.exe" : "glyphibe");
if (!existsSync(binary)) throw new Error(`CLI binary not found: ${binary}; run cargo build -p glyphibe-cli first`);

function expect(condition, label) {
  if (!condition) throw new Error(`assertion failed: ${label}`);
  console.log(`ok - ${label}`);
}

const scratch = await mkdtemp(join(tmpdir(), "glyphibe-mcp-"));
const work = join(scratch, "repo");
const index = join(scratch, "index.sqlite");
try {
  await cp(join(root, "tests", "fixtures", "python"), work, { recursive: true });
  const sourceOnly = process.argv.includes("--source-only");
  if (!sourceOnly) {
    const analyzed = spawnSync(binary, ["--repo", work, "--index", index, "analyze"], { encoding: "utf8" });
    if (analyzed.status !== 0) {
      throw new Error(`analyze failed: ${analyzed.stderr || analyzed.stdout}`);
    }
    expect(existsSync(index), "CLI produced an index for the temporary fixture");
  }
  const server = spawn(binary, ["--repo", work, "--index", index, "mcp", "serve", ...(sourceOnly ? ["--source-only"] : [])], {
    stdio: ["pipe", "pipe", "pipe"],
  });
  let stderr = "";
  server.stderr.setEncoding("utf8");
  server.stderr.on("data", (chunk) => {
    stderr += chunk;
  });
  const lines = createInterface({ input: server.stdout });
  const pending = new Map();
  let nextId = 1;
  lines.on("line", (line) => {
    if (!line.trim()) return;
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      throw new Error(`server wrote a non-JSON line: ${line.slice(0, 200)}`);
    }
    const wait = pending.get(message.id);
    if (!wait) return;
    pending.delete(message.id);
    if (message.error) wait.reject(new Error(`${message.error.code}: ${message.error.message}`));
    else wait.resolve(message.result);
  });
  server.on("exit", (code) => {
    for (const wait of pending.values()) wait.reject(new Error(`server exited ${code}: ${stderr.slice(0, 400)}`));
    pending.clear();
  });

  function send(method, params) {
    const id = nextId++;
    const payload = JSON.stringify({ jsonrpc: "2.0", id, method, params });
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`timeout waiting for ${method}`));
      }, 30_000);
      pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      });
      server.stdin.write(`${payload}\n`);
    });
  }
  function notify(method, params) {
    server.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method, params })}\n`);
  }

  try {
    const initialized = await send("initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "glyphibe-assurance-client", version: "1.0.0" },
    });
    expect(initialized.serverInfo?.name === "glyphibe", "initialize returns the server identity");
    expect(typeof initialized.protocolVersion === "string", "initialize negotiates a protocol version");
    notify("notifications/initialized");

    const tools = await send("tools/list", {});
    const names = new Set((tools.tools ?? []).map((tool) => tool.name));
    expect(names.has("learning_inspect") && names.has("learning_explain"), "tools/list exposes learning tools");
    expect(names.has("architecture") && names.has("search"), "tools/list exposes graph tools");
    expect(tools.tools.every((tool) => tool.inputSchema), "every tool publishes an input schema");

    const diff = { name: "semantic_diff", arguments: {before: "main.py", after: "helpers.py"} };
    const result = (await send("tools/call", diff)).structuredContent;
    const local = spawnSync(binary, ["--repo", work, "semantic-diff", "main.py", "helpers.py"], {encoding:"utf8"});
    expect(local.status === 0 && result.changes.length > 0 &&
      JSON.stringify(result) === JSON.stringify(JSON.parse(local.stdout)), "CLI and MCP agree on both snapshot identities and definition changes");
    diff.arguments.before_hash = result.before.content_hash;
    const question = {name: "semantics", arguments: {path: "main.py", line: 24}};
    const slice = (await send("tools/call", question)).structuredContent;
    expect(slice?.schema_version === 1 && slice.data_flow.some(link =>
      link.origin.start_line === 23 && link.read.start_line === 24), "local value origin reaches the return statement");
    question.arguments.expected_hash = slice.snapshot.content_hash;
    const scoped = await send("tools/call", { name: "learning_range", arguments: {
      path: "main.py", start_line: 4, end_line: 6,
    } });
    expect(scoped.structuredContent?.requested.start_line === 4 && scoped.structuredContent?.requested.end_line === 6 &&
      scoped.structuredContent?.effective.length > 0 && scoped.structuredContent?.coverage.complete,
      "learning_range returns requested lines, context and coverage");
    if (sourceOnly) {
      const refused = await send("tools/call", { name: "architecture", arguments: {} }).then(() => false, () => true);
      expect(refused && !existsSync(index), "source-only learning creates no index and discloses unavailable architecture");
    }

    const inspect = await send("tools/call", {
      name: "learning_inspect",
      arguments: { path: "main.py", scale: "token", line: 4, column: 4, unit: "utf16_code_unit" },
    });
    const anchor = inspect.structuredContent;
    expect(anchor?.scale === "token" && anchor.primary.start_line === 4, "learning_inspect binds the token");
    expect(anchor.symbol?.name === "calculate", "learning_inspect resolves the declaration symbol");

    const explain = await send("tools/call", {
      name: "learning_explain",
      arguments: { path: "main.py", scale: "token", line: 4, column: 4, unit: "utf16_code_unit", depth: 3, language: "en" },
    });
    expect(explain.structuredContent?.presentation?.version === 1 &&
      explain.structuredContent?.anchor?.primary?.start_line === 4 &&
      explain.structuredContent?.title === "calculate", "learning_explain includes the versioned document for the selected function");
    expect((explain.structuredContent?.sections ?? []).length >= 3, "learning_explain returns D3 sections");

    const related = await send("tools/call", {
      name: "learning_related",
      arguments: { anchor },
    });
    expect(Array.isArray(related.structuredContent), "learning_related returns an array");

    const stale = JSON.parse(JSON.stringify(anchor));
    stale.snapshot.content_hash = "not-the-current-content";
    const rejected = await send("tools/call", { name: "learning_related", arguments: { anchor: stale } }).then(
      () => null,
      (error) => error,
    );
    expect(rejected !== null, "a forged snapshot anchor is rejected over MCP");

    await appendFile(join(work, "main.py"), "\n# edited by the fixture owner\n");
    expect(await send("tools/call", diff).then(() => false, () => true), "semantic diff rejects a stale input");
    expect(await send("tools/call", question).then(() => false, () => true),
      "semantic queries reject a stale content hash after an edit");
    const edited = await send("tools/call", { name: "learning_evidence", arguments: { anchor } }).then(() => false, () => true);
    expect(edited, "source edits invalidate prior anchors");
    console.log("mcp-stdio-smoke: PASS");
  } finally {
    server.stdin.end();
    if (server.exitCode === null) {
      server.kill();
      await new Promise((resolve) => server.once("exit", resolve));
    }
  }
} finally {
  await rm(scratch, { recursive: true, force: true });
}
