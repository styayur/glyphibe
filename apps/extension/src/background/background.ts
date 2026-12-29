// SPDX-License-Identifier: MPL-2.0
// Service worker: the only place that talks to GitHub. It holds the session
// token, fetches repository data, and keeps private results out of persistent
// storage unless the user opts in. No telemetry, no third-party requests.

import { API, FAILURE, GitHubError, validateToken, type TokenState } from "./credentials";
import type {
  AuthStatus,
  Cleanup,
  BackgroundEvent,
  CacheIdentity,
  CacheSummary,
  CachedRepository,
  GitHubContext,
  PanelRequest,
  SourceBundle,
} from "../shared/protocol";
import { bundleDigest, cacheKey } from "../shared/cache";
import { allEntries, cacheDelete, purgeCache, purgePrivateCache, readEntry, writeEntry } from "./storage";
import { retryDelay, SharedReads } from "./requests";
import { SourceAuthority } from "../shared/authority";
import { manifestPaths, prioritizeSources } from "../shared/repository";
import { isRateLimited } from "../shared/github-errors";
import { isExtensionPage, isGitHubContentScript } from "../shared/trust";
import {
  ByteBudget,
  SourceBudgetError,
  readUtf8Stream,
  utf8Bytes,
  type FetchedText,
  type StreamOptions,
} from "../shared/stream";


const RAW = "https://raw.githubusercontent.com";

const SUPPORTED = /\.(py|rs|js|mjs|cjs|jsx|ts|mts|cts|tsx|toml)$/i;
const LFS_MARKER = "version https://git-lfs.github.com/spec/v1";
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_FILES_DEFAULT = 300;
const MAX_TOTAL_BYTES = 24 * 1024 * 1024;

interface Settings {
  persistentCache: boolean;
}

const authority = new SourceAuthority();
const state = {
  token: null as TokenState | null,
  cleanup: { legacyToken: "pending", legacyPreference: "pending", privateCache: "pending" } as Cleanup,
  contexts: new Map<number, GitHubContext>(),
  settings: { persistentCache: false } as Settings,
  ports: new Set<chrome.runtime.Port>(),
};

// Grants live exclusively in this worker. Never read a stored credential or
// preference, even to decide whether to attempt cleanup after an upgrade.
let cacheAccess = new AbortController();
const streams = new Set<AbortController>();
let validation: AbortController | undefined;
let consentRevocation = 0;

function rotate(reason?: GitHubError) {
  authority.rotate();
  cacheAccess.abort();
  cacheAccess = new AbortController();
  for (const reader of activeReads.values()) reader.abort(reason);
  for (const controller of streams) controller.abort(reason);
  streams.clear();
}

function denyPersistence(reason?: GitHubError) {
  consentRevocation++;
  rotate(reason);
  state.settings.persistentCache = false;
}

async function setPersistence(enabled: boolean, revocation: number) {
  if (revocation !== consentRevocation) throw new Error("Consent superseded");
  if (enabled && !state.token) throw new GitHubError(FAILURE("auth_required", "Verify a token first"));
  if (!enabled || !state.settings.persistentCache) await cleanup(false);
  if (revocation !== consentRevocation) throw new Error("Consent superseded");
  state.settings.persistentCache = enabled;
  broadcast({ type: "auth", status: authStatus() });
  return { settings: { persistentCache: enabled } };
}

function authStatus(): AuthStatus {
  return {
    sourceGeneration: authority.generation,
    mode: state.token ? "token" : "anonymous",
    accountLabel: state.token ? `token-${state.token.fingerprint.slice(0, 8)}` : null,
    tokenSession: Boolean(state.token),
    cleanup: { ...state.cleanup },
    retryForget: state.cleanup.legacyToken === "failed" || (!state.token && state.cleanup.privateCache === "failed"),
    retryDisable: state.cleanup.legacyPreference === "failed" || state.cleanup.privateCache === "failed",
    persistentCache: state.settings.persistentCache,
    scopes: state.token?.scopes ?? [],
    checkedAt: state.token?.checkedAt ?? Date.now(),
  };
}

