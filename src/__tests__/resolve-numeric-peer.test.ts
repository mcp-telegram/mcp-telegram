import assert from "node:assert";
import { mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import bigInt from "big-integer";
import { Api } from "teleproto/tl/index.js";
import { getInputPeer } from "teleproto/Utils.js";
import { TelegramService } from "../telegram-client.js";
import { markedPeerId } from "../telegram-helpers.js";

/**
 * Regression tests for numeric-peer resolution. A bare numeric ID (as emitted
 * by list-chats / search) used to be handed straight to GramJS, which throws
 * "Could not find the input entity" when the peer isn't cached and the account
 * is not a contact — and a positive number is ambiguously treated as a PeerUser,
 * so channel IDs failed outright. resolveNumericPeer recovers by scanning dialogs
 * for a matching entity (which carries the access_hash), for users AND channels.
 */

const TMP_DIR = join(tmpdir(), `mcp-telegram-resolvepeer-test-${process.pid}`);
const SESSION_PATH = join(TMP_DIR, "session");

before(() => mkdirSync(TMP_DIR, { recursive: true }));
after(() => rmSync(TMP_DIR, { recursive: true, force: true }));

type AnyFn = (...args: unknown[]) => unknown;
interface MockClient {
  session?: { getInputEntity: AnyFn };
  _entityCache?: unknown;
  getEntity: AnyFn;
  getDialogs: AnyFn;
  iterDialogs?: AnyFn;
  getInputEntity?: AnyFn;
}

interface ServiceInternals {
  client: MockClient | null;
  connected: boolean;
  entityCache: Map<string, unknown>;
  dialogIndex: { builtAt: number } | null;
  dialogRead: { startedAt: number } | null;
  dialogScanBudgetMs: number;
  resolveNumericPeer(chatId: string): Promise<unknown>;
  resolveChat(chatId: string): Promise<unknown>;
}

function makeService(client: MockClient): ServiceInternals {
  const svc = new TelegramService(1, "h", { sessionPath: SESSION_PATH });
  const s = svc as unknown as ServiceInternals;
  // Like teleproto: getInputEntity is the same lookup as getEntity, as an input peer.
  s.client = {
    getInputEntity: async (ref: unknown) => getInputPeer(await client.getEntity(ref)),
    ...client,
  };
  s.connected = true;
  return s;
}

const makeUser = (id: number) => new Api.User({ id: bigInt(id), accessHash: bigInt(42), firstName: "U" });
const makeChannel = (id: number) =>
  new Api.Channel({
    id: bigInt(id),
    title: "C",
    photo: new Api.ChatPhotoEmpty(),
    date: 0,
    accessHash: bigInt(1),
    megagroup: true,
  });
const makeChat = (id: number) =>
  new Api.Chat({
    id: bigInt(id),
    title: "G",
    photo: new Api.ChatPhotoEmpty(),
    participantsCount: 1,
    date: 0,
    version: 1,
  });

/** A throw-on-call stub so a test asserts a path is NOT taken. */
const mustNotBeCalled =
  (label: string): AnyFn =>
  () => {
    throw new Error(`unexpected call: ${label}`);
  };

const DIRECT_RESOLVE_FAILS: AnyFn = () => {
  throw new Error("Could not find the input entity");
};

describe("resolveNumericPeer", () => {
  it("returns a cached entity without hitting the network", async () => {
    const entity = makeUser(555);
    const s = makeService({
      getEntity: mustNotBeCalled("getEntity"),
      getDialogs: mustNotBeCalled("getDialogs"),
    });
    s.entityCache.set("555", entity);

    const out = await s.resolveNumericPeer("555");
    assert.strictEqual(out, entity);
  });

  it("resolves directly via teleproto's lookup when it already knows the peer", async () => {
    const entity = makeUser(777);
    const s = makeService({
      getEntity: async (id: unknown) => {
        assert.strictEqual(id, "777");
        return entity;
      },
      getDialogs: mustNotBeCalled("getDialogs"),
    });

    // One lookup, as teleproto's getInputEntity: the input peer of that very user.
    const out = await s.resolveNumericPeer("777");
    assert.ok(out instanceof Api.InputPeerUser && out.userId.toString() === "777");
  });

  it("recovers a USER id via dialog scan when direct resolve fails", async () => {
    const userEntity = makeUser(1282175136);
    const s = makeService({
      getEntity: DIRECT_RESOLVE_FAILS,
      getDialogs: async () => [{ entity: makeChannel(999) }, { entity: userEntity }],
    });

    const out = await s.resolveNumericPeer("1282175136");
    assert.strictEqual(out, userEntity, "must return the dialog entity, not the raw id");
    assert.strictEqual(s.entityCache.get("1282175136"), userEntity);
  });

  it("recovers a CHANNEL id given BARE (the real prod failure shape)", async () => {
    // SigNoz showed send-message failing with a bare channelId "1004294063929"
    // (no -100 prefix) — GramJS treats a bare positive as PeerUser and fails.
    const channelEntity = makeChannel(1004294063929);
    const s = makeService({
      getEntity: DIRECT_RESOLVE_FAILS,
      getDialogs: async () => [{ entity: channelEntity }],
    });

    const out = await s.resolveNumericPeer("1004294063929");
    assert.strictEqual(out, channelEntity);
  });

  it("recovers a CHANNEL id given in -100… marked form", async () => {
    const channelEntity = makeChannel(1004294063929);
    const s = makeService({
      getEntity: DIRECT_RESOLVE_FAILS,
      getDialogs: async () => [{ entity: channelEntity }],
    });

    // Caller passes the marked form; dialog entity carries the bare id.
    const out = await s.resolveNumericPeer("-1001004294063929");
    assert.strictEqual(out, channelEntity);
  });

  it("recovers a basic GROUP id given in -<id> marked form", async () => {
    const chatEntity = makeChat(123);
    const s = makeService({
      getEntity: DIRECT_RESOLVE_FAILS,
      getDialogs: async () => [{ entity: chatEntity }],
    });

    const out = await s.resolveNumericPeer("-123");
    assert.strictEqual(out, chatEntity);
  });

  it("does NOT cross-match a group id -123 against a user with bare id 123", async () => {
    // The sign/-100 prefix disambiguates Telegram's overlapping id spaces.
    // A naive bare compare would wrongly return this user; the marked compare must not.
    const s = makeService({
      getEntity: DIRECT_RESOLVE_FAILS,
      getDialogs: async () => [{ entity: makeUser(123) }],
    });

    await assert.rejects(s.resolveNumericPeer("-123"), /Cannot find chat "-123"/, "never the user 123");
  });

  it("refuses an ID neither dialogs nor teleproto know, instead of handing it on raw", async () => {
    const s = makeService({
      getEntity: DIRECT_RESOLVE_FAILS,
      getDialogs: async () => [{ entity: makeUser(111) }],
    });

    await assert.rejects(s.resolveNumericPeer("222"), /Cannot find chat "222"/);
  });

  it("reports a failed dialog fetch as itself (network, rate limit), not as 'not found'", async () => {
    // A folder edit falls back to raw IDs on "not found" only; a network error must stop it.
    const s = makeService({
      getEntity: DIRECT_RESOLVE_FAILS,
      getDialogs: async () => {
        throw new Error("network down");
      },
    });
    await assert.rejects(s.resolveNumericPeer("333"), /network down/);
    const flood = makeService({
      getEntity: DIRECT_RESOLVE_FAILS,
      getDialogs: async () => {
        throw new Error("A wait of 30 seconds is required (FLOOD_WAIT_30)");
      },
    });
    await assert.rejects(flood.resolveNumericPeer("333"), /A wait of 30 seconds/);
  });
});

describe("resolveChat numeric IDs", () => {
  // list-topics/get-chat-info go through resolveChat, which used to match
  // dialogs only by title — a bare channel id failed with "Cannot find chat"
  // whenever GramJS's in-memory cache was cold (after a reconnect).
  it("recovers a bare CHANNEL id via dialog scan when direct resolve fails", async () => {
    const channelEntity = makeChannel(3011436425);
    const s = makeService({
      getEntity: DIRECT_RESOLVE_FAILS,
      getDialogs: async () => [{ entity: makeUser(1) }, { entity: channelEntity }],
    });

    const out = await s.resolveChat("3011436425");
    assert.strictEqual(out, channelEntity);
    // Not cached under the bare number: a user with it may become known later (review r2).
    assert.strictEqual(s.entityCache.get("3011436425"), undefined);
  });

  it("recovers a -100… marked CHANNEL id via dialog scan", async () => {
    const channelEntity = makeChannel(3011436425);
    const s = makeService({
      getEntity: DIRECT_RESOLVE_FAILS,
      getDialogs: async () => [{ entity: channelEntity }],
    });

    const out = await s.resolveChat("-1003011436425");
    assert.strictEqual(out, channelEntity);
  });

  it("does NOT cross-match a group id -123 against a user with bare id 123", async () => {
    const s = makeService({
      getEntity: DIRECT_RESOLVE_FAILS,
      getDialogs: async () => [{ entity: makeUser(123) }],
    });

    await assert.rejects(s.resolveChat("-123"), /Cannot find chat "-123"/);
  });

  it("still matches dialogs by title for non-numeric input", async () => {
    const chatEntity = makeChat(77);
    const s = makeService({
      getEntity: DIRECT_RESOLVE_FAILS,
      getDialogs: async () => [{ entity: chatEntity, title: "Team Chat" }],
    });

    const out = await s.resolveChat("team chat");
    assert.strictEqual(out, chatEntity);
  });

  it("never matches a number against chat titles (an ID is not a name)", async () => {
    // Review r3: "555" reached a group titled "Team 555" while user 555 was known.
    const s = makeService({
      getEntity: DIRECT_RESOLVE_FAILS,
      getDialogs: async () => [{ entity: makeChat(77), title: "2024" }],
    });
    await assert.rejects(s.resolveChat("2024"), /Cannot find chat "2024"/);
  });

  it("fetches dialogs only once per lookup", async () => {
    let calls = 0;
    const s = makeService({
      getEntity: DIRECT_RESOLVE_FAILS,
      getDialogs: async () => {
        calls++;
        return [{ entity: makeUser(1) }];
      },
    });

    await assert.rejects(s.resolveChat("999"), /Cannot find chat "999"/);
    assert.strictEqual(calls, 1);
  });
});

describe("bare IDs: a user first, else a channel or group (owner decision 21.12.2026)", () => {
  it("prefers the user when a user and a channel share the bare number", async () => {
    const user = makeUser(1234567890);
    for (const order of [
      [{ entity: makeChannel(1234567890) }, { entity: user }],
      [{ entity: user }, { entity: makeChannel(1234567890) }],
    ]) {
      const s = makeService({ getEntity: DIRECT_RESOLVE_FAILS, getDialogs: async () => order });
      assert.strictEqual(await s.resolveNumericPeer("1234567890"), user);
    }
  });

  it("still accepts an old bare channel ID when no user has that number", async () => {
    const ch = makeChannel(1550323827);
    const s = makeService({ getEntity: DIRECT_RESOLVE_FAILS, getDialogs: async () => [{ entity: ch }] });
    assert.strictEqual(await s.resolveNumericPeer("1550323827"), ch);
    assert.strictEqual(await s.resolveChat("1550323827"), ch);
  });

  it("resolves a marked channel only to that channel, never to a user with the number", async () => {
    const ch = makeChannel(1234567890);
    const s = makeService({
      getEntity: DIRECT_RESOLVE_FAILS,
      getDialogs: async () => [{ entity: makeUser(1234567890) }, { entity: ch }],
    });
    assert.strictEqual(await s.resolveNumericPeer("-1001234567890"), ch);
  });
});

describe("answers teleproto gives for a numeric ID", () => {
  it("ignores an entity returned by display name, not by ID", async () => {
    // teleproto's session falls back to names: a user named "-1001234567890" must not stand in.
    const impostor = new Api.User({ id: bigInt(42), accessHash: bigInt(1), firstName: "-1001234567890" });
    const s = makeService({ getEntity: async () => impostor, getDialogs: async () => [{ entity: makeUser(1) }] });
    await assert.rejects(s.resolveNumericPeer("-1001234567890"), /Cannot find chat "-1001234567890"/);
    await assert.rejects(s.resolveChat("-1001234567890"), /Cannot find chat "-1001234567890"/);
    assert.strictEqual(s.entityCache.get("-1001234567890"), undefined);
  });

  it("accepts answers that are the requested ID", async () => {
    const ch = makeChannel(1234567890);
    const group = makeChat(123);
    const user = makeUser(777);
    const s = makeService({
      getEntity: async (id: unknown) => (id === "-1001234567890" ? ch : id === "-123" ? group : user),
      getDialogs: mustNotBeCalled("getDialogs"),
    });
    const ids = await Promise.all(["-1001234567890", "-123", "777"].map((id) => s.resolveNumericPeer(id)));
    assert.deepStrictEqual(
      ids.map((p) => markedPeerId(p as Api.TypeInputPeer)),
      ["-1001234567890", "-123", "777"],
    );
    assert.ok(ids[0] instanceof Api.InputPeerChannel && ids[1] instanceof Api.InputPeerChat);
  });
});

describe("numeric IDs below the first page of dialogs", () => {
  // Prod, Dec 2026: ~100-160 "Could not find the input entity" errors a day for 25-38 users.
  // After an idle disconnect the client knows no peers, and the lookup read only the first 100
  // dialogs, so e.g. a non-contact user at dialog ~165 could not be reached by ID at all.
  const fullPage = () => Array.from({ length: 100 }, (_, i) => ({ entity: makeUser(10_000 + i) }));
  const iterOver = (entities: unknown[], onRead?: () => void) => () =>
    (async function* () {
      onRead?.();
      for (const entity of entities) yield { entity };
    })();

  it("finds a user deeper in the dialog list", async () => {
    const deep = makeUser(1064965432);
    const s = makeService({
      getEntity: DIRECT_RESOLVE_FAILS,
      getDialogs: async () => fullPage(),
      iterDialogs: iterOver([...fullPage().map((d) => d.entity), deep]),
    });
    assert.strictEqual(await s.resolveNumericPeer("1064965432"), deep);
    assert.strictEqual(s.entityCache.get("1064965432"), deep);
  });

  it("finds a -100 channel deeper in the list through resolveChat", async () => {
    const deep = makeChannel(1550323827);
    const s = makeService({
      getEntity: DIRECT_RESOLVE_FAILS,
      getDialogs: async () => fullPage(),
      iterDialogs: iterOver([deep]),
    });
    assert.strictEqual(await s.resolveChat("-1001550323827"), deep);
  });

  it("does not read deeper when the first page was not full", async () => {
    const s = makeService({
      getEntity: DIRECT_RESOLVE_FAILS,
      getDialogs: async () => [{ entity: makeUser(1) }],
      iterDialogs: mustNotBeCalled("iterDialogs"),
    });
    await assert.rejects(s.resolveNumericPeer("222"), /Cannot find chat "222"/);
  });

  it("reads the deeper list once for repeated and different IDs", async () => {
    let reads = 0;
    let pages = 0;
    const a = makeUser(333);
    const s = makeService({
      getEntity: DIRECT_RESOLVE_FAILS,
      getDialogs: async () => {
        pages++;
        return fullPage();
      },
      iterDialogs: iterOver([a], () => reads++),
    });
    assert.strictEqual(await s.resolveNumericPeer("333"), a);
    await assert.rejects(s.resolveNumericPeer("222"), /Cannot find chat "222"/);
    await assert.rejects(s.resolveNumericPeer("444"), /Cannot find chat "444"/);
    await assert.rejects(s.resolveChat("222"), /Cannot find chat "222"/);
    assert.strictEqual(reads, 1);
    // The first page is still read per miss (as before this change): a chat joined after the
    // deeper list was read sits there.
    assert.strictEqual(pages, 4);
  });

  it("rereads the deeper list once it is older than five minutes", async () => {
    let reads = 0;
    const s = makeService({
      getEntity: DIRECT_RESOLVE_FAILS,
      getDialogs: async () => fullPage(),
      iterDialogs: iterOver([], () => reads++),
    });
    await assert.rejects(s.resolveNumericPeer("222"));
    assert.ok(s.dialogIndex);
    s.dialogIndex.builtAt = Date.now() - 6 * 60_000;
    await assert.rejects(s.resolveNumericPeer("222"));
    assert.strictEqual(reads, 2);
  });

  it("shares one read between parallel lookups", async () => {
    let reads = 0;
    const deep = makeUser(333);
    const s = makeService({
      getEntity: DIRECT_RESOLVE_FAILS,
      getDialogs: async () => fullPage(),
      iterDialogs: iterOver([deep], () => reads++),
    });
    const [a, b] = await Promise.all([s.resolveNumericPeer("333"), s.resolveNumericPeer("333")]);
    assert.strictEqual(a, deep);
    assert.strictEqual(b, deep);
    assert.strictEqual(reads, 1);
  });

  it("does not keep a failed read: the next lookup reads again", async () => {
    let reads = 0;
    const s = makeService({
      getEntity: DIRECT_RESOLVE_FAILS,
      getDialogs: async () => fullPage(),
      iterDialogs: () => ({
        [Symbol.asyncIterator]: () => ({
          next: async () => {
            reads++;
            throw new Error("FLOOD_WAIT_30");
          },
        }),
      }),
    });
    // Not "Cannot find chat": the chat may sit in the part not read, and a folder edit must stop.
    await assert.rejects(s.resolveNumericPeer("222"), /FLOOD_WAIT_30/);
    await assert.rejects(s.resolveNumericPeer("222"), /FLOOD_WAIT_30/);
    assert.strictEqual(reads, 2);
  });

  it("does not wait past the budget for a slow read, and reuses it once done", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => {
      release = r;
    });
    let reads = 0;
    const deep = makeUser(333);
    const s = makeService({
      getEntity: DIRECT_RESOLVE_FAILS,
      getDialogs: async () => fullPage(),
      iterDialogs: () =>
        (async function* () {
          reads++;
          await gate;
          yield { entity: deep };
        })(),
    });
    s.dialogScanBudgetMs = 20;
    await assert.rejects(s.resolveNumericPeer("333"), /could not be read in full yet/);
    release();
    await new Promise((r) => setTimeout(r, 5));
    assert.strictEqual(await s.resolveNumericPeer("333"), deep);
    assert.strictEqual(reads, 1);
  });

  it("replaces a read that has been running too long", async () => {
    let reads = 0;
    const never = new Promise<void>(() => {});
    const s = makeService({
      getEntity: DIRECT_RESOLVE_FAILS,
      getDialogs: async () => fullPage(),
      iterDialogs: () =>
        (async function* () {
          reads++;
          if (reads === 1) await never;
          yield { entity: makeUser(333) };
        })(),
    });
    s.dialogScanBudgetMs = 20;
    await assert.rejects(s.resolveNumericPeer("333"), /could not be read in full yet/);
    assert.ok(s.dialogRead);
    s.dialogRead.startedAt = Date.now() - 3 * 60_000;
    assert.strictEqual(((await s.resolveNumericPeer("333")) as Api.User).id.toString(), "333");
    assert.strictEqual(reads, 2);
  });

  it("stops when the client was replaced during the read (reconnect or another account)", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const s = makeService({
      getEntity: DIRECT_RESOLVE_FAILS,
      getDialogs: async () => fullPage(),
      iterDialogs: () =>
        (async function* () {
          await gate;
          yield { entity: makeUser(333) };
        })(),
    });
    const pending = s.resolveNumericPeer("333");
    await new Promise((r) => setTimeout(r, 5));
    s.client = {
      getEntity: DIRECT_RESOLVE_FAILS,
      getDialogs: async () => [],
      iterDialogs: mustNotBeCalled("iterDialogs"),
    };
    release();
    await assert.rejects(pending, /connection changed/);
    assert.strictEqual(s.entityCache.get("333"), undefined);
  });

  it("finds a chat joined after the deeper list was read, on the first page", async () => {
    const joined = makeChannel(777);
    let page = fullPage();
    const s = makeService({
      getEntity: DIRECT_RESOLVE_FAILS,
      getDialogs: async () => page,
      iterDialogs: iterOver([makeUser(333)]),
    });
    await s.resolveNumericPeer("333");
    page = [{ entity: joined }, ...fullPage()];
    assert.strictEqual(await s.resolveNumericPeer("-100777"), joined);
  });

  it("prefers a user deeper in the list over a channel with the same bare number on page one", async () => {
    const user = makeUser(555);
    const s = makeService({
      getEntity: async () => makeChannel(555),
      getDialogs: async () => [{ entity: makeChannel(555) }, ...fullPage()],
      iterDialogs: iterOver([makeChannel(555), user]),
    });
    assert.strictEqual(await s.resolveNumericPeer("555"), user);
  });

  it("reads at most 1000 dialogs", async () => {
    let limit: unknown;
    const s = makeService({
      getEntity: DIRECT_RESOLVE_FAILS,
      getDialogs: async () => fullPage(),
      iterDialogs: (params: { limit?: number }) => {
        limit = params?.limit;
        return iterOver([makeUser(333)])();
      },
    });
    await s.resolveNumericPeer("333");
    assert.strictEqual(limit, 1000);
  });

  it("does not cache a channel for a bare number in resolveNumericPeer", async () => {
    const user = makeUser(555);
    let known = false;
    const s = makeService({
      getEntity: async () => {
        if (!known) throw new Error("Could not find the input entity");
        return user;
      },
      getDialogs: async () => [{ entity: makeChannel(555) }],
    });
    assert.ok((await s.resolveNumericPeer("555")) instanceof Api.Channel);
    known = true;
    const now = await s.resolveNumericPeer("555");
    assert.ok(now instanceof Api.InputPeerUser && now.userId.toString() === "555");
  });

  it("reports a rate limit from teleproto's own lookup instead of 'Cannot find chat'", async () => {
    const s = makeService({
      getEntity: async () => {
        throw new Error("A wait of 120 seconds is required (FLOOD_WAIT_120)");
      },
      getDialogs: async () => [],
    });
    await assert.rejects(s.resolveNumericPeer("555"), /A wait of 120 seconds/);
  });

  it("does not pass a truncated list off as complete when a read is replaced", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => {
      release = r;
    });
    let reads = 0;
    const s = makeService({
      getEntity: DIRECT_RESOLVE_FAILS,
      getDialogs: async () => fullPage(),
      iterDialogs: () =>
        (async function* () {
          reads++;
          if (reads === 1) {
            yield { entity: makeUser(1) };
            await gate;
            yield { entity: makeUser(2) };
          } else {
            await new Promise<void>(() => {});
          }
        })(),
    });
    s.dialogScanBudgetMs = 10_000;
    const first = s.resolveNumericPeer("555");
    await new Promise((r) => setTimeout(r, 5));
    assert.ok(s.dialogRead);
    s.dialogRead.startedAt = Date.now() - 3 * 60_000;
    s.dialogScanBudgetMs = 20;
    void s.resolveNumericPeer("666").catch(() => {});
    await new Promise((r) => setTimeout(r, 5));
    release();
    await assert.rejects(first, /could not be read in full yet/);
  });

  // teleproto's session: exact lookups by peer, like MemorySession.getInputEntity.
  const sessionWith = (...peers: Api.TypeInputPeer[]) => ({
    getInputEntity: (peer: unknown) => {
      const key = markedPeerId(peer as Api.TypePeer);
      const found = peers.find((p) => markedPeerId(p) === key);
      if (!found) throw new Error(`Could not find input entity with key ${key}`);
      return found;
    },
  });
  const inputUser = (id: number) => new Api.InputPeerUser({ userId: bigInt(id), accessHash: bigInt(1) });
  const inputChannel = (id: number) => new Api.InputPeerChannel({ channelId: bigInt(id), accessHash: bigInt(1) });

  it("uses teleproto's cached input peer for a chat getEntity could not fetch, only for that ID", async () => {
    const s = makeService({
      getEntity: DIRECT_RESOLVE_FAILS,
      getDialogs: async () => [{ entity: makeUser(1) }],
      session: sessionWith(inputChannel(555)),
    });
    assert.ok((await s.resolveNumericPeer("-100555")) instanceof Api.InputPeerChannel);
    assert.ok((await s.resolveNumericPeer("555")) instanceof Api.InputPeerChannel, "old bare channel ID, no user 555");
    await assert.rejects(s.resolveNumericPeer("-555"), /Cannot find chat "-555"/);
  });

  it("ignores a session answer by display name", async () => {
    const s = makeService({
      getEntity: DIRECT_RESOLVE_FAILS,
      getDialogs: async () => [{ entity: makeUser(1) }],
      session: { getInputEntity: () => inputUser(42) },
    });
    await assert.rejects(s.resolveNumericPeer("-1001234567890"), /Cannot find chat/);
    await assert.rejects(s.resolveNumericPeer("555"), /Cannot find chat/);
  });

  it("prefers a user in teleproto's session over a dialog channel, without a request", async () => {
    // Review r5: users.GetUsers rate-limited, the fast cache holds only channel 555.
    let getUsers = 0;
    const s = makeService({
      getEntity: async () => {
        getUsers++;
        throw new Error("A wait of 120 seconds is required (FLOOD_WAIT_120)");
      },
      getDialogs: async () => [{ entity: makeChannel(555) }],
      _entityCache: {
        users: new Map(),
        chats: new Map([["-100555", {}]]),
        get: () => inputChannel(555),
      },
      session: sessionWith(inputUser(555)),
    });
    assert.ok((await s.resolveNumericPeer("555")) instanceof Api.InputPeerUser);
    assert.strictEqual(getUsers, 0, "the cached user needs no request, as a direct getInputEntity on main");
  });

  it("takes a user from teleproto's fast cache only under the user's own key", async () => {
    const s = makeService({
      getEntity: DIRECT_RESOLVE_FAILS,
      getDialogs: async () => [{ entity: makeChannel(555) }],
      _entityCache: {
        users: new Map([["555", {}]]),
        chats: new Map([["-100555", {}]]),
        get: (k: string) => (k === "555" ? inputUser(555) : inputChannel(555)),
      },
    });
    assert.ok((await s.resolveNumericPeer("555")) instanceof Api.InputPeerUser);
  });

  it("does not settle for a channel when the dialog read failed before reaching a user", async () => {
    // Review r5: the read cached channel 555, then hit a flood wait; main failed without a write.
    const s = makeService({
      getEntity: DIRECT_RESOLVE_FAILS,
      getDialogs: async () => fullPage(),
      iterDialogs: () =>
        (async function* () {
          yield { entity: makeChannel(555) };
          throw new Error("A wait of 120 seconds is required (FLOOD_WAIT_120)");
        })(),
      session: sessionWith(inputChannel(555)),
    });
    await assert.rejects(s.resolveNumericPeer("555"), /A wait of 120 seconds/);
    // A marked ID is exact: the channel is fine (here straight from teleproto's session).
    const ch = await s.resolveNumericPeer("-100555");
    assert.ok(ch instanceof Api.InputPeerChannel && ch.channelId.toString() === "555");
  });

  it("does not settle for teleproto's provisional channel after a failed dialog fetch", async () => {
    const s = makeService({
      getEntity: async () => makeChannel(555),
      getDialogs: async () => {
        throw new Error("A wait of 30 seconds is required (FLOOD_WAIT_30)");
      },
    });
    await assert.rejects(s.resolveNumericPeer("555"), /A wait of 30 seconds/);
  });

  it("stops when the client changes during the session lookup", async () => {
    let s: ReturnType<typeof makeService>;
    s = makeService({
      getEntity: DIRECT_RESOLVE_FAILS,
      getDialogs: async () => [{ entity: makeChannel(555) }],
      session: {
        getInputEntity: () => {
          s.client = { getEntity: DIRECT_RESOLVE_FAILS, getDialogs: async () => [] };
          return inputUser(555);
        },
      },
    });
    await assert.rejects(s.resolveNumericPeer("555"), /connection changed/);
  });

  it("never takes a basic group from teleproto's session (it converts any PeerChat without a row)", async () => {
    // Review r6: bare 555 became InputPeerChat(555) on an empty session.
    const s = makeService({
      getEntity: DIRECT_RESOLVE_FAILS,
      getDialogs: async () => [],
      session: {
        getInputEntity: (peer: unknown) =>
          peer instanceof Api.PeerChat
            ? new Api.InputPeerChat({ chatId: peer.chatId })
            : (() => {
                throw new Error("Could not find input entity");
              })(),
      },
    });
    await assert.rejects(s.resolveNumericPeer("555"), /Cannot find chat "555"/);
    await assert.rejects(s.resolveNumericPeer("-555"), /Cannot find chat "-555"/);
  });

  it("does not take a channel with another number for a long bare ID's group form", async () => {
    // Review r6: "-1004294063929" is also how channel 4294063929 is marked.
    const s = makeService({
      getEntity: DIRECT_RESOLVE_FAILS,
      getDialogs: async () => [],
      _entityCache: {
        users: new Map(),
        chats: new Map([["-1004294063929", {}]]),
        get: () => inputChannel(4294063929),
      },
    });
    await assert.rejects(s.resolveNumericPeer("1004294063929"), /Cannot find chat "1004294063929"/);
  });

  it("accepts the account itself (InputPeerSelf) under its own number in the fast cache", async () => {
    const s = makeService({
      getEntity: DIRECT_RESOLVE_FAILS,
      getDialogs: async () => [{ entity: makeChannel(555) }],
      _entityCache: { users: new Map([["555", {}]]), chats: new Map(), get: () => new Api.InputPeerSelf() },
    });
    assert.ok((await s.resolveNumericPeer("555")) instanceof Api.InputPeerSelf);
  });

  it("treats a failed chat-list read worded like 'no such peer' as operational", async () => {
    // Review r6: OFFSET_PEER_ID_INVALID contains PEER_ID_INVALID.
    const s = makeService({
      getEntity: DIRECT_RESOLVE_FAILS,
      getDialogs: async () => fullPage(),
      iterDialogs: () =>
        (async function* () {
          yield { entity: makeChannel(555) };
          throw new Error("400: OFFSET_PEER_ID_INVALID (caused by messages.GetDialogs)");
        })(),
    });
    // Reported as itself, never as "Cannot find chat" (which would let a folder edit go on).
    await assert.rejects(s.resolveNumericPeer("555"), (e: Error) => {
      assert.match(e.message, /OFFSET_PEER_ID_INVALID|could not be read in full yet/);
      assert.doesNotMatch(e.message, /Cannot find chat/);
      return true;
    });
  });

  it("returns a flood wait from teleproto's lookup at once, without more requests", async () => {
    let dialogs = 0;
    const s = makeService({
      getEntity: async () => {
        throw new Error("A wait of 120 seconds is required (FLOOD_WAIT_120)");
      },
      getDialogs: async () => {
        dialogs++;
        return [];
      },
    });
    await assert.rejects(s.resolveNumericPeer("777"), /A wait of 120 seconds/);
    assert.strictEqual(dialogs, 0);
  });

  it("does not take a TL decoding error for 'no such chat'", async () => {
    // Review r7: "Could not find a matching Constructor ID" is not an absent peer.
    const s = makeService({
      getEntity: async () => {
        throw new Error("Could not find a matching Constructor ID for the TLObject that was supposed to be read");
      },
      getDialogs: async () => [{ entity: makeChannel(555) }],
    });
    await assert.rejects(s.resolveNumericPeer("555"), /matching Constructor ID/);
  });

  it("rechecks teleproto's cache for a marked ID after the dialog reads", async () => {
    // Review r7: the dialog response put channel 555 into teleproto's cache (only in chats).
    const cache = { users: new Map(), chats: new Map<string, unknown>(), get: () => inputChannel(555) };
    const s = makeService({
      getEntity: async () => {
        throw new Error("400: CHANNEL_INVALID (caused by channels.GetChannels)");
      },
      getDialogs: async () => {
        cache.chats.set("-100555", {});
        return [{ entity: makeUser(555) }];
      },
      _entityCache: cache,
    });
    const out = await s.resolveNumericPeer("-100555");
    assert.ok(out instanceof Api.InputPeerChannel && out.channelId.toString() === "555");
  });
});
