// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from "vitest";
import { isRateLimited } from "../src/shared/github-errors";
import { isExtensionPage, isGitHubContentScript, isOwnExtension } from "../src/shared/trust";

const id = "abcdefghijklmnopabcdefghijklmnop";

describe("runtime message senders", () => {
  it("accepts this extension's page and rejects other extension pages", () => {
    expect(isExtensionPage({ id, url: `chrome-extension://${id}/sidepanel.html` }, id)).toBe(true);
    expect(isExtensionPage({ id, url: "chrome-extension://other/sidepanel.html" }, id)).toBe(false);
    expect(isExtensionPage({ id, url: "https://github.com/acme/widget" }, id)).toBe(false);
    expect(isExtensionPage({ url: `chrome-extension://${id}/sidepanel.html` }, id)).toBe(false);
  });

  it("accepts only GitHub content-script reports", () => {
    expect(isGitHubContentScript({ id, url: "https://github.com/acme/widget/blob/main/a.py" }, id)).toBe(true);
    expect(isGitHubContentScript({ id, url: "https://evil.example/github.com" }, id)).toBe(false);
    expect(isGitHubContentScript({ id, url: "https://github.com.evil.example/a" }, id)).toBe(false);
    expect(isGitHubContentScript({ id: "other", url: "https://github.com/a/b" }, id)).toBe(false);
  });

  it("requires the extension id", () => {
    expect(isOwnExtension({ id }, id)).toBe(true);
    expect(isOwnExtension({ id: "other" }, id)).toBe(false);
  });
});

describe("GitHub HTTP status classification", () => {
  it("distinguishes quota exhaustion from permission denial", () => {
    expect(isRateLimited(403, "0", null)).toBe(true);
    expect(isRateLimited(403, "12", null)).toBe(false);
    expect(isRateLimited(403, "12", "30")).toBe(true);
    expect(isRateLimited(429, null, null)).toBe(true);
    expect(isRateLimited(401, "0", null)).toBe(false);
    expect(isRateLimited(404, "0", null)).toBe(false);
  });
});
