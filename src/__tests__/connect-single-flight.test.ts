import assert from "node:assert";
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, before, beforeEach, describe, it } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { TelegramClient } from "teleproto";
import { AuthKey } from "teleproto/crypto/AuthKey.js";
import { StringSession } from "teleproto/sessions/index.js";
import { Api } from "teleproto/tl/index.js";
import { handleClient } from "../master.js";
import { TelegramService } from "../telegram-client.js";
import { registerTools } from "../tools/index.js";
import { requireConnection, withCallSignal } from "../tools/shared.js";

/**
 * One service, one connection. Parallel ensureConnected() calls used to build a client each:
 * either all but the last stayed alive with no owner, or the calls destroyed each other's client
 * and every caller got "not connected". The real connect() runs here, only the network is faked.
 * Steps are held by gates, not by timers, so a slow machine cannot change the order.
 */

const TMP_DIR = join(tmpdir(), `mcp-telegram-single-flight-test-${process.pid}`);
const SESSION_PATH = join(TMP_DIR, "session");
const REVOKED = { errorMessage: "SESSION_REVOKED" };
const ACCOUNT_CHANGED = /account changed/i;

/** A step nobody opens must fail the test, not hang the run. */
const LIMIT = { timeout: 20_000 };

type Step = "connect" | "getMe" | "destroy" | "invoke";
type Proto = Record<Step, unknown>;
const proto = TelegramClient.prototype as unknown as Proto;
const original: Proto = {
  connect: proto.connect,
  getMe: proto.getMe,
  destroy: proto.destroy,
  invoke: proto.invoke,
};
type Internals = { client: unknown; connected: boolean; sessionString: string; connecting: unknown };
const internals = (service: TelegramService) => service as unknown as Internals;

/** A step held until open() or fail(); `entered` settles when the client reaches it. */
type Gate = { entered: Promise<void>; open: () => void; fail: (err: unknown) => void; enter: () => Promise<void> };
function gate(): Gate {
  let arrived = () => {};
  let open = () => {};
  let fail: (err: unknown) => void = () => {};
  const entered = new Promise<void>((resolve) => {
    arrived = resolve;
  });
  const held = new Promise<void>((resolve, reject) => {
    open = resolve;
    fail = reject;
  });
  held.catch(() => {});
  return {
    entered,
    open,
    fail,
    enter: () => {
      arrived();
      return held;
    },
  };
}

let sessionA: string;
let sessionB: string;
let state: Map<unknown, "connecting" | "up" | "destroyed">;
/** Gates for the next runs of a step, in order; a step without one passes at once. */
let gates: Record<Step, Gate[]>;
let running: Set<Promise<unknown>>;
/** Off: teleproto fails the requests of a destroyed client. On: they go on, the worst case. */
let ignoresDestroy: boolean;
let closed: Map<unknown, Gate>;

/** Waits at the step's next gate; destroy() interrupts it, unless `ignoresDestroy`. */
async function pass(client: unknown, step: Step): Promise<void> {
  const held = gates[step].shift()?.enter();
  if (!held) return;
  let end = closed.get(client);
  if (!end) {
    end = gate();
    closed.set(client, end);
  }
  await (ignoresDestroy ? held : Promise.race([held, end.enter()]));
}

const hold = (step: Step): Gate => {
  const g = gate();
  gates[step].push(g);
  return g;
};
const alive = () => [...state.values()].filter((s) => s !== "destroyed").length;
/** Every faked step has finished, including those nobody awaits. */
async function settled(): Promise<void> {
  for (let quiet = 0; quiet < 3; quiet++) {
    while (running.size > 0) {
      await Promise.allSettled(running);
      quiet = 0;
    }
    await new Promise((resolve) => setImmediate(resolve));
  }
}
function track<T>(work: Promise<T>): Promise<T> {
  const done = work.finally(() => running.delete(done));
  running.add(done);
  done.catch(() => {});
  return work;
}

async function makeSession(fill: number): Promise<string> {
  const session = new StringSession("");
  session.setDC(2, "149.154.167.51", 443);
  const key = new AuthKey();
  await key.setKey(Buffer.alloc(256, fill));
  session.setAuthKey(key);
  return session.save();
}

