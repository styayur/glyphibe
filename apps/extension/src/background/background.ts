// SPDX-License-Identifier: MPL-2.0
// Service worker: the only place that talks to GitHub. It holds the session
// token, fetches repository data, and keeps private results out of persistent
// storage unless the user opts in. No telemetry, no third-party requests.

import type {
  ApiError,
  AuthStatus,
  BackgroundEvent,
  CacheIdentity,
  CachedRepository,
  GitHubContext,
  PanelRequest,
  SourceBundle,
} from "../shared/protocol";
import { bundleDigest, cacheKey } from "../shared/cache";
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

const API = "https://api.github.com";
const RAW = "https://raw.githubusercontent.com";
const DB_VERSION = 2;
const SUPPORTED = /\.(py|rs|js|mjs|cjs|jsx|ts|mts|cts|tsx|toml)$/i;
const LFS_MARKER = "version https://git-lfs.github.com/spec/v1";
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_FILES_DEFAULT = 300;
const MAX_TOTAL_BYTES = 24 * 1024 * 1024;
const FAILURE = (code: ApiError["code"], message: string, retryAfter?: number): ApiError => ({
  code,
  message,
  retryAfter,
});

interface TokenState {
  token: string;
  fingerprint: string;
  login: string;
  scopes: string[];
  checkedAt: number;
}

interface Settings {
  persistentCache: boolean;
}

const authority = new SourceAuthority();
const state = {
  token: null as TokenState | null,
  tokenBlocked: false,
  retryForget: false,
  retryDisable: false,
  contexts: new Map<number, GitHubContext>(),
  settings: { persistentCache: false } as Settings,
  ports: new Set<chrome.runtime.Port>(),
};

// ---------- storage helpers ----------

function sessionArea(): chrome.storage.StorageArea {
  return chrome.storage.session;
}

async function setPersistence(enabled: boolean) {
  if (enabled) {
    if (!state.settings.persistentCache) await purgePrivateCache();
    await chrome.storage.local.set({ settings: { persistentCache: true } });
    // Only explicit consent after cleanup can lift a failed opt-out.
    try {
      await sessionArea().set({ cacheBlocked: false });
    } catch (error) {
      // A previous opt-out may have saved only the local preference.
      // Undo the partial grant before a new worker can restore it.
      await setPersistence(false);
      throw error;
    }
    state.settings.persistentCache = true;
    state.retryDisable = false;
    broadcast({ type: "auth", status: authStatus() });
  } else {
    authority.rotate();
    state.settings.persistentCache = false;
    broadcast({ type: "auth", status: authStatus() });
    state.retryDisable = true;
    try {
      // Independent of local preference writes. Still try both primary
      // operations if the fallback store is unavailable.
      await sessionArea().set({ cacheBlocked: true }).catch(() => {});
      try {
        await chrome.storage.local.set({ settings: { persistentCache: false } });
      } catch (error) {
        await chrome.storage.local.remove("settings").catch(() => {});
        throw error;
      } finally {
        await purgePrivateCache();
      }
      state.retryDisable = false;
    } finally {
      broadcast({ type: "auth", status: authStatus() });
    }
  }
  return { settings: { persistentCache: enabled } };
}

