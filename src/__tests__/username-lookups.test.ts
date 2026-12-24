import assert from "node:assert";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import bigInt from "big-integer";
import { TelegramClient } from "teleproto";
import { RPCMessageToError } from "teleproto/errors/index.js";
import { StringSession } from "teleproto/sessions/index.js";
import { Api } from "teleproto/tl/index.js";
import { TelegramService } from "../telegram-client.js";
import type { UsernameLookupOutcome } from "../username-lookups.js";

const HOUR = 60 * 60_000;

const channel = (id: number, username?: string, extra: object = {}) =>
  new Api.Channel({
    id: bigInt(id),
    accessHash: bigInt(id * 7),
    title: `Channel ${id}`,
    username,
    photo: new Api.ChatPhotoEmpty(),
    date: 0,
    ...extra,
  } as ConstructorParameters<typeof Api.Channel>[0]);

const resolved = (c: Api.Channel | Api.User) =>
  c instanceof Api.User
    ? new Api.contacts.ResolvedPeer({ peer: new Api.PeerUser({ userId: c.id }), chats: [], users: [c] })
    : new Api.contacts.ResolvedPeer({ peer: new Api.PeerChannel({ channelId: c.id }), chats: [c], users: [] });

const flood = (seconds: number) =>
  RPCMessageToError(
    new Api.RpcError({ errorCode: 420, errorMessage: `FLOOD_WAIT_${seconds}` }),
    new Api.contacts.ResolveUsername({ username: "x" }),
  );

type Internals = {
  client: TelegramClient | null;
  connected: boolean;
  sessionString: string;
  createClient(s: StringSession): TelegramClient;
  adoptUsernames(): void;
  clearSession(): Promise<void>;
};

