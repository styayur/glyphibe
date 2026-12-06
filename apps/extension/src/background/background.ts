// SPDX-License-Identifier: MPL-2.0
// Service worker: the only place that talks to GitHub. It holds the session
// token, fetches repository data, and keeps private results out of persistent
// storage unless the user opts in. No telemetry, no third-party requests.

import type {
  ApiError,
  AuthStatus,
  BackgroundEvent,
  CachedRepository,
  GitHubContext,
  PanelRequest,
  SourceBundle,
} from "../shared/protocol";

const API = "https://api.github.com";
const RAW = "https://raw.githubusercontent.com";
const SUPPORTED = /\.(py|rs|js|mjs|cjs|jsx|ts|mts|cts|tsx)$/i;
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

const state = {
  token: null as TokenState | null,
  contexts: new Map<number, GitHubContext>(),
  settings: { persistentCache: false } as Settings,
  ports: new Set<chrome.runtime.Port>(),
};

// ---------- storage helpers ----------

function sessionArea(): chrome.storage.StorageArea {
  return chrome.storage.session;
}

async function persistToken(token: string | null): Promise<void> {
  if (token) await sessionArea().set({ token });
  else await sessionArea().remove("token");
}

async function loadSettings(): Promise<void> {
  const stored = await chrome.storage.local.get("settings");
  const settings = stored.settings as Partial<Settings> | undefined;
  state.settings = { persistentCache: Boolean(settings?.persistentCache) };
}

async function saveSettings(): Promise<void> {
  await chrome.storage.local.set({ settings: state.settings });
}

