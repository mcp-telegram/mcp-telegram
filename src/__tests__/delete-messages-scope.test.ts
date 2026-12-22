import assert from "node:assert";
import { describe, it } from "node:test";
import bigInt from "big-integer";
import type { TelegramClient } from "teleproto";
import { StringSession } from "teleproto/sessions/index.js";
import { Api } from "teleproto/tl/index.js";
import { deleteMessagesText, TelegramService } from "../telegram-client.js";
import { registerMessageTools } from "../tools/messages.js";

/**
 * Outside channels message IDs are numbered per account, and messages.DeleteMessages takes no
 * chat: an ID from another private chat would delete the message there, for everyone. The tests
 * run teleproto's real client on top of a fake account, so they also hold its own filtering.
 */

const ME = 1;
const ANN = 9;
const BOB = 10;
const GROUP = 33;
const CHANNEL = 777;

const user = (id: number) =>
  new Api.User({ id: bigInt(id), accessHash: bigInt(1), firstName: `U${id}`, self: id === ME });
const peerUser = (id: number) => new Api.PeerUser({ userId: bigInt(id) });
const message = (id: number, peerId: Api.TypePeer) => new Api.Message({ id, peerId, date: 0, message: `m${id}` });

/** Account: 1-2 with Ann, 3 with Bob, 4 in the basic group, 5 in Saved Messages; the channel numbers its own 1-2. */
function makeAccount() {
  const own = new Map<number, Api.Message>(
    [
      message(1, peerUser(ANN)),
      message(2, peerUser(ANN)),
      message(3, peerUser(BOB)),
      message(4, new Api.PeerChat({ chatId: bigInt(GROUP) })),
      message(5, peerUser(ME)),
    ].map((m) => [m.id, m]),
  );
  const channel = new Map<number, Api.Message>(
    [1, 2].map((id) => [id, message(id, new Api.PeerChannel({ channelId: bigInt(CHANNEL) }))]),
  );
  const deletes: { channel: boolean; ids: number[]; revoke?: boolean }[] = [];
  const failDeleteOnce: Error[] = [];
  const ids = (list: unknown[]) => list.map((i) => (typeof i === "number" ? i : (i as Api.InputMessageID).id));
  const pick = (from: Map<number, Api.Message>, list: unknown[]) =>
    new Api.messages.Messages({
      messages: ids(list).map((id) => from.get(id) ?? new Api.MessageEmpty({ id })),
      topics: [],
      chats: [],
      users: [],
    });
  const remove = (from: Map<number, Api.Message>, entry: (typeof deletes)[number]) => {
    deletes.push(entry);
    for (const id of entry.ids) from.delete(id);
    const error = failDeleteOnce.pop();
    if (error) throw error;
    return new Api.messages.AffectedMessages({ pts: 1, ptsCount: entry.ids.length });
  };

  const service = new TelegramService(1, "hash");
  const internals = service as unknown as {
    createClient: (session: StringSession) => TelegramClient;
    resolvePeer: (id: string) => Promise<unknown>;
  };
  const session = new StringSession("");
  const client = internals.createClient(session);
  const resolvePeer = internals.resolvePeer.bind(service);
  client.invoke = (async (request: unknown) => {
    if (request instanceof Api.users.GetUsers) return [user(ME)];
    if (request instanceof Api.contacts.ResolveUsername) {
      assert.strictEqual(request.username, "ann_chat");
      return new Api.contacts.ResolvedPeer({ peer: peerUser(ANN), users: [user(ANN)], chats: [] });
    }
    if (request instanceof Api.messages.GetMessages) return pick(own, request.id);
    if (request instanceof Api.channels.GetMessages) return pick(channel, request.id);
    if (request instanceof Api.messages.DeleteMessages) {
      return remove(own, { channel: false, ids: request.id, revoke: request.revoke });
    }
    if (request instanceof Api.channels.DeleteMessages) return remove(channel, { channel: true, ids: request.id });
    throw new Error(`unexpected request ${(request as { className?: string }).className}`);
  }) as typeof client.invoke;
  const peers: Record<string, unknown> = {
    ann: new Api.InputPeerUser({ userId: bigInt(ANN), accessHash: bigInt(1) }),
    group: new Api.InputPeerChat({ chatId: bigInt(GROUP) }),
    channel: new Api.InputPeerChannel({ channelId: bigInt(CHANNEL), accessHash: bigInt(1) }),
  };
  Object.assign(service as object, {
    client,
    connected: true,
    ensureConnected: async () => true,
    // Named shortcuts for the peers above; everything else is resolved by the real code.
    resolvePeer: async (id: string) => peers[id] ?? resolvePeer(id),
  });
  return { service, client, session, own, channel, deletes, failDeleteOnce };
}

