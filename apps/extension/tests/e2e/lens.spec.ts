// SPDX-License-Identifier: MPL-2.0
// Packaged Chromium document tests. Native Chrome evidence is collected separately.
import { readFile } from "node:fs/promises";
import { openRange, explore, information, expect, selectLines, selectToken, test } from "./fixtures";

const BLOB_URL =
  process.env.GLYPHIBE_E2E_FILE ??
  "https://github.com/styayur/glyphibe/blob/main/tests/fixtures/python/main.py";

async function openPanel(context: import("@playwright/test").BrowserContext, extensionId: string) {
  const panel = await context.newPage();
  await panel.goto(`chrome-extension://${extensionId}/sidepanel.html`);
  return panel;
}

async function openGitHubFile(context: import("@playwright/test").BrowserContext) {
  const page = await context.newPage();
  await page.goto(BLOB_URL, { waitUntil: "domcontentloaded" });
  await page.waitForSelector(".react-code-lines .react-file-line", { timeout: 60_000 });
  return page;
}

test("explains a selected function, retargets, and exposes structure, trace and learn", async ({ context, extensionId }) => {
  const page = await openGitHubFile(context);
  await selectToken(page, 4, "calculate");

  const panel = await openPanel(context, extensionId);
  await expect(panel.locator(".breadcrumb")).toContainText("main.py", { timeout: 60_000 });
  await expect(panel.locator(".object-head h2")).toHaveText("calculate", { timeout: 60_000 });
  await expect(panel.locator(".meta-row")).toContainText("main.py:");
  await expect(panel.locator(".lead").first()).toBeVisible();

  // Depth switch re-explains at another level.
  await panel.getByRole("radio", { name: "3" }).click();
  await expect(panel.getByRole("radio", { name: "3" })).toHaveAttribute("aria-checked", "true");

  // Scale controls move from token to line and block without losing the snapshot.
  await panel.getByRole("radio", { name: "Line", exact: true }).click();
  await expect(panel.getByRole("radio", { name: "Line", exact: true })).toHaveAttribute("aria-checked", "true");
  await panel.getByRole("radio", { name: "Block", exact: true }).click();
  await expect(panel.locator(".learning-view[data-scale=block] .object-head h2")).toContainText("calculate", { timeout: 30_000 });
  await panel.getByRole("radio", { name: "Token", exact: true }).click();
  await expect(panel.locator(".object-head h2")).toHaveText("calculate", { timeout: 30_000 });

  // Source evidence highlights the exact lines in the GitHub page.
  await panel.locator(".meta-row button.link", { hasText: "Source" }).click();
  await expect(page.locator(".glyphibe-flash")).not.toHaveCount(0);

  // Structure search jumps to another object; Explain follows.
  await explore(panel, "structure");
  await panel.getByPlaceholder("Search nodes…").fill("factorial");
  const row = panel.locator(".row-button", { hasText: "factorial" }).first();
  await expect(row).toBeVisible({ timeout: 15_000 });
  await row.click();
  await expect(panel.locator(".object-head h2")).toContainText("factorial", { timeout: 15_000 });

  // Trace surfaces bounded reachability with an explicit limitation note.
  await explore(panel, "trace");
  await expect(panel.locator(".trace h2")).toContainText("factorial");
  await panel.locator(".back").click();
  await explore(panel, "impact");
  await expect(panel.locator(".counts")).toBeVisible({ timeout: 15_000 });

  // Learn exposes the bundled registry search.
  await panel.locator(".back").click();
  await explore(panel, "learn");
  await expect(panel.locator(".learn input.search")).toBeVisible();
  await panel.locator(".learn input.search").fill("recursion");
});

