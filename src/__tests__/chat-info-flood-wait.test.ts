import assert from "node:assert";
import { describe, it } from "node:test";
import bigInt from "big-integer";
import { Api } from "teleproto/tl/index.js";
import { missingChatDetails, TelegramService } from "../telegram-client.js";
import { registerChatTools } from "../tools/chats.js";

/**
 * searchChats can use up Telegram's limit on chat details; get-chat-info then slept ~30 s for a
 * description (seen in production on 22.12.2026). It answers with what is known and says what is missing.
 */

const channel = new Api.Channel({
  id: bigInt(777),
  title: "News",
  username: "news",
  photo: new Api.ChatPhotoEmpty(),
  date: 0,
  accessHash: bigInt(1),
  broadcast: true,
} as ConstructorParameters<typeof Api.Channel>[0]);
const group = new Api.Chat({
  id: bigInt(5),
  title: "Group",
  photo: new Api.ChatPhotoEmpty(),
  participantsCount: 3,
  date: 0,
  version: 1,
});

const flood = (seconds: number) => Object.assign(new Error("FLOOD"), { errorMessage: "FLOOD", code: 420, seconds });
const fullChannel = {
  fullChat: Object.assign(Object.create(Api.ChannelFull.prototype), { about: "About news", participantsCount: 50 }),
};
const fullGroup = { fullChat: Object.assign(Object.create(Api.ChatFull.prototype), { about: "About group" }) };

function makeService(entity: unknown, onDetails: (n: number) => unknown) {
  const options: unknown[] = [];
  const requests: unknown[] = [];
  const service = new TelegramService(1, "hash");
  Object.assign(service as object, {
    connected: true,
    ensureConnected: async () => true,
    resolveChat: async () => entity,
    client: {
      invoke: async (request: unknown, _dcId?: number, opts?: unknown) => {
        if (request instanceof Api.contacts.Search) return { users: [], chats: [channel] };
        options.push(opts);
        requests.push(request);
        return onDetails(requests.length);
      },
    },
  });
  return { service, options, requests };
}

async function toolText(service: TelegramService): Promise<string> {
  type Result = { isError?: boolean; content: { text: string }[] };
  type Handler = (args: Record<string, unknown>) => Promise<Result>;
  const handlers = new Map<string, Handler>();
  const server = { registerTool: (name: string, _config: unknown, handler: Handler) => handlers.set(name, handler) };
  registerChatTools(server as never, service);
  const handler = handlers.get("telegram-get-chat-info");
  assert.ok(handler);
  const result = await handler({ chatId: "x" });
  assert.ok(!result.isError);
  return result.content[0].text;
}