async function fingerprintOf(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest).slice(0, 8), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function authStatus(): AuthStatus {
  return {
    mode: state.token ? "token" : "anonymous",
    accountLabel: state.token ? `token-${state.token.fingerprint.slice(0, 8)}` : null,
    tokenSession: Boolean(state.token),
    persistentCache: state.settings.persistentCache,
    scopes: state.token?.scopes ?? [],
    checkedAt: state.token?.checkedAt ?? Date.now(),
  };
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
  const headers = new Headers(init.headers);
  headers.set("Accept", accept);
  headers.set("X-GitHub-Api-Version", "2022-11-28");
  if (state.token) headers.set("Authorization", `Bearer ${state.token.token}`);
  let response: Response;
  try {
    response = await fetch(path.startsWith("http") ? path : `${API}${path}`, { ...init, headers, cache: "no-store" });
  } catch {
    throw new GitHubError(FAILURE("network", "GitHub could not be reached; check the connection"));
  }
  if (response.ok) return response;
  const remaining = response.headers.get("x-ratelimit-remaining");
  if ((response.status === 403 || response.status === 429) && remaining === "0") {
    const reset = Number(response.headers.get("x-ratelimit-reset"));
    const wait = Number.isFinite(reset) ? Math.max(0, reset * 1000 - Date.now()) : undefined;
    throw new GitHubError(FAILURE("rate_limited", "GitHub API rate limit reached", wait));
  }
  if (response.status === 401) throw new GitHubError(FAILURE("auth_invalid", "The token was rejected by GitHub"));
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

async function validateToken(token: string): Promise<TokenState> {
  const response = await fetch(`${API}/user`, {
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

async function repoInfo(owner: string, repo: string): Promise<{ private: boolean; defaultBranch: string }> {
  const response = await github(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`);
  const body = (await response.json()) as { private?: boolean; default_branch?: string };
  return { private: Boolean(body.private), defaultBranch: body.default_branch ?? "main" };
}

interface TreeEntry {
  path: string;
  type: "blob" | "tree" | "commit";
  size?: number;
  mode?: string;
}

async function fetchTree(owner: string, repo: string, ref: string): Promise<{ entries: TreeEntry[]; truncated: boolean }> {
  const response = await github(
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/trees/${encodeURIComponent(ref)}?recursive=1`,
  );
  const body = (await response.json()) as { tree?: TreeEntry[]; truncated?: boolean };
  return { entries: body.tree ?? [], truncated: Boolean(body.truncated) };
}

async function fetchFile(owner: string, repo: string, ref: string, path: string, isPrivate: boolean): Promise<string | null> {
  const encodedPath = path.split("/").map(encodeURIComponent).join("/");
  const response = isPrivate
    ? await github(
        `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodedPath}?ref=${encodeURIComponent(ref)}`,
        {},
        "application/vnd.github.raw",
      )
    : await (async () => {
        if (state.token) {
          return github(
            `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodedPath}?ref=${encodeURIComponent(ref)}`,
            {},
            "application/vnd.github.raw",
          );
        }
        const raw = await fetch(`${RAW}/${owner}/${repo}/${encodeURIComponent(ref)}/${encodedPath}`, {
          cache: "no-store",
        }).catch(() => null);
        if (!raw) throw new GitHubError(FAILURE("network", "githubusercontent could not be reached"));
        if (raw.status === 404) throw new GitHubError(FAILURE("not_found", "File not found at this revision"));
        if (!raw.ok) throw new GitHubError(FAILURE("network", `githubusercontent responded with ${raw.status}`));
        return raw;
      })();
  const text = await response.text();
  if (text.startsWith(LFS_MARKER)) return null;
  return text;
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

async function fetchSource(context: GitHubContext, scope: "file" | "repo", budgetFiles?: number): Promise<SourceBundle> {
  if (!context.owner || !context.repo) throw new GitHubError(FAILURE("not_github", "Open a GitHub file to start"));
  const owner = context.owner;
  const repo = context.repo;
  // The page already carries the visible source: no network call is needed for
  // single-file analysis, so this path works even while the API rate limit is
  // exhausted.
  if (scope === "file" && context.path && context.source && context.language) {
    const source = context.source;
    const visible: SourceBundle = {
      repository: `${owner}/${repo}`,
      revision: context.commit ?? context.ref ?? "",
      visibleOnly: true,
      private: Boolean(context.privateView),
      files: [{ path: context.path, source }],
      coverage: {
        requestedFiles: 1,
        analyzedFiles: 1,
        skippedFiles: 0,
        sourceBytes: source.length,
        truncatedTree: false,
        diagnostics: [],
        complete: !context.sourcePartial,
      },
    };
    return visible;
  }
  const info = await repoInfo(owner, repo);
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
      base.files = [{ path: context.path, source }];
      base.coverage.requestedFiles = 1;
      base.coverage.analyzedFiles = 1;
      base.coverage.sourceBytes = source.length;
      base.visibleOnly = true;
      return base;
    }
    if (!context.language) {
      diagnostics.push({ code: "unsupported_language", message: "This file type is not analyzed by the local parser" });
      base.coverage.complete = false;
      base.files = [];
      return base;
    }
    const source = await fetchFile(owner, repo, ref, context.path, info.private);
    base.coverage.requestedFiles = 1;
    if (source === null) {
      diagnostics.push({ code: "lfs_pointer", message: "Git LFS content is not downloaded or analyzed" });
      base.coverage.skippedFiles = 1;
      base.coverage.complete = false;
      base.files = [];
      return base;
    }
    base.files = [{ path: context.path, source }];
    base.coverage.analyzedFiles = 1;
    base.coverage.sourceBytes = source.length;
    return base;
  }

  if (info.private && !state.token) {
    throw new GitHubError(FAILURE("auth_required", "Repository-wide analysis of a private repository needs read-only authorization"));
  }
  const tree = await fetchTree(owner, repo, ref);
  base.coverage.truncatedTree = tree.truncated;
  if (tree.truncated) diagnostics.push({ code: "tree_truncated", message: "GitHub truncated the recursive tree; coverage is partial" });
  let submodules = 0;
  const candidates: TreeEntry[] = [];
  for (const entry of tree.entries) {
    if (entry.type === "commit") {
      submodules += 1;
      continue;
    }
    if (entry.type !== "blob") continue;
    if (entry.mode === "120000") continue;
    if (!SUPPORTED.test(entry.path) || isBinaryPath(entry.path)) continue;
    if ((entry.size ?? 0) > MAX_FILE_BYTES) {
      base.coverage.skippedFiles += 1;
      continue;
    }
    candidates.push(entry);
  }
  if (submodules) diagnostics.push({ code: "submodules_skipped", message: `${submodules} submodule(s) were not traversed` });
  const budget = Math.max(1, Math.min(budgetFiles ?? MAX_FILES_DEFAULT, 2_000));
  const chosen = candidates.slice(0, budget);
  if (chosen.length < candidates.length) {
    diagnostics.push({
      code: "budget",
      message: `Analyzed the first ${chosen.length} of ${candidates.length} supported files`,
    });
    base.coverage.complete = false;
  }
  base.coverage.requestedFiles = candidates.length;
  let bytes = 0;
  const files: SourceBundle["files"] = [];
  let aborted = false;
  await mapLimit(chosen, 6, async (entry) => {
    if (aborted || bytes > MAX_TOTAL_BYTES) return;
    try {
      const source = await fetchFile(owner, repo, ref, entry.path, info.private);
      if (source === null) {
        base.coverage.skippedFiles += 1;
        return;
      }
      bytes += source.length;
      if (bytes > MAX_TOTAL_BYTES) {
        aborted = true;
        base.coverage.complete = false;
        diagnostics.push({ code: "budget", message: "Cumulative source budget reached; remaining files were skipped" });
        return;
      }
      files.push({ path: entry.path, source });
    } catch (error) {
      if (error instanceof GitHubError && error.info.code === "rate_limited") {
        aborted = true;
        throw error;
      }
      base.coverage.skippedFiles += 1;
    }
  });
  files.sort((a, b) => a.path.localeCompare(b.path));
  base.files = files;
  base.coverage.analyzedFiles = files.length;
  base.coverage.sourceBytes = bytes;
  return base;
}

// ---------- IndexedDB cache ----------

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("glyphibe", 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains("entries")) db.createObjectStore("entries", { keyPath: "key" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function cacheList(): Promise<CachedRepository[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const request = db.transaction("entries", "readonly").objectStore("entries").getAll();
    request.onsuccess = () =>
      resolve(
        (request.result as (CachedRepository & { value?: unknown })[]).map((entry) => {
          const copy = { ...entry };
          delete copy.value;
          return copy;
        }),
      );
    request.onerror = () => reject(request.error);
  });
}

async function cacheDelete(key: string): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const request = db.transaction("entries", "readwrite").objectStore("entries").delete(key);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}

async function cacheGet(bucket: string): Promise<unknown> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const request = db.transaction("entries", "readonly").objectStore("entries").get(bucket);
    request.onsuccess = () => {
      const entry = request.result as (CachedRepository & { value?: unknown }) | undefined;
      if (!entry) {
        resolve(null);
        return;
      }
      // Protected entries are readable only by the account that wrote them.
      if (entry.visibility === "private" && (!state.token || entry.account !== state.token.fingerprint)) {
        resolve(null);
        return;
      }
      resolve(entry.value ?? null);
    };
    request.onerror = () => reject(request.error);
  });
}

