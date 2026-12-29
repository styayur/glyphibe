// SPDX-License-Identifier: MPL-2.0
import { expect, test } from "./fixtures";

type Gate = typeof globalThis & { resume?: () => void };

test("a stale 401 cannot revoke a replacement session, and forget supersedes validation", async ({ context, extensionId }) => {
  const worker = context.serviceWorkers()[0];
  await worker.evaluate(() => {
    globalThis.fetch = async (input, init) => {
      const url = new URL(String(input));
      if (url.origin !== "https://api.github.com" || init?.credentials !== "omit" || init.redirect !== "error")
        return new Response(null, { status: 400 });
      const auth = new Headers(init.headers).get("Authorization");
      if (!auth) return new Response(null, { status: 400 });
      if (url.pathname.endsWith("/delay") || auth.endsWith("slow")) {
        await new Promise<void>((resolve) => { (globalThis as Gate).resume = resolve; });
        delete (globalThis as Gate).resume;
      }
      if (url.pathname === "/user") return Response.json({ login: "synthetic" });
      if (url.pathname.endsWith("/unknown")) return Response.json({});
      const status = Number(url.pathname.split("/").pop()) || 401;
      return new Response(null, { status });
    };
  });
  const panel = await context.newPage();
  await panel.goto("chrome-extension://" + extensionId + "/sidepanel.html");
  const send = (msg: object) => panel.evaluate((m) => chrome.runtime.sendMessage(m), msg);
  const read = (repo: string) => send({ type: "source/fetch", scope: "file", requestId: repo,
    context: { owner: "sample", repo, path: "a.py", language: "python" } });
  const pending = () => expect.poll(() => worker.evaluate(() => !!(globalThis as Gate).resume)).toBe(true);
  const release = () => worker.evaluate(() => (globalThis as Gate).resume?.());
  const status = async () => (await send({ type: "auth/status" })).data.status;
  expect((await send({ type: "auth/set", token: "synthetic-first" })).ok).toBe(true);
  const prior = read("delay");
  await pending();
  const next = await send({ type: "auth/set", token: "synthetic-next" });
  await release();
  expect((await prior).ok).toBe(false);
  for (const [repo, code] of [["403", "forbidden"], ["404", "not_found"], ["429", "rate_limited"], ["unknown", "forbidden"]]) {
    expect((await read(repo)).error.code).toBe(code);
    expect((await status()).sourceGeneration).toBe(next.data.status.sourceGeneration);
  }
  expect((await read("401")).error.code).toBe("auth_invalid");
  expect((await status()).tokenSession).toBe(false);
  const slow = send({ type: "auth/set", token: "synthetic-slow" });
  await pending();
  expect((await send({ type: "auth/clear" })).ok).toBe(true);
  await release();
  expect((await slow).ok).toBe(false);
  expect(await worker.evaluate(async () => "token" in await chrome.storage.session.get("token"))).toBe(false);
  expect((await status()).tokenSession).toBe(false);
});

test("keyboard returns from bilingual settings at narrow width and enlarged text", async ({ context, extensionId }) => {
  const page = await context.newPage();
  const url = "https://github.com/example/demo/blob/main/" + "long".repeat(42) + ".py";
  await page.route(url, route => route.fulfill({ contentType: "text/html",
    body: '<div class="react-code-lines"><div class="react-file-line" data-line-number="1">value = "' +
      "long".repeat(100) + '"</div></div>' }));
  await page.goto(url + "#L1");
  const panel = await context.newPage();
  await panel.setViewportSize({ width: 280, height: 620 });
  await panel.goto("chrome-extension://" + extensionId + "/sidepanel.html");
  await expect(panel.locator(".lead")).toBeVisible();
  await panel.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
  const info = panel.locator(".info");
  await panel.keyboard.press("Tab");
  await expect(info).toBeFocused();
  await panel.keyboard.press("Enter");
  await panel.keyboard.press("Tab");
  await expect(panel.getByRole("button", { name: "English" })).toBeFocused();
  await panel.keyboard.press("Tab");
  await panel.keyboard.press("Space");
  await expect(panel.getByRole("button", { name: "中文" })).toHaveAttribute("aria-pressed", "true");
  await expect(panel.locator("html")).toHaveAttribute("lang", "zh-CN");
  for (const theme of ["light", "dark"]) {
    await panel.locator("select[name=theme]").selectOption(theme);
    await expect(panel.locator("html")).toHaveAttribute("data-theme", theme);
    const contrast = await panel.evaluate(() => {
      const lum = (hex: string) => [1, 3, 5].reduce((sum, i, j) => {
        const c = parseInt(hex.slice(i, i + 2), 16) / 255;
        return sum + [0.2126, 0.7152, 0.0722][j] * (c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4);
      }, 0);
      const color = (key: string) => lum(getComputedStyle(document.body).getPropertyValue("--" + key).trim().replace(/^#fff$/, "#ffffff"));
      const bg = color("bg");
      return Math.min(...["text", "muted", "accent", "warning", "error"].map(key =>
        (Math.max(color(key), bg) + .05) / (Math.min(color(key), bg) + .05)));
    });
    expect(contrast).toBeGreaterThanOrEqual(4.5);
  }
  await panel.locator("button[aria-pressed=true]").first().focus();
  await panel.keyboard.press("Escape");
  await expect(info).toBeFocused();
  await expect(info).toHaveAttribute("aria-expanded", "false");
  await expect(panel.locator(".lead")).toBeVisible();
  // innerWidth includes any vertical scrollbar. Compare the same content box on all platforms.
  const overflow = () => panel.evaluate(() => {
    const root = document.documentElement;
    return root.scrollWidth - root.clientWidth;
  });
  for (const width of [320, 280, 265, 240, 220]) {
    await panel.setViewportSize({ width, height: 620 });
    expect(await overflow()).toBe(0);
    await expect(panel.locator(".breadcrumb")).toBeVisible();
    await expect(info).toBeInViewport({ ratio: 1 });
  }
  await panel.setViewportSize({ width: 280, height: 620 });
  // Confirm the check catches a one-pixel regression even with a classic scrollbar.
  await panel.evaluate(() => {
    document.body.style.minWidth = (document.documentElement.clientWidth + 1) + "px";
  });
  expect(await overflow()).toBeGreaterThan(0);
});
