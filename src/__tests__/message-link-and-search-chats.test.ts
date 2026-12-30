import assert from "node:assert";
import { describe, it } from "node:test";
import bigInt from "big-integer";
import { Api } from "teleproto/tl/index.js";
import { messageLinkText, TelegramService } from "../telegram-client.js";
import { registerMessageTools } from "../tools/messages.js";

/** An RPC error shaped like teleproto's: the code lives in errorMessage, a wait in seconds. */
function rpcError(code: string, seconds?: number): Error {
  return Object.assign(new Error(`${code} (caused by test)`), {
    errorMessage: code,
    code: seconds === undefined ? 400 : 420,
    ...(seconds !== undefined && { seconds }),
  });
}

function makeService(client: Record<string, unknown>, entity?: unknown): TelegramService {
  const service = new TelegramService(1, "hash");
  const internals = service as unknown as {
    client: unknown;
    connected: boolean;
    resolveChat?: (id: string) => Promise<unknown>;
    ensureConnected: () => Promise<boolean>;
  };
  internals.client = client;
  internals.connected = true;
  internals.ensureConnected = async () => true;
  if (entity !== undefined) internals.resolveChat = async () => entity;
  return service;
}

const channel = (id: number, title = `Channel ${id}`) =>
  new Api.Channel({
    id: bigInt(id),
    title,
    photo: new Api.ChatPhotoEmpty(),
    date: 0,
    accessHash: bigInt(1),
    broadcast: true,
    participantsCount: 5,
  } as ConstructorParameters<typeof Api.Channel>[0]);

const group = new Api.Chat({
  id: bigInt(5),
  title: "Group",
  photo: new Api.ChatPhotoEmpty(),
  participantsCount: 1,
  date: 0,
  version: 1,
});
const user = new Api.User({ id: bigInt(9), accessHash: bigInt(1), firstName: "Ann" });

describe("getMessageLink", () => {
  const failing = (code: string) =>
    makeService(
      {
        invoke: async () => {
          throw rpcError(code);
        },
      },
      channel(777),
    );

  it("answers 'no_links' for a chat of a kind that has none, without asking Telegram", async () => {
    const directMessages = channel(778);
    directMessages.monoforum = true;
    const community = new Api.Community({
      id: bigInt(555),
      accessHash: bigInt(1),
      title: "Community",
      photo: new Api.ChatPhotoEmpty(),
      date: 0,
      creator: true,
    });
    for (const entity of [user, group, directMessages, community]) {
      const service = makeService(
        {
          invoke: async () => {
            throw new Error("unexpected call");
          },
        },
        entity,
      );
      assert.deepStrictEqual(await service.getMessageLink("x", 1), { status: "no_links" });
    }
  });

  it("answers 'no_message' on MESSAGE_ID_INVALID", async () => {
    assert.deepStrictEqual(await failing("MESSAGE_ID_INVALID").getMessageLink("@c", 1), { status: "no_message" });
  });

  it("answers 'no_links' when only Telegram knows that these are direct messages of a channel", async () => {
    assert.deepStrictEqual(await failing("CHANNEL_MONOFORUM_UNSUPPORTED").getMessageLink("-1001", 1), {
      status: "no_links",
    });
  });

  it("still fails on other errors and on a chat it cannot use", async () => {
    await assert.rejects(failing("CHANNEL_PRIVATE").getMessageLink("@c", 1), /CHANNEL_PRIVATE/);
    const gone = { id: bigInt(1), accessHash: bigInt(1), title: "Gone" };
    for (const forbidden of [
      new Api.ChannelForbidden(gone),
      new Api.ChatForbidden(gone),
      new Api.CommunityForbidden(gone),
    ]) {
      await assert.rejects(makeService({}, forbidden).getMessageLink("-1001", 1), /no access to the chat/);
    }
    const empty = new Api.ChatEmpty({ id: bigInt(1) });
    await assert.rejects(makeService({}, empty).getMessageLink("x", 1), /chat is not available/);
  });

  it("the tool prints the link or the reason, and reports real failures as errors", async () => {
    type Result = { isError?: boolean; content: { text: string }[] };
    const call = async (service: TelegramService): Promise<Result> => {
      const handlers = new Map<string, (args: Record<string, unknown>) => Promise<Result>>();
      const server = {
        registerTool: (name: string, _config: unknown, handler: (args: Record<string, unknown>) => Promise<Result>) =>
          handlers.set(name, handler),
      };
      registerMessageTools(server as never, service);
      const handler = handlers.get("telegram-get-message-link");
      assert.ok(handler);
      return handler({ chatId: "@c", messageId: 1, thread: false });
    };
    const link = "https://t.me/c/1";
    const ok = await call(makeService({ invoke: async () => ({ link }) }, channel(777)));
    assert.strictEqual(ok.content[0].text, link);
    const none = await call(failing("MESSAGE_ID_INVALID"));
    assert.ok(!none.isError);
    assert.strictEqual(none.content[0].text, messageLinkText({ status: "no_message" }));
    const priv = await call(makeService({}, user));
    assert.ok(!priv.isError);
    assert.strictEqual(priv.content[0].text, messageLinkText({ status: "no_links" }));
    for (const kind of ["private chats", "basic groups", "communities", "direct messages of a channel"]) {
      assert.ok(priv.content[0].text?.includes(kind), kind);
    }
    assert.strictEqual((await call(failing("CHANNEL_PRIVATE"))).isError, true);
  });
});

