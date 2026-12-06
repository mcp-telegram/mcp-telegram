import assert from "node:assert";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { VERSION } from "../version.js";

// VERSION replaces a runtime require("../package.json") that compiled binaries cannot resolve.
// release-please updates both files; this catches a manual bump of only one of them.
describe("VERSION", () => {
  const root = join(import.meta.dirname, "..", "..");

  it("matches package.json", () => {
    const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { version: string };
    assert.strictEqual(VERSION, pkg.version);
  });

  it("keeps the release-please marker on the version line", () => {
    const src = readFileSync(join(root, "src", "version.ts"), "utf8");
    assert.match(src, /export const VERSION = "[^"]+"; \/\/ x-release-please-version/);
  });

  it("is listed in release-please extra-files", () => {
    const config = JSON.parse(readFileSync(join(root, "release-please-config.json"), "utf8")) as {
      packages: Record<string, { "extra-files"?: string[] }>;
    };
    assert.ok(config.packages["."]["extra-files"]?.includes("src/version.ts"));
  });
});