function makeService(session = sessionA): TelegramService {
  const service = new TelegramService(1, "hash", { sessionPath: SESSION_PATH });
  if (session) service.setSessionString(session);
  return service;
}

/** The next QR login on any service succeeds at once with this session. */
function qrLoginGives(session: string, beforeSave = () => {}): void {
  proto.invoke = async function (this: { session: { save: () => string } }, request: unknown) {
    if (request instanceof Api.auth.LogOut) {
      await pass(this, "invoke");
      return {};
    }
    this.session.save = () => {
      beforeSave();
      return session;
    };
    return new Api.auth.LoginTokenSuccess({ authorization: {} as Api.auth.Authorization });
  };
}

before(async () => {
  mkdirSync(TMP_DIR, { recursive: true });
  sessionA = await makeSession(7);
  sessionB = await makeSession(9);
});
after(() => rmSync(TMP_DIR, { recursive: true, force: true }));

beforeEach(() => {
  if (existsSync(SESSION_PATH)) rmSync(SESSION_PATH);
  state = new Map();
  running = new Set();
  closed = new Map();
  ignoresDestroy = false;
  gates = { connect: [], getMe: [], destroy: [], invoke: [] };
  proto.connect = function (this: unknown) {
    return track(
      (async () => {
        state.set(this, "connecting");
        await pass(this, "connect");
        state.set(this, "up");
      })(),
    );
  };
  proto.getMe = function (this: unknown) {
    return track(
      (async () => {
        await pass(this, "getMe");
        if (state.get(this) !== "up") throw new Error("Cannot send requests while disconnected");
        return { id: 1 };
      })(),
    );
  };
  proto.destroy = function (this: unknown) {
    state.set(this, "destroyed");
    if (!ignoresDestroy) closed.get(this)?.fail(new Error("Disconnected from dc 2"));
    return track((async () => gates.destroy.shift()?.enter())());
  };
  proto.invoke = async function (this: unknown) {
    await pass(this, "invoke");
    return {};
  };
});
afterEach(() => {
  Object.assign(proto, original);
});

describe("parallel connects share one attempt", LIMIT, () => {
  it("callers arriving at once, during connect() and during the session check", async () => {
    const service = makeService();
    const connect = hold("connect");
    const getMe = hold("getMe");
    const calls = [service.ensureConnected(), service.ensureConnected()];
    await connect.entered;
    calls.push(service.ensureConnected());
    connect.open();
    await getMe.entered;
    calls.push(service.connect());
    getMe.open();

    assert.deepStrictEqual(await Promise.all(calls), [true, true, true, true]);
    assert.strictEqual(state.size, 1, "one client is built");
    assert.strictEqual(state.get(internals(service).client), "up");
    assert.strictEqual(internals(service).connecting, null);
  });

  it("a shared failure is reported to everyone and the next call tries again", async () => {
    const service = makeService();
    const getMe = hold("getMe");
    const calls = [service.ensureConnected(), service.ensureConnected()];
    getMe.fail(new Error("TIMEOUT"));
    assert.deepStrictEqual(await Promise.all(calls), [false, false]);
    assert.match(service.lastError, /Network error/);
    await settled();
    assert.strictEqual(state.size, 1);
    assert.strictEqual(alive(), 0);

    assert.strictEqual(await service.ensureConnected(), true);
    assert.strictEqual(service.lastError, "", "an old reason must not explain a later failure");
  });

  it("a rejection without a reason is still a failure", async () => {
    const service = makeService();
    hold("connect").fail(undefined);
    assert.strictEqual(await service.connect(), false);
    assert.strictEqual(service.isConnected(), false);
  });
});