// Validate outside the queue. Forget supersedes pending validation.
// Serialize durable changes to prevent late writes restoring an old token.
let credentialIntent = 0;
let transition: Promise<unknown> = Promise.resolve();
function changeCredential<T>(apply: () => Promise<T>): Promise<T> {
  const result = transition.then(apply, apply);
  transition = result.catch(() => undefined);
  return result;
}

// Synchronous denial is independent of the serialized best-effort cleanup.
// A delayed validation, account switch or opt-in cannot outlive this point.
function revoke(reason?: GitHubError) {
  credentialIntent++;
  validation?.abort();
  validation = undefined;
  state.token = null;
  denyPersistence(reason);
  broadcast({ type: "auth", status: authStatus() });
}

async function cleanup(includeToken: boolean) {
  const tasks: [keyof Cleanup, () => Promise<void>][] = [
    ["legacyPreference", () => chrome.storage.local.remove(["settings", "tokenBlocked", "consentPending"])],
    ["privateCache", purgePrivateCache],
  ];
  if (includeToken) tasks.push(["legacyToken", async () => {
    try {
      await chrome.storage.session.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });
    } finally {
      await chrome.storage.session.remove(["token", "cacheBlocked", "workerGeneration"]);
    }
  }]);
  for (const [key] of tasks) state.cleanup[key] = "pending";
  broadcast({ type: "auth", status: authStatus() });
  const results = await Promise.allSettled(tasks.map(async ([, action]) => action()));
  results.forEach((result, i) => {
    state.cleanup[tasks[i][0]] = result.status === "fulfilled" ? "complete" : "failed";
  });
  broadcast({ type: "auth", status: authStatus() });
  if (results.some(result => result.status === "rejected")) throw new Error("Local cleanup unconfirmed");
}

async function authorize(token: string) {
  revoke();
  const intent = credentialIntent;
  const controller = new AbortController();
  validation = controller;
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    await changeCredential(() => cleanup(true));
    controller.signal.throwIfAborted();
    const next = await validateToken(token, controller.signal);
    controller.signal.throwIfAborted();
    if (intent !== credentialIntent) throw new Error("Credential change superseded");
    rotate();
    state.token = next;
    broadcast({ type: "auth", status: authStatus() });
    return { status: authStatus() };
  } finally {
    clearTimeout(timer);
    if (validation === controller) validation = undefined;
  }
}

function broadcast(event: BackgroundEvent): void {
  for (const port of state.ports) {
    try {
      port.postMessage(event);
    } catch {
      state.ports.delete(port);
    }
  }
}

// ---------- GitHub access ----------

let cooldown: { generation: string; until: number } | undefined;
async function github(path: string, init: RequestInit = {}, accept = "application/vnd.github+json"): Promise<Response> {
  init.signal?.throwIfAborted();
  const generation = authority.generation;
  if (cooldown?.generation === generation && cooldown.until > Date.now()) {
    throw new GitHubError(FAILURE("rate_limited", "GitHub API rate limit reached", cooldown.until - Date.now()));
  }
  const url = new URL(path, API);
  if (url.origin !== API) throw new GitHubError(FAILURE("forbidden", "Unexpected API origin"));
  const headers = new Headers(init.headers);
  headers.set("Accept", accept);
  headers.set("X-GitHub-Api-Version", "2022-11-28");
  if (state.token) headers.set("Authorization", `Bearer ${state.token.token}`);
  let response: Response;
  try {
    response = await fetch(url.href, { ...init, headers, cache: "no-store", redirect: "error", credentials: "omit" });
  } catch {
    if (init.signal?.aborted) throw new GitHubError(FAILURE("cancelled", "Source retrieval was cancelled"));
    throw new GitHubError(FAILURE("network", "GitHub could not be reached; check the connection"));
  }
  authority.require(generation);
  if (response.ok) return response;
  const remaining = response.headers.get("x-ratelimit-remaining");
  if (isRateLimited(response.status, remaining, response.headers.get("retry-after"))) {
    const wait = retryDelay(response.headers);
    if (wait) cooldown = { generation, until: Math.max(cooldown?.generation === generation ? cooldown.until : 0, Date.now() + wait) };
    throw new GitHubError(FAILURE("rate_limited", "GitHub API rate limit reached", wait));
  }
  if (response.status === 401) {
    // A rejected token is no longer usable; drop it and its protected cache
    // instead of leaving stale authorization in the session.
    const rejected = new GitHubError(FAILURE("auth_invalid", "GitHub rejected the token. Local access has stopped"));
    if (state.token) {
      // Shared readers observe the cancellation before the upstream promise
      // rejects. Give every subscriber the same actionable failure.
      revoke(rejected);
      await changeCredential(() => cleanup(true)).catch(() => {});
    }
    throw rejected;
  }
  if (response.status === 403 || response.status === 404) {
    throw new GitHubError(
      FAILURE(
        response.status === 403 ? "forbidden" : "not_found",
        state.token
          ? "This token cannot read the repository; Contents: Read is required"
          : "This repository is not public; a read-only token is needed",
      ),
    );
  }
  throw new GitHubError(FAILURE("network", `GitHub responded with ${response.status}`));
}

