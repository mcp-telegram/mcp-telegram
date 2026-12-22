import assert from "node:assert";
import { describe, it } from "node:test";
import bigInt from "big-integer";
import { Api } from "teleproto/tl/index.js";
import { getInputPeer } from "teleproto/Utils.js";
import { TelegramService } from "../telegram-client.js";
import { describeAdminLogDetails, markedPeerId, peerToCompact } from "../telegram-helpers.js";

/**
 * Chat IDs in tool output are teleproto's marked form: users bare, basic groups -<id>,
 * channels and supergroups -100<id>. A bare channel ID passed back to a tool is read as a
 * user, so every entity kind is pinned here, with the same number to show the forms differ.
 */

const ID = 777;

function makeChannel(megagroup = false): Api.Channel {
  return new Api.Channel({
    id: bigInt(ID),
    title: megagroup ? "Supergroup" : "Channel",
    photo: new Api.ChatPhotoEmpty(),
    date: 0,
    accessHash: bigInt(42),
    megagroup,
  } as unknown as ConstructorParameters<typeof Api.Channel>[0]);
}

function makeChat(): Api.Chat {
  return new Api.Chat({
    id: bigInt(ID),
    title: "Basic group",
    photo: new Api.ChatPhotoEmpty(),
    participantsCount: 3,
    date: 0,
    version: 1,
  } as unknown as ConstructorParameters<typeof Api.Chat>[0]);
}

function makeUser(): Api.User {
  return new Api.User({ id: bigInt(ID), firstName: "Anna", accessHash: bigInt(1) });
}

type Internals = {
  client: unknown;
  connected: boolean;
  resolveChat: (id: string) => Promise<unknown>;
  getMe: () => Promise<{ id: string; username?: string }>;
};

function makeService(entity: unknown, invoke: (req: unknown) => Promise<unknown>): TelegramService {
  const service = new TelegramService(1, "hash");
  const internals = service as unknown as Internals;
  internals.client = { invoke };
  internals.connected = true;
  internals.resolveChat = async () => entity;
  internals.getMe = async () => ({ id: "1", username: "self" });
  return service;
}

const failFull = async () => {
  throw new Error("full info unavailable");
};

describe("getChatInfo id", () => {
  it("is -100<id> for a channel", async () => {
    const info = await makeService(makeChannel(), failFull).getChatInfo("x");
    assert.strictEqual(info.id, `-100${ID}`);
    assert.strictEqual(info.type, "channel");
  });

  it("is -100<id> for a supergroup", async () => {
    const info = await makeService(makeChannel(true), failFull).getChatInfo("x");
    assert.strictEqual(info.id, `-100${ID}`);
    assert.strictEqual(info.type, "group");
  });

  it("is -<id> for a basic group", async () => {
    const info = await makeService(makeChat(), failFull).getChatInfo("x");
    assert.strictEqual(info.id, `-${ID}`);
    assert.strictEqual(info.type, "group");
  });

  it("is the bare id for a user", async () => {
    const info = await makeService(makeUser(), failFull).getChatInfo("x");
    assert.strictEqual(info.id, String(ID));
    assert.strictEqual(info.type, "private");
  });
});

describe("getMyRole chatId", () => {
  it("is -100<id> for a channel", async () => {
    const service = makeService(
      makeChannel(),
      async () =>
        new Api.channels.ChannelParticipant({
          participant: new Api.ChannelParticipant({ userId: bigInt(1), date: 0 }),
          chats: [],
          users: [],
        }),
    );
    const role = await service.getMyRole("x");
    assert.strictEqual(role.chatId, `-100${ID}`);
  });

  it("is -<id> for a basic group", async () => {
    const role = await makeService(makeChat(), failFull).getMyRole("x");
    assert.strictEqual(role.chatId, `-${ID}`);
  });
});

describe("joinChat id", () => {
  it("is -100<id> for a channel joined by username", async () => {
    const service = new TelegramService(1, "hash");
    const internals = service as unknown as Internals;
    internals.client = {
      getEntity: async () => makeChannel(),
      invoke: async () => new Api.Updates({ updates: [], users: [], chats: [], date: 0, seq: 0 }),
    };
    internals.connected = true;
    const result = await service.joinChat("@news");
    assert.deepStrictEqual(result, { status: "joined", id: `-100${ID}`, title: "Channel", type: "channel" });
  });

  it("is -<id> for a basic group joined by invite link", async () => {
    const updates = new Api.Updates({ updates: [], users: [], chats: [makeChat()], date: 0, seq: 0 });
    const service = makeService(undefined, async () => new Api.messages.ChatInviteJoinResultOk({ updates }));
    const result = await service.joinChat("https://t.me/+AbCdEf123");
    assert.deepStrictEqual(result, { status: "joined", id: `-${ID}`, title: "Basic group", type: "group" });
  });
});