describe("searchChats descriptions", () => {
  type Internals = { client: unknown };
  type FullRequest = Api.channels.GetFullChannel | Api.messages.GetFullChat;

  const fullChannel = (about: string) => ({
    fullChat: Object.assign(Object.create(Api.ChannelFull.prototype), { about, participantsCount: 50 }),
  });
  const fullGroup = (about: string) => ({
    fullChat: Object.assign(Object.create(Api.ChatFull.prototype), { about }),
  });
  /** What a request asks about: "channel 1", "group 5". */
  const target = (r: FullRequest) =>
    r instanceof Api.channels.GetFullChannel
      ? `channel ${(r.channel as Api.InputChannel).channelId}`
      : `group ${r.chatId}`;
  const answer = (r: FullRequest) =>
    r instanceof Api.channels.GetFullChannel ? fullChannel(`about ${target(r)}`) : fullGroup(`about ${target(r)}`);

  /** Search finds a user and `chats`; `onFull` answers the description requests. */
  function searching(
    onFull: (r: FullRequest, n: number) => unknown,
    chats: unknown[] = [channel(1), channel(2), group],
  ) {
    const asked: string[] = [];
    const hashes: string[] = [];
    // Recorded, not only thrown: the enrichment swallows errors of a single chat.
    const lookups: string[] = [];
    const client = {
      invoke: async (request: unknown, _dcId?: number, options?: unknown) => {
        if (request instanceof Api.contacts.Search) return { users: [user], chats };
        if (!(request instanceof Api.channels.GetFullChannel || request instanceof Api.messages.GetFullChat)) {
          throw new Error(`unexpected request ${(request as { className?: string }).className}`);
        }
        assert.deepStrictEqual(options, { floodSleepThreshold: 0 }, "must not sleep on a flood wait");
        if (request instanceof Api.channels.GetFullChannel) {
          assert.ok(request.channel instanceof Api.InputChannel, "teleproto must have nothing left to look up");
          hashes.push(String(request.channel.accessHash));
        }
        asked.push(target(request));
        return onFull(request, asked.length);
      },
      getEntity: async () => {
        lookups.push("getEntity");
        throw new Error("the found chat must be used as is");
      },
      getInputEntity: async () => {
        lookups.push("getInputEntity");
        throw new Error("no lookups for a description");
      },
    };
    const service = makeService(client);
    return { service, asked, hashes, lookups, client, internals: service as unknown as Internals };
  }
  const pause = (seconds: number) => {
    throw rpcError("FLOOD", seconds);
  };

  it("adds descriptions with one request per channel or group", async () => {
    const { service, asked, lookups } = searching(answer);
    const chats = await service.searchChats("q");
    assert.deepStrictEqual(
      chats.map((c) => [c.id, c.description, c.membersCount]),
      [
        ["9", undefined, undefined],
        ["-1001", "about channel 1", 50],
        ["-1002", "about channel 2", 50],
        ["-5", "about group 5", 1],
      ],
    );
    assert.deepStrictEqual(asked, ["channel 1", "channel 2", "group 5"]);
    assert.deepStrictEqual(lookups, []);
  });

  it("a flood wait ends the enrichment and pauses it, the search still answers", async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
    let flooded = true;
    const { service, asked } = searching((r) => (flooded ? pause(30) : answer(r)));
    const first = await service.searchChats("q");
    assert.strictEqual(first.length, 4);
    assert.ok(first.every((c) => c.description === undefined));
    assert.strictEqual(first[1].membersCount, 5, "the count from the search itself stays");
    assert.strictEqual(asked.length, 1, "no more requests after the flood wait");

    flooded = false;
    t.mock.timers.tick(29_000);
    await service.searchChats("q");
    assert.strictEqual(asked.length, 1, "still paused");

    t.mock.timers.tick(1_000);
    assert.strictEqual((await service.searchChats("q"))[1].description, "about channel 1");
  });

  it("the pause belongs to the client: a new one is not paused", async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
    const first = searching(() => pause(30));
    await first.service.searchChats("q");
    const second = searching(answer);
    first.internals.client = second.client;
    assert.strictEqual((await first.service.searchChats("q"))[1].description, "about channel 1");
    first.internals.client = first.client;
    await first.service.searchChats("q");
    assert.strictEqual(first.asked.length, 1, "the first client is still paused");
  });

  it("a shorter wait reported by a parallel search does not cut the pause", async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
    const waiting: ((seconds: number) => void)[] = [];
    let held = true;
    const { service, asked } = searching((r) =>
      held ? new Promise((_, reject) => waiting.push((seconds) => reject(rpcError("FLOOD", seconds)))) : answer(r),
    );
    const searches = [service.searchChats("a"), service.searchChats("b")];
    await new Promise((resolve) => setImmediate(resolve));
    assert.strictEqual(waiting.length, 2, "both searches are asking for a description");
    waiting[0](30);
    await searches[0];
    waiting[1](5);
    await searches[1];
    held = false;
    t.mock.timers.tick(6_000);
    await service.searchChats("q");
    assert.strictEqual(asked.length, 2, "the 30 s wait still holds");
  });

  it("a partial channel is described only through a cached input peer of exactly that channel", async () => {
    const partial = channel(1);
    partial.min = true;
    const bare = channel(2);
    bare.accessHash = undefined;
    const unknown = searching(answer, [partial, bare]);
    const without = await unknown.service.searchChats("q");
    assert.deepStrictEqual(
      without.map((c) => c.description),
      [undefined, undefined, undefined],
    );
    assert.deepStrictEqual(unknown.asked, []);
    assert.deepStrictEqual(unknown.lookups, []);

    const cached = searching(answer, [partial]);
    const peer = new Api.InputPeerChannel({ channelId: bigInt(1), accessHash: bigInt(7) });
    Object.assign(cached.client, { _entityCache: { chats: new Map([["-1001", peer]]), get: () => peer } });
    assert.strictEqual((await cached.service.searchChats("q"))[1].description, "about channel 1");
    assert.strictEqual(cached.hashes[0], "7", "the cached hash, not the partial one");
  });

  it("stops when another account signs in", async () => {
    let toOther = 0;
    const other = {
      invoke: async () => {
        toOther++;
        throw new Error("the new client must not get the old account's requests");
      },
    };
    const during = searching((r) => {
      during.internals.client = other;
      return answer(r);
    });
    await during.service.searchChats("q");
    assert.strictEqual(during.asked.length, 1);

    const before = searching(answer);
    const search = before.service.searchChats("q");
    before.internals.client = other;
    await assert.rejects(search);
    assert.deepStrictEqual(before.asked, []);
    assert.strictEqual(toOther, 0);
  });

  it("a chat whose description is refused does not stop the others", async () => {
    const { service } = searching((r, n) => {
      if (n === 1) throw rpcError("CHANNEL_PRIVATE");
      return answer(r);
    });
    assert.deepStrictEqual(
      (await service.searchChats("q")).map((c) => c.description),
      [undefined, undefined, "about channel 2", "about group 5"],
    );
  });

  it("a flood wait of the search itself is still an error", async () => {
    const service = makeService({ invoke: async () => pause(90) });
    await assert.rejects(service.searchChats("q"), /FLOOD/);
  });
});