const repositoryReads = new SharedReads<{ private: boolean; defaultBranch: string }>();
function requirePrivateAccess(isPrivate: boolean | null) {
  if (isPrivate === true && !state.token) {
    throw new GitHubError(FAILURE("auth_required", "Private source retrieval requires read-only authorization"));
  }
}

function repoInfo(owner: string, repo: string, privateView: boolean | null, signal: AbortSignal) {
  // A positive page hint can deny an anonymous request, never grant one.
  requirePrivateAccess(privateView);
  const generation = authority.generation;
  return repositoryReads.read(JSON.stringify([generation, owner, repo]), signal, async (shared) => {
    const info = await fetchInfo(owner, repo, shared);
    authority.require(generation);
    requirePrivateAccess(info.private);
    return info;
  });
}

async function fetchInfo(owner: string, repo: string, signal?: AbortSignal): Promise<{ private: boolean; defaultBranch: string }> {
  const response = await github(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`, signal ? { signal } : {});
  const body = (await response.json()) as { private?: boolean; default_branch?: string };
  if (typeof body.private !== "boolean") throw new GitHubError(FAILURE("forbidden", "Repository visibility unavailable"));
  return { private: body.private, defaultBranch: body.default_branch ?? "main" };
}

interface TreeEntry {
  path: string;
  type: "blob" | "tree" | "commit";
  size?: number;
  mode?: string;
}

async function fetchTree(owner: string, repo: string, ref: string, signal?: AbortSignal): Promise<{ entries: TreeEntry[]; truncated: boolean }> {
  const response = await github(
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/trees/${encodeURIComponent(ref)}?recursive=1`,
    signal ? { signal } : {},
  );
  const body = (await response.json()) as { tree?: TreeEntry[]; truncated?: boolean };
  return { entries: body.tree ?? [], truncated: Boolean(body.truncated) };
}

async function fetchFile(
  owner: string,
  repo: string,
  ref: string,
  path: string,
  isPrivate: boolean,
  options: StreamOptions,
): Promise<FetchedText | null> {
  options.signal?.throwIfAborted();
  const encodedPath = path.split("/").map(encodeURIComponent).join("/");
  const response = isPrivate
    ? await github(
        `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodedPath}?ref=${encodeURIComponent(ref)}`,
        options.signal ? { signal: options.signal } : {},
        "application/vnd.github.raw",
      )
    : await (async () => {
        if (state.token) {
          return github(
            `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodedPath}?ref=${encodeURIComponent(ref)}`,
            options.signal ? { signal: options.signal } : {},
            "application/vnd.github.raw",
          );
        }
        const raw = await fetch(`${RAW}/${owner}/${repo}/${encodeURIComponent(ref)}/${encodedPath}`, {
          cache: "no-store",
          credentials: "omit",
          redirect: "error",
          signal: options.signal,
        }).catch(() => null);
        if (!raw) throw new GitHubError(FAILURE("network", "githubusercontent could not be reached"));
        if (raw.status === 404) throw new GitHubError(FAILURE("not_found", "File not found at this revision"));
        if (!raw.ok) throw new GitHubError(FAILURE("network", `githubusercontent responded with ${raw.status}`));
        return raw;
      })();
  let fetched: FetchedText;
  try {
    fetched = await readUtf8Stream(response, options);
  } catch (error) {
    if (error instanceof SourceBudgetError) {
      const code = error.kind === "invalid_utf8" ? "unsupported" : error.kind;
      throw new GitHubError(FAILURE(code, error.message));
    }
    if (options.signal?.aborted) throw new GitHubError(FAILURE("cancelled", "Source retrieval was cancelled"));
    throw error;
  }
  if (fetched.text.startsWith(LFS_MARKER)) {
    options.budget?.release(fetched.bytes);
    return null;
  }
  return fetched;
}

