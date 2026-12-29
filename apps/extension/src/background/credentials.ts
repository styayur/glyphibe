// SPDX-License-Identifier: MPL-2.0
import { isRateLimited } from "../shared/github-errors";
import type { ApiError } from "../shared/protocol";
export const API = "https://api.github.com";
export const FAILURE = (code: ApiError["code"], message: string, retryAfter?: number): ApiError => ({
  code,
  message,
  retryAfter,
});

export class GitHubError extends Error {
  constructor(readonly info: ApiError) {
    super(info.message);
  }
}

export interface TokenState {
  token: string;
  fingerprint: string;
  login: string;
  scopes: string[];
  checkedAt: number;
}

async function fingerprintOf(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest).slice(0, 8), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function validateToken(token: string, signal?: AbortSignal): Promise<TokenState> {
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
    if (isRateLimited(response.status, response.headers.get("x-ratelimit-remaining"), response.headers.get("retry-after"))) {
      throw new GitHubError(FAILURE("rate_limited", "GitHub API rate limit reached"));
    }
    if (response.status === 403 || response.status === 404) {
      throw new GitHubError(FAILURE(response.status === 403 ? "forbidden" : "not_found", "Unable to verify GitHub account"));
    }
    throw new GitHubError(
      response.status === 401
        ? FAILURE("auth_invalid", "The token was rejected by GitHub")
        : FAILURE("network", `GitHub responded with ${response.status}`),
    );
  }
  const user = (await response.json()) as { login?: string };
  if (typeof user.login !== "string" || !user.login.trim()) throw new GitHubError(FAILURE("auth_invalid", "Account identity unavailable"));
  return {
    token,
    fingerprint: await fingerprintOf(token),
    login: user.login,
    scopes: (response.headers.get("x-oauth-scopes") ?? "").split(",").map((scope) => scope.trim()).filter(Boolean),
    checkedAt: Date.now(),
  };
}
