// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from "vitest";
import { manifestPaths, ownership, prioritizeSources } from "../src/shared/repository";

describe("repository ordering", () => {
  it("selects the current path, dependency and manifest entry before third-party files", () => {
    const paths = ["vendor/index.ts", "tests/case.ts", "one-off.ts", "lib/b.ts", "src/a.ts", "lib/run.ts"];
    const ordered = prioritizeSources(paths.map((path) => ({ path })), "src/a.ts", 'import "../lib/b";',
      new Set(["lib/run.ts"]), false).map((entry) => entry.path);
    expect(ordered).toEqual(["src/a.ts", "lib/b.ts", "lib/run.ts", "one-off.ts", "tests/case.ts", "vendor/index.ts"]);
    expect(ownership("one-off.ts")).toBe("unknown");
    const inclusive = prioritizeSources(paths.map((path) => ({ path })), null, "", new Set(), true);
    expect(inclusive[0].path).toBe("vendor/index.ts");
  });
  it("reads explicit entry paths and ignores command fields", () => {
    expect(manifestPaths("apps/web/package.json", '{"main":"./start.ts","scripts":{"start":"node never.js"}}')).toEqual(["apps/web/start.ts"]);
    expect(manifestPaths("Cargo.toml", '[[bin]]\npath = "src/tool.rs"')).toEqual(["src/tool.rs"]);
    expect(manifestPaths("pyproject.toml", '[project.scripts]\ncli = "app.main:run"\n[other]\nother = "bad.main:run"')).toEqual(["app/main.py", "src/app/main.py"]);
    expect(manifestPaths("tsconfig.json", '{"files":["../outside.ts","./app.ts"]}')).toEqual(["app.ts"]);
  });
});