async function mapLimit<T, R>(items: T[], limit: number, run: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor++;
      results[index] = await run(items[index]);
    }
  });
  await Promise.all(workers);
  return results;
}

function isBinaryPath(path: string): boolean {
  return /\.(png|jpe?g|gif|webp|ico|bmp|pdf|zip|gz|tgz|tar|woff2?|ttf|otf|wasm|mp4|mp3|wav|so|dll|exe|bin)$/i.test(path);
}

const activeReads = new Map<string, AbortController>();

async function fetchSource(context: GitHubContext, scope: "file" | "repo", budgetFiles?: number, requestId = "legacy"): Promise<SourceBundle> {
  if (!context.owner || !context.repo) throw new GitHubError(FAILURE("not_github", "Open a GitHub file to start"));
  const owner = context.owner;
  const repo = context.repo;
  // The page already carries the visible source: no network call is needed for
  // single-file analysis, so this path works even while the API rate limit is
  // exhausted.
  if (scope === "file" && context.path && context.source && context.language) {
    const source = context.source;
    const sourceBytes = utf8Bytes(source);
    if (sourceBytes > MAX_FILE_BYTES) {
      throw new GitHubError(
        FAILURE("budget", `This file exceeds the ${MAX_FILE_BYTES} byte analysis budget`),
      );
    }
    const visible: SourceBundle = {
      repository: `${owner}/${repo}`,
      revision: context.commit ?? context.ref ?? "",
      visibleOnly: true,
      // Unknown visibility is treated as private so cached visible source is
      // never readable by another account.
      private: context.privateView !== false,
      files: [{ path: context.path, source }],
      coverage: {
        requestedFiles: 1,
        analyzedFiles: 1,
        skippedFiles: 0,
        sourceBytes,
        truncatedTree: false,
        diagnostics: [],
        complete: !context.sourcePartial,
      },
    };
    return visible;
  }
  activeReads.get(requestId)?.abort();
  const controller = new AbortController();
  activeReads.set(requestId, controller);
  try {
  const info = await repoInfo(owner, repo, context.privateView, controller.signal);
  const ref = context.commit ?? context.ref ?? info.defaultBranch ?? "";
  const diagnostics: SourceBundle["coverage"]["diagnostics"] = [];
  const base = {
    repository: `${owner}/${repo}`,
    revision: ref,
    visibleOnly: false,
    private: info.private,
    coverage: {
      requestedFiles: 0,
      analyzedFiles: 0,
      skippedFiles: 0,
      sourceBytes: 0,
      truncatedTree: false,
      diagnostics,
      complete: true,
    },
  } satisfies Partial<SourceBundle> as SourceBundle;

  if (scope === "file") {
    if (!context.path) throw new GitHubError(FAILURE("unsupported", "This page is not a file view"));
    if (context.source && context.language) {
      const source = context.source;
      const sourceBytes = utf8Bytes(source);
      if (sourceBytes > MAX_FILE_BYTES) {
        throw new GitHubError(
          FAILURE("budget", `This file exceeds the ${MAX_FILE_BYTES} byte analysis budget`),
        );
      }
      base.files = [{ path: context.path, source }];
      base.coverage.requestedFiles = 1;
      base.coverage.analyzedFiles = 1;
      base.coverage.sourceBytes = sourceBytes;
      base.visibleOnly = true;
      return base;
    }
    if (!context.language) {
      diagnostics.push({ code: "unsupported_language", message: "This file type is not analyzed by the local parser" });
      base.coverage.complete = false;
      base.files = [];
      return base;
    }
    const fetched: FetchedText | null = await fetchFile(owner, repo, ref, context.path, info.private, {
      maxBytes: MAX_FILE_BYTES, measureDecode: true,
      signal: controller.signal,
    });
    base.coverage.requestedFiles = 1;
    if (fetched === null) {
      diagnostics.push({ code: "lfs_pointer", message: "Git LFS content is not downloaded or analyzed" });
      base.coverage.skippedFiles = 1;
      base.coverage.complete = false;
      base.files = [];
      return base;
    }
    base.files = [{ path: context.path, source: fetched.text }];
    base.coverage.analyzedFiles = 1;
    base.coverage.sourceBytes = fetched.bytes;
    base.coverage.decodeMs = fetched.decodeMs;
    return base;
  }

  const files: SourceBundle["files"] = [];
  let latest = base;
  for await (const batch of repositoryBatches(context, controller.signal, false, budgetFiles, info)) {
    files.push(...batch.files);
    latest = batch;
  }
  return { ...latest, files };
  } finally {
    // Promise.all rejects on the first error. Retire sibling reads before
    // removing this batch from the credential revocation set.
    controller.abort();
    if (activeReads.get(requestId) === controller) activeReads.delete(requestId);
  }
}

