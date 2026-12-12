// SPDX-License-Identifier: MPL-2.0
import type { GitHubContext, SourceBundle } from "../shared/protocol";
import type { LearningAnchor } from "../shared/learning";
import type { SourceSpan } from "../shared/graph";
import { loadSource } from "./learning-source";
import { KernelClient } from "./kernel-client";
import { RequestError } from "./api";

// A literal import supplies candidate files only. The Rust resolver determines
// whether the selected occurrence has a unique declaration in that source.
export function importCandidates(anchor: LearningAnchor, source: string): string[] {
  const symbol = anchor.symbol;
  const span = symbol?.kind === "import" && symbol.span ? symbol.span : anchor.primary;
  const path = anchor.snapshot.path;
  if (span.path !== path || anchor.scale !== "token") return [];
  const line = source.split("\n", span.start_line)[span.start_line - 1] ?? "";
  const js = /^\s*(?:import\s+[^;]*?\s+from\s+|import\s*)["'](\.{1,2}\/[\w./-]+)["']\s*;?\s*$/.exec(line);
  const py = /^\s*from\s+(\.+)([\w.]+)\s+import\s+/.exec(line);
  if (!js && !py) return [];
  const directory = path.split("/").slice(0, -1);
  function resolve(relative: string) {
    const parts = [...directory];
    for (const part of relative.split("/")) {
      if (part === "..") { if (!parts.length) return ""; parts.pop(); }
      else if (part && part !== ".") parts.push(part);
    }
    return parts.join("/");
  }
  if (js) {
    const candidate = resolve(js[1]);
    if (!candidate) return [];
    if (/\.(?:[mc]?[tj]sx?)$/.test(candidate)) return [candidate];
    if (/\.[^/]+$/.test(candidate)) return [];
    const suffix = path.split(".").pop() ?? "js";
    return [candidate + "." + suffix, candidate + "/index." + suffix];
  }
  const candidate = resolve("../".repeat(py![1].length - 1) + py![2].replaceAll(".", "/"));
  return candidate ? [candidate + ".py", candidate + "/__init__.py"] : [];
}

export async function declarationContext(context: GitHubContext, anchor: LearningAnchor, bundle: SourceBundle,
  candidates: string[], signal: AbortSignal): Promise<{ span?: SourceSpan; module?: string }> {
  const files: SourceBundle["files"] = [];
  for (const path of candidates) {
    signal.throwIfAborted();
    try {
      const fetched = await loadSource({ ...context, path, source: null, sourcePartial: false }, signal);
      if (fetched.repository !== bundle.repository || fetched.revision !== bundle.revision ||
        (fetched.private && fetched.sourceGeneration !== bundle.sourceGeneration)) throw new Error("Source snapshot changed");
      files.push(...fetched.files.filter((file) => file.path === path));
    } catch (error) { if (!(error instanceof RequestError && error.info.code === "not_found")) throw error; }
  }
  signal.throwIfAborted();
  if (files.length !== 1) return {};
  const worker = new KernelClient();
  const cancel = () => worker.cancel();
  signal.addEventListener("abort", cancel, { once: true });
  try {
    await worker.call("session/new", { repository: bundle.repository, revision: bundle.revision });
    signal.throwIfAborted();
    await worker.call("session/add", { files: [bundle.files[0], files[0]] });
    signal.throwIfAborted();
    await worker.call("session/finish", { maxFiles: 2, maxFileBytes: 2097152, maxTotalBytes: 4194304 });
    signal.throwIfAborted();
    const reference = await worker.call<LearningAnchor>("learning/inspect", { scale: "token", path: anchor.snapshot.path,
      line: anchor.primary.start_line, column: anchor.primary.start_column - 1, unit: "utf8_byte" });
    const symbol = reference.symbol;
    if (symbol?.resolved && symbol.span?.path === files[0].path) return { span: symbol.span };
    return { module: files[0].path };
  } finally { signal.removeEventListener("abort", cancel); worker.cancel(); }
}