describe("an attempt that hangs is replaced by the next call", LIMIT, () => {
  for (const worst of [false, true]) {
    it(`markUnhealthy() during a connect${worst ? ", which comes up after destroy()" : ""}`, async () => {
      ignoresDestroy = worst;
      const service = makeService();
      const hung = hold("connect");
      const first = service.ensureConnected();
      await hung.entered;
      service.markUnhealthy("connect exceeded its deadline");

      assert.strictEqual(await service.ensureConnected(), true);
      const current = internals(service).client;
      if (worst) hung.open();
      assert.strictEqual(await first, false, "a caller that may have been told of a timeout must not go on");
      assert.match(service.lastError, /Try again/);
      await settled();
      assert.strictEqual(internals(service).client, current);
      assert.strictEqual(state.get(current), "up");
      assert.strictEqual(alive(), 1);
    });
  }

  it("markUnhealthy() while the old client is still closing", async () => {
    const service = makeService();
    await service.connect();
    service.markUnhealthy("first");
    const closing = hold("destroy");
    const first = service.ensureConnected();
    await closing.entered;
    service.markUnhealthy("second");
    assert.strictEqual(await service.ensureConnected(), true);
    closing.open();
    assert.strictEqual(await first, false);
    await settled();
    assert.strictEqual(alive(), 1);
  });

  it("after a minute, without markUnhealthy()", async (t) => {
    let now = 5_000;
    t.mock.method(performance, "now", () => now);
    const service = makeService();
    const hung = hold("connect");
    const first = service.ensureConnected();
    await hung.entered;
    now += 59_999;
    const joined = service.ensureConnected();
    await new Promise((resolve) => setImmediate(resolve));
    assert.strictEqual(state.size, 1, "a slow attempt is not hung yet");
    now += 1;
    assert.deepStrictEqual(await Promise.all([service.ensureConnected(), first, joined]), [true, false, false]);
    assert.strictEqual(state.size, 2);
    await settled();
    assert.strictEqual(alive(), 1);
  });
});

describe("the verdict on the session is neither lost nor invented", LIMIT, () => {
  it("markUnhealthy() alone does not cut the attempt short", async () => {
    const service = makeService();
    const getMe = hold("getMe");
    const pending = service.ensureConnected();
    await getMe.entered;
    service.markUnhealthy("deadline");
    getMe.open();
    assert.strictEqual(await pending, true);
    assert.strictEqual(service.isConnected(), true);
    assert.strictEqual(alive(), 1);
  });

  it("a revocation arriving after markUnhealthy() still counts", async () => {
    const service = makeService();
    const getMe = hold("getMe");
    const pending = service.ensureConnected();
    await getMe.entered;
    service.markUnhealthy("deadline");
    getMe.fail(REVOKED);
    assert.strictEqual(await pending, false);
    assert.match(service.lastError, /Session revoked/);
    assert.strictEqual(internals(service).sessionString, "");
  });

  it("a replaced attempt does not overwrite the revocation another one has reported", async () => {
    const service = makeService();
    await service.connect();
    service.markUnhealthy("first");
    const closing = hold("destroy");
    const stuck = service.ensureConnected();
    await closing.entered;
    service.markUnhealthy("second");
    hold("getMe").fail(REVOKED);
    assert.strictEqual(await service.ensureConnected(), false);
    closing.open();
    assert.strictEqual(await stuck, false);
    assert.match(service.lastError, /Session revoked/, "callers sign the user out by this reason");
    assert.strictEqual(internals(service).sessionString, "");
  });

  it("disconnect() during a connect leaves nothing running and no misleading reason", async () => {
    const service = makeService();
    service.lastError = "Session revoked. Run telegram-login to re-authenticate.";
    const connect = hold("connect");
    const pending = service.ensureConnected();
    await connect.entered;
    await service.disconnect();
    assert.strictEqual(await pending, false);
    assert.doesNotMatch(service.lastError, /revoked/i);
    await settled();
    assert.strictEqual(service.isConnected(), false);
    assert.strictEqual(alive(), 0);
    assert.strictEqual(internals(service).sessionString, sessionA);
  });

  it("a call right after disconnect() connects anew instead of joining the closed attempt", async () => {
    const service = makeService();
    const connect = hold("connect");
    const pending = service.ensureConnected();
    await connect.entered;
    void service.disconnect();
    assert.strictEqual(await service.ensureConnected(), true);
    assert.strictEqual(await pending, false);
    await settled();
    assert.strictEqual(alive(), 1);
  });

  it("a session file that cannot be removed is reported, and the client is still closed", async () => {
    const path = join(TMP_DIR, "a-directory");
    mkdirSync(join(path, "inside"), { recursive: true });
    const service = new TelegramService(1, "hash", { sessionPath: path });
    service.setSessionString(sessionA);
    hold("getMe").fail(REVOKED);
    await assert.rejects(() => service.connect(), { syscall: "unlink" });
    assert.match(service.lastError, /Session revoked/);
    await settled();
    assert.strictEqual(alive(), 0);
    assert.strictEqual(internals(service).connecting, null);
  });
});