// A single outstanding pull bounds memory and applies backpressure while WASM
// constructs a checkpoint. The same byte ledger covers manifest and source reads.
async function* repositoryBatches(
  context: GitHubContext, signal: AbortSignal, includeExternal: boolean, budgetFiles = MAX_FILES_DEFAULT,
  metadata?: Awaited<ReturnType<typeof repoInfo>>,
): AsyncGenerator<SourceBundle & { done: boolean }> {
  const { owner, repo } = context;
  if (!owner || !repo) throw new GitHubError(FAILURE("not_github", "Open a GitHub repository to start"));
  const info = metadata ?? await repoInfo(owner, repo, context.privateView, signal);
  requirePrivateAccess(info.private);
  const ref = context.commit ?? context.ref ?? info.defaultBranch;
  const tree = await fetchTree(owner, repo, ref, signal);
  const diagnostics: SourceBundle["coverage"]["diagnostics"] = [];
  const candidates = tree.entries.filter((entry) => entry.type === "blob" && entry.mode !== "120000" && SUPPORTED.test(entry.path) && !isBinaryPath(entry.path));
  const readable = candidates.filter((entry) => (entry.size ?? 0) <= MAX_FILE_BYTES);
  const budget = new ByteBudget(MAX_TOTAL_BYTES);
  const hints = new Set<string>();
  const manifests = new Map<string, FetchedText>();
  for (const path of ["package.json", "Cargo.toml", "pyproject.toml", "tsconfig.json"]) {
    const row = tree.entries.find((entry) => entry.path === path && entry.type === "blob" && entry.mode !== "120000" && (entry.size ?? 0) <= 65536);
    if (!row) continue;
    try {
      const file = await fetchFile(owner, repo, ref, path, info.private, { maxBytes: 65536, budget, signal });
      if (file) {
        manifests.set(path, file);
        for (const hint of manifestPaths(path, file.text)) hints.add(hint);
      }
    } catch (error) {
      if (signal.aborted || (error instanceof GitHubError && ["rate_limited", "auth_invalid", "forbidden"].includes(error.info.code))) throw error;
    }
  }
  const chosen = prioritizeSources(readable, context.path, context.source, hints, includeExternal)
    .slice(0, Math.max(1, Math.min(budgetFiles, 2000)));
  let skipped = candidates.length - chosen.length;
  if (skipped) diagnostics.push({ code: "budget", message: `${skipped} supported file(s) outside the file or size budget` });
  if (tree.truncated) diagnostics.push({ code: "tree_truncated", message: "GitHub truncated the tree" });
  const submodules = tree.entries.filter((entry) => entry.type === "commit").length;
  if (submodules) diagnostics.push({ code: "submodules_skipped", message: `${submodules} submodule(s) not traversed` });
  let offset = 0;
  let analyzed = 0;
  let exhausted = false;
  do {
    const size = offset === 0 ? 3 : 32;
    const items = chosen.slice(offset, offset + size);
    offset += items.length;
    const rows = await mapLimit(items, 6, async ({ path }) => {
      if (exhausted) return null;
      try {
        const file = manifests.get(path) ?? await fetchFile(owner, repo, ref, path, info.private, { maxBytes: MAX_FILE_BYTES, budget, signal });
        return file && { path, source: file.text };
      } catch (error) {
        if (signal.aborted || !(error instanceof GitHubError) || !["not_found", "unsupported", "budget"].includes(error.info.code)) throw error;
        if (error.info.code === "budget" && /cumulative/i.test(error.info.message)) exhausted = true;
        return null;
      }
    });
    signal.throwIfAborted();
    const files = rows.filter((row): row is NonNullable<typeof row> => row !== null);
    analyzed += files.length;
    skipped += items.length - files.length;
    if (exhausted) {
      skipped += chosen.length - offset;
      diagnostics.push({ code: "budget", message: "Cumulative source byte budget reached" });
    }
    const done = exhausted || offset >= chosen.length;
    yield {
      repository: `${owner}/${repo}`, revision: ref, private: info.private, visibleOnly: false, files, done,
      coverage: { requestedFiles: candidates.length, analyzedFiles: analyzed, skippedFiles: skipped, sourceBytes: budget.total,
        truncatedTree: tree.truncated, complete: done && !tree.truncated && !skipped && !submodules, diagnostics: [...diagnostics] },
    };
  } while (offset < chosen.length && !exhausted);
}

