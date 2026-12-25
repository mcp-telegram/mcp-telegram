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
  entityCache: Map<string, unknown>;
  foundBy: Map<string, unknown>;
  clearSession(): Promise<void>;
};

describe("username lookups", () => {
  /** Who owns each username at Telegram right now. */
  let owners: Map<string, Api.Channel>;
  let ownChats: Api.Channel[];
  let lookups: string[];
  let historyOf: string[];
  let getUsers: unknown[] | undefined;
  let sentTo: string[];
  let lookupOptions: unknown[];
  let floodSeconds: number;
  let historyError: Error | undefined;
  /** What else Telegram sends right behind its answer about a username. */
  let behindLookup: (() => unknown) | undefined;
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
    inner().entityCache.clear();
    inner().foundBy.clear();
    inner().client = client;
    inner().connected = true;
  };

  beforeEach(() => {
    mock.timers.enable({ apis: ["Date"], now: 1_800_000_000_000 });
    owners = new Map([["news", channel(1, "news")]]);
    ownChats = [];
    lookups = [];
    historyOf = [];
    getUsers = undefined;
    sentTo = [];
    lookupOptions = [];
    floodSeconds = 0;
    historyError = undefined;
    behindLookup = undefined;
    outcomes = [];
    clients = [];
    const answer = async (request: unknown, options: unknown) => {
      if (request instanceof Api.contacts.ResolveUsername) {
        lookupOptions.push(options);
        lookups.push(request.username);
        if (floodSeconds) throw flood(floodSeconds);
        const owner = owners.get(request.username.toLowerCase());
        if (!owner)
          throw RPCMessageToError(new Api.RpcError({ errorCode: 400, errorMessage: "USERNAME_NOT_OCCUPIED" }), request);
        return resolved(owner);
      }
      if (request instanceof Api.users.GetUsers) return getUsers ?? [...owners.values()];
      if (request instanceof Api.channels.GetParticipant) throw historyError;
      if (request instanceof Api.messages.GetReplies) {
        throw RPCMessageToError(new Api.RpcError({ errorCode: 400, errorMessage: "PEER_ID_INVALID" }), request);
      }
      if (request instanceof Api.channels.GetChannels) {
        if (historyError) throw historyError;
        const ids = request.id.map((c) => (c as Api.InputChannel).channelId.toString());
        const chats = [...owners.values(), ...ownChats].filter((c) => ids.includes(c.id.toString()));
        return new Api.messages.Chats({ chats: chats.slice(0, 1) });
      }
      if (request instanceof Api.messages.GetHistory || request instanceof Api.messages.Search) {
        const { peer } = request;
        const id =
          peer instanceof Api.InputPeerUser ? `user ${peer.userId}` : `${(peer as Api.InputPeerChannel).channelId}`;
        historyOf.push(id);
        if (historyError) throw historyError;
        const known = [...owners.values(), ...ownChats].filter((c) => c.id.toString() === id);
        return new Api.messages.Messages({ messages: [], topics: [], chats: known.slice(0, 1), users: [] });
      }
      if (request instanceof Api.messages.SendMessage) {
        sentTo.push((request.peer as Api.InputPeerChannel).channelId.toString());
        return new Api.UpdateShortSentMessage({ id: 1, pts: 1, ptsCount: 1, date: 0 });
      }
      throw new Error(`unexpected request ${(request as { className?: string }).className}`);
    };
    // teleproto's own invoke tells the session about every chat in an answer.
    mock.method(
      TelegramClient.prototype,
      "invoke",
      async function (this: TelegramClient, request: unknown, _dc: unknown, options: unknown) {
        const result = await answer(request, options);
        await this.session.processEntities(result);
        // The session learns of both before whoever asked gets the first one.
        const next = request instanceof Api.contacts.ResolveUsername && behindLookup?.();
        if (next) await this.session.processEntities(next);
        return result;
      },
    );
    mock.method(TelegramClient.prototype, "iterDialogs", async function* (this: TelegramClient) {
      await this.session.processEntities({ chats: ownChats, users: [] });
      for (const entity of ownChats) yield { entity };
    });
    mock.method(TelegramClient.prototype, "getDialogs", async () =>
      ownChats.map((entity) => ({ entity, title: entity.title })),
    );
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
    await service.sendMessage("@news", "hi");
    assert.equal(lookups.length, 2);
    assert.deepEqual(sentTo, ["2"]);
  });

  describe("sending within one connection", () => {
    for (const ref of ["@news", "news", "https://t.me/news"]) {
      it(`${ref}: asks again an hour after Telegram last showed the username`, async () => {
        await service.sendMessage(ref, "1");
        mock.timers.tick(HOUR - 1);
        await service.sendMessage(ref, "2");
        assert.equal(lookups.length, 1);
        owners.set("news", channel(2, "news"));
        mock.timers.tick(1);
        await service.sendMessage(ref, "3");
        assert.equal(lookups.length, 2);
        assert.deepEqual(sentTo, ["1", "1", "2"]);
      });

      it(`${ref}: goes to the new owner as soon as Telegram shows one`, async () => {
        await service.sendMessage(ref, "1");
        // The former owner is not in the answer, so nothing says that it lost the username.
        ownChats = [channel(2, "news")];
        for await (const _ of (inner().client as TelegramClient).iterDialogs({}));
        owners.set("news", channel(2, "news"));
        await service.sendMessage(ref, "2");
        assert.deepEqual(sentTo, ["1", "2"]);
      });

      it(`${ref}: does not go to a chat that Telegram shows without the username`, async () => {
        await service.sendMessage(ref, "1");
        ownChats = [channel(1, "archive")];
        for await (const _ of (inner().client as TelegramClient).iterDialogs({}));
        owners.delete("news");
        await assert.rejects(service.sendMessage(ref, "2"), /news/);
        assert.deepEqual(sentTo, ["1"]);
      });
    }

    it("a chat seen again counts as fresh", async () => {
      await service.sendMessage("@news", "1");
      mock.timers.tick(HOUR - 1);
      await service.getMessages("@news", 5);
      mock.timers.tick(HOUR - 1);
      await service.sendMessage("@news", "2");
      assert.equal(lookups.length, 1);
    });

    it("an extra username is asked for, an inactive one does not work", async () => {
      const usernames = [
        new Api.Username({ username: "Extra", active: true }),
        new Api.Username({ username: "former", active: false }),
      ];
      ownChats = [channel(4, undefined, { usernames })];
      for await (const _ of (inner().client as TelegramClient).iterDialogs({}));
      // It has moved since, and nothing has said so.
      owners.set("extra", channel(2, undefined, { usernames }));
      await service.sendMessage("@extra", "1");
      assert.equal(lookups.length, 1);
      // Once asked for, it stays good while Telegram shows it there.
      mock.timers.tick(HOUR - 1);
      for (let i = 0; i < 2; i++) await show(channel(2, undefined, { usernames }));
      mock.timers.tick(HOUR - 1);
      await service.sendMessage("@extra", "2");
      assert.equal(lookups.length, 1);
      await assert.rejects(service.sendMessage("@former", "3"), /former/);
      assert.deepEqual(sentTo, ["2", "2"]);
    });

    describe("an answer about a username that the next one contradicts", () => {
      const chats = (...entities: unknown[]) => ({ chats: entities, users: [] });
      const once = (next: () => unknown) => () => {
        behindLookup = undefined;
        owners.set("news", channel(2, "news"));
        return next();
      };
      const contradictions: [string, () => unknown][] = [
        ["the chat has another username", () => chats(channel(1, "archive"))],
        ["another chat has the username", () => chats(channel(2, "news", { min: true }))],
        [
          "the chat is closed",
          () => chats(new Api.ChannelForbidden({ id: bigInt(1), accessHash: bigInt(7), title: "Channel 1" })),
        ],
      ];
      for (const [what, next] of contradictions) {
        for (const ref of ["@news", "news"]) {
          it(`${what}: "${ref}" is not sent to until asked for again`, async () => {
            behindLookup = once(next);
            await assert.rejects(service.sendMessage(ref, "1"), /changing hands/);
            await service.sendMessage(ref, "2");
            assert.deepEqual(sentTo, ["2"]);
            assert.equal(lookups.length, 2);
          });
        }
      }

      it("is not remembered for reading either", async () => {
        behindLookup = once(contradictions[0][1]);
        await assert.rejects(service.getMessages("@news", 5), /changing hands/);
        reconnect();
        await service.getMessages("@news", 5);
        assert.deepEqual(historyOf, ["2"]);
      });

      it("a chat shown again with the username, in part, or never listing it is no contradiction", async () => {
        for (const [name, answer, next] of [
          ["again", channel(1, "again"), channel(1, "again")],
          ["part", channel(1, "part"), channel(1, undefined, { min: true })],
          ["unlisted", channel(1), channel(1)],
          ["other", channel(1, "other"), channel(3, "archive")],
        ] as const) {
          owners.set(name, answer);
          behindLookup = () => chats(next);
          lookups = [];
          await service.sendMessage(`@${name}`, "1");
          assert.deepEqual(lookups, [name]);
        }
        assert.deepEqual(sentTo, ["1", "1", "1", "1"]);
      });
    });

    it("a username that no longer exists is forgotten, not used until its hour is over", async () => {
      await service.sendMessage("@news", "1");
      owners.delete("news");
      await assert.rejects(service.getProfile("@news"), /news/);
      await assert.rejects(service.sendMessage("@news", "2"), /news/);
      assert.deepEqual(sentTo, ["1"]);
    });

    it("a chat found by its title is kept, without lookups each time", async () => {
      ownChats = [channel(4, "something", { title: "Work" })];
      await service.sendMessage("Work", "1");
      mock.timers.tick(2 * HOUR);
      await service.sendMessage("Work", "2");
      assert.deepEqual(lookups, ["work"]);
      assert.deepEqual(sentTo, ["4", "4"]);
    });

    it("a username that lost its chat does not become the title of another one", async () => {
      await service.sendMessage("news", "1");
      ownChats = [channel(1, "archive"), channel(5, "desk", { title: "News Desk" })];
      for await (const _ of (inner().client as TelegramClient).iterDialogs({}));
      owners.delete("news");
      for (let i = 0; i < 2; i++) await assert.rejects(service.sendMessage("news", "2"), /Cannot find chat/);
      assert.deepEqual(sentTo, ["1"]);
    });

    it("reads and sends agree after an update that nobody asked for", async () => {
      await service.getMessages("@news", 5);
      await (inner().client as TelegramClient).session.processEntities({ chats: [channel(2, "news")], users: [] });
      owners.set("news", channel(2, "news"));
      await service.getMessages("@news", 5);
      await service.sendMessage("@news", "1");
      assert.deepEqual(historyOf, ["1", "2"]);
      assert.deepEqual(sentTo, ["2"]);
    });

    it("a chat closed to the account loses its username", async () => {
      await service.sendMessage("@news", "1");
      const closed = new Api.ChannelForbidden({ id: bigInt(1), accessHash: bigInt(7), title: "Channel 1" });
      await (inner().client as TelegramClient).session.processEntities({ chats: [closed], users: [] });
      owners.set("news", channel(2, "news"));
      await service.sendMessage("@news", "2");
      await service.getMessages("@news", 5);
      assert.deepEqual([sentTo, historyOf], [["1", "2"], ["2"]]);
    });

    it("the account's own username works more than once", async () => {
      const self = new Api.User({
        id: bigInt(9),
        accessHash: bigInt(63),
        firstName: "Me",
        username: "myself",
        self: true,
      });
      owners.set("myself", self as unknown as Api.Channel);
      for (const ref of ["myself", "myself", "@myself"]) {
        assert.equal(((await service.resolveChat(ref)) as Api.User).id.toString(), "9");
      }
      assert.equal(lookups.length, 1);
    });

    const show = (entity: unknown) =>
      (inner().client as TelegramClient).session.processEntities({ chats: [entity], users: [] });

    it("a name read as a username is not sent to as a title", async () => {
      await service.getMessages("news", 5);
      reconnect();
      await service.getMessages("news", 5); // remembered, not looked up
      ownChats = [channel(1, "archive"), channel(5, "desk", { title: "News Desk" })];
      for await (const _ of (inner().client as TelegramClient).iterDialogs({}));
      owners.delete("news");
      await assert.rejects(service.sendMessage("news", "1"), /Cannot find chat/);
      assert.deepEqual(sentTo, []);
    });

    it("a chat found by its title is the same for reading and sending", async () => {
      ownChats = [channel(4, "something", { title: "Work" })];
      await service.sendMessage("Work", "1");
      await show(channel(2, "work"));
      owners.set("work", channel(2, "work"));
      await (inner().client as TelegramClient).getEntity("@work");
      await service.getMessages("Work", 5);
      await service.sendMessage("Work", "2");
      assert.deepEqual([historyOf, sentTo], [["4"], ["4", "4"]]);
    });

    it("the former owner is dropped even if the new one cannot be written to yet", async () => {
      await service.sendMessage("@news", "1");
      await show(channel(2, "news", { accessHash: undefined }));
      owners.set("news", channel(2, "news"));
      await service.sendMessage("@news", "2");
      assert.deepEqual(sentTo, ["1", "2"]);
    });

    it("a changed username is noticed in an update and in the answer to one's own change", async () => {
      const ann = (username: string) =>
        new Api.User({ id: bigInt(9), accessHash: bigInt(63), firstName: "Ann", username }) as unknown as Api.Channel;
      const usernames = [new Api.Username({ username: "ann_new", active: true })];
      const update = new Api.UpdateUserName({ userId: bigInt(9), firstName: "Ann", lastName: "", usernames });
      const changes = [
        new Api.UpdateShort({ update, date: 0 }),
        new Api.Updates({ updates: [update], users: [], chats: [], date: 0, seq: 0 }),
        new Api.updates.Difference({
          newMessages: [],
          newEncryptedMessages: [],
          otherUpdates: [update],
          chats: [],
          users: [],
          state: new Api.updates.State({ pts: 1, qts: 0, date: 0, seq: 0, unreadCount: 0 }),
        }),
        ann("ann_new"),
      ];
      for (const change of changes) {
        owners.set("ann_lee", ann("ann_lee"));
        reconnect();
        await service.getMessages("@ann_lee", 5);
        await (inner().client as TelegramClient).session.processEntities(change);
        owners.delete("ann_lee");
        await assert.rejects(service.sendMessage("@ann_lee", "1"), /ann_lee/, change.className);
        await assert.rejects(service.getMessages("@ann_lee", 5), /ann_lee/, change.className);
      }
    });

    it("reading does not ask again, however long the connection lasts", async () => {
      for (const ref of ["@news", "news"]) {
        reconnect(ref);
        lookups = [];
        await service.getMessages(ref, 5);
        mock.timers.tick(30 * HOUR);
        await service.getMessages(ref, 5);
        assert.equal(lookups.length, 1, ref);
      }
    });

    it("a chat sent in part takes the username from the former owner, but loses none itself", async () => {
      await service.sendMessage("@news", "1");
      await show(channel(1, undefined, { min: true }));
      await service.sendMessage("@news", "2");
      assert.equal(lookups.length, 1);
      await show(channel(2, "news", { min: true }));
      owners.set("news", channel(2, "news"));
      await service.sendMessage("@news", "3");
      assert.equal(lookups.length, 2);
      assert.deepEqual(sentTo, ["1", "1", "2"]);
    });

    it("a chat found by a username that its answer did not show is not taken for a title", async () => {
      owners.set("news", channel(1, undefined, { min: true }));
      await service.resolveChat("news");
      owners.set("news", channel(2, "news"));
      await service.sendMessage("news", "1");
      await service.getMessages("news", 5);
      assert.deepEqual([sentTo, historyOf], [["2"], ["2"]]);
    });

    it("an answer about the username counts even if the chat in it does not show the username", async () => {
      await show(channel(1, undefined, { usernames: [new Api.Username({ username: "news", active: true })] }));
      owners.set("news", channel(2, undefined, { min: true }));
      await (inner().client as TelegramClient).getEntity("@news");
      owners.set("news", channel(2));
      await service.sendMessage("@news", "1");
      await service.sendMessage("@news", "2");
      assert.deepEqual(sentTo, ["2", "2"]);
      assert.equal(lookups.length, 2);
    });

    it("a username shown on two chats is trusted again once asked for", async () => {
      await service.sendMessage("@news", "1");
      await show(channel(2, "news"));
      owners.set("news", channel(2, "news"));
      await service.sendMessage("@news", "2");
      mock.timers.tick(HOUR - 1);
      await show(channel(2, "news"));
      mock.timers.tick(HOUR - 1);
      await service.sendMessage("@news", "3");
      assert.deepEqual([sentTo, lookups.length], [["1", "2", "2"], 2]);
    });

    it("a username shown on two chats is not guessed during a pause", async () => {
      for (const ref of ["@news", "news", "https://t.me/news"]) {
        reconnect(ref);
        floodSeconds = 0;
        owners.set("news", channel(1, "news"));
        await service.sendMessage(ref, "1");
        owners.set("news", channel(2, "news"));
        await show(channel(2, "news"));
        floodSeconds = 600;
        // Either answer may be the older one, and so may the list of dialogs.
        ownChats = [channel(1, "news")];
        await assert.rejects(service.sendMessage("@anything", "x"), /paused/);
        await assert.rejects(service.sendMessage(ref, "2"), /paused/);
        await assert.rejects(service.getMessages(ref, 5), /paused/);
        ownChats = [];
      }
      assert.deepEqual([sentTo, historyOf], [["1", "1", "1"], []]);
    });

    it("a rename that shows only while the chat is being fetched is not missed", async () => {
      await show(channel(1, "news"));
      ownChats = [channel(1, "archive")];
      owners.set("news", channel(2, "news"));
      await service.sendMessage("https://t.me/news", "1");
      assert.deepEqual(sentTo, ["2"]);
    });

    it("a username missing from its chat is dropped with the chat's other ones", async () => {
      owners.set("news", channel(1, "other"));
      await service.sendMessage("@news", "1");
      await show(channel(1, "archive"));
      owners.set("news", channel(2, "news"));
      await service.sendMessage("@news", "2");
      assert.deepEqual(sentTo, ["1", "2"]);
    });

    it("a chat that cannot be fetched any more is looked up again", async () => {
      owners.set("news", channel(2, "news"));
      historyError = RPCMessageToError(
        new Api.RpcError({ errorCode: 400, errorMessage: "CHANNEL_PRIVATE" }),
        new Api.messages.GetDialogFilters(),
      );
      const deleted = new Api.User({ id: bigInt(9), accessHash: bigInt(63), firstName: "Ann", username: "news" });
      getUsers = [new Api.UserEmpty({ id: bigInt(9) })];
      for (const gone of [channel(1, "news"), deleted]) {
        await show(gone);
        await service.sendMessage("https://t.me/news", "1");
        inner().entityCache.clear();
      }
      assert.deepEqual(sentTo, ["2", "2"]);
      // A failure that says nothing about the chat is not a reason to look elsewhere.
      reconnect();
      historyError = new Error("connection lost");
      await show(channel(1, "news"));
      await assert.rejects(service.sendMessage("https://t.me/news", "2"), /connection lost/);
    });

    it("a private chat without reply threads is not a stale one", async () => {
      const ann = new Api.User({ id: bigInt(9), accessHash: bigInt(63), firstName: "Ann", username: "alice" });
      owners.set("alice", ann as unknown as Api.Channel);
      await service.getMessages("@alice", 5);
      assert.deepEqual(await service.getReplies("@alice", 1, 5), []);
      await service.resolveChat("@alice");
      await service.getMessages("@alice", 5);
      assert.equal(lookups.length, 1);
    });

    it("an error about another argument does not cost the channel its username", async () => {
      await service.getMessages("@news", 5);
      const channelId = new Api.InputChannel({ channelId: bigInt(1), accessHash: bigInt(7) });
      const client = inner().client as TelegramClient;
      const kick = (code: string) => {
        historyError = RPCMessageToError(
          new Api.RpcError({ errorCode: 400, errorMessage: code }),
          new Api.messages.GetDialogFilters(),
        );
        return assert.rejects(
          client.invoke(new Api.channels.GetParticipant({ channel: channelId, participant: "me" })),
        );
      };
      await kick("USER_ID_INVALID");
      historyError = undefined;
      await service.sendMessage("@news", "1");
      assert.equal(lookups.length, 1);
      await kick("CHANNEL_INVALID");
      historyError = undefined;
      await service.sendMessage("@news", "2");
      assert.equal(lookups.length, 2);
    });

    it("keeps a limited number of names, the latest ones", async () => {
      await show(channel(1, "news"));
      await show(channel(2, "early"));
      await show(channel(1, "news")); // seen again, so not the oldest
      for (let id = 10; id < 10 + 4999; id++) await show(channel(id, `chat${id}`));
      const { seenUsernames, client } = service as unknown as {
        seenUsernames: WeakMap<object, { owners: Map<string, unknown>; names: Map<string, unknown> }>;
        client: object;
      };
      const seen = seenUsernames.get(client);
      assert.equal(seen?.owners.size, 5000);
      assert.equal(seen?.names.size, 5000);
      assert.deepEqual([seen?.owners.has("news"), seen?.owners.has("early")], [true, false]);
    });

    it("keeps nothing by chat beyond the names it keeps", async () => {
      const { seenUsernames, client } = service as unknown as {
        seenUsernames: WeakMap<
          object,
          { owners: Map<string, { id: string }>; names: Map<string, Set<string>>; requests: Set<unknown> }
        >;
        client: TelegramClient;
      };
      const seen = seenUsernames.get(client);
      assert.ok(seen);
      const active = (username: string) => [new Api.Username({ username, active: true })];
      for (let id = 1; id <= 50; id++) {
        // Told without a way to write there, and a name that moves from one chat to the next.
        const update = new Api.UpdateUserName({
          userId: bigInt(id),
          firstName: "A",
          lastName: "",
          usernames: active(`person${id}`),
        });
        await client.session.processEntities(new Api.UpdateShort({ update, date: 0 }));
        await show(channel(id, "news", { usernames: active(`extra${id}`) }));
        await show(channel(100 + id, `main${id}`));
      }
      await assert.rejects(service.sendMessage("@nobody", "1"));
      const byChat = [...seen.names].flatMap(([id, names]) => [...names].map((name) => `${name} ${id}`));
      const byName = [...seen.owners].map(([name, { id }]) => `${name} ${id}`);
      assert.deepEqual(byChat.sort(), byName.sort());
      assert.equal(byName.length, 50);
      assert.equal(seen.requests.size, 0);
    });

    it("a deleted user loses all usernames", async () => {
      const ann = new Api.User({ id: bigInt(9), accessHash: bigInt(63), firstName: "Ann", username: "news" });
      await show(ann);
      await (inner().client as TelegramClient).session.processEntities([new Api.UserEmpty({ id: bigInt(9) })]);
      await service.getMessages("@news", 5);
      await service.sendMessage("@news", "1");
      assert.deepEqual([sentTo, historyOf], [["1"], ["1"]]);
    });

    it("a name read from the own list during a pause is not sent to as a title", async () => {
      floodSeconds = 600;
      ownChats = [channel(4, "mine"), channel(5, "desk", { title: "Mine Desk" })];
      await assert.rejects(service.getMessages("@anything", 5), /paused/);
      await service.getMessages("mine", 5);
      floodSeconds = 0;
      mock.timers.tick(HOUR);
      await assert.rejects(service.sendMessage("mine", "1"), /Cannot find chat/);
      assert.deepEqual([historyOf, sentTo], [["4"], []]);
    });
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
    owners.set("news", channel(2, "news"));
    await service.getMessages("@news", 5);
    assert.deepEqual(historyOf, ["1", "2"]);

    reconnect();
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

    // The same when this very connection has seen the name.
    historyError = RPCMessageToError(
      new Api.RpcError({ errorCode: 400, errorMessage: "CHANNEL_PRIVATE" }),
      new Api.messages.GetDialogFilters(),
    );
    await assert.rejects(service.getMessages("@news", 5), /CHANNEL_PRIVATE/);
    historyError = undefined;
    owners.set("news", channel(2, "news"));
    await service.getMessages("@news", 5);
    assert.equal(historyOf.at(-1), "2");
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