test("a real double-click in the GitHub source overlay supersedes the URL range", async ({ context, extensionId }) => {
  const page = await context.newPage();
  await page.goto(BLOB_URL + "#L4-L7", { waitUntil: "domcontentloaded" });
  const panel = await openPanel(context, extensionId);
  await expect(panel.locator(".lead")).toBeVisible();
  await openRange(panel);
  const scope = panel.getByRole("combobox", { name: "Analysis scope" });
  await expect(scope).toHaveValue("line_range");
  await expect(panel.getByRole("spinbutton", { name: "Start line" })).toHaveValue("4");
  await page.bringToFront();
  const overlay = page.locator("textarea#read-only-cursor-text-area[data-testid='read-only-cursor-text-area'][aria-readonly='true']");
  await expect(overlay).toHaveValue(/def indirect/);
  const word = page.locator(".react-code-lines .react-file-line").nth(8);
  await word.scrollIntoViewIfNeeded();
  const hit = await word.evaluate((row) => {
    const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const start = node.textContent?.indexOf("indirect") ?? -1;
      if (start < 0) continue;
      const range = document.createRange();
      range.setStart(node, start);
      range.setEnd(node, start + "indirect".length);
      const rect = range.getBoundingClientRect();
      const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
      return { x, y, target: document.elementFromPoint(x, y)?.id };
    }
    throw new Error("Fixture word is missing");
  });
  expect(hit.target).toBe("read-only-cursor-text-area");
  await page.mouse.dblclick(hit.x, hit.y);
  await expect.poll(() => overlay.evaluate((area: HTMLTextAreaElement) =>
    area.value.slice(area.selectionStart, area.selectionEnd))).toBe("indirect");
  await expect(panel.locator(".object-head h2")).toHaveText("indirect");
  await openRange(panel);
  await expect(scope).toHaveValue("selection");
  await expect(panel.getByRole("spinbutton", { name: "Start line" })).toHaveValue("9");
  await expect(panel.locator(".object-head h2")).toHaveText("indirect");
  await expect(panel.getByRole("radio", { name: "Token", exact: true })).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => overlay.evaluate((area: HTMLTextAreaElement) => area.selectionStart === area.selectionEnd)).toBe(true);
});