function connectRepository(port: chrome.runtime.Port): void {
  let stream: ReturnType<typeof repositoryBatches> | null = null;
  const controller = new AbortController();
  streams.add(controller);
  // Bind once at connection time. A later
  // account switch must invalidate this port, even before its first batch.
  const origin = authority.generation;
  let pending = false;
  port.onDisconnect.addListener(() => {
    streams.delete(controller);
    controller.abort();
    void stream?.return(undefined).catch(() => undefined);
  });
  port.onMessage.addListener(async (message: { context?: GitHubContext; includeExternal?: boolean; next?: boolean }) => {
    if (pending) return;
    pending = true;
    try {
      const generation = origin;
      controller.signal.throwIfAborted();
      if (message.context && !stream) stream = repositoryBatches(message.context, controller.signal, Boolean(message.includeExternal));
      if (!stream) throw new Error("No source session");
      authority.require(generation);
      const item = await stream.next();
      authority.require(generation);
      if (!controller.signal.aborted && !item.done) port.postMessage({ batch: { ...item.value, sourceGeneration: generation } });
    } catch (error) {
      const wasAborted = controller.signal.aborted;
      controller.abort();
      streams.delete(controller);
      if (wasAborted && !(error instanceof GitHubError)) port.disconnect();
      else port.postMessage({ error: error instanceof GitHubError ? error.info.message : "Source retrieval failed" });
    } finally {
      pending = false;
    }
  });
}

// ---------- IndexedDB cache ----------

function ownedByCurrentAccount(entry: CachedRepository): boolean {
  if (entry.visibility !== "private") return entry.visibility === "public" && !entry.account;
  return state.settings.persistentCache && Boolean(state.token) && entry.account === state.token?.fingerprint &&
    entry.sourceGeneration === authority.generation;
}

async function cacheList(): Promise<CacheSummary[]> {
  const generation = authority.generation;
  const entries = await allEntries();
  authority.require(generation);
  return entries.filter((entry) => entry.format === 2 && ownedByCurrentAccount(entry))
    .map((entry): CacheSummary => entry.visibility === "private"
      ? { key: entry.key, bytes: entry.bytes, visibility: "private" }
      : { ...entry, visibility: "public" });
}

