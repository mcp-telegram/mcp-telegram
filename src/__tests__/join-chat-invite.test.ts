import assert from "node:assert";
import { describe, it } from "node:test";
import bigInt from "big-integer";
import { Api } from "teleproto/tl/index.js";
import { TelegramService } from "../telegram-client.js";

/**
 * messages.importChatInvite returns messages.ChatInviteJoinResult since layer 237: `Ok` wraps the
 * Updates, `WebView` means a bot mini app must confirm the join. Both shapes are pinned here.
 */
function makeService(result: unknown): TelegramService {
  const service = new TelegramService(1, "hash");
  const internals = service as unknown as { client: unknown; connected: boolean };
  internals.client = { invoke: async () => result };
  internals.connected = true;
  return service;
}

describe("joinChat via invite link", () => {
  it("unwraps the chat from ChatInviteJoinResultOk", async () => {
    const channel = new Api.Channel({
      id: bigInt(777),
      title: "Joined",
      photo: new Api.ChatPhotoEmpty(),
      date: 0,
      accessHash: bigInt(1),
    } as ConstructorParameters<typeof Api.Channel>[0]);
    const updates = new Api.Updates({ updates: [], users: [], chats: [channel], date: 0, seq: 0 });
    const service = makeService(new Api.messages.ChatInviteJoinResultOk({ updates }));
    assert.deepStrictEqual(await service.joinChat("https://t.me/+AbCdEf123"), {
      status: "joined",
      id: "-100777",
      title: "Joined",
      type: "channel",
    });
  });

  it("explains a join that needs a bot mini app instead of a generic failure", async () => {
    const service = makeService(
      new Api.messages.ChatInviteJoinResultWebView({ botId: bigInt(5), queryId: bigInt(6), users: [] }),
    );
    await assert.rejects(service.joinChat("https://t.me/+AbCdEf123"), /bot mini app/);
  });
});

describe("joinChat by username", () => {
  const channel = new Api.Channel({
    id: bigInt(777),
    title: "Test",
    photo: new Api.ChatPhotoEmpty(),
    date: 0,
    accessHash: bigInt(1),
  } as ConstructorParameters<typeof Api.Channel>[0]);

  function makeByName(result: unknown): TelegramService {
    const service = new TelegramService(1, "hash");
    const internals = service as unknown as { client: unknown; connected: boolean };
    internals.client = { invoke: async () => result, getEntity: async () => channel };
    internals.connected = true;
    return service;
  }

  it("does not report a join that still needs a bot mini app", async () => {
    const service = makeByName(
      new Api.messages.ChatInviteJoinResultWebView({ botId: bigInt(1), queryId: bigInt(2), users: [] }),
    );
    await assert.rejects(service.joinChat("@channel"), /bot mini app/);
  });

  it("reports the joined channel on an ordinary result", async () => {
    const updates = new Api.Updates({ updates: [], users: [], chats: [channel], date: 0, seq: 0 });
    const service = makeByName(new Api.messages.ChatInviteJoinResultOk({ updates }));
    assert.deepStrictEqual(await service.joinChat("@channel"), {
      status: "joined",
      id: "-100777",
      title: "Test",
      type: "channel",
    });
  });
});