describe("a late failure of the old session does not touch the new one", LIMIT, () => {
  it("revocation seen by a replaced attempt", async () => {
    ignoresDestroy = true;
    const service = makeService();
    const getMe = hold("getMe");
    const first = service.ensureConnected();
    await getMe.entered;
    service.markUnhealthy("deadline");
    assert.strictEqual(await service.ensureConnected(), true);
    getMe.fail(REVOKED);
    assert.strictEqual(await first, false);
    await settled();
    assert.strictEqual(internals(service).sessionString, sessionA);
    assert.strictEqual(service.isConnected(), true);
    assert.strictEqual(alive(), 1);
  });

  it("setSessionString() during the check of the previous session", async () => {
    ignoresDestroy = true;
    const service = makeService();
    const getMe = hold("getMe");
    const first = service.ensureConnected();
    await getMe.entered;
    service.setSessionString(sessionB);
    getMe.fail(REVOKED);
    await assert.rejects(first, ACCOUNT_CHANGED);
    assert.strictEqual(internals(service).sessionString, sessionB);
    assert.strictEqual(await service.ensureConnected(), true);
    await settled();
    assert.strictEqual(alive(), 1);
  });

  it("the reason the previous session failed is not reported for the next one", async () => {
    const service = makeService();
    hold("getMe").fail(REVOKED);
    assert.strictEqual(await service.connect(), false);
    service.setSessionString(sessionB);
    const connect = hold("connect");
    const pending = service.connect();
    await connect.entered;
    await service.clearSession();
    assert.strictEqual(await pending, false);
    assert.doesNotMatch(service.lastError, /revoked/i);
  });

  it("setting the same session again does not disturb the connect", async () => {
    const service = makeService();
    const getMe = hold("getMe");
    const pending = service.ensureConnected();
    await getMe.entered;
    service.setSessionString(sessionA);
    getMe.open();
    assert.strictEqual(await pending, true);
  });

  it("a QR login finishing while the old session is being refused", async () => {
    const service = makeService();
    writeFileSync(SESSION_PATH, sessionA);
    const getMe = hold("getMe");
    const pending = service.ensureConnected();
    pending.catch(() => {});
    await getMe.entered;
    service.lastError = "Session revoked. Run telegram-login to re-authenticate.";
    // The refusal arrives at the very moment the new session is saved.
    qrLoginGives(sessionB, () => getMe.fail(REVOKED));
    const login = await service.startQrLogin(() => {});
    assert.strictEqual(login.success, true, login.message);
    await assert.rejects(pending, ACCOUNT_CHANGED);
    await settled();
    assert.strictEqual(service.lastError, "");
    assert.strictEqual(internals(service).sessionString, sessionB);
    assert.strictEqual(readFileSync(SESSION_PATH, "utf-8"), sessionB, "the login must survive a restart");
    assert.strictEqual(state.get(internals(service).client), "up");
    assert.strictEqual(alive(), 1);
  });
});

type Tool = { handler: (args: unknown, extra: { signal: AbortSignal }) => Promise<{ isError?: boolean }> };
type ToolServer = Parameters<typeof handleClient>[1];

