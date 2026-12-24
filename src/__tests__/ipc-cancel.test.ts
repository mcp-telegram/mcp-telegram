import assert from "node:assert";
import { connect, createServer, type Server, type Socket } from "node:net";
import { after, afterEach, beforeEach, describe, it } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { IpcClient, wireIpcProxies } from "../client.js";
import { encodeMessage, type McpServerInternal } from "../ipc-protocol.js";
import { handleClient } from "../master.js";
import type { TelegramService } from "../telegram-client.js";
import { registerTools } from "../tools/index.js";
import { cleanupIpcEndpoint, makeIpcEndpoint } from "./ipc-endpoint.helper.js";

/** Resolves when `check` holds; fails instead of waiting forever. */
async function until(check: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 200; i++) {
    if (check()) return;
    await new Promise((r) => setTimeout(r, 5));
  }
  assert.fail(`never happened: ${what}`);
}

/** Time for a message to cross the socket, with a margin for a slow CI machine. */
const delivered = () => new Promise((r) => setTimeout(r, 100));

/** Two windows of one user: a real MCP client → proxy → socket → master with the real tools. */
describe("a call cancelled in the second window", () => {
  let sent: string[];
  let connected: boolean;
  let connecting: number;
  let finishConnect: () => void;
  let connectingDone: Promise<void>;
  let statusChecks: number;
  let loginSignal: AbortSignal | undefined;
  let finishLogin: () => void;
  let loginDone: Promise<void>;
  let endpoint: string;
  let master: Server;
  let windows: Array<{ mcp: Client; ipc: IpcClient }>;
  const endpoints: string[] = [];

  const telegram = {
    isConnected: () => connected,
    ensureConnected: async () => {
      if (!connected) {
        connecting++;
        await connectingDone;
        connected = true;
      }
      return true;
    },
    sendMessage: async (_chat: string, text: string) => {
      sent.push(text);
      return { id: sent.length };
    },
    markUnhealthy: () => {},
    connectToLogOut: async () => true,
    hasLocalSession: () => true,
    logOut: async () => true,
    getMe: async () => {
      statusChecks++;
      return { username: "ann" };
    },
    startQrLogin: async (_onUrl: unknown, _onQr: unknown, signal: AbortSignal) => {
      loginSignal = signal;
      await loginDone;
      return { success: !signal.aborted, message: "" };
    },
  } as unknown as TelegramService;

  async function openWindow(callTimeoutMs = 5_000): Promise<{ mcp: Client; ipc: IpcClient }> {
    const ipc = new IpcClient({ callTimeoutMs, connectFn: () => connect(endpoint) });
    assert.ok(await ipc.connect());
    const proxy = new McpServer({ name: "window", version: "0" });
    registerTools(proxy, telegram);
    wireIpcProxies(proxy as unknown as McpServerInternal, ipc);
    const mcp = new Client({ name: "test", version: "0" });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([proxy.connect(a), mcp.connect(b)]);
    const window = { mcp, ipc };
    windows.push(window);
    return window;
  }

  const send = ({ mcp }: { mcp: Client }, text: string, options: { signal?: AbortSignal; timeout?: number } = {}) =>
    mcp.callTool({ name: "telegram-send-message", arguments: { chatId: "me", text } }, undefined, options);

  beforeEach(async () => {
    sent = [];
    connected = false;
    connecting = 0;
    statusChecks = 0;
    loginSignal = undefined;
    loginDone = new Promise((resolve) => {
      finishLogin = resolve;
    });
    windows = [];
    connectingDone = new Promise((resolve) => {
      finishConnect = resolve;
    });
    const server = new McpServer({ name: "master", version: "0" });
    registerTools(server, telegram);
    endpoint = makeIpcEndpoint("mcp-cancel-test");
    endpoints.push(endpoint);
    master = createServer((socket: Socket) => handleClient(socket, server as unknown as McpServerInternal, telegram));
    await new Promise<void>((resolve) => master.listen(endpoint, resolve));
  });

  afterEach(async () => {
    finishConnect();
    finishLogin();
    for (const { mcp, ipc } of windows) {
      await mcp.close();
      ipc.destroy();
    }
    await new Promise((resolve) => master.close(resolve));
  });

  after(() => {
    for (const e of endpoints) cleanupIpcEndpoint(e);
  });

  it("is not sent when it is repeated while Telegram is still connecting", async () => {
    const window = await openWindow();
    // The MCP client's own timeout, as in the field: it sends notifications/cancelled.
    await assert.rejects(send(window, "hello", { timeout: 60 }), /timed out/i);
    assert.equal(connecting, 1);
    const again = send(window, "hello");
    // The repeat must have reached the master before the connection is there.
    await delivered();
    finishConnect();
    await again;
    assert.deepEqual(sent, ["hello"]);
  });

  it("is not sent when it was still waiting behind another call", async () => {
    const window = await openWindow();
    const first = send(window, "first");
    await until(() => connecting === 1, "the first call connects");
    const abort = new AbortController();
    const second = send(window, "second", { signal: abort.signal });
    await delivered();
    abort.abort();
    await assert.rejects(second);
    await delivered();
    finishConnect();
    await first;
    await send(window, "third");
    assert.deepEqual(sent, ["first", "third"]);
  });

  it("leaves the other calls of the same window alone", async () => {
    const window = await openWindow();
    const abort = new AbortController();
    const calls = [send(window, "a"), send(window, "b", { signal: abort.signal }), send(window, "c")];
    await until(() => connecting === 1, "the first call connects");
    const settled = Promise.allSettled(calls);
    abort.abort();
    await delivered();
    finishConnect();
    const results = await settled;
    assert.deepEqual(
      results.map((r) => r.status),
      ["fulfilled", "rejected", "fulfilled"],
    );
    assert.deepEqual(sent, ["a", "c"]);
  });

  it("is dropped when the window is closed", async () => {
    const closing = await openWindow();
    const lost = [send(closing, "hello"), send(closing, "queued")].map((p) => p.catch(() => {}));
    await until(() => connecting === 1, "the call connects");
    closing.ipc.destroy();
    await Promise.all(lost);
    await delivered();
    const other = await openWindow();
    const again = send(other, "hello");
    finishConnect();
    await again;
    assert.deepEqual(sent, ["hello"]);
  });

  it("is dropped when the window's own time for an answer runs out", async () => {
    const window = await openWindow(60);
    const result = await send(window, "hello");
    assert.equal(result.isError, true);
    assert.match(JSON.stringify(result.content), /IPC call timeout/);
    await delivered();
    finishConnect();
    await send(await openWindow(), "again");
    assert.deepEqual(sent, ["again"]);
  });

  it("does not hold up its window while a login in another one goes on", async () => {
    connected = true;
    const { ipc } = await openWindow();
    const login = ipc.loginFlow(() => {});
    await until(() => loginSignal !== undefined, "the login starts");
    const window = await openWindow();
    const abort = new AbortController();
    const cancelled = assert.rejects(send(window, "hello", { signal: abort.signal }));
    await delivered();
    abort.abort();
    await cancelled;
    // Logging out ends the login, but only once the cancelled call is out of its way.
    const logout = window.mcp.callTool({ name: "telegram-logout" });
    await until(() => loginSignal?.aborted === true, "the logout reaches the login");
    finishLogin();
    assert.equal((await login).success, false);
    await logout;
    await send(window, "after");
    assert.deepEqual(sent, ["after"]);
  });

  it("a cancellation nobody knows about is ignored", async () => {
    const raw = connect(endpoint);
    try {
      await new Promise((r) => raw.once("connect", r));
      raw.write(encodeMessage({ type: "tool_cancel", id: "no-such-call" }));
      finishConnect();
      await send(await openWindow(), "hello");
      assert.deepEqual(sent, ["hello"]);
    } finally {
      raw.destroy();
    }
  });

  it("works for tools without arguments too", async () => {
    const window = await openWindow();
    const first = send(window, "first");
    await until(() => connecting === 1, "the first call connects");
    const abort = new AbortController();
    const status = window.mcp.callTool({ name: "telegram-status" }, undefined, { signal: abort.signal });
    const cancelled = assert.rejects(status);
    await delivered();
    abort.abort();
    await cancelled;
    await delivered();
    finishConnect();
    await first;
    await send(window, "second");
    assert.equal(statusChecks, 0);
  });

  it("a cancelled logout does not interrupt a login started meanwhile", async () => {
    const window = await openWindow();
    const first = send(window, "first");
    await until(() => connecting === 1, "the first call connects");
    const abort = new AbortController();
    const logout = window.mcp.callTool({ name: "telegram-logout" }, undefined, { signal: abort.signal });
    const cancelled = assert.rejects(logout);
    const { ipc } = await openWindow();
    const login = ipc.loginFlow(() => {});
    await delivered();
    abort.abort();
    await cancelled;
    await delivered();
    finishConnect();
    await first;
    await until(() => loginSignal !== undefined, "the login starts");
    // The queued logout is looked at right after the first call, while the login goes on.
    await delivered();
    assert.equal(loginSignal?.aborted, false);
    finishLogin();
    assert.equal((await login).success, true);
  });

  it("a call cancelled beforehand does not reach the master", async () => {
    const { ipc } = await openWindow();
    await assert.rejects(ipc.call("telegram-status", {}, AbortSignal.abort()), /cancelled/);
    assert.equal(connecting, 0);
  });
});
