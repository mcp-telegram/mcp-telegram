import assert from "node:assert";
import { describe, it } from "node:test";
import bigInt from "big-integer";
import { Api } from "teleproto/tl/index.js";
import { mergeBannedRights, TelegramService } from "../telegram-client.js";

describe("mergeBannedRights", () => {
  it("preserves omitted flags from current rights", () => {
    const current = { pinMessages: true, inviteUsers: true, sendMessages: false };
    const merged = mergeBannedRights(current, { sendMessages: false });
    assert.strictEqual(merged.sendMessages, true, "user-specified denial applies");
    assert.strictEqual(merged.pinMessages, true, "omitted flag stays banned");
    assert.strictEqual(merged.inviteUsers, true, "omitted flag stays banned");
    assert.strictEqual(merged.sendMedia, false, "omitted flag with no current stays unbanned");
  });

  it("user-provided value overrides current", () => {
    const current = { pinMessages: true };
    const merged = mergeBannedRights(current, { pinMessages: true });
    assert.strictEqual(merged.pinMessages, false, "pinMessages:true allowed -> not banned");
  });

  it("fills missing flags with false when current is undefined", () => {
    const merged = mergeBannedRights(undefined, { sendMessages: true });
    assert.strictEqual(merged.sendMessages, false);
    assert.strictEqual(merged.sendMedia, false);
    assert.strictEqual(merged.pinMessages, false);
  });

  it("covers all twenty-two flags (10 exposed + 12 extra preserved)", () => {
    const merged = mergeBannedRights(undefined, {});
    const keys = Object.keys(merged).sort();
    assert.deepStrictEqual(keys, [
      "changeInfo",
      "editRank",
      "embedLinks",
      "inviteUsers",
      "manageLinkedPeers",
      "manageTopics",
      "pinMessages",
      "sendAudios",
      "sendDocs",
      "sendGames",
      "sendGifs",
      "sendInline",
      "sendMedia",
      "sendMessages",
      "sendPhotos",
      "sendPlain",
      "sendPolls",
      "sendReactions",
      "sendRoundvideos",
      "sendStickers",
      "sendVideos",
      "sendVoices",
    ]);
  });
});

describe("restrictions added in schema layer 237", () => {
  it("survive a change to another permission, down to the serialized bit mask", () => {
    const current = new Api.ChatBannedRights({
      untilDate: 0,
      sendReactions: true,
      editRank: true,
      manageLinkedPeers: true,
    } as ConstructorParameters<typeof Api.ChatBannedRights>[0]);
    const merged = mergeBannedRights(current as unknown as Record<string, unknown>, { pinMessages: false });
    const rights = new Api.ChatBannedRights({ untilDate: 0, ...merged });
    const flags = rights.getBytes().readUInt32LE(4);
    assert.strictEqual(flags, 0x1c020000);
  });

  it("keeps a boolean restriction unknown to these lists", () => {
    const merged = mergeBannedRights({ someFutureRight: true, untilDate: 0 }, {});
    assert.strictEqual(merged.someFutureRight, true);
  });
});

describe("TelegramService.setChatPermissions", () => {
  it("merges new permissions with existing defaultBannedRights", async () => {
    const existingRights = new Api.ChatBannedRights({
      untilDate: 0,
      pinMessages: true,
      inviteUsers: true,
    });
    const channel = new Api.Channel({
      id: bigInt(12345),
      title: "test",
      photo: new Api.ChatPhotoEmpty(),
      date: 0,
      accessHash: bigInt(1),
      defaultBannedRights: existingRights,
    });
    const inputChannel = new Api.InputPeerChannel({ channelId: bigInt(12345), accessHash: bigInt(1) });

    const invocations: unknown[] = [];
    const fakeClient = {
      invoke: async (req: unknown) => {
        invocations.push(req);
        if (req instanceof Api.channels.GetFullChannel) {
          return new Api.messages.ChatFull({
            fullChat: new Api.ChannelFull({
              id: bigInt(12345),
              about: "",
              readInboxMaxId: 0,
              readOutboxMaxId: 0,
              unreadCount: 0,
              chatPhoto: new Api.PhotoEmpty({ id: bigInt(0) }),
              notifySettings: new Api.PeerNotifySettings({}),
              pts: 0,
              botInfo: [],
            }),
            chats: [channel],
            users: [],
          });
        }
        return undefined;
      },
      getInputEntity: async () => inputChannel,
    };

    const service = new TelegramService(1, "hash");
    const internals = service as unknown as {
      client: unknown;
      connected: boolean;
      resolveChat: (id: string) => Promise<unknown>;
    };
    internals.client = fakeClient;
    internals.connected = true;
    internals.resolveChat = async () => channel;

    await service.setChatPermissions("12345", { sendMessages: false });

    const editCall = invocations.find((r) => r instanceof Api.messages.EditChatDefaultBannedRights) as
      | Api.messages.EditChatDefaultBannedRights
      | undefined;
    assert.ok(editCall, "EditChatDefaultBannedRights was invoked");
    const rights = editCall.bannedRights as Api.ChatBannedRights;
    assert.strictEqual(rights.sendMessages, true, "sendMessages becomes banned");
    assert.strictEqual(rights.pinMessages, true, "pinMessages stays banned (preserved)");
    assert.strictEqual(rights.inviteUsers, true, "inviteUsers stays banned (preserved)");
    assert.strictEqual(rights.sendMedia, false, "omitted flag with no prior value stays unbanned");
  });
});

describe("setChatPermissions without the chat in the answer", () => {
  it("refuses to write rights it could not read", async () => {
    const channel = new Api.Channel({
      id: bigInt(9),
      title: "g",
      photo: new Api.ChatPhotoEmpty(),
      date: 0,
      accessHash: bigInt(1),
      megagroup: true,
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
        if (req instanceof Api.channels.GetFullChannel) return { chats: [] };
        return undefined;
      },
      getInputEntity: async () => new Api.InputPeerChannel({ channelId: bigInt(9), accessHash: bigInt(1) }),
    };
    internals.connected = true;
    internals.resolveChat = async () => channel;
    await assert.rejects(service.setChatPermissions("9", { pinMessages: false }), /current permissions/);
    assert.ok(!invocations.some((r) => r instanceof Api.messages.EditChatDefaultBannedRights));
  });
});

describe("setChatPermissions for other chat kinds", () => {
  it("does not write a rebuilt mask for a user or another entity kind", async () => {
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
        return undefined;
      },
      getInputEntity: async () => new Api.InputPeerSelf(),
    };
    internals.connected = true;
    internals.resolveChat = async () => new Api.User({ id: bigInt(5) } as never);
    await assert.rejects(service.setChatPermissions("5", { pinMessages: false }), /groups and supergroups/);
    assert.strictEqual(invocations.length, 0);
  });
});

describe("group actions on other entity kinds", () => {
  it("invite, kick and edit-group fail instead of reporting success", async () => {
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
        return undefined;
      },
      getEntity: async () => new Api.User({ id: bigInt(789), accessHash: bigInt(1) } as never),
      getInputEntity: async () => new Api.InputPeerSelf(),
    };
    internals.connected = true;
    // A resolved entity that is neither Chat nor Channel (a user here; a Community likewise).
    internals.resolveChat = async () => new Api.User({ id: bigInt(5) } as never);
    await assert.rejects(service.inviteToGroup("5", ["789"]), /only available for groups/);
    await assert.rejects(service.kickUser("5", "789"), /only available for groups/);
    await assert.rejects(service.editGroup("5", { title: "New" }), /only available for groups/);
    assert.strictEqual(invocations.length, 0);
  });
});