async function cacheGet(identity: CacheIdentity, visibility?: "private" | "public"): Promise<unknown> {
  const generation = authority.generation;
  const keys = [await cacheKey(identity)];
  if (state.token) keys.push(await cacheKey(identity, state.token.fingerprint));
  for (const key of keys) {
    const entry = await readEntry(key);
    if (!entry || entry.format !== 2 || (visibility && entry.visibility !== visibility) || !ownedByCurrentAccount(entry)) continue;
    const bundle = entry.value?.bundle;
    if (!bundle || bundle.private !== (entry.visibility === "private")) continue;
    // A modified or partially written value is discarded instead of being
    // served as source evidence.
    if ((await bundleDigest(bundle)) !== entry.bundleHash) {
      await cacheDelete(key);
      continue;
    }
    if (!ownedByCurrentAccount(entry)) continue;
    if (entry.visibility === "private") {
      authority.require(generation);
      if (bundle.sourceGeneration !== generation || bundle.visibleOnly ||
          bundle.repository !== `${identity.owner}/${identity.repo}` || bundle.revision !== identity.revision) continue;
      // Metadata alone does not prove Contents access. Recheck the exact
      // revision before releasing private source, even on a digest hit.
      const path = [identity.owner, identity.repo, "git", "trees", identity.revision].map(encodeURIComponent).join("/");
      const controller = new AbortController();
      const signal = cacheAccess.signal;
      const stop = () => controller.abort();
      const timer = setTimeout(stop, 15_000);
      signal.addEventListener("abort", stop, { once: true });
      try {
        const proof = await github("/repos/" + path, { signal: controller.signal });
        void proof.body?.cancel().catch(() => {});
        controller.signal.throwIfAborted();
      } finally {
        clearTimeout(timer);
        signal.removeEventListener("abort", stop);
      }
    }
    authority.require(generation);
    return { bundle: { ...bundle, sourceGeneration: generation } };
  }
  return null;
}

async function cachePut(identity: CacheIdentity, value: unknown, visibility: "public" | "private"): Promise<boolean> {
  const generation = authority.generation;
  const signal = cacheAccess.signal;
  const bundle = (value as { bundle?: SourceBundle } | null)?.bundle;
  if (!bundle) throw new GitHubError(FAILURE("internal", "Cache value is not a source bundle"));
  if (visibility === "private" || bundle.sourceGeneration) authority.require(bundle.sourceGeneration);
  if (visibility === "private" && !state.settings.persistentCache) {
    throw new GitHubError(FAILURE("forbidden", "Private results are session-only until persistent cache is enabled"));
  }
  if (visibility === "private" && !state.token) {
    throw new GitHubError(FAILURE("forbidden", "Private results require a session token before they can be stored"));
  }
  if (bundle.private !== (visibility === "private")) throw new Error("Source visibility mismatch");
  if (visibility === "private") {
    authority.require(bundle.sourceGeneration);
    if (bundle.repository !== `${identity.owner}/${identity.repo}` || bundle.revision !== identity.revision) return false;
    // A signed-in page and the extension token can represent different people.
    // Only authenticated API reads establish the account for a persistent private bundle.
    if (bundle.visibleOnly) return false;
  }
  const account = state.token?.fingerprint ?? null;
  const key = await cacheKey(identity, visibility === "private" ? account : null);
  const entry = {
    key,
    format: 2 as const,
    owner: identity.owner,
    repo: identity.repo,
    revision: identity.revision,
    scope: identity.scope,
    path: identity.path,
    contentHash: identity.contentHash,
    bundleHash: await bundleDigest(bundle),
    visibility,
    account: visibility === "private" ? account : null,
    ...(visibility === "private" ? { sourceGeneration: generation } : {}),
    bytes: utf8Bytes(JSON.stringify({ bundle })),
    updatedAt: Date.now(),
    persistent: visibility === "public" || state.settings.persistentCache,
    value: { bundle },
  };
  authority.require(generation);
  signal.throwIfAborted();
  const stored = await writeEntry(entry, signal);
  authority.require(generation);
  return stored;
}

// ---------- message routing ----------

function latestContextTab(): number | null {
  let best: { id: number; at: number } | null = null;
  for (const [id, context] of state.contexts) {
    if (!best || context.discoveredAt > best.at) best = { id, at: context.discoveredAt };
  }
  return best?.id ?? null;
}

async function activeContext(): Promise<GitHubContext | null> {  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id && tab.url?.startsWith("https://github.com/")) {
    const cached = state.contexts.get(tab.id);
    if (cached) return cached;
    try {
      const response = (await chrome.tabs.sendMessage(tab.id, { type: "context/request" })) as {
        context?: GitHubContext | null;
      };
      if (response?.context) return response.context;
    } catch {
      // fall through to the most recent known GitHub context
    }
  }
  // The side panel is a separate surface; keep the latest GitHub context when
  // focus moves to the panel itself or to a non-GitHub tab.
  let latest: GitHubContext | null = null;
  for (const context of state.contexts.values()) {
    if (!latest || context.discoveredAt > latest.discoveredAt) latest = context;
  }
  return latest;
}