describe("getChatInfo under a flood wait", () => {
  it("loads the details, never letting teleproto sleep or look the channel up", async () => {
    for (const [entity, answer, members] of [
      [channel, fullChannel, 50],
      [group, fullGroup, 3],
    ] as const) {
      const { service, options, requests } = makeService(entity, () => answer);
      const info = await service.getChatInfo("x");
      assert.deepStrictEqual(options, [{ floodSleepThreshold: 0 }]);
      assert.ok(info.description?.startsWith("About "));
      assert.strictEqual(info.membersCount, members);
      assert.ok(!("detailsRetryAfter" in info));
      if (requests[0] instanceof Api.channels.GetFullChannel) {
        assert.ok(requests[0].channel instanceof Api.InputChannel);
        assert.strictEqual(String(requests[0].channel.accessHash), "1");
      }
      assert.doesNotMatch(await toolText(service), /Not loaded/);
    }
  });

  it("asks about a partial channel by its exact ID, with no hash of its own", async () => {
    const partial = new Api.Channel({ ...channel.originalArgs, min: true } as never);
    const { service, requests } = makeService(partial, () => fullChannel);
    assert.strictEqual((await service.getChatInfo("x")).description, "About news");
    const asked = (requests[0] as Api.channels.GetFullChannel).channel as Api.InputChannel;
    assert.deepStrictEqual([String(asked.channelId), String(asked.accessHash)], ["777", "0"]);
  });

  it("the fresh member count replaces the cached one, wherever the answer has it", async () => {
    const count = async (entity: unknown, answer: unknown) =>
      (await makeService(entity, () => answer).service.getChatInfo("x")).membersCount;
    const cached = new Api.Channel({ ...channel.originalArgs, participantsCount: 10 } as never);
    const fresh = new Api.Channel({ ...channel.originalArgs, participantsCount: 15 } as never);
    const other = new Api.Channel({ ...channel.originalArgs, id: bigInt(778), participantsCount: 99 } as never);
    const noCount = Object.assign(Object.create(Api.ChannelFull.prototype), { about: "x" });
    assert.strictEqual(await count(cached, fullChannel), 50);
    assert.strictEqual(await count(cached, { fullChat: noCount, chats: [other, fresh] }), 15);
    assert.strictEqual(await count(cached, { fullChat: noCount, chats: [other] }), 10);

    const listed = Object.assign(Object.create(Api.ChatFull.prototype), {
      participants: Object.assign(Object.create(Api.ChatParticipants.prototype), { participants: [1, 2, 3, 4] }),
    });
    assert.strictEqual(await count(group, { fullChat: listed }), 4);
  });

  it("waits out a short limit once, and gives up on the second", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
    const run = async (onDetails: (n: number) => unknown) => {
      const made = makeService(channel, onDetails);
      const pending = made.service.getChatInfo("x");
      await new Promise((resolve) => setImmediate(resolve));
      t.mock.timers.tick(4_999);
      await new Promise((resolve) => setImmediate(resolve));
      assert.strictEqual(made.requests.length, 1, "not before the wait is over");
      // The limit is shared: a search during the wait must not ask for descriptions.
      assert.strictEqual((await made.service.searchChats("news")).length, 1);
      assert.strictEqual(made.requests.length, 1);
      t.mock.timers.tick(1);
      return { info: await pending, requests: made.requests };
    };
    const passed = await run((n) => {
      if (n === 1) throw flood(5);
      return fullChannel;
    });
    assert.strictEqual(passed.info.description, "About news");
    const refused = await run(() => {
      throw flood(5);
    });
    assert.strictEqual(refused.info.detailsRetryAfter, 5);
    assert.strictEqual(refused.requests.length, 2);
  });

  it("does not send the old account's request through a new client", async () => {
    const { service, requests } = makeService(channel, () => fullChannel);
    const pending = service.getChatInfo("x");
    (service as unknown as { client: unknown }).client = { invoke: async () => assert.fail("wrong client") };
    await assert.rejects(pending, /changed/i);
    assert.strictEqual(requests.length, 0);
  });

  it("fails when another account signs in during the wait or the request", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
    let toOther = 0;
    const swap = (service: TelegramService) =>
      Object.assign(service as object, { client: { invoke: async () => void toOther++ } });

    for (const entity of [channel, group]) {
      const waiting = makeService(entity, () => {
        throw flood(5);
      });
      const pending = waiting.service.getChatInfo("x");
      await new Promise((resolve) => setImmediate(resolve));
      swap(waiting.service);
      t.mock.timers.tick(5_000);
      await assert.rejects(pending, /changed/i);
      assert.strictEqual(waiting.requests.length, 1);

      const during = makeService(entity, () => {
        swap(during.service);
        return entity === channel ? fullChannel : fullGroup;
      });
      await assert.rejects(during.service.getChatInfo("x"), /changed/i);
    }
    assert.strictEqual(toOther, 0);
  });

  it("answers with the known fields and says what is missing and when to ask again", async () => {
    const refuse = () => {
      throw flood(30);
    };
    const info = await makeService(channel, refuse).service.getChatInfo("x");
    assert.deepStrictEqual(info, {
      id: "-100777",
      name: "News",
      type: "channel",
      username: "news",
      description: undefined,
      membersCount: undefined,
      forum: undefined,
      detailsRetryAfter: 30,
    });

    const text = await toolText(makeService(channel, refuse).service);
    assert.ok(text.startsWith("Name: News\nID: -100777\n"));
    assert.ok(text.endsWith(`\n${missingChatDetails({ detailsRetryAfter: 30 })[0]}`));
    assert.match(text, /Not loaded: description and member count\..* ask again in 30 s\.$/);
    assert.match(
      await toolText(makeService(group, refuse).service),
      /Members: 3\nNot loaded: description; .* may be outdated/,
    );
  });

  it("does not blame a flood wait for other failures", async () => {
    const { service } = makeService(channel, () => {
      throw Object.assign(new Error("CHANNEL_PRIVATE"), { errorMessage: "CHANNEL_PRIVATE", code: 400 });
    });
    assert.ok(!("detailsRetryAfter" in (await service.getChatInfo("x"))));
  });

  it("pauses descriptions in searchChats too: the limit is the same", async () => {
    const { service, options } = makeService(channel, () => {
      throw flood(30);
    });
    await service.getChatInfo("x");
    const found = await service.searchChats("news");
    assert.strictEqual(found.length, 1);
    assert.strictEqual(options.length, 1, "the search must not ask for details during the wait");
  });
});
