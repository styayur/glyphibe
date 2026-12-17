// SPDX-License-Identifier: MPL-2.0
import { expect, test } from "./fixtures";

test("reads a PR using the merge base, checks both sides, then follows callers", async ({ context, extensionId }, info) => {
  const base = "a".repeat(40), tip = "b".repeat(40), head = "c".repeat(40);
  const prior = "def limit(x):\n    return x * 2\n";
  const next = "def limit(x):\n    return x * 3\n";
  const patch = "@@ -1,2 +1,2 @@\n def limit(x):\n-    return x * 2\n+    return x * 3";
  const worker = context.serviceWorkers()[0];
  await worker.evaluate(({ base, tip, head, patch, prior, next }) => {
    globalThis.fetch = async (input, init) => {
      const url = new URL(String(input));
      if (init?.method && init.method !== "GET") throw Error("Unexpected write");
      const path = url.pathname;
      if (path === "/repos/example/check/pulls/42") return Response.json({ base: { sha: tip }, head: { sha: head } });
      if (path === "/repos/example/check/compare/" + tip + "..." + head) return Response.json({
        merge_base_commit: { sha: base }, files: [
          { filename: "limits.py", status: "modified", patch },
          { filename: "limits.py", status: "modified", patch: patch.replace("* 3", "* 4") },
        ],
      });
      if (path === "/repos/example/check") return Response.json({ private: false });
      if (path.endsWith("/git/trees/" + head)) return Response.json({
        tree: ["limits.py", "users.py"].map(path => ({ type: "blob", path, size: 64 })), truncated: false,
      });
      if (path.endsWith(base + "/limits.py")) return new Response(prior);
      if (path.endsWith(head + "/limits.py")) return new Response(next);
      if (path.endsWith(head + "/users.py")) return new Response("from limits import limit\ndef total(x): return limit(x)\n");
      return new Response(null, { status: 404 });
    };
  }, { base, tip, head, patch, prior, next });
  const page = await context.newPage();
  const url = "https://github.com/example/check/pull/42/files";
  await page.route(url, r => r.fulfill({ contentType: "text/html", body: "<main>Files changed</main>" }));
  await page.goto(url);
  const panel = await context.newPage();
  await panel.setViewportSize({ width: 360, height: 840 });
  await panel.goto("chrome-extension://" + extensionId + "/sidepanel.html");
  await panel.getByRole("button", { name: "Read changed files" }).click();
  const files = panel.getByRole("combobox", { name: "Choose a changed file" });
  await expect(files.locator("option")).toHaveCount(3);
  await files.selectOption("1");
  await expect(panel.getByRole("alert")).toBeVisible();
  await expect(panel.locator(".spectrum")).toHaveCount(0);
  await files.selectOption("0");
  await expect(panel.locator("main")).toContainText("aaaaaaaaaa → cccccccccc");
  await expect(panel.locator("section").filter({ hasText: "Before" }).first()).toContainText("2");
  await expect(panel.locator("section").filter({ hasText: "After" }).first()).toContainText("3");
  const functions = panel.locator(".definition-changes");
  await functions.locator("summary").click();
  await expect(functions).toContainText("return statements");
  await expect(functions).toContainText("New limit · L1");
  await panel.screenshot({ path: info.outputPath("semantic-diff.png"), fullPage: true });
  await functions.locator("summary").click();
  await panel.getByRole("button", { name: /Index the new revision/ }).click();
  const report = panel.locator(".spectrum");
  await expect(report).toContainText("Suggested check for total");
  await panel.screenshot({ path: info.outputPath("review.png") });
  await report.getByText("Who might be affected?").click();
  await expect(report).toContainText("Direct");
  await report.getByText("Context for an external AI").click();
  const preview = report.locator("textarea[readonly]");
  await expect(preview).toHaveValue(/^\{/);
  const handoff = JSON.parse(await preview.inputValue());
  expect(handoff.comparison).toMatchObject({ base, head });
  expect(handoff.revision).toBe(head);
  expect(JSON.stringify(handoff)).not.toContain("return x *");
});

test("changes example inputs and switches to a condition without running the source", async ({ context, extensionId }, info) => {
  const page = await context.newPage();
  const url = "https://github.com/example/check/blob/main/limits.py";
  const lines = ["def check(x):", "    y = x * 3", "    if y > 10:", "        return y", "    return 0"];
  await page.route(url, r => r.fulfill({ contentType: "text/html", body: '<div class="react-code-lines">' +
    lines.map((s, i) => '<div class="react-file-line" data-line-number="' + (i + 1) + '">' + s + "</div>").join("") + "</div>" }));
  await page.goto(url + "#L2");
  const panel = await context.newPage();
  await panel.setViewportSize({ width: 360, height: 840 });
  await panel.goto("chrome-extension://" + extensionId + "/sidepanel.html");
  await panel.getByText("What changes with the input?").click();
  const slider = panel.getByRole("slider", { name: "x" });
  await slider.press("ArrowRight");
  await expect(panel.locator("output")).toHaveText("3 * 3 → y = 9");
  await panel.screenshot({ path: info.outputPath("integer.png") });
  const flow = panel.locator(".local-flow");
  await flow.locator("summary").click();
  await expect(flow.getByRole("heading", { name: "What feeds line 2?" })).toBeVisible();
  await expect(flow).toContainText("x may come from the parameter at L1");
  await expect(flow).toContainText("If the value on line 2 changes, check these uses");
  await expect(flow).toContainText("y → L3 (condition)");
  await expect(flow).toContainText("y → L4 (return statement)");
  await expect(flow).toContainText("may read this value");
  await expect(flow).toContainText("If true");
  await expect(flow).toContainText("If false");
  await panel.screenshot({ path: info.outputPath("flow.png"), fullPage: true });
  await page.evaluate(() => { location.hash = "L3"; });
  await panel.getByText("When is the condition true?").click();
  await panel.getByRole("button", { name: "10 → Condition false", exact: true }).click();
  await expect(panel.locator("output")).toHaveText("10 > 10 → Condition false");
  await panel.getByRole("slider").press("ArrowRight");
  await expect(panel.locator("output")).toHaveText("11 > 10 → Condition true");
  await flow.locator(":scope > summary").click();
  await expect(flow.getByRole("heading", { name: "What feeds line 3?" })).toBeVisible();
  await expect(flow).toContainText("y may come from L2");
  await expect(flow).not.toContainText("If the value on line 2 changes, check these uses");
  await expect(flow.getByText("Values on other lines", { exact: false })).toBeVisible();
  await expect(flow.getByText(/return statement/)).toBeHidden();
  await flow.getByText("Values on other lines", { exact: false }).click();
  await expect(flow.getByText(/return statement/)).toBeVisible();
});