async function handle(request: PanelRequest): Promise<unknown> {
  // Anonymous reading need not wait for disk. Grants always queue behind
  // startup cleanup and independently require their own successful purge.
  switch (request.type) {
    case "context/request":
      return { context: await activeContext() };
    case "context/highlight": {
      // Prefer the page that produced the active context: in real use the
      // side panel is not a tab, but automation (and tab switching) can make
      // an unrelated tab active.
      let tabId = latestContextTab();
      if (tabId == null) {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        tabId = tab?.id ?? null;
      }
      if (request.url) {
        const match = [...state.contexts].find(([, context]) => context.url === request.url);
        if (!match) return { highlighted: false };
        tabId = match[0];
      }
      if (tabId == null) return { highlighted: false };
      await chrome.tabs
        .sendMessage(tabId, { type: "context/highlight", startLine: request.startLine, endLine: request.endLine, reveal: request.reveal, url: request.url })
        .catch(() => undefined);
      return { highlighted: true };
    }
    case "source/fetch": {
      const generation = authority.generation;
      const bundle = await fetchSource(request.context, request.scope, request.budgetFiles, request.requestId);
      authority.require(generation);
      return { ...bundle, sourceGeneration: generation };
    }
    case "source/cancel":
      activeReads.get(request.requestId ?? "legacy")?.abort();
      return { cancelled: activeReads.has(request.requestId ?? "legacy") };
    case "auth/set": {
      const token = request.token.trim();
      if (!token) throw new GitHubError(FAILURE("auth_invalid", "Token is empty"));
      return authorize(token);
    }
    case "auth/clear":
      revoke();
      await changeCredential(() => cleanup(true));
      return { status: authStatus() };
    case "auth/status":
      return { status: authStatus() };
    case "settings/persistentCache": {
      const enabled = request.enabled === true;
      if (enabled) authority.require(request.sourceGeneration);
      if (!enabled) {
        denyPersistence();
        broadcast({ type: "auth", status: authStatus() });
      }
      const revocation = consentRevocation;
      return changeCredential(() => setPersistence(enabled, revocation));
    }
    case "cache/list":
      return { entries: await cacheList() };
    case "cache/delete":
      await cacheDelete(request.key);
      return { deleted: request.key };
    case "cache/purge":
      cacheAccess.abort();
      cacheAccess = new AbortController();
      await purgeCache();
      return { purged: true };
    case "cache/get":
      return { value: await cacheGet(request.identity, request.visibility) };
    case "cache/put":
      return { stored: await cachePut(request.identity, request.value, request.visibility) };
    default:
      throw new GitHubError(FAILURE("internal", "Unknown request"));
  }
}

chrome.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
  const value = message as { type?: string } | null;
  if (value?.type === "context/report") {
    if (!isGitHubContentScript(sender, chrome.runtime.id)) return false;
    const tabId = sender.tab?.id;
    if (tabId != null) {
      const context = (message as { context?: GitHubContext | null }).context ?? null;
      if (context) state.contexts.set(tabId, context);
      else state.contexts.delete(tabId);
      broadcast({ type: "context", context });
    }
    sendResponse({ ok: true });
    return false;
  }
  if (typeof value?.type === "string") {
    if (!isExtensionPage(sender, chrome.runtime.id)) return false;
    void handle(value as PanelRequest)
      .then((data) => sendResponse({ ok: true, data }))
      .catch((error: unknown) => {
        const info = error instanceof GitHubError ? error.info : FAILURE("internal",
          value.type === "auth/set" ? "Token verification failed" :
          error instanceof Error && error.message === "Source authorization changed" ? error.message : "Request failed");
        sendResponse({ ok: false, error: info });
      });
    return true;
  }
  return false;
});

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== "panel" && port.name !== "repository") return;
  if (!isExtensionPage(port.sender ?? {}, chrome.runtime.id)) {
    port.disconnect();
    return;
  }
  if (port.name === "repository") { connectRepository(port); return; }
  state.ports.add(port);
  port.onDisconnect.addListener(() => state.ports.delete(port));
});

chrome.tabs.onRemoved.addListener((tabId) => state.contexts.delete(tabId));

// ---------- startup ----------

void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
void changeCredential(() => cleanup(true)).catch(() => {
  // Per-store failures are reported via auth/status and remain retryable.
});
