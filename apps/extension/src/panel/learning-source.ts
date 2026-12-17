// SPDX-License-Identifier: MPL-2.0
import type { GitHubContext, SourceBundle } from "../shared/protocol";
import { bundleCacheIdentity, fileCacheIdentity } from "../shared/cache";
import { request } from "./api";
import type { KernelClient } from "./kernel-client";

export async function loadSource(context: GitHubContext, signal: AbortSignal): Promise<SourceBundle> {
  const requestId = crypto.randomUUID();
  const cancel = () => { void request({ type: "source/cancel", requestId }).catch(() => {}); };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    // Visible private source never establishes API ownership or persists.
    const visiblePrivate = context.source && context.privateView !== false;
    const identity = !visiblePrivate && context.source && context.owner && context.repo && context.path
      ? await fileCacheIdentity(context.owner, context.repo, context.commit ?? context.ref ?? "", context.path, context.source) : null;
    signal.throwIfAborted();
    if (identity) {
      const hit = await request<{ value: { bundle: SourceBundle } | null }>({ type: "cache/get", identity, visibility: context.privateView === false ? "public" : "private" });
      const bundle = hit.value?.bundle;
      if (bundle && bundle.coverage.complete === !context.sourcePartial && bundle.files[0]?.source === context.source) return bundle;
    }
    signal.throwIfAborted();
    const bundle = await request<SourceBundle>({ type: "source/fetch", context, scope: "file", requestId });
    signal.throwIfAborted();
    if (!bundle.files.length) throw new Error(bundle.coverage.diagnostics[0]?.message ?? "Source unavailable");
    if (visiblePrivate && bundle.visibleOnly) return bundle;
    const key = identity ?? await bundleCacheIdentity(bundle, "file", context.path);
    signal.throwIfAborted();
    if (key) void request({ type: "cache/put", identity: key, value: { bundle }, visibility: bundle.private ? "private" : "public" }).catch(() => {});
    return bundle;
  } finally { signal.removeEventListener("abort", cancel); }
}

export function observedPrefixEnd(source: string): number {
  // Rust str::lines strips one terminating newline, including CRLF.
  const breaks = source.match(/\n/g)?.length ?? 0;
  return Math.max(1, breaks + (source.endsWith("\n") ? 0 : 1));
}

export async function openLearning(kernel: KernelClient, bundle: SourceBundle) {
  const file = bundle.files[0];
  const complete = bundle.coverage.complete;
  // The DOM adapter emits only contiguous text starting at physical line one.
  const observedRanges = complete ? undefined : [{ start_line: 1, end_line: observedPrefixEnd(file.source) }];
  return kernel.call("learning/session/open", {
    repository: bundle.repository, revision: bundle.revision, file: { ...file, complete, observedRanges },
  });
}