async function cachePut(bucket: string, value: unknown, visibility: "public" | "private"): Promise<void> {
  if (visibility === "private" && !state.settings.persistentCache) {
    throw new GitHubError(FAILURE("forbidden", "Private results are session-only until persistent cache is enabled"));
  }
  const db = await openDb();
  const [owner = "", rest = ""] = bucket.split("/");
  const repo = rest.split("@")[0] ?? "";
  const revision = rest.includes("@") ? (rest.split("@")[1]?.split("#")[0] ?? "") : "";
  const entry: CachedRepository & { value: unknown } = {
    key: bucket,
    owner,
    repo,
    revision,
    visibility,
    account: visibility === "private" ? state.token?.fingerprint ?? null : null,
    bytes: JSON.stringify(value).length,
    updatedAt: Date.now(),
    persistent: visibility === "public" || state.settings.persistentCache,
    value,
  };
  await new Promise<void>((resolve, reject) => {
    const request = db.transaction("entries", "readwrite").objectStore("entries").put(entry);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}

async function purgePrivateCache(): Promise<void> {
  for (const entry of await cacheList()) {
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
      if (tabId == null) return { highlighted: false };
      await chrome.tabs
        .sendMessage(tabId, { type: "context/highlight", startLine: request.startLine, endLine: request.endLine })
        .catch(() => undefined);
      return { highlighted: true };
    }
    case "source/fetch":
      return fetchSource(request.context, request.scope, request.budgetFiles);
    case "auth/set": {
      const token = request.token.trim();
      if (!token) throw new GitHubError(FAILURE("auth_invalid", "Token is empty"));
      const previous = state.token?.fingerprint;
      const next = await validateToken(token);
      if (previous && previous !== next.fingerprint) await purgePrivateCache();
      state.token = next;
      await persistToken(token);
      broadcast({ type: "auth", status: authStatus() });
      return { status: authStatus() };
    }
    case "auth/clear":
      state.token = null;
      await persistToken(null);
      await purgePrivateCache();
      broadcast({ type: "auth", status: authStatus() });
      return { status: authStatus() };
    case "auth/status":
      return { status: authStatus() };
    case "settings/persistentCache":
      state.settings.persistentCache = request.enabled;
      await saveSettings();
      if (!request.enabled) await purgePrivateCache();
      broadcast({ type: "auth", status: authStatus() });
      return { settings: state.settings };
    case "cache/list":
      return { entries: await cacheList() };
    case "cache/delete":
      await cacheDelete(request.key);
      return { deleted: request.key };
    case "cache/purge":
      for (const entry of await cacheList()) await cacheDelete(entry.key);
      return { purged: true };
    case "cache/get":
      return { value: await cacheGet(request.bucket) };
    case "cache/put":
      await cachePut(request.bucket, request.value, request.visibility);
      return { stored: true };
    default:
      throw new GitHubError(FAILURE("internal", "Unknown request"));
  }
}

chrome.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
  const value = message as { type?: string } | null;
  if (value?.type === "context/report") {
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
  if (port.name !== "panel") return;
  state.ports.add(port);
  port.onDisconnect.addListener(() => state.ports.delete(port));
});

chrome.tabs.onRemoved.addListener((tabId) => state.contexts.delete(tabId));

// ---------- startup ----------

async function startup(): Promise<void> {
  await loadSettings();
  if (!state.settings.persistentCache) await purgePrivateCache().catch(() => undefined);
  await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  await chrome.storage.session.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" }).catch(() => {});
  const stored = await sessionArea().get("token");
  if (typeof stored.token === "string" && stored.token) {
    try {
      state.token = await validateToken(stored.token);
    } catch {
      await persistToken(null);
    }
  }
  // Without a verified account, protected persistent data must not stay usable.
  if (!state.token) await purgePrivateCache();
}

void startup();