describe("username lookups", () => {
  /** Who owns each username at Telegram right now. */
  let owners: Map<string, Api.Channel>;
  let ownChats: Api.Channel[];
  let lookups: string[];
  let historyOf: string[];
  let lookupOptions: unknown[];
  let floodSeconds: number;
  let historyError: Error | undefined;
  let outcomes: UsernameLookupOutcome[];
  let service: TelegramService;
  let clients: TelegramClient[];
  const inner = () => service as unknown as Internals;

  /** What connect() does around the network: a new client with an empty session. */
  const reconnect = (session = "account-a") => {
    inner().sessionString = session;
    const client = inner().createClient(new StringSession(""));
    clients.push(client);
    inner().adoptUsernames();
    inner().client = client;
    inner().connected = true;
  };

  beforeEach(() => {
    mock.timers.enable({ apis: ["Date"], now: 1_800_000_000_000 });
    owners = new Map([["news", channel(1, "news")]]);
    ownChats = [];
    lookups = [];
    historyOf = [];
    lookupOptions = [];
    floodSeconds = 0;
    historyError = undefined;
    outcomes = [];
    clients = [];
    mock.method(TelegramClient.prototype, "invoke", async (request: unknown, _dc: unknown, options: unknown) => {
      if (request instanceof Api.contacts.ResolveUsername) {
        lookupOptions.push(options);
        lookups.push(request.username);
        if (floodSeconds) throw flood(floodSeconds);
        const owner = owners.get(request.username.toLowerCase());
        if (!owner)
          throw RPCMessageToError(new Api.RpcError({ errorCode: 400, errorMessage: "USERNAME_NOT_OCCUPIED" }), request);
        return resolved(owner);
      }
      if (request instanceof Api.users.GetUsers) return [...owners.values()];
      if (request instanceof Api.messages.GetHistory || request instanceof Api.messages.Search) {
        const { peer } = request;
        const id =
          peer instanceof Api.InputPeerUser ? `user ${peer.userId}` : `${(peer as Api.InputPeerChannel).channelId}`;
        historyOf.push(id);
        if (historyError) throw historyError;
        const known = [...owners.values(), ...ownChats].filter((c) => c.id.toString() === id);
        return new Api.messages.Messages({ messages: [], topics: [], chats: known.slice(0, 1), users: [] });
      }
      throw new Error(`unexpected request ${(request as { className?: string }).className}`);
    });
    mock.method(TelegramClient.prototype, "iterDialogs", async function* () {
      for (const entity of ownChats) yield { entity };
    });
    service = new TelegramService(1, "hash", { sessionPath: "/nonexistent/session" });
    service.onUsernameLookup = (outcome) => outcomes.push(outcome);
    reconnect();
  });

  afterEach(async () => {
    for (const client of clients) await client.destroy();
    mock.restoreAll();
    mock.timers.reset();
  });

  it("asks Telegram once a day for a name that is read again after a reconnect", async () => {
    await service.getMessages("@News", 5);
    reconnect();
    await service.getMessages("https://t.me/news", 5);
    await service.searchMessages("news", "x", 5);
    assert.deepEqual(lookups, ["news"]);
    assert.deepEqual(historyOf, ["1", "1", "1"]);
    assert.deepEqual(outcomes, ["telegram", "remembered", "remembered"]);

    mock.timers.tick(24 * HOUR);
    reconnect();
    await service.getMessages("@news", 5);
    assert.equal(lookups.length, 2);
  });

  it("deletes a name when its day is over, also while nothing is asked", async () => {
    const names = () => [
      ...(service as unknown as { usernames: { known: Map<string, unknown> } }).usernames.known.keys(),
    ];
    // Only here: teleproto waits on real timers when a client is closed.
    mock.timers.reset();
    mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1_800_000_000_000 });
    await service.getMessages("@news", 5);
    mock.timers.tick(10 * HOUR);
    owners.set("later", channel(3, "later"));
    await service.getMessages("@later", 5);
    mock.timers.tick(14 * HOUR - 1);
    assert.deepEqual(names(), ["news", "later"]);
    mock.timers.tick(1);
    assert.deepEqual(names(), ["later"]);
    mock.timers.tick(10 * HOUR);
    assert.deepEqual(names(), []);
    mock.timers.reset();
  });

  it("asks Telegram again before sending", async () => {
    await service.getMessages("@news", 5);
    reconnect();
    owners.set("news", channel(2, "news"));
    // The send itself is not answered here; what matters is whom it was going to.
    await assert.rejects(service.sendMessage("@news", "hi"), /unexpected request messages\.SendMessage/);
    assert.equal(lookups.length, 2);
  });

  it("does not carry names over to another account or past a logout", async () => {
    await service.getMessages("@news", 5);
    reconnect("account-b");
    await service.getMessages("@news", 5);
    assert.equal(lookups.length, 2);
    await inner().clearSession();
    reconnect("account-b");
    await service.getMessages("@news", 5);
    assert.equal(lookups.length, 3);
  });

  it("does not keep the late answer of a replaced client", async () => {
    const old = inner().client as TelegramClient;
    reconnect("account-b");
    await old.getEntity("@news");
    await service.getMessages("@news", 5);
    assert.equal(lookups.length, 2);
  });

  it("forgets a name once the chat no longer has it", async () => {
    await service.getMessages("@news", 5);
    owners.set("news", channel(2, "news"));
    ownChats = [channel(1, "archive")];
    reconnect();
    await service.getMessages("@news", 5); // still the old chat, which arrives renamed
    reconnect();
    await service.getMessages("@news", 5);
    assert.deepEqual(historyOf, ["1", "1", "2"]);
  });

  it("keeps a name that a partial entity or an extra username does not contradict", async () => {
    owners.set("news", channel(1, undefined, { usernames: [new Api.Username({ username: "News", active: true })] }));
    await service.getMessages("@news", 5);
    reconnect();
    owners.set("news", channel(1, undefined, { min: true }));
    await service.getMessages("@news", 5);
    reconnect();
    await service.getMessages("@news", 5);
    assert.equal(lookups.length, 1);
  });

  it("forgets a name seen on another chat, or no longer existing", async () => {
    await service.getMessages("@news", 5);
    reconnect();
    owners = new Map([
      ["other", channel(2, "other", { usernames: [new Api.Username({ username: "News", active: true })] })],
    ]);
    await (inner().client as TelegramClient).getEntity("@other"); // no history request follows
    await assert.rejects(service.getMessages("@news", 5), /news/);

    owners.set("news", channel(1, "news"));
    await service.getMessages("@news", 5);
    owners.delete("news");
    reconnect();
    await assert.rejects(service.getProfile("@news"), /news/i);
    await assert.rejects(service.getMessages("@news", 5), /news/);
  });

  it("forgets the name of a person who changed it, as told by a bare list of users", async () => {
    const ann = (username: string) =>
      new Api.User({ id: bigInt(9), accessHash: bigInt(63), firstName: "Ann", username }) as unknown as Api.Channel;
    owners.set("ann_lee", ann("ann_lee"));
    await service.getMessages("@ann_lee", 5);
    reconnect();
    owners = new Map([["ann_new", ann("ann_new")]]);
    await (inner().client as TelegramClient).invoke(new Api.users.GetUsers({ id: [] }));
    await assert.rejects(service.getMessages("@ann_lee", 5), /ann_lee/);
  });

  it("does not remember a partial entity and passes the answer on", async () => {
    owners.set("news", channel(1, "news", { min: true }));
    const client = inner().client as TelegramClient;
    assert.equal(((await client.getEntity("@news")) as unknown as Api.Channel).id.toString(), "1");
    await client.getEntity("@news");
    assert.equal(lookups.length, 2);
  });

  it("does not let teleproto sleep through a long wait", async () => {
    await service.getMessages("@news", 5);
    assert.deepEqual(lookupOptions, [{ floodSleepThreshold: 10 }]);
  });

  it("keeps nothing of the session after a logout", async () => {
    await inner().clearSession();
    assert.ok(!Object.values(service).includes("account-a"));
  });

  it("looks a name up again after its chat became unavailable", async () => {
    await service.getMessages("@news", 5);
    reconnect();
    historyError = RPCMessageToError(
      new Api.RpcError({ errorCode: 400, errorMessage: "CHANNEL_PRIVATE" }),
      new Api.messages.GetDialogFilters(),
    );
    await assert.rejects(service.getMessages("@news", 5), /CHANNEL_PRIVATE/);
    historyError = undefined;
    await service.getMessages("@news", 5);
    assert.equal(lookups.length, 2);
  });

  describe("while Telegram refuses lookups", () => {
    beforeEach(() => {
      floodSeconds = 21_100;
    });

    /** The first refusal, after which the pause is known. */
    const refuse = () => assert.rejects(service.getMessages("@anything", 5), /paused/);

    it("answers at once with the time left, also after a reconnect", async () => {
      await assert.rejects(service.getMessages("@first", 5), /paused @username lookups .* another 5 h 52 min/);
      mock.timers.tick(5 * HOUR);
      reconnect();
      await assert.rejects(service.sendMessage("@second", "hi"), /another 52 min.*telegram-list-chats/);
      assert.deepEqual(lookups, ["first"]);
      assert.deepEqual(outcomes, ["paused", "paused"]);
    });

    it("asks Telegram again when the wait is over", async () => {
      await assert.rejects(service.getMessages("@news", 5));
      floodSeconds = 0;
      mock.timers.tick(21_100_000);
      await service.getMessages("@news", 5);
      assert.equal(lookups.length, 2);
    });

    it("still reads remembered names", async () => {
      floodSeconds = 0;
      await service.getMessages("@news", 5);
      floodSeconds = 21_100;
      await assert.rejects(service.getMessages("@first", 5));
      reconnect();
      await service.getMessages("@news", 5);
      assert.deepEqual(historyOf, ["1", "1"]);
    });

    it("finds the name among the account's own chats", async () => {
      ownChats = [channel(5, "other"), channel(6, "Mine")];
      await refuse();
      await service.getMessages("@mine", 5);
      assert.deepEqual(historyOf, ["6"]);
      assert.deepEqual(outcomes, ["paused", "chats"]);
    });

    it("finds a person in the list", async () => {
      const user = new Api.User({ id: bigInt(9), accessHash: bigInt(63), firstName: "Ann", username: "Ann_Lee" });
      ownChats = [user as unknown as Api.Channel];
      await refuse();
      await service.getMessages("@ann_lee", 5);
      assert.deepEqual(historyOf, ["user 9"]);
    });

    it("does not pause another account", async () => {
      await assert.rejects(service.getMessages("@news", 5));
      floodSeconds = 0;
      reconnect("account-b");
      await service.getMessages("@news", 5);
      assert.deepEqual(historyOf, ["1"]);
    });
  });

  it("reports an unknown name as before and is not broken by a failing listener", async () => {
    service.onUsernameLookup = () => {
      throw new Error("listener");
    };
    await assert.rejects(service.getMessages("@nobody", 5), /No user has "nobody" as username|USERNAME_NOT_OCCUPIED/);
    await service.getMessages("@news", 5);
    assert.deepEqual(historyOf, ["1"]);
  });
});
