// Smoke test for a compiled standalone binary: start it, send MCP initialize over stdio,
// and require serverInfo.version to equal package.json. Usage: node scripts/smoke-binary.mjs <binary>
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const binary = process.argv[2] && resolve(process.argv[2]);
if (!binary) {
  console.error("usage: node scripts/smoke-binary.mjs <binary>");
  process.exit(2);
}
const expected = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;

// Isolated run: fresh HOME/TMPDIR (no daemon socket from another run), a session path that
// does not exist, dummy credentials (the owner path exits without them, before initialize),
// cwd in the temp dir so no .env is loaded, and no inherited TELEGRAM_* / MCP_TELEGRAM_* vars.
const home = mkdtempSync(join(tmpdir(), "mcpt-"));
const env = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => !key.startsWith("TELEGRAM_") && !key.startsWith("MCP_TELEGRAM_")),
);
Object.assign(env, {
  HOME: home,
  USERPROFILE: home,
  TMPDIR: home,
  TELEGRAM_API_ID: "1",
  TELEGRAM_API_HASH: "00000000000000000000000000000000",
  TELEGRAM_SESSION_PATH: join(home, "session"),
});
const child = spawn(binary, [], { cwd: home, env, stdio: ["pipe", "pipe", "pipe"] });

let stdout = "";
let stderr = "";
let done = false;

function finish(code, message) {
  if (done) return;
  done = true;
  clearTimeout(timer);
  child.kill();
  rmSync(home, { recursive: true, force: true });
  if (code === 0) console.log(message);
  else console.error(`${message}\n--- stderr ---\n${stderr.slice(-2000)}`);
  process.exit(code);
}

const timer = setTimeout(() => finish(1, "smoke: no initialize response within 30s"), 30_000);

child.stdout.on("data", (chunk) => {
  stdout += chunk;
  for (const line of stdout.split("\n")) {
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      continue;
    }
    if (msg.id !== 1) continue;
    const version = msg.result?.serverInfo?.version;
    if (version === expected) finish(0, `smoke: binary answered initialize, version ${version}`);
    else finish(1, `smoke: unexpected initialize response: ${line}`);
  }
});
child.stderr.on("data", (chunk) => {
  stderr += chunk;
});
child.on("error", (err) => finish(1, `smoke: could not start binary: ${err.message}`));
child.on("exit", (code) => finish(1, `smoke: binary exited with code ${code} before answering`));

child.stdin.write(
  `${JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "smoke", version: "0" } },
  })}\n`,
);
