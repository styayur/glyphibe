// SPDX-License-Identifier: MPL-2.0
import { test, expect, explore } from "./fixtures";
import type { BrowserContext } from "@playwright/test";

async function openExample(context: BrowserContext, extensionId: string, pauseFirstTree = false, interruptFinal = false) {
  const revision = "b".repeat(40);
  const files = [
    { path: "src/main.ts", source: 'import { api as run } from "./bridge";\nexport function entry(){ return run() }' },
    { path: "src/bridge.ts", source: 'export { leaf as api } from "./leaf";' },
    { path: "src/leaf.ts", source: "export function leaf(){ return 5 }" },
    { path: "src/decoy.ts", source: "export function leaf(){ return 7 }" },
  ];
  await context.serviceWorkers()[0].evaluate(async ({ files, pauseFirstTree }) => {
    await chrome.storage.local.set({ language: "en" });
    globalThis.fetch = async (input, init) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
      if (url.pathname === "/repos/example/spectrum") return Response.json({ private: false, default_branch: "main" });
      if (url.pathname.includes("/git/trees/")) {
        if (pauseFirstTree) {
          pauseFirstTree = false;
          await chrome.storage.session.set({ waitingForTree: true });
          await new Promise<void>((resolve, reject) => {
            const timer = setTimeout(resolve, 10_000);
            init?.signal?.addEventListener("abort", () => {
              clearTimeout(timer);
              reject(new DOMException("Cancelled", "AbortError"));
            }, { once: true });
          });
        }
        return Response.json({ tree: files.map((f) => ({ path: f.path, type: "blob", size: f.source.length })), truncated: true });
      }
      const f = files.find((file) => url.pathname.endsWith("/" + file.path));
      return f ? new Response(f.source) : new Response(null, { status: 404 });
    };
  }, { files, pauseFirstTree });
  const page = await context.newPage();
  const url = "https://github.com/example/spectrum/blob/" + revision + "/";
  await context.route(url + "**", (route) => route.fulfill({ contentType: "text/html",
    body: '<div class="react-code-lines">' + files[0].source.split("\n").map((line, i) =>
      '<div class="react-file-line" data-line-number="' + (i + 1) + '">' + line + '</div>').join("") + '</div>' }));
  await page.goto(url + "src/main.ts#L2");
  const panel = await context.newPage();
  await panel.setViewportSize({ width: 320, height: 720 });
  await panel.goto("chrome-extension://" + extensionId + "/sidepanel.html");
  await expect(panel.locator(".lead")).toBeInViewport();
  await panel.getByRole("radio", { name: "Architecture" }).click();
  await expect(panel.locator(".spectrum")).toHaveCount(0);
  if (interruptFinal) {
    await panel.evaluate(() => {
      // Keep WASM real, interrupt only the final batch after the first published checkpoint.
      const send = Worker.prototype.postMessage;
      let checkpoint = false;
      let expire: (() => void) | undefined;
      const schedule = window.setTimeout.bind(window);
      window.setTimeout = ((callback: TimerHandler, delay?: number, ...args: unknown[]) => {
        if (delay === 60000 && !expire && typeof callback === "function") expire = () => callback();
        return schedule(callback, delay, ...args);
      }) as typeof window.setTimeout;
      Worker.prototype.postMessage = function (message: { method: string; replay?: unknown }) {
        if (message.method === "session/checkpoint") checkpoint = true;
        if (checkpoint && message.method === "session/finish" && expire) {
          schedule(expire, 0);
          return;
        }
        if (message.replay) document.documentElement.dataset.restored = "true";
        send.call(this, message, {});
      };
    });
  }
  await explore(panel, "repository");
  return { panel, url, files };
}

test("retries a cancelled controlled tree request and recovers cross-file evidence", async ({ context, extensionId }) => {
  const { panel } = await openExample(context, extensionId, true);
  const worker = context.serviceWorkers()[0];
  await expect.poll(() => worker.evaluate(async () =>
    (await chrome.storage.session.get("waitingForTree")).waitingForTree)).toBe(true);
  await panel.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(panel.locator(".toast")).toContainText("cancelled");
  await expect(panel.locator(".spectrum")).toHaveCount(0);
  await panel.getByRole("button", { name: "Retry" }).click();
  await expect(panel.locator(".spectrum")).toContainText("entry returns the result of leaf");
  await expect(panel.locator(".spectrum")).toContainText("Tree truncated");
});

test("follows an alias through a barrel, reviews a diff and exports only the cited context", async ({ context, extensionId }) => {
  const { panel, url, files } = await openExample(context, extensionId);
  const view = panel.locator(".spectrum");
  await expect(view).toContainText("entry returns the result of leaf");
  await expect(view).toContainText("Tree truncated");
  await expect(view).not.toContainText("decoy");
  await expect(panel.locator(".lead")).toBeInViewport();
  expect(await panel.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await view.getByText("Read a Git diff").click();
  const input = view.locator("textarea:not([readonly])");
  await input.fill("--- a/src/leaf.ts\n+++ b/src/leaf.ts\n@@ -1 +1 @@\n-never_export_input\n+" + files[2].source);
  await view.getByRole("button", { name: "Check possible impact" }).click();
  await expect(view).toContainText("Suggested check for entry");
  await expect(view).toContainText("entry → leaf");
  await view.getByText("Context for an external AI").click();
  await expect(view.locator("textarea[readonly]")).toHaveValue(/^\{/);
  const exported = await view.locator("textarea[readonly]").inputValue();
  expect(exported).not.toContain("never_export_input");
  expect(JSON.parse(exported).retrieval.complete).toBe(false);
  expect(JSON.parse(exported).routes[0].sites[0].start_line).toBe(2);
  // Exercise the explicit handoff without accessing the OS clipboard.
  const writes: string[] = [];
  await panel.exposeFunction("captureHandoff", (value: string) => { writes.push(value); });
  await panel.evaluate(() => {
    Object.defineProperty(navigator.clipboard, "writeText", {
      value: (window as Window & { captureHandoff?: (value: string) => Promise<void> }).captureHandoff,
    });
  });
  await view.getByRole("button", { name: "Copy JSON" }).click();
  await expect(view.getByRole("status")).toHaveText("Copied");
  expect(writes).toEqual([exported]);
  const next = context.waitForEvent("page");
  await view.getByRole("button", { name: "leaf", exact: true }).first().click();
  await expect(await next).toHaveURL(url + "src/leaf.ts#L1-L1");
});

test("a busy deadline restores only the published checkpoint when the next search asks for it", async ({ context, extensionId }) => {
  const { panel } = await openExample(context, extensionId, false, true);
  await expect(panel.locator(".status")).toContainText("60-second limit");
  await expect(panel.locator(".status")).toContainText("3 / 4");
  await expect(panel.locator("html")).not.toHaveAttribute("data-restored", "true");
  await explore(panel, "structure");
  await panel.locator(".structure .search").fill("main.ts");
  await expect(panel.locator("html")).toHaveAttribute("data-restored", "true");
  await expect(panel.locator(".structure section").filter({ has: panel.locator("h3", { hasText: "main.ts" }) })
    .locator(".kind-file").first()).toBeVisible();
  await expect(panel.locator(".status")).toContainText("3 / 4");
});