/** The service with its tools, and every request they made to Telegram. */
function makeTools(): { service: TelegramService; server: ToolServer; tool: (name: string) => Tool; acted: string[] } {
  qrLoginGives(sessionB);
  const acted: string[] = [];
  const answer = proto.invoke as (request: unknown) => Promise<unknown>;
  proto.invoke = function (this: unknown, request: { className?: string }) {
    if (!(request instanceof Api.auth.ExportLoginToken)) acted.push(String(request.className));
    return answer.call(this, request);
  };
  const service = makeService();
  service.sendMessage = async () => {
    acted.push("send");
    return { id: 1 } as never;
  };
  const server = new McpServer({ name: "test", version: "0" });
  registerTools(server, service);
  const tools = (server as unknown as { _registeredTools: Record<string, Tool> })._registeredTools;
  return { service, server: server as unknown as ToolServer, tool: (name) => tools[name] as Tool, acted };
}
const SEND = ["telegram-send-message", { chatId: "me", text: "hi" }] as const;
const LOGOUT = ["telegram-logout", {}] as const;

describe("a call made for one account never acts on the next one", LIMIT, () => {
  for (const [name, args] of [SEND, LOGOUT]) {
    for (const how of ["QR login", "clearSession + setSessionString", "disconnect + setSessionString"]) {
      it(`${name}, ${how}`, async () => {
        const { service, tool, acted } = makeTools();
        writeFileSync(SESSION_PATH, sessionA);
        const getMe = hold("getMe");
        const call = tool(name).handler(args, { signal: new AbortController().signal });
        call.catch(() => {});
        await getMe.entered;
        if (how === "QR login") {
          assert.strictEqual((await service.startQrLogin(() => {})).success, true);
        } else {
          await (how.startsWith("clear") ? service.clearSession() : service.disconnect());
          service.setSessionString(sessionB);
          assert.strictEqual(await service.connect(), true);
        }
        await assert.rejects(call, ACCOUNT_CHANGED);
        await settled();
        assert.deepStrictEqual(acted, []);
        assert.strictEqual(service.isConnected(), true);
        assert.strictEqual(service.getSessionString(), sessionB);
      });
    }
  }
});