test("prefills a line range from a GitHub URL anchor", async ({ context, extensionId }) => {
  const page = await context.newPage();
  await page.goto(`${BLOB_URL}#L4-L7`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector(".react-code-lines .react-file-line", { timeout: 60_000 });

  const panel = await openPanel(context, extensionId);
  await expect(panel.locator(".lead")).toBeVisible();
  await openRange(panel);
  const scope = panel.getByRole("combobox", { name: "Analysis scope" });
  await expect(scope).toHaveValue("line_range", { timeout: 60_000 });
  const lines = panel.locator(".range-controls input[type=number]");
  await expect(lines.nth(0)).toHaveValue("4");
  await expect(lines.nth(1)).toHaveValue("7");
  await information(panel);
  await expect(panel.locator(".settings .timing").first()).toBeVisible({ timeout: 60_000 });
});

test("tracks client-side navigation without a reload", async ({ context, extensionId }) => {
  const page = await openGitHubFile(context);
  await page.evaluate(() => {
    (window as unknown as { __glyphibeSpa: boolean }).__glyphibeSpa = true;
  });

  const panel = await openPanel(context, extensionId);
  await expect(panel.getByRole("combobox", { name: "Analysis scope" })).toBeVisible();
  await selectToken(page, 4, "calculate");
  await expect(panel.locator(".object-head h2")).toHaveText("calculate", { timeout: 60_000 });

  // GitHub uses Turbo for client-side navigation; the content script must
  // notice the URL change without a document reload.
  await page.evaluate(() => {
    (window as unknown as { Turbo: { visit: (url: string) => void } }).Turbo.visit("/styayur/glyphibe/tree/main/tests");
  });
  await expect(panel.getByRole("button", { name: /Analyze the whole repository/i })).toBeVisible({ timeout: 30_000 });
  await expect(panel.locator(".breadcrumb")).toHaveText("tests");
  await expect(panel.locator(".learning-view")).toHaveCount(0);
  await page.evaluate(() => {
    (window as unknown as { Turbo: { visit: (url: string) => void } }).Turbo.visit(
      "/styayur/glyphibe/blob/main/tests/fixtures/python/main.py",
    );
  });
  await expect(panel.getByRole("combobox", { name: "Analysis scope" })).toBeVisible({ timeout: 60_000 });
  await selectToken(page, 4, "calculate");
  await expect(panel.locator(".object-head h2")).toHaveText("calculate");
  const soft = await page.evaluate(() => (window as unknown as { __glyphibeSpa?: boolean }).__glyphibeSpa === true);
  expect(soft).toBe(true);
});

test("repository-wide analysis runs, cancels and resumes", async ({ context, extensionId }) => {
  test.skip(process.env.GLYPHIBE_REPO_E2E !== "1", "Requires available GitHub API quota (GLYPHIBE_REPO_E2E=1)");
  const page = await openGitHubFile(context);
  await selectLines(page, 4, 7);
  const panel = await openPanel(context, extensionId);
  await expect(panel.locator(".learning-view[data-scale=line]")).toContainText("calculate", { timeout: 60_000 });

  await explore(panel, "repository");
  const cancel = panel.getByRole("button", { name: "Cancel" });
  await cancel.click({ timeout: 5_000 });
  await expect(panel.locator(".toast")).toContainText("cancelled", { timeout: 10_000 });

  await panel.getByRole("button", { name: "Retry" }).click();
  // The reader still shows the selected file while the repository streams.
  // Wait for that job, then query the index beyond the bounded graph preview.
  await expect(panel.locator(".status")).toContainText("Repository");
  await expect(cancel).toBeHidden({ timeout: 65_000 });
  // This fixture uses only a public repository. Keep coverage and the reason for a partial answer.
  console.log("Public repository progress", await panel.locator(".status, .error-panel").allTextContents());
  await expect(panel.locator(".error-panel")).toHaveCount(0);
  await expect(panel.locator(".object-head h2")).toBeVisible();
  await explore(panel, "structure");
  const structure = panel.locator(".structure");
  await structure.locator(".search").fill("helpers.py");
  const results = structure.locator("section").filter({ has: panel.locator("h3", { hasText: "helpers.py" }) });
  const helper = results.locator(".row-button").filter({ has: panel.locator(".kind-file") });
  await expect(helper.locator(".row-label")).toContainText("helpers.py");
  await expect(helper.locator(".row-meta")).toHaveText("tests/fixtures/python/helpers.py");
});

test("synthetic token stays out of the page, panel markup and storage", async ({ context, extensionId }) => {
  const token = crypto.randomUUID();
  await context.route("https://api.github.com/**", route => route.fulfill({ json: { login: "sample" } }));
  const page = await context.newPage();
  const file = "https://github.com/sample/private/blob/main/a.py";
  await page.route(file, route => route.fulfill({ contentType: "text/html",
    body: '<div class="react-code-lines"><div class="react-file-line" data-line-number="1">value = 1</div></div>' }));
  await page.goto(file + "#L1");
  const panel = await openPanel(context, extensionId);
  await openRange(panel);
  await expect(panel.getByRole("combobox", { name: "Analysis scope" })).toBeVisible({ timeout: 60_000 });

  await information(panel);
  await panel.locator('.token-form input[type="password"]').fill(token);
  await panel.locator('.token-form button[type="submit"]').click();
  await expect(panel.locator(".auth-row .account")).toHaveText(/^token-[0-9a-f]{8}$/, { timeout: 30_000 });
  await expect(panel.locator('.token-form input[type="password"]')).toHaveValue("");
  expect((await panel.content()).includes(token)).toBe(false);
  expect((await page.content()).includes(token)).toBe(false);
  expect(await panel.evaluate(async input =>
    JSON.stringify([await chrome.storage.session.get(), await chrome.storage.local.get()]).includes(input), token)).toBe(false);

  await panel.getByRole("button", { name: "Forget token" }).click();
  await expect(panel.locator(".auth-row")).toHaveCount(0);
});

test("denies private repository analysis without authorization", async ({ context, extensionId }) => {
  const repo = "sample/private";
  const [owner, name] = repo.split("/");
  const panel = await openPanel(context, extensionId);
  const result = await panel.evaluate(
    async ({ owner, name }) =>
      (await chrome.runtime.sendMessage({
        type: "source/fetch",
        scope: "repo",
        context: {
          kind: "repository",
          owner,
          repo: name,
          ref: null,
          commit: null,
          path: null,
          startLine: null,
          endLine: null,
          url: `https://github.com/${owner}/${name}`,
          source: null,
          language: null,
          signedIn: null,
          privateView: true,
          discoveredAt: Date.now(),
        },
      })) as { ok: boolean; error?: { code: string } },
    { owner, name },
  );
  expect(result.ok).toBe(false);
  expect(result.error?.code).toBe("auth_required");
});

test("reads a simulated private repository and keeps its cache session-only", async ({ context, extensionId }) => {
  const repo = "sample/private";
  const token = crypto.randomUUID();
  await context.route("https://api.github.com/**", async route => {
    const request = route.request();
    if ((await request.allHeaders()).authorization !== "Bearer " + token) return route.fulfill({ status: 401 });
    const path = new URL(request.url()).pathname;
    if (path === "/user") return route.fulfill({ json: { login: "sample" } });
    if (path === "/repos/sample/private") return route.fulfill({ json: { private: true, default_branch: "main" } });
    if (path.endsWith("/git/trees/main")) return route.fulfill({ json: { tree: [{ type: "blob", path: "a.py", size: 9 }] } });
    if (path.endsWith("/contents/a.py")) return route.fulfill({ body: "value = 1" });
    return route.fulfill({ status: 404 });
  });
  const [owner, name] = repo.split("/");
  const panel = await openPanel(context, extensionId);
  await information(panel);
  await panel.locator('.token-form input[type="password"]').fill(token);
  await panel.locator('.token-form button[type="submit"]').click();
  await expect(panel.locator(".auth-row .account")).toHaveText(/^token-[0-9a-f]{8}$/, { timeout: 30_000 });

  const result = await panel.evaluate(
    async ({ owner, name }) =>
      (await chrome.runtime.sendMessage({
        type: "source/fetch",
        scope: "repo",
        context: {
          kind: "repository",
          owner,
          repo: name,
          ref: null,
          commit: null,
          path: null,
          startLine: null,
          endLine: null,
          url: `https://github.com/${owner}/${name}`,
          source: null,
          language: null,
          signedIn: null,
          privateView: true,
          discoveredAt: Date.now(),
        },
      })) as { ok: boolean; data?: { files: unknown[]; private: boolean }; error?: { code: string } },
    { owner, name },
  );
  expect(result.ok).toBe(true);
  expect(result.data?.private).toBe(true);
  expect(result.data?.files.length ?? 0).toBeGreaterThan(0);

  const denied = await panel.evaluate(
    async ({ owner, name, received }) =>
      (await chrome.runtime.sendMessage({
        type: "cache/put",
        identity: {
          owner,
          repo: name,
          revision: "0123456789abcdef0123456789abcdef01234567",
          scope: "repo",
          path: null,
          contentHash: "0123456789abcdef0123456789abcdef01234567",
        },
        value: { bundle: received },
        visibility: "private",
      })) as { ok: boolean; error?: { code: string } },
    { owner, name, received: result.data },
  );
  expect(denied.ok).toBe(false);
  expect(denied.error?.code).toBe("forbidden");
});

test("offline repository fetch reports a retryable failure", async ({ context, extensionId }) => {
  const page = await openGitHubFile(context);
  await selectLines(page, 4, 7);
  const panel = await openPanel(context, extensionId);
  await expect(panel.locator(".learning-view[data-scale=line]")).toContainText("calculate", { timeout: 60_000 });

  await context.setOffline(true);
  await explore(panel, "repository");
  await expect(panel.locator(".error-panel")).toContainText("could not be reached", { timeout: 30_000 });
  await expect(panel.locator(".error-panel")).toBeInViewport();
  await expect(panel.getByRole("button", { name: "Retry" })).toBeVisible();
  await context.setOffline(false);
});

test("exhausted anonymous quota surfaces the rate-limit error", async ({ context, extensionId }) => {
  test.skip(process.env.GLYPHIBE_RATE_E2E !== "1", "Run while the anonymous GitHub API quota is exhausted");
  const page = await openGitHubFile(context);
  await selectLines(page, 4, 7);
  const panel = await openPanel(context, extensionId);
  await expect(panel.locator(".learning-view[data-scale=line]")).toContainText("calculate", { timeout: 60_000 });
  await explore(panel, "repository");
  await expect(panel.locator(".error-panel")).toContainText("rate", { timeout: 30_000 });
});

test("settings expose the packaged version", async ({ context, extensionId }) => {
  const panel = await openPanel(context, extensionId);
  await information(panel);
  const product = JSON.parse(await readFile(new URL("../../package.json", import.meta.url), "utf8"));
  const manifest = await panel.evaluate(() => chrome.runtime.getManifest());
  expect(manifest.version_name).toBe(product.version);
  await expect(panel.locator(".settings")).toContainText("Glyphibe " + product.version);
});
