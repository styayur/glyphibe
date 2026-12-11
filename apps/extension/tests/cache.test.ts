// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from "vitest";
import { bundleCacheIdentity, bundleDigest, cacheKey, fileCacheIdentity, isCommitSha, repositoryCacheIdentity } from "../src/shared/cache";

const commit = "0123456789abcdef0123456789abcdef01234567";

function bundle(files: { path: string; source: string }[], revision = commit) {
  return {
    repository: "acme/widget",
    revision,
    files,
    visibleOnly: false,
    private: false,
    coverage: {
      requestedFiles: files.length,
      analyzedFiles: files.length,
      skippedFiles: 0,
      sourceBytes: files.reduce((sum, file) => sum + file.source.length, 0),
      truncatedTree: false,
      diagnostics: [],
      complete: true,
    },
  };
}

describe("cache identity", () => {
  it("accepts only full commit SHAs as repository revisions", async () => {
    expect(isCommitSha(commit)).toBe(true);
    expect(isCommitSha("main")).toBe(false);
    expect(repositoryCacheIdentity("acme", "widget", "main")).toBeNull();
    expect(repositoryCacheIdentity("acme", "widget", commit)).toMatchObject({ scope: "repo", contentHash: commit });
  });

  it("keys two files of one repository revision separately", async () => {
    const first = await fileCacheIdentity("acme", "widget", commit, "src/a.py", "x = 1\n");
    const second = await fileCacheIdentity("acme", "widget", commit, "src/b.py", "x = 1\n");
    expect(first).not.toBeNull();
    expect(second).not.toBeNull();
    expect(await cacheKey(first!)).not.toEqual(await cacheKey(second!));
  });

  it("keys different content in one file path separately", async () => {
    const before = await fileCacheIdentity("acme", "widget", commit, "src/a.py", "x = 1\n");
    const after = await fileCacheIdentity("acme", "widget", commit, "src/a.py", "x = 2\n");
    expect(await cacheKey(before!)).not.toEqual(await cacheKey(after!));
  });

  it("keys private entries by account", async () => {
    const identity = (await fileCacheIdentity("acme", "widget", commit, "src/a.py", "x = 1\n"))!;
    const accountA = await cacheKey(identity, "aaaaaaaaaaaaaaaa");
    const accountB = await cacheKey(identity, "bbbbbbbbbbbbbbbb");
    expect(accountA).toHaveLength(64);
    expect(accountA).not.toEqual(accountB);
    expect(accountA).not.toEqual(await cacheKey(identity));
  });

  it("derives bundle identity from the immutable commit and the file content", async () => {
    const identity = await bundleCacheIdentity(bundle([{ path: "src/a.py", source: "x = 1\n" }]), "file", "src/a.py");
    expect(identity?.contentHash).toMatch(/^[0-9a-f]{64}$/);
    expect(identity?.path).toBe("src/a.py");
    expect(await bundleCacheIdentity(bundle([{ path: "src/a.py", source: "x = 1\n" }]), "repo", null)).toMatchObject({
      scope: "repo",
      contentHash: commit,
    });
    expect(await bundleCacheIdentity(bundle([{ path: "src/a.py", source: "x = 1\n" }], "main"), "repo", null)).toBeNull();
  });

  it("digest changes when stored source changes", async () => {
    const left = await bundleDigest(bundle([{ path: "a.py", source: "one" }]));
    const right = await bundleDigest(bundle([{ path: "a.py", source: "two" }]));
    expect(left).not.toEqual(right);
  });
});