async function fingerprintOf(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest).slice(0, 8), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function authStatus(): AuthStatus {
  return {
    sourceGeneration: authority.generation,
    mode: state.token ? "token" : "anonymous",
    accountLabel: state.token ? `token-${state.token.fingerprint.slice(0, 8)}` : null,
    tokenSession: Boolean(state.token),
    retryForget: state.retryForget,
    retryDisable: state.retryDisable,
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

async function invalidateToken(): Promise<void> {
  authority.rotate();
  state.token = null;
  broadcast({ type: "auth", status: authStatus() });
  state.retryForget = true;
  try {
    // Record a denial outside the session before attempting deletion.
    // Never put a credential or account identifier in local storage.
    if (!state.tokenBlocked) {
      state.tokenBlocked = await chrome.storage.local.set({ tokenBlocked: true }).then(() => true, () => false);
    }
    try {
      await sessionArea().remove("token");
    } catch (error) {
      if (!state.tokenBlocked) await sessionArea().set({ token: null }).catch(() => {});
      throw error;
    } finally {
      await purgePrivateCache();
    }
    state.retryForget = false;
  } finally {
    broadcast({ type: "auth", status: authStatus() });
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

class GitHubError extends Error {
  constructor(readonly info: ApiError) {
    super(info.message);
  }
}

async function github(path: string, init: RequestInit = {}, accept = "application/vnd.github+json"): Promise<Response> {
  const generation = authority.generation;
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
    const reset = Number(response.headers.get("x-ratelimit-reset"));
    const retry = Number(response.headers.get("retry-after"));
    const wait = Number.isFinite(retry) && retry > 0 ? retry * 1000 :
      Number.isFinite(reset) && reset > 0 ? Math.max(0, reset * 1000 - Date.now()) : undefined;
    throw new GitHubError(FAILURE("rate_limited", "GitHub API rate limit reached", wait));
  }
  if (response.status === 401) {
    // A rejected token is no longer usable; drop it and its protected cache
    // instead of leaving stale authorization in the session.
    const hadToken = Boolean(state.token);
    if (hadToken) await changeCredential(async () => {
      authority.require(generation);
      await invalidateToken();
    });
    throw new GitHubError(
      FAILURE(
        "auth_invalid",
        hadToken
          ? "The token was rejected by GitHub and was cleared from this session"
          : "The token was rejected by GitHub",
      ),
    );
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

async function validateToken(token: string, signal?: AbortSignal): Promise<TokenState> {
  const response = await fetch(`${API}/user`, {
    signal,
    credentials: "omit",
    redirect: "error",
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "X-GitHub-Api-Version": "2022-11-28",
    },
    cache: "no-store",
  });
  if (!response.ok) {
    throw new GitHubError(
      response.status === 401
        ? FAILURE("auth_invalid", "The token was rejected by GitHub")
        : FAILURE("network", `GitHub responded with ${response.status}`),
    );
  }
  const user = (await response.json()) as { login?: string };
  return {
    token,
    fingerprint: await fingerprintOf(token),
    login: user.login ?? "unknown",
    scopes: (response.headers.get("x-oauth-scopes") ?? "").split(",").map((scope) => scope.trim()).filter(Boolean),
    checkedAt: Date.now(),
  };
}

async function repoInfo(owner: string, repo: string, signal?: AbortSignal): Promise<{ private: boolean; defaultBranch: string }> {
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
  const info = await repoInfo(owner, repo, controller.signal);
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
  const info = metadata ?? await repoInfo(owner, repo, signal);
  if (info.private && !state.token) throw new GitHubError(FAILURE("auth_required", "Repository analysis requires read-only authorization"));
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
  // Bind once at connection time, after any session restoration. A later
  // account switch must invalidate this port, even before its first batch.
  const origin = initialized.then((ok) => ok ? authority.generation : null);
  let pending = false;
  port.onDisconnect.addListener(() => {
    controller.abort();
    void stream?.return(undefined).catch(() => undefined);
  });
  port.onMessage.addListener(async (message: { context?: GitHubContext; includeExternal?: boolean; next?: boolean }) => {
    if (pending) return;
    pending = true;
    try {
      const generation = await origin;
      if (!generation) throw new Error("Session initialization failed");
      controller.signal.throwIfAborted();
      if (message.context && !stream) stream = repositoryBatches(message.context, controller.signal, Boolean(message.includeExternal));
      if (!stream) throw new Error("No source session");
      authority.require(generation);
      const item = await stream.next();
      authority.require(generation);
      if (!controller.signal.aborted && !item.done) port.postMessage({ batch: { ...item.value, sourceGeneration: generation } });
    } catch (error) {
      if (!controller.signal.aborted) port.postMessage({ error: error instanceof Error ? error.message : "Source retrieval failed" });
    } finally {
      pending = false;
    }
  });
}

// ---------- IndexedDB cache ----------

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("glyphibe", DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      // Version 1 keys were repository-scoped only; recreate the store so a
      // legacy entry can never be selected for a different file or account.
      if (db.objectStoreNames.contains("entries")) db.deleteObjectStore("entries");
      db.createObjectStore("entries", { keyPath: "key" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

type StoredEntry = CachedRepository & { value?: { bundle?: SourceBundle } };

async function allEntries(): Promise<StoredEntry[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const request = db.transaction("entries", "readonly").objectStore("entries").getAll();
    request.onsuccess = () => resolve(request.result as StoredEntry[]);
    request.onerror = () => reject(request.error);
  });
}

function ownedByCurrentAccount(entry: StoredEntry): boolean {
  if (entry.visibility !== "private") return true;
  return state.settings.persistentCache && Boolean(state.token) && entry.account === state.token?.fingerprint;
}

async function cacheList(): Promise<CachedRepository[]> {
  return (await allEntries())
    .filter((entry) => entry.format === 2 && ownedByCurrentAccount(entry))
    .map((entry) => {
      const copy = { ...entry };
      delete copy.value;
      return copy;
    });
}

async function cacheDelete(key: string): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction("entries", "readwrite");
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error("Cache deletion aborted"));
    tx.objectStore("entries").delete(key);
  });
}

async function readEntry(key: string): Promise<StoredEntry | null> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const request = db.transaction("entries", "readonly").objectStore("entries").get(key);
    request.onsuccess = () => resolve((request.result as StoredEntry | undefined) ?? null);
    request.onerror = () => reject(request.error);
  });
}