describe("deleteMessages stays inside the chat", () => {
  for (const [chat, mine, foreign] of [
    ["ann", [1, 2], [3, 4, 5]],
    ["group", [4], [1, 3, 5]],
    ["me", [5], [1, 3, 4]],
  ] as const) {
    it(`${chat}: never deletes an ID that belongs to another chat`, async () => {
      const { service, own, deletes } = makeAccount();
      const result = await service.deleteMessages(chat, [...foreign, ...mine]);
      assert.deepStrictEqual(result, { deleted: [...mine], notFound: [...foreign] });
      assert.deepStrictEqual(deletes, [{ channel: false, ids: [...mine], revoke: true }]);
      for (const id of foreign) assert.ok(own.has(id), `message ${id} of another chat must survive`);
    });

    it(`${chat}: sends no delete request when nothing is from this chat`, async () => {
      const { service, deletes } = makeAccount();
      assert.deepStrictEqual(await service.deleteMessages(chat, [...foreign]), { deleted: [], notFound: [...foreign] });
      assert.deepStrictEqual(deletes, []);
    });
  }

  it("a channel: deletes its own messages and reports unknown IDs", async () => {
    const { service, own, deletes } = makeAccount();
    assert.deepStrictEqual(await service.deleteMessages("channel", [1, 99]), { deleted: [1], notFound: [99] });
    assert.deepStrictEqual(deletes, [{ channel: true, ids: [1] }]);
    assert.strictEqual(own.size, 5, "the account's own message 1 is a different message");
  });

  it("@username: not the person who is merely called that", async () => {
    const { service, session, own, deletes } = makeAccount();
    const bob = new Api.User({ id: bigInt(BOB), accessHash: bigInt(1), firstName: "@ann_chat" });
    session.processEntities(new Api.users.Users({ users: [bob] }));
    assert.deepStrictEqual(await service.deleteMessages("@ann_chat", [1, 3]), { deleted: [1], notFound: [3] });
    assert.strictEqual(deletes.length, 1);
    assert.ok(own.has(3), "Bob's message must survive");
  });

  it("over 100 messages go in batches, and a failure names what is already gone", async () => {
    const many = Array.from({ length: 101 }, (_, i) => 1000 + i);
    const fill = (own: Map<number, Api.Message>) => {
      for (const id of many) own.set(id, message(id, peerUser(ANN)));
    };
    const good = makeAccount();
    fill(good.own);
    assert.strictEqual((await good.service.deleteMessages("ann", many)).deleted.length, 101);
    assert.deepStrictEqual(
      good.deletes.map((d) => d.ids.length),
      [100, 1],
    );

    const bad = makeAccount();
    fill(bad.own);
    const invoke = bad.client.invoke.bind(bad.client);
    bad.client.invoke = (async (request: never) => {
      if ((request as unknown) instanceof Api.messages.DeleteMessages && bad.deletes.length === 1) {
        throw new Error("MESSAGE_DELETE_FORBIDDEN");
      }
      return invoke(request);
    }) as typeof bad.client.invoke;
    await assert.rejects(
      bad.service.deleteMessages("ann", many),
      /^Error: MESSAGE_DELETE_FORBIDDEN\. Already deleted before this error: 1000, .* 1099$/,
    );
  });

  it("counts a repeated ID once", async () => {
    const { service } = makeAccount();
    assert.deepStrictEqual(await service.deleteMessages("ann", [1, 1, 99, 99]), { deleted: [1], notFound: [99] });
  });

  it("a network error after the delete does not turn deleted messages into missing ones", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const { service, deletes, failDeleteOnce } = makeAccount();
    failDeleteOnce.push(new Error("ETIMEDOUT"));
    const logged = t.mock.method(console, "error", () => {});
    const pending = service.deleteMessages("ann", [1]);
    const timer = setInterval(() => t.mock.timers.tick(60_000), 1);
    try {
      assert.deepStrictEqual(await pending, { deleted: [1], notFound: [] });
    } finally {
      clearInterval(timer);
    }
    assert.strictEqual(deletes.length, 2);
    const lines = logged.mock.calls.map((c) => c.arguments.join(" "));
    assert.ok(lines.some((l) => l.includes("network_retry")));
    assert.ok(!lines.some((l) => /\bann\b/.test(l)), "the chat must not be logged: it can be a phone number");
  });

  it("stops when another account signs in after the lookup", async () => {
    const { service, client, deletes } = makeAccount();
    const getMessages = client.getMessages.bind(client);
    client.getMessages = (async (...args: Parameters<typeof getMessages>) => {
      const found = await getMessages(...args);
      (service as unknown as { client: unknown }).client = {};
      return found;
    }) as typeof client.getMessages;
    await assert.rejects(service.deleteMessages("ann", [1]), /changed/i);
    assert.deepStrictEqual(deletes, []);
  });

  it("a failed lookup deletes nothing", async () => {
    const { service, client, deletes } = makeAccount();
    client.getMessages = async () => {
      throw new Error("CHAT_ID_INVALID");
    };
    await assert.rejects(service.deleteMessages("group", [4]), /CHAT_ID_INVALID/);
    assert.deepStrictEqual(deletes, []);
  });
});

describe("telegram-delete-message answer", () => {
  it("says what was deleted and what was not", async () => {
    type Handler = (args: Record<string, unknown>) => Promise<{ isError?: boolean; content: { text: string }[] }>;
    const handlers = new Map<string, Handler>();
    const { service } = makeAccount();
    registerMessageTools(
      { registerTool: (name: string, _c: unknown, h: Handler) => handlers.set(name, h) } as never,
      service,
    );
    const handler = handlers.get("telegram-delete-message");
    assert.ok(handler);
    const run = async (messageIds: number[]) => (await handler({ chatId: "ann", messageIds })).content[0].text;
    assert.strictEqual(await run([1]), "Deleted 1 message(s) in ann");
    assert.match(
      await run([2, 3]),
      /^Deleted 1 message\(s\) in ann: 2\. Not deleted: no message with ID 3 in this chat /,
    );
    assert.match(await run([3, 4]), /^Nothing deleted in ann: no message with ID 3, 4 in this chat /);
    assert.strictEqual(deleteMessagesText({ deleted: [1, 2], notFound: [] }, "x"), "Deleted 2 message(s) in x");
    assert.strictEqual(await run([]), "Nothing deleted: no message IDs given.");
  });
});
