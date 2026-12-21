import assert from "node:assert";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import { TelegramService } from "../telegram-client.js";

/**
 * Regression tests for issue #71 — "Master daemon never recovers from a dropped MTProto
 * connection".
 *
 * `TelegramService.connected` is a sticky boolean: set in connect(), cleared only by
 * disconnect()/clearSession()/logOut(). When the client exhausts its `reconnectRetries` budget
 * and the sender dies, the flag stays true, so ensureConnected() reports a healthy client and
 * every tool call is issued on a dead one and never settles.
 *
 * The fix consults the main sender's `lifecycle` (teleproto: connecting | connected |
 * reconnecting | dead) instead of trusting the cached flag. Only "dead" is final: an ordinary
 * reconnect must not tear the client down and reject the requests queued for it.
 */

const TMP_DIR = join(tmpdir(), `mcp-telegram-stale-conn-test-${process.pid}`);
// Deliberately never created: connect() must bail at loadSession() so no test touches the
// network. That still exercises everything before it — crucially dropDeadClient().
const SESSION_PATH = join(TMP_DIR, "session");

/** Stand-in for teleproto's TelegramClient: only the main sender's lifecycle is consulted. */
type Lifecycle = "connecting" | "connected" | "reconnecting" | "dead" | undefined;
type FakeClient = {
  _sender?: { lifecycle?: Lifecycle };
  destroyed: boolean;
  destroy: () => Promise<void>;
};

function makeFakeClient(lifecycle: Lifecycle): FakeClient {
  const client: FakeClient = {
    _sender: lifecycle === undefined ? undefined : { lifecycle },
    destroyed: false,
    destroy: async () => {
      client.destroyed = true;
    },
  };
  return client;
}

type ServiceInternals = {
  client: FakeClient | null;
  connected: boolean;
  sessionString: string;
};

function makeService(): TelegramService {
  return new TelegramService(1, "hash", { sessionPath: SESSION_PATH });
}

/** Reproduce the wedged state: our flag says connected, the transport underneath is `state`. */
function primeWith(service: TelegramService, state: Lifecycle): FakeClient {
  const client = makeFakeClient(state);
  const internals = service as unknown as ServiceInternals;
  internals.client = client;
  internals.connected = true;
  internals.sessionString = "";
  return client;
}

before(() => mkdirSync(TMP_DIR, { recursive: true }));
after(() => rmSync(TMP_DIR, { recursive: true, force: true }));
beforeEach(() => {
  if (existsSync(SESSION_PATH)) rmSync(SESSION_PATH);
});

describe("teleproto exposes the sender lifecycle these tests stand in for", () => {
  it("a real client's main sender reports lifecycle", async () => {
    const { TelegramClient } = await import("teleproto");
    const { StringSession } = await import("teleproto/sessions/index.js");
    const client = new TelegramClient(new StringSession(""), 1, "hash", { connectionRetries: 0 });
    try {
      const sender = (client as unknown as { _sender?: unknown })._sender;
      // No sender before connect(); the Session class behind it must still expose lifecycle.
      assert.strictEqual(sender, undefined);
      const { Session } = await import("teleproto/network/session/Session.js");
      assert.ok(Object.getOwnPropertyDescriptor(Session.prototype, "lifecycle")?.get, "Session.lifecycle getter");
    } finally {
      await client.destroy();
    }
  });
});

describe("isConnected() reflects the live transport, not the cached flag", () => {
  it("live sender → true", () => {
    const service = makeService();
    primeWith(service, "connected");
    assert.strictEqual(service.isConnected(), true);
  });

  it('dead sender (lifecycle "dead") → false even though the flag says connected', () => {
    const service = makeService();
    primeWith(service, "dead");
    assert.strictEqual(service.isConnected(), false, "sticky flag must not mask a dead sender");
  });

  it("unknown state (no lifecycle) → treated as alive, NOT dead", () => {
    // Deliberate: `undefined` is what a GramJS version without the getter would report, and
    // also what a client with no sender yet reports. Treating it as dead would rebuild the
    // client on every call after such an upgrade. Unknown must degrade to the old behaviour,
    // never to a reconnect storm. Real dead transports report an explicit `false`.
    const service = makeService();
    primeWith(service, undefined);
    assert.strictEqual(service.isConnected(), true);
  });

  it("no client at all → false, and isTransportDead() must not fire on a null client", () => {
    const service = makeService();
    assert.strictEqual(service.isConnected(), false);
  });
});