async function cacheGet(identity: CacheIdentity, visibility?: "private" | "public"): Promise<unknown> {
  const generation = authority.generation;
  const keys = [await cacheKey(identity)];
  if (state.token) keys.push(await cacheKey(identity, state.token.fingerprint));
  for (const key of keys) {
    const entry = await readEntry(key);
    if (!entry || entry.format !== 2 || (visibility && entry.visibility !== visibility) || !ownedByCurrentAccount(entry)) continue;
    const bundle = entry.value?.bundle;
    if (!bundle) continue;
    // A modified or partially written value is discarded instead of being
    // served as source evidence.
    if ((await bundleDigest(bundle)) !== entry.bundleHash) {
      await cacheDelete(key);
      continue;
    }
    if (!ownedByCurrentAccount(entry)) continue;
    if (entry.visibility === "private") authority.require(generation);
    return { bundle: { ...bundle, sourceGeneration: generation } };
  }
  return null;
}

async function cachePut(identity: CacheIdentity, value: unknown, visibility: "public" | "private"): Promise<boolean> {
  if (visibility === "private" && !state.settings.persistentCache) {
    throw new GitHubError(FAILURE("forbidden", "Private results are session-only until persistent cache is enabled"));
  }
  if (visibility === "private" && !state.token) {
    throw new GitHubError(FAILURE("forbidden", "Private results require a session token before they can be stored"));
  }
  const bundle = (value as { bundle?: SourceBundle } | null)?.bundle;
  if (!bundle) throw new GitHubError(FAILURE("internal", "Cache value is not a source bundle"));
  if (bundle.private !== (visibility === "private")) throw new Error("Source visibility mismatch");
  if (visibility === "private") {
    authority.require(bundle.sourceGeneration);
    // A signed-in page and the extension token can represent different people.
    // Only authenticated API reads establish the account for a persistent private bundle.
    if (bundle.visibleOnly) return false;
  }
  const account = state.token?.fingerprint ?? null;
  const key = await cacheKey(identity, visibility === "private" ? account : null);
  const entry: StoredEntry = {
    key,
    format: 2,
    owner: identity.owner,
    repo: identity.repo,
    revision: identity.revision,
    scope: identity.scope,
    path: identity.path,
    contentHash: identity.contentHash,
    bundleHash: await bundleDigest(bundle),
    visibility,
    account: visibility === "private" ? account : null,
    bytes: JSON.stringify(value).length,
    updatedAt: Date.now(),
    persistent: visibility === "public" || state.settings.persistentCache,
    value: { bundle },
  };
  const db = await openDb();
  if (visibility === "private") {
    authority.require(bundle.sourceGeneration);
    if (!state.settings.persistentCache || state.token?.fingerprint !== account) return false;
  }
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction("entries", "readwrite");
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error("Cache write aborted"));
    tx.objectStore("entries").put(entry);
  });
  return true;
}