describe("searchGlobal chat", () => {
  it("finds the chat by its marked id, not a user with the same bare number", async () => {
    const result = new Api.messages.Messages({
      messages: [
        new Api.Message({
          id: 1,
          peerId: new Api.PeerChannel({ channelId: bigInt(ID) }),
          date: 0,
          message: "hello",
        } as unknown as ConstructorParameters<typeof Api.Message>[0]),
      ],
      chats: [makeChannel()],
      users: [makeUser()],
      topics: [],
    } as unknown as ConstructorParameters<typeof Api.messages.Messages>[0]);
    const service = makeService(undefined, async () => result);
    const [hit] = await service.searchGlobal("hello");
    assert.deepStrictEqual(hit.chat, { id: `-100${ID}`, name: "Channel", type: "channel", username: undefined });
  });
});

describe("resolveChat accepts the printed marked id back", () => {
  it("tells a channel, a basic group and a user with the same number apart", async () => {
    const channel = makeChannel();
    const chat = makeChat();
    const user = makeUser();
    const service = new TelegramService(1, "hash");
    const internals = service as unknown as Internals;
    internals.client = {
      getEntity: async () => {
        throw new Error("Could not find the input entity");
      },
      getDialogs: async () => [{ entity: user }, { entity: chat }, { entity: channel }],
    };
    internals.connected = true;
    assert.strictEqual(await service.resolveChat(`-100${ID}`), channel);
    assert.strictEqual(await service.resolveChat(`-${ID}`), chat);
  });
});

describe("helper peer formatting", () => {
  it("marks peers and entities like teleproto's getPeerId", () => {
    assert.strictEqual(markedPeerId(new Api.PeerChannel({ channelId: bigInt(ID) })), `-100${ID}`);
    assert.strictEqual(markedPeerId(new Api.PeerChat({ chatId: bigInt(ID) })), `-${ID}`);
    assert.strictEqual(markedPeerId(new Api.PeerUser({ userId: bigInt(ID) })), String(ID));
    assert.strictEqual(markedPeerId(makeChannel()), `-100${ID}`);
    assert.strictEqual(markedPeerId(makeChat()), `-${ID}`);
    assert.strictEqual(markedPeerId(makeUser()), String(ID));
    assert.deepStrictEqual(peerToCompact(new Api.PeerChannel({ channelId: bigInt(ID) })), {
      kind: "channel",
      id: `-100${ID}`,
    });
  });
});

describe("marked IDs, review r1 follow-ups", () => {
  it("marks a forbidden channel or group in get-chat-info and get-my-role", async () => {
    for (const [entity, marked] of [
      [new Api.ChannelForbidden({ id: bigInt(555), accessHash: bigInt(1), title: "C" }), "-100555"],
      [new Api.ChatForbidden({ id: bigInt(555), title: "G" }), "-555"],
    ] as const) {
      const service = new TelegramService(1, "hash");
      const internals = service as unknown as {
        client: unknown;
        connected: boolean;
        resolveChat: () => Promise<unknown>;
        getMe: () => Promise<unknown>;
      };
      internals.client = {};
      internals.connected = true;
      internals.resolveChat = async () => entity;
      internals.getMe = async () => ({ id: "1" });
      assert.strictEqual((await service.getChatInfo("555")).id, marked);
      assert.strictEqual((await service.getMyRole("555")).chatId, marked);
    }
  });

  it("prints a linked-chat change with marked channel IDs", () => {
    const text = describeAdminLogDetails(
      new Api.ChannelAdminLogEventActionChangeLinkedChat({ prevValue: bigInt(0), newValue: bigInt(666) }),
      () => "",
    );
    assert.strictEqual(text, "none → -100666");
  });

  it("never matches a marked ID against chat titles", async () => {
    const service = new TelegramService(1, "hash");
    const internals = service as unknown as { client: unknown; connected: boolean };
    internals.client = {
      getEntity: async () => {
        throw new Error("Could not find the input entity");
      },
      getDialogs: async () => [
        {
          entity: new Api.Chat({
            id: bigInt(42),
            title: "Group -1001234567890",
            photo: new Api.ChatPhotoEmpty(),
            participantsCount: 1,
            date: 0,
            version: 1,
          }),
          title: "Group -1001234567890",
        },
      ],
      getInputEntity: async () => {
        throw new Error("Could not find the input entity");
      },
    };
    internals.connected = true;
    await assert.rejects(service.resolveChat("-1001234567890"), /Cannot find chat "-1001234567890"/);
  });
});

