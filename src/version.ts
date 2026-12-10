// Package version as a constant: `bun build --compile` cannot bundle a runtime
// require("../package.json"), so the standalone binaries crashed on start.
// release-please bumps this line (extra-files); version.test.ts keeps it equal to package.json.
export const VERSION = "1.49.0"; // x-release-please-version
