// SPDX-License-Identifier: MPL-2.0
// Messages shared by the GitHub content script, the service worker and the
// side panel. Tokens travel only panel → service worker; they never enter the
// content-script channel, the page DOM, or logs.

export type PageKind = "repository" | "directory" | "file" | "blob-other" | "other";

export interface GitHubContext {
  kind: PageKind;
  owner: string | null;
  repo: string | null;
  /** Branch or tag as shown in the URL; absent for SHA-pinned URLs. */
  ref: string | null;
  /** Full 40-character commit SHA when the page or DOM exposes it. */
  commit: string | null;
  path: string | null;
  startLine: number | null;
  endLine: number | null;
  /** Zero-based UTF-16 code-unit column of the selection start. */
  startColumn?: number | null;
  /** Zero-based UTF-16 code-unit column of the selection end. */
  endColumn?: number | null;
  /** Whether start/end came from a live page selection or a URL line anchor. */
  selectionKind?: "selection" | "anchor" | null;
  url: string;
  /** Visible source text when a code view is present. */
  source: string | null;
  /** True when rendered lines were missing or GitHub reports truncation. */
  sourcePartial?: boolean;
  language: string | null;
  /** True when GitHub itself reports a login session for this tab. */
  signedIn: boolean | null;
  privateView: boolean | null;
  discoveredAt: number;
}

export interface SelectionInfo {
  startLine: number;
  endLine: number;
  startColumn: number;
  endColumn: number;
  text: string;
}

export type AuthMode = "anonymous" | "page" | "token";

export type CleanupState = "pending" | "failed" | "complete";
export interface Cleanup {
  legacyToken: CleanupState;
  legacyPreference: CleanupState;
  privateCache: CleanupState;
}

export interface AuthStatus {
  cleanup: Cleanup;
  sourceGeneration: string;
  mode: AuthMode;
  /** Non-secret account label, e.g. token fingerprint prefix. */
  accountLabel: string | null;
  /** Present only while a token is held for this session. */
  tokenSession: boolean;
  retryForget?: boolean;
  retryDisable?: boolean;
  persistentCache: boolean;
  scopes: string[];
  checkedAt: number;
}

export interface CoverageReport {
  requestedFiles: number;
  analyzedFiles: number;
  skippedFiles: number;
  sourceBytes: number;
  truncatedTree: boolean;
  decodeMs?: number;
  diagnostics: { code: string; message: string }[];
  complete: boolean;
}

export interface SourceBundle {
  /** Opaque credential generation for private in-flight results. */
  sourceGeneration?: string;
  repository: string;
  revision: string;
  files: { path: string; source: string }[];
  coverage: CoverageReport;
  /** True when only the visible page source was used. */
  visibleOnly: boolean;
  /** Repository visibility as reported by GitHub, used for cache decisions. */
  private: boolean;
}

export type CacheScope = "file" | "repo";

/** Exact identity used to derive one cache key. Never a repository name alone. */
export interface CacheIdentity {
  owner: string;
  repo: string;
  revision: string;
  scope: CacheScope;
  path: string | null;
  /** SHA-256 of the file source, or the immutable commit SHA for repository scope. */
  contentHash: string;
  policy?: string;
}

export interface CachedRepository {
  key: string;
  format: 2;
  owner: string;
  repo: string;
  revision: string;
  scope: CacheScope;
  path: string | null;
  contentHash: string;
  /** Digest of the stored bundle, checked on read. */
  bundleHash: string;
  visibility: "public" | "private";
  account?: string | null;
  sourceGeneration?: string;
  bytes: number;
  updatedAt: number;
  persistent: boolean;
}

// Listing storage must not disclose a private path, revision, content
// digest or account when server access has not been revalidated.
export type CacheSummary =
  | (CachedRepository & { visibility: "public" })
  | { key: string; visibility: "private"; bytes: number };

export type PanelRequest =
  | { type: "context/subscribe" }
  | { type: "context/request" }
  | { type: "source/fetch"; context: GitHubContext; scope: "file" | "repo"; budgetFiles?: number; requestId?: string }
  | { type: "source/cancel"; requestId?: string }
  | { type: "context/highlight"; startLine: number | null; endLine: number | null; reveal?: boolean; url?: string }
  | { type: "auth/set"; token: string }
  | { type: "auth/clear" }
  | { type: "auth/status" }
  | { type: "settings/persistentCache"; enabled: boolean; sourceGeneration?: string }
  | { type: "cache/list" }
  | { type: "cache/delete"; key: string }
  | { type: "cache/purge" }
  | { type: "cache/get"; identity: CacheIdentity; visibility?: "private" | "public" }
  | { type: "cache/put"; identity: CacheIdentity; value: unknown; visibility: "public" | "private" };

export type BackgroundEvent =
  | { type: "context"; context: GitHubContext | null }
  | { type: "auth"; status: AuthStatus }
  | { type: "cache"; entries: CachedRepository[] };

export interface ApiError {
  code:
    | "not_github"
    | "not_signed_in"
    | "auth_required"
    | "auth_invalid"
    | "forbidden"
    | "not_found"
    | "rate_limited"
    | "network"
    | "unsupported"
    | "budget"
    | "cancelled"
    | "internal";
  message: string;
  retryAfter?: number;
}

export const errorMessage = (error: unknown, language: "en" | "zh"): string => {
  if (error instanceof Error) return error.message;
  if (typeof error === "object" && error !== null && "message" in error) {
    return String((error as ApiError).message);
  }
  return language === "zh" ? "未知错误" : "Unknown error";
};