describe("writes that took chat references directly (review r2)", () => {
  function makeWriter(client: Record<string, unknown>) {
    const service = new TelegramService(1, "hash");
    const internals = service as unknown as { client: unknown; connected: boolean };
    internals.client = client;
    internals.connected = true;
    return service;
  }

  it("passes a non-numeric reference to teleproto as before, never to the title search", async () => {
    const seen: unknown[] = [];
    let invoked = 0;
    const service = makeWriter({
      getInputEntity: async (ref: unknown) => {
        seen.push(ref);
        throw new Error('No user has "projectx" as username');
      },
      getDialogs: async () => {
        throw new Error("title search must not run");
      },
      invoke: async () => {
        invoked++;
      },
    });
    await assert.rejects(service.reportSpam("projectx"), /No user has/);
    assert.deepStrictEqual(seen, ["projectx"]);
    assert.strictEqual(invoked, 0);
  });

  it("does not block a user teleproto picked by display name for a numeric ID", async () => {
    let invoked = 0;
    const impostor = new Api.User({ id: bigInt(42), accessHash: bigInt(1), firstName: "555" });
    const service = makeWriter({
      getEntity: async () => impostor,
      getDialogs: async () => [],
      getInputEntity: async () => new Api.InputPeerUser({ userId: bigInt(42), accessHash: bigInt(1) }),
      invoke: async () => {
        invoked++;
      },
    });
    await assert.rejects(service.blockUser("555"), /Cannot find chat "555"/);
    assert.strictEqual(invoked, 0);
  });
});

describe("sender names", () => {
  it("does not name a user's message after a channel that shares the number", async () => {
    const service = new TelegramService(1, "hash");
    const internals = service as unknown as {
      client: unknown;
      connected: boolean;
      resolveSenderName(id: bigInt.BigInteger): Promise<string>;
    };
    internals.client = {
      getEntity: async () =>
        new Api.Channel({ id: bigInt(555), title: "Chan", photo: new Api.ChatPhotoEmpty(), date: 0 }),
    };
    internals.connected = true;
    assert.strictEqual(await internals.resolveSenderName(bigInt(555)), "555");
  });
});

describe("resolveChat when only an input peer is known (review r7)", () => {
  it("takes the chat from the first page of dialogs when Telegram does not return it", async () => {
    const user = new Api.User({ id: bigInt(555), accessHash: bigInt(1), firstName: "U" });
    const service = new TelegramService(1, "hash");
    const internals = service as unknown as { client: unknown; connected: boolean };
    internals.client = {
      _entityCache: {
        users: new Map([["555", {}]]),
        chats: new Map(),
        get: () => new Api.InputPeerUser({ userId: bigInt(555), accessHash: bigInt(1) }),
      },
      getEntity: async () => {
        throw new Error("Request timed out");
      },
      getDialogs: async () => [{ entity: user }],
    };
    internals.connected = true;
    assert.strictEqual(await service.resolveChat("555"), user);
  });
});

describe("resolveChat end to end, review r8", () => {
  function serviceWith(client: Record<string, unknown>) {
    const service = new TelegramService(1, "hash");
    const internals = service as unknown as { client: unknown; connected: boolean };
    internals.client = client;
    internals.connected = true;
    return service;
  }

  it("resolves the account's own number (cached as InputPeerSelf) to its own user", async () => {
    const me = new Api.User({ id: bigInt(555), accessHash: bigInt(1), firstName: "Me", self: true });
    const service = serviceWith({
      _entityCache: { users: new Map([["555", {}]]), chats: new Map(), get: () => new Api.InputPeerSelf() },
      getEntity: async () => me,
      getDialogs: async () => [],
    });
    assert.strictEqual(await service.resolveChat("555"), me);
    assert.strictEqual((await service.getChatInfo("555")).id, "555");
  });

  it("does not take another user for the own-number InputPeerSelf", async () => {
    const other = new Api.User({ id: bigInt(555), accessHash: bigInt(1), firstName: "Other" });
    const service = serviceWith({
      _entityCache: { users: new Map([["555", {}]]), chats: new Map(), get: () => new Api.InputPeerSelf() },
      getEntity: async () => other,
      getDialogs: async () => [],
    });
    await assert.rejects(service.resolveChat("555"), /Cannot find chat "555"/);
  });

  it("reports a forbidden channel or group by its marked ID", async () => {
    for (const [entity, marked] of [
      [new Api.ChannelForbidden({ id: bigInt(555), accessHash: bigInt(1), title: "C" }), "-100555"],
      [new Api.ChatForbidden({ id: bigInt(555), title: "G" }), "-555"],
      // Layer 237 communities (review r9).
      [
        new Api.Community({
          id: bigInt(555),
          accessHash: bigInt(1),
          title: "Com",
          photo: new Api.ChatPhotoEmpty(),
          date: 0,
        }),
        "-100555",
      ],
      [new Api.CommunityForbidden({ id: bigInt(555), accessHash: bigInt(1), title: "F" }), "-100555"],
    ] as const) {
      const service = serviceWith({
        getInputEntity: async () => getInputPeer(entity),
        getEntity: async () => entity,
        getDialogs: async () => [],
      });
      assert.strictEqual((await service.getChatInfo(marked)).id, marked);
    }
  });
});
