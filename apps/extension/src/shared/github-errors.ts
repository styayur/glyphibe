// SPDX-License-Identifier: MPL-2.0
// Pure HTTP-status classification kept outside the service worker so the
// anonymous-quota, secondary-limit and permission cases can be tested.

export function isRateLimited(status: number, remaining: string | null, retryAfter: string | null): boolean {
  if (status === 429) return true;
  if (status !== 403) return false;
  if (remaining === "0") return true;
  if (retryAfter === null) return false;
  const seconds = Number(retryAfter);
  return Number.isFinite(seconds) && seconds >= 0;
}