async function purgePrivateCache(): Promise<void> {
  for (const entry of await allEntries()) {
    if (entry.visibility === "private") await cacheDelete(entry.key);
  }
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
  // Listeners must register synchronously. State-dependent messages wait for
  // the original settings, credential and private cache cleanup first.
  if (request.type !== "context/request" && request.type !== "context/highlight" &&
    !(await initialized)) {
    throw new GitHubError(FAILURE("internal", "Session initialization failed"));
  }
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
      const intent = ++credentialIntent;
      const next = await validateToken(token, AbortSignal.timeout(15_000));
      return changeCredential(async () => {
        if (intent !== credentialIntent) throw new Error("Credential change superseded");
        // Forget may have removed the session but failed to delete private rows.
        if (!state.token) await purgePrivateCache();
        else if (state.token.fingerprint !== next.fingerprint) await invalidateToken();
        if (intent !== credentialIntent) throw new Error("Credential change superseded");
        await sessionArea().set({ token });
        // A forget or replacement can arrive while Chrome is writing. The
        // queue still owns storage here, so no newer write can be erased.
        if (intent !== credentialIntent) {
          await invalidateToken();
          throw new Error("Credential change superseded");
        }
        if (state.tokenBlocked) {
          await chrome.storage.local.set({ tokenBlocked: false });
          state.tokenBlocked = false;
          if (intent !== credentialIntent) {
            await invalidateToken();
            throw new Error("Credential change superseded");
          }
        }
        state.retryForget = false;
        authority.rotate();
        state.token = next;
        broadcast({ type: "auth", status: authStatus() });
        return { status: authStatus() };
      });
    }
    case "auth/clear":
      credentialIntent++;
      await changeCredential(invalidateToken);
      return { status: authStatus() };
    case "auth/status":
      return { status: authStatus() };
    case "settings/persistentCache":
      return changeCredential(() => setPersistence(request.enabled === true));
    case "cache/list":
      return { entries: await cacheList() };
    case "cache/delete":
      await cacheDelete(request.key);
      return { deleted: request.key };
    case "cache/purge":
      for (const entry of await cacheList()) await cacheDelete(entry.key);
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
        const info = error instanceof GitHubError ? error.info : FAILURE("internal", error instanceof Error ? error.message : "Unexpected failure");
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

async function startup(): Promise<void> {
  const [stored, local] = await Promise.all([
    sessionArea().setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" }).then(() => sessionArea().get(["token", "cacheBlocked"])),
    chrome.storage.local.get(["settings", "tokenBlocked"]),
    chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {}),
  ]);
  const settings = local.settings as Partial<Settings> | undefined;
  state.settings.persistentCache = settings?.persistentCache === true && stored.cacheBlocked !== true;
  state.retryDisable = settings?.persistentCache === true && stored.cacheBlocked === true;
  state.tokenBlocked = local.tokenBlocked === true;
  if (state.tokenBlocked) {
    state.retryForget = Boolean(stored.token);
  } else if (typeof stored.token === "string" && stored.token) {
    try {
      state.token = await validateToken(stored.token, AbortSignal.timeout(15_000));
      authority.rotate();
    } catch {
      await invalidateToken().catch(() => {});
      return;
    }
  }
  if (!state.settings.persistentCache || !state.token) {
    // Both reads and writes are gated. Leave cleanup actions reachable.
    try {
      await purgePrivateCache();
    } catch {
      if (!state.token) state.retryForget = true;
      if (!state.settings.persistentCache) state.retryDisable = true;
    }
  }
  if (state.token) broadcast({ type: "auth", status: authStatus() });
}

// Convert rejection to a closed gate even when the worker wakes without a panel.
const initialized = startup().then(() => true, () => false);