describe("a call reported as timed out does not act later, together with its retry", LIMIT, () => {
  /** The real IPC entry point of the daemon, with a socket that only records the answers. */
  function connectClient(server: ToolServer, service: TelegramService) {
    const answers: Array<{ id: string; error?: string }> = [];
    const socket = Object.assign(new EventEmitter(), {
      destroyed: false,
      write: (line: string) => answers.push(JSON.parse(line)),
    });
    handleClient(socket as unknown as Socket, server, service, { toolCallTimeoutMs: 150 });
    const call = async (id: string, [tool, args]: readonly [string, object]) => {
      socket.emit("data", Buffer.from(`${JSON.stringify({ type: "tool", id, tool, args })}\n`));
      while (!answers.some((a) => a.id === id)) await new Promise((resolve) => setTimeout(resolve, 5));
      return answers.find((a) => a.id === id);
    };
    return call;
  }

  it("telegram-send-message: three timeouts and a success send one message", async () => {
    const { service, server, acted } = makeTools();
    const call = connectClient(server, service);
    for (const id of ["1", "2", "3"]) {
      hold("getMe");
      assert.match(String((await call(id, SEND))?.error), /timed out/);
    }
    assert.strictEqual((await call("4", SEND))?.error, undefined);
    await settled();
    assert.deepStrictEqual(acted, ["send"]);
  });

  it("telegram-send-message: a connect that succeeds after the timeout does not send", async () => {
    const { service, server, acted } = makeTools();
    const call = connectClient(server, service);
    const getMe = hold("getMe");
    assert.match(String((await call("1", SEND))?.error), /timed out/);
    getMe.open();
    await settled();
    assert.strictEqual(service.isConnected(), true);
    assert.deepStrictEqual(acted, []);
    assert.strictEqual((await call("2", SEND))?.error, undefined);
    assert.deepStrictEqual(acted, ["send"]);
  });

  it("telegram-send-message over stdio: a client that gave up and retried sends one message", async () => {
    const { server, acted } = makeTools();
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "test", version: "0" });
    await Promise.all([(server as unknown as McpServer).connect(serverSide), client.connect(clientSide)]);
    const request = { name: SEND[0], arguments: SEND[1] };
    const getMe = hold("getMe");
    await assert.rejects(client.callTool(request, undefined, { timeout: 50 }), /timed out/i);
    const retry = client.callTool(request);
    await new Promise((resolve) => setImmediate(resolve));
    getMe.open();
    assert.ok(!(await retry).isError);
    await settled();
    await client.close();
    assert.deepStrictEqual(acted, ["send"]);
  });

  it("a tool without an input schema, which gets only (extra), sees the signal too", async () => {
    const service = makeService();
    const server = new McpServer({ name: "test", version: "0" });
    withCallSignal(server).registerTool("bare", {}, async () => ({
      content: [{ type: "text", text: (await requireConnection(service)) ?? "acted" }],
    }));
    const { handler } = (
      server as unknown as { _registeredTools: Record<string, { handler: (extra: unknown) => unknown }> }
    )._registeredTools.bare as { handler: (extra: unknown) => Promise<unknown> };
    assert.match(JSON.stringify(await handler({ signal: AbortSignal.abort() })), /Nothing was done, try again/);
    await service.disconnect();
    assert.match(JSON.stringify(await handler({ signal: new AbortController().signal })), /acted/);
  });

  it("a connection that was ready is used even if the call waited in a queue until the signal", async () => {
    const { service, tool, acted } = makeTools();
    await service.connect();
    assert.ok(!(await tool(SEND[0]).handler(SEND[1], { signal: AbortSignal.abort() })).isError);
    assert.deepStrictEqual(acted, ["send"]);
  });

  it("telegram-logout: a later status does not let it through", async () => {
    const { service, server, acted } = makeTools();
    writeFileSync(SESSION_PATH, sessionA);
    const call = connectClient(server, service);
    hold("getMe");
    assert.match(String((await call("1", LOGOUT))?.error), /timed out/);
    assert.strictEqual((await call("2", ["telegram-status", {}]))?.error, undefined);
    await settled();
    assert.deepStrictEqual(acted, []);
    assert.strictEqual(service.isConnected(), true);
    assert.strictEqual(readFileSync(SESSION_PATH, "utf-8"), sessionA);
  });

  it("telegram-logout: a session check that succeeds late does not log out either", async () => {
    const { service, tool, acted } = makeTools();
    const getMe = hold("getMe");
    const abort = new AbortController();
    const call = tool("telegram-logout").handler({}, { signal: abort.signal });
    await getMe.entered;
    abort.abort();
    getMe.open();
    assert.strictEqual((await call).isError, true);
    assert.deepStrictEqual(acted, []);
    assert.strictEqual(service.isConnected(), true);
  });

  // Whatever became of the newer connection by then, the old logout must not touch the session.
  for (const newer of ["connected", "connecting", "failed"] as const) {
    it(`telegram-logout: does not start once a newer call took over (${newer})`, async () => {
      ignoresDestroy = true;
      const { service, tool, acted } = makeTools();
      writeFileSync(SESSION_PATH, sessionA);
      const getMe = hold("getMe");
      const call = tool("telegram-logout").handler({}, { signal: new AbortController().signal });
      call.catch(() => {});
      await getMe.entered;
      service.markUnhealthy("another call timed out");
      const next = newer === "connected" ? undefined : hold("getMe");
      const second = service.ensureConnected();
      if (newer === "failed") next?.fail(new Error("TIMEOUT"));
      if (newer !== "connecting") assert.strictEqual(await second, newer === "connected");
      getMe.fail(new Error("Disconnected from dc 2"));
      await assert.rejects(call, /Nothing was done, try again/);
      next?.open();
      await second;
      assert.deepStrictEqual(acted, []);
      assert.strictEqual(readFileSync(SESSION_PATH, "utf-8"), sessionA);
      assert.strictEqual(service.getSessionString(), sessionA);
    });
  }

  it("telegram-logout: a connect failing for somebody else does not make it erase the session unrevoked", async () => {
    const { service, tool, acted } = makeTools();
    writeFileSync(SESSION_PATH, sessionA);
    const getMe = hold("getMe");
    const autoConnect = service.connect();
    await getMe.entered;
    const call = tool("telegram-logout").handler({}, { signal: new AbortController().signal });
    getMe.fail(new Error("TIMEOUT"));
    assert.ok(!(await call).isError);
    assert.strictEqual(await autoConnect, false);
    assert.deepStrictEqual(acted, ["auth.LogOut"]);
    await settled();
    assert.strictEqual(alive(), 0);
  });

  it("telegram-logout: without a connection still removes the local session and says so", async () => {
    const { service, tool, acted } = makeTools();
    writeFileSync(SESSION_PATH, sessionA);
    hold("getMe").fail(new Error("TIMEOUT"));
    const answer = await tool("telegram-logout").handler({}, { signal: new AbortController().signal });
    assert.match(JSON.stringify(answer), /Server-side revoke was not performed/);
    assert.deepStrictEqual(acted, []);
    assert.strictEqual(existsSync(SESSION_PATH), false);
    assert.strictEqual(service.getSessionString(), "");
  });

  it("telegram-logout: works over stdio, where the SDK calls the tool", async () => {
    const { server, acted } = makeTools();
    writeFileSync(SESSION_PATH, sessionA);
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "test", version: "0" });
    await Promise.all([(server as unknown as McpServer).connect(serverSide), client.connect(clientSide)]);
    const answer = await client.callTool({ name: "telegram-logout" });
    await client.close();
    assert.ok(!answer.isError, JSON.stringify(answer.content));
    assert.deepStrictEqual(acted, ["auth.LogOut"]);
  });

  it("telegram-logout: works when nothing went wrong", async () => {
    const { service, server, acted } = makeTools();
    writeFileSync(SESSION_PATH, sessionA);
    assert.strictEqual((await connectClient(server, service)("1", LOGOUT))?.error, undefined);
    assert.deepStrictEqual(acted, ["auth.LogOut"]);
    assert.strictEqual(existsSync(SESSION_PATH), false);
  });
});

