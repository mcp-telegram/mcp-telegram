import assert from "node:assert";
import { describe, it } from "node:test";
import bigInt from "big-integer";
import { Api } from "teleproto/tl/index.js";
import { TelegramService } from "../telegram-client.js";

function makeService(entity: unknown, invocations: unknown[], fresh: unknown = entity): TelegramService {
  const fakeClient = {
    invoke: async (req: unknown) => {
      invocations.push(req);
      // toggleForumMode re-reads the channel; answer with `fresh` (the current server state).
      if (req instanceof Api.channels.GetChannels)
        return new Api.messages.Chats({ chats: fresh ? [fresh as Api.Channel] : [] });
      return undefined;
    },
  };
  const service = new TelegramService(1, "hash");
  const internals = service as unknown as {
    client: unknown;
    connected: boolean;
    resolveChat: (id: string) => Promise<unknown>;
  };
  internals.client = fakeClient;
  internals.connected = true;
  internals.resolveChat = async () => entity;
  return service;
}

describe("TelegramService.toggleForumMode", () => {
  it("invokes channels.ToggleForum with enabled=true for supergroup", async () => {
    const megagroup = new Api.Channel({
      id: bigInt(12345),
      title: "supergroup",
      photo: new Api.ChatPhotoEmpty(),
      date: 0,
      accessHash: bigInt(1),
      megagroup: true,
    });
    const invocations: unknown[] = [];
    const service = makeService(megagroup, invocations);

    await service.toggleForumMode("12345", true);

    const call = invocations.find((r) => r instanceof Api.channels.ToggleForum) as Api.channels.ToggleForum | undefined;
    assert.ok(call, "ToggleForum was invoked");
    assert.strictEqual(call.enabled, true);
  });

  it("keeps the group's tabs and sidebar layout instead of resetting it", async () => {
    const forum = new Api.Channel({
      id: bigInt(44444),
      title: "forum",
      photo: new Api.ChatPhotoEmpty(),
      date: 0,
      accessHash: bigInt(1),
      megagroup: true,
      forum: true,
      forumTabs: true,
    } as ConstructorParameters<typeof Api.Channel>[0]);
    const invocations: unknown[] = [];
    const service = makeService(forum, invocations);

    await service.toggleForumMode("44444", true);

    const call = invocations.find((r) => r instanceof Api.channels.ToggleForum) as Api.channels.ToggleForum | undefined;
    assert.ok(call);
    assert.strictEqual(call.tabs, true);
    assert.strictEqual(call.sidebar, false);
  });

  it("reads the layout fresh from the server, not from a stale cached entity", async () => {
    const base = { title: "forum", photo: new Api.ChatPhotoEmpty(), date: 0, accessHash: bigInt(1) };
    const cached = new Api.Channel({ id: bigInt(55555), ...base, megagroup: true, forum: true } as never);
    const current = new Api.Channel({
      id: bigInt(55555),
      ...base,
      megagroup: true,
      forum: true,
      forumTabs: true,
      forumSidebar: true,
    } as never);
    const invocations: unknown[] = [];
    const service = new TelegramService(1, "hash");
    const internals = service as unknown as {
      client: unknown;
      connected: boolean;
      resolveChat: (id: string) => Promise<unknown>;
    };
    internals.client = {
      invoke: async (req: unknown) => {
        invocations.push(req);
        return req instanceof Api.channels.GetChannels ? new Api.messages.Chats({ chats: [current] }) : undefined;
      },
    };
    internals.connected = true;
    internals.resolveChat = async () => cached;

    await service.toggleForumMode("55555", true);

    const call = invocations.find((r) => r instanceof Api.channels.ToggleForum) as Api.channels.ToggleForum;
    assert.strictEqual(call.tabs, true);
    assert.strictEqual(call.sidebar, true);
  });

  it("refuses to write a layout it could not read fresh", async () => {
    const megagroup = new Api.Channel({
      id: bigInt(66666),
      title: "forum",
      photo: new Api.ChatPhotoEmpty(),
      date: 0,
      accessHash: bigInt(1),
      megagroup: true,
    } as never);
    const invocations: unknown[] = [];
    const service = makeService(megagroup, invocations, null);
    await assert.rejects(service.toggleForumMode("66666", true), /current forum layout/);
    assert.ok(!invocations.some((r) => r instanceof Api.channels.ToggleForum));
  });

  it("invokes channels.ToggleForum with enabled=false", async () => {
    const megagroup = new Api.Channel({
      id: bigInt(22222),
      title: "supergroup",
      photo: new Api.ChatPhotoEmpty(),
      date: 0,
      accessHash: bigInt(1),
      megagroup: true,
    });
    const invocations: unknown[] = [];
    const service = makeService(megagroup, invocations);

    await service.toggleForumMode("22222", false);

    const call = invocations.find((r) => r instanceof Api.channels.ToggleForum) as Api.channels.ToggleForum | undefined;
    assert.ok(call);
    assert.strictEqual(call.enabled, false);
  });

  it("rejects broadcast channels (not megagroup)", async () => {
    const broadcast = new Api.Channel({
      id: bigInt(33333),
      title: "broadcast",
      photo: new Api.ChatPhotoEmpty(),
      date: 0,
      accessHash: bigInt(1),
      broadcast: true,
    });
    const invocations: unknown[] = [];
    const service = makeService(broadcast, invocations);

    await assert.rejects(service.toggleForumMode("33333", true), /supergroups, not broadcast channels/);
    assert.strictEqual(
      invocations.find((r) => r instanceof Api.channels.ToggleForum),
      undefined,
      "no API call on invalid target",
    );
  });

  it("rejects non-channel entities (basic group)", async () => {
    const chat = new Api.Chat({
      id: bigInt(44444),
      title: "basic group",
      photo: new Api.ChatPhotoEmpty(),
      participantsCount: 5,
      date: 0,
      version: 0,
    });
    const invocations: unknown[] = [];
    const service = makeService(chat, invocations);

    await assert.rejects(service.toggleForumMode("44444", true), /supergroups/);
  });
});
