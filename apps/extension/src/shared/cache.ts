// SPDX-License-Identifier: MPL-2.0
// Deterministic cache identity. A cache key always includes the account-scoped
// repository, revision, analysis scope, file path and a content digest; a
// repository name alone can never select an entry.

import type { CacheIdentity, CacheScope, SourceBundle } from "./protocol";

const COMMIT = /^[0-9a-f]{40}$/i;

export function isCommitSha(value: string): boolean {
  return COMMIT.test(value);
}

export async function sha256Hex(text: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function repositoryParts(repository: string): { owner: string; repo: string } | null {
  const [owner = "", repo = "", ...rest] = repository.split("/");
  if (!owner || !repo || rest.length > 0) return null;
  return { owner, repo };
}

export async function fileCacheIdentity(
  owner: string,
  repo: string,
  revision: string,
  path: string,
  source: string,
): Promise<CacheIdentity | null> {
  if (!owner || !repo || !revision || !path) return null;
  return { owner, repo, revision, scope: "file", path, contentHash: await sha256Hex(source) };
}

/**
 * Repository scope is keyed by the immutable full commit SHA. A moving branch
 * name is not cached because it cannot identify one tree.
 */
export function repositoryCacheIdentity(owner: string, repo: string, revision: string, policy?: string): CacheIdentity | null {
  if (!owner || !repo || !isCommitSha(revision)) return null;
  return { owner, repo, revision, scope: "repo", path: null, contentHash: revision, policy };
}

export async function bundleCacheIdentity(
  bundle: SourceBundle,
  scope: CacheScope,
  path: string | null,
): Promise<CacheIdentity | null> {
  const parts = repositoryParts(bundle.repository);
  if (!parts || !bundle.revision) return null;
  if (scope === "file") {
    const file = bundle.files.find((entry) => entry.path === path) ?? bundle.files[0];
    if (!file) return null;
    return fileCacheIdentity(parts.owner, parts.repo, bundle.revision, file.path, file.source);
  }
  return repositoryCacheIdentity(parts.owner, parts.repo, bundle.revision);
}

export async function cacheKey(identity: CacheIdentity, account: string | null = null): Promise<string> {
  return sha256Hex(
    JSON.stringify([
      identity.owner,
      identity.repo,
      identity.revision,
      identity.scope,
      identity.path ?? "",
      identity.contentHash,
      account ?? "",
      ...(identity.policy ? [identity.policy] : []),
    ]),
  );
}

/** Digest over sorted path/source pairs, used to detect a modified stored bundle. */
export async function bundleDigest(bundle: SourceBundle): Promise<string> {
  const files = bundle.files.slice().sort((left, right) => left.path.localeCompare(right.path));
  return sha256Hex(JSON.stringify([bundle.repository, bundle.revision, bundle.private, bundle.visibleOnly, bundle.coverage, files]));
}