describe("logOut()", LIMIT, () => {
  it("closes a client reconnected with the same session while Telegram was answering", async () => {
    ignoresDestroy = true;
    const service = makeService();
    await service.connect();
    const invoke = hold("invoke");
    const leaving = service.logOut();
    await invoke.entered;
    service.markUnhealthy("deadline");
    assert.strictEqual(await service.ensureConnected(), true);
    invoke.open();
    assert.strictEqual(await leaving, true);
    await settled();
    assert.strictEqual(alive(), 0);
    assert.strictEqual(service.isConnected(), false);
    assert.strictEqual(internals(service).sessionString, "");
  });

  it("keeps a login to another account that finished while Telegram was answering", async () => {
    qrLoginGives(sessionB);
    const service = makeService();
    await service.connect();
    const invoke = hold("invoke");
    const leaving = service.logOut();
    await invoke.entered;
    assert.strictEqual((await service.startQrLogin(() => {})).success, true);
    await leaving;
    await settled();
    assert.strictEqual(service.isConnected(), true);
    assert.strictEqual(alive(), 1);
    assert.strictEqual(readFileSync(SESSION_PATH, "utf-8"), sessionB);
  });

  it("keeps a login that finished while the old client was closing", async () => {
    qrLoginGives(sessionB);
    const service = makeService();
    writeFileSync(SESSION_PATH, sessionA);
    await service.connect();
    service.markUnhealthy("deadline");
    const closing = hold("destroy");
    const leaving = service.logOut();
    await closing.entered;
    assert.strictEqual((await service.startQrLogin(() => {})).success, true);
    closing.open();
    assert.strictEqual(await leaving, false);
    assert.strictEqual(service.isConnected(), true);
    assert.strictEqual(readFileSync(SESSION_PATH, "utf-8"), sessionB);
  });

  it("stops a connect in progress when there is no session file", async () => {
    const service = makeService();
    const connect = hold("connect");
    const pending = service.ensureConnected();
    await connect.entered;
    assert.strictEqual(await service.logOut(), false);
    assert.strictEqual(await pending, false);
    await settled();
    assert.strictEqual(alive(), 0);
  });

  it("closes an unhealthy client when there is no session file", async () => {
    const service = makeService();
    await service.connect();
    service.markUnhealthy("deadline");
    assert.strictEqual(await service.logOut(), false);
    assert.strictEqual(alive(), 0);
  });
});