describe("ensureConnected() re-validates instead of trusting the flag", () => {
  it("live sender → short-circuits to true without rebuilding", async () => {
    const service = makeService();
    const client = primeWith(service, "connected");

    assert.strictEqual(await service.ensureConnected(), true);
    assert.strictEqual(client.destroyed, false, "a healthy client must not be torn down");
    assert.strictEqual((service as unknown as ServiceInternals).client, client);
  });

  it("dead sender → drops the stale client and attempts a rebuild", async () => {
    const service = makeService();
    const client = primeWith(service, "dead");

    // No session file exists, so the rebuild bails at loadSession() and returns false —
    // but only AFTER the stale client has been dropped. Pre-fix this returned true here.
    assert.strictEqual(await service.ensureConnected(), false);
    assert.strictEqual(client.destroyed, true, "dead client must be destroyed, not leaked");
    assert.strictEqual((service as unknown as ServiceInternals).client, null);
    assert.strictEqual((service as unknown as ServiceInternals).connected, false);
  });

  it("reconnecting or connecting sender → keeps the client and its queued requests", async () => {
    // teleproto's public `connected` is false during an ordinary reconnect; dropping the client
    // then rejected every request queued for the reconnect.
    for (const state of ["reconnecting", "connecting"] as const) {
      const service = makeService();
      const client = primeWith(service, state);
      assert.strictEqual(await service.ensureConnected(), true, state);
      assert.strictEqual(client.destroyed, false, state);
    }
  });

  it("unknown state (undefined) → short-circuits, never rebuilds", async () => {
    // Guards the reconnect-storm regression: mocks and future GramJS versions that don't
    // expose `connected` must not be torn down on every call.
    const service = makeService();
    const client = primeWith(service, undefined);

    assert.strictEqual(await service.ensureConnected(), true);
    assert.strictEqual(client.destroyed, false);
  });

  it("a destroy() that throws must not block the rebuild", async () => {
    const service = makeService();
    const client = primeWith(service, "dead");
    client.destroy = async () => {
      throw new Error("sender already gone");
    };

    await assert.doesNotReject(() => service.ensureConnected());
    assert.strictEqual((service as unknown as ServiceInternals).client, null);
  });
});

describe("connect() does not short-circuit on a stale flag", () => {
  it("dead sender → tears down and re-runs the connect path", async () => {
    const service = makeService();
    const client = primeWith(service, "dead");

    assert.strictEqual(await service.connect(), false);
    assert.strictEqual(client.destroyed, true);
    assert.strictEqual((service as unknown as ServiceInternals).client, null);
  });

  it("live sender → still short-circuits (no reconnect storm on every call)", async () => {
    const service = makeService();
    const client = primeWith(service, "connected");

    assert.strictEqual(await service.connect(), true);
    assert.strictEqual(client.destroyed, false);
  });
});

describe("markUnhealthy()", () => {
  it("clears the flag so the next ensureConnected() revalidates", async () => {
    const service = makeService();
    // Transport still *looks* alive — this is the case the liveness probe cannot catch,
    // e.g. a call that hung past its budget while the sender reports connected.
    const client = primeWith(service, "connected");

    service.markUnhealthy("tool call timed out: telegram-read-messages");
    assert.strictEqual(service.isConnected(), false);

    assert.strictEqual(await service.ensureConnected(), false);
    assert.strictEqual(client.destroyed, true, "revalidation must rebuild, not reuse");
  });

  it("records a diagnosable reason in lastError", () => {
    const service = makeService();
    primeWith(service, "connected");
    service.markUnhealthy("tool call timed out: telegram-send-message");
    assert.match(service.lastError, /tool call timed out: telegram-send-message/);
  });

  it("is a no-op when nothing was connected (must not clobber a real lastError)", () => {
    const service = makeService();
    service.lastError = "Session revoked. Run telegram-login to re-authenticate.";
    service.markUnhealthy("spurious");
    assert.match(service.lastError, /Session revoked/);
  });
});