describe("clearSession() leaves nothing of the old session", LIMIT, () => {
  it("a connect during the teardown cannot load it back", async () => {
    const service = makeService();
    writeFileSync(SESSION_PATH, sessionA);
    await service.connect();
    const closing = hold("destroy");
    const clearing = service.clearSession();
    await closing.entered;
    assert.strictEqual(await service.ensureConnected(), false);
    closing.open();
    await clearing;
    assert.strictEqual(existsSync(SESSION_PATH), false);
    assert.strictEqual(internals(service).sessionString, "");
    assert.strictEqual(alive(), 0);
  });

  it("a connect that is reading the file cannot bring it back", async () => {
    const connect = proto.connect as () => Promise<void>;
    let blank = 0;
    proto.connect = function (this: { session: { serverAddress?: string } }) {
      // The constructor fills it from the string; save() is empty until the session is loaded.
      if (!this.session.serverAddress) blank++;
      return connect.call(this);
    };
    // Every point between the start of the connect and its first network step.
    for (let ticks = 0; ticks < 8; ticks++) {
      writeFileSync(SESSION_PATH, sessionA);
      const service = makeService("");
      const pending = service.connect();
      for (let i = 0; i < ticks; i++) await Promise.resolve();
      await service.clearSession();
      await pending;
      await settled();
      assert.strictEqual(internals(service).sessionString, "", `after ${ticks} ticks`);
      assert.strictEqual(service.isConnected(), false, `after ${ticks} ticks`);
      assert.strictEqual(alive(), 0, `after ${ticks} ticks`);
    }
    assert.strictEqual(blank, 0, "a client was opened without a session");
  });

  it("a login that finishes during the teardown survives", async () => {
    qrLoginGives(sessionB);
    const service = makeService();
    await service.connect();
    const closing = hold("destroy");
    const clearing = service.clearSession();
    await closing.entered;
    assert.strictEqual((await service.startQrLogin(() => {})).success, true);
    closing.open();
    await clearing;
    assert.strictEqual(internals(service).sessionString, sessionB);
    assert.strictEqual(readFileSync(SESSION_PATH, "utf-8"), sessionB);
    assert.strictEqual(service.isConnected(), true);
  });
});

describe("random order of calls", LIMIT, () => {
  it("never leaves a client without an owner", async () => {
    let seed = 20261223;
    const random = (n: number) => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return (seed >> 8) % n;
    };
    const pause = async () => {
      for (let i = random(6); i > 0; i--) await new Promise((resolve) => setImmediate(resolve));
    };
    for (const step of ["connect", "getMe", "destroy"] as const) {
      const run = proto[step] as () => Promise<unknown>;
      proto[step] = async function (this: unknown) {
        // destroy() takes effect at once, like in teleproto; only its completion is late.
        if (step === "destroy") {
          await run.call(this);
          return track(pause());
        }
        await track(pause());
        if (step === "getMe" && random(8) === 0) throw new Error("TIMEOUT");
        return run.call(this);
      };
    }
    for (let round = 0; round < 300; round++) {
      state = new Map();
      const service = makeService();
      await Promise.all(
        Array.from({ length: 10 }, async () => {
          await pause();
          await pause();
          const action = random(12);
          if (action < 7) await service.ensureConnected().catch((err) => assert.match(String(err), ACCOUNT_CHANGED));
          else if (action < 9) service.markUnhealthy("random");
          else if (action < 10) service.setSessionString(random(2) ? sessionA : sessionB);
          else await service.disconnect();
        }),
      );
      await settled();
      const { client, connected, connecting } = internals(service);
      const others = [...state].filter(([c, s]) => c !== client && s !== "destroyed");
      assert.strictEqual(others.length, 0, `round ${round}: a client without an owner stayed alive`);
      assert.strictEqual(connecting, null, `round ${round}`);
      if (connected) assert.strictEqual(state.get(client), "up", `round ${round}`);

      let ok = false;
      for (let i = 0; i < 20 && !ok; i++) ok = await service.ensureConnected();
      assert.strictEqual(ok, true, `round ${round}: cannot connect afterwards`);
      assert.strictEqual(state.get(internals(service).client), "up", `round ${round}`);
    }
  });
});
