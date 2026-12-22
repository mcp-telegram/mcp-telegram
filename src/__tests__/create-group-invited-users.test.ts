import assert from "node:assert";
import { describe, it } from "node:test";
import bigInt from "big-integer";
import { FloodWaitError } from "teleproto/errors/index.js";
import { Api } from "teleproto/tl/index.js";
import { TelegramService } from "../telegram-client.js";

/**
 * Regression guard for `telegram-create-group` and `telegram-invite-to-group`.
 *
 * `messages.createChat`, `messages.addChatUser` and `channels.inviteToChannel` all return
 * `messages.InvitedUsers` — `{ updates, missingInvitees }` — not `Updates`. The old code
 * cast the result with `as unknown as Api.Updates` and read `.chats[0]` off it, which is
 * always `undefined` on the wrapper. Every basic-group creation therefore threw
 * "Failed to create group" *after Telegram had already created the group* (3 errors on
 * 3 calls over 7 days in production), and every invite was reported as successful even
 * when Telegram declined it.
 *
 * The cast compiled because GramJS types these fields loosely, so only a wire-shape test
 * catches it. These tests feed the real `Api.messages.InvitedUsers` constructor through
 * `invoke` — do not replace it with a plain object.
 */

function makeChat(id: number, title: string): Api.Chat {
  return new Api.Chat({
    id: bigInt(id),
    title,
    photo: new Api.ChatPhotoEmpty(),
    participantsCount: 1,
    date: 0,
    version: 1,
  });
}

function makeUser(id: number): Api.User {
  return new Api.User({ id: bigInt(id), accessHash: bigInt(42) });
}

function makeService(
  invokeImpl: (req: unknown) => Promise<unknown>,
  opts: { entity?: unknown; getEntity?: (u: string) => Promise<unknown> } = {},
): TelegramService {
  const service = new TelegramService(1, "hash");
  const internals = service as unknown as {
    client: unknown;
    connected: boolean;
    resolveChat: (id: string) => Promise<unknown>;
  };
  internals.client = {
    invoke: invokeImpl,
    getEntity: opts.getEntity ?? (async () => makeUser(777)),
    // A numeric invitee goes through the resolver: teleproto knows no such number here.
    getDialogs: async () => [],
    getInputEntity: async () => {
      throw new Error("Could not find the input entity");
    },
  };
  internals.connected = true;
  internals.resolveChat = async () => opts.entity;
  return service;
}

describe("createGroup unwraps messages.InvitedUsers", () => {
  it("returns the created basic group instead of throwing", async () => {
    const created = makeChat(1234, "Test Group");
    const service = makeService(async (req) => {
      assert.ok(req instanceof Api.messages.CreateChat, "expected messages.CreateChat");
      return new Api.messages.InvitedUsers({
        updates: new Api.Updates({ updates: [], users: [], chats: [created], date: 0, seq: 0 }),
        missingInvitees: [],
      });
    });

    const result = await service.createGroup({ title: "Test Group", users: ["@someone"] });

    assert.equal(result.id, "-1234");
    assert.equal(result.type, "group");
    assert.equal(result.missingInvitees, undefined);
  });

  it("surfaces users Telegram declined to add", async () => {
    const created = makeChat(555, "Partial Group");
    const service = makeService(async () => {
      return new Api.messages.InvitedUsers({
        updates: new Api.Updates({ updates: [], users: [], chats: [created], date: 0, seq: 0 }),
        missingInvitees: [new Api.MissingInvitee({ userId: bigInt(999) })],
      });
    });

    const result = await service.createGroup({ title: "Partial Group", users: ["@someone"] });

    assert.equal(result.id, "-555");
    assert.deepEqual(result.missingInvitees, ["999"]);
  });

  it("still works if Telegram returns a bare Updates (layer rollback)", async () => {
    const created = makeChat(77, "Legacy");
    const service = makeService(async () => {
      return new Api.Updates({ updates: [], users: [], chats: [created], date: 0, seq: 0 });
    });

    const result = await service.createGroup({ title: "Legacy", users: ["@someone"] });

    assert.equal(result.id, "-77");
  });

  it("keeps throwing when no chat came back at all", async () => {
    const service = makeService(async () => {
      return new Api.messages.InvitedUsers({
        updates: new Api.Updates({ updates: [], users: [], chats: [], date: 0, seq: 0 }),
        missingInvitees: [],
      });
    });

    await assert.rejects(() => service.createGroup({ title: "Doomed", users: ["@someone"] }), /Failed to create group/);
  });

  it("names the declined invitees when no chat came back", async () => {
    const service = makeService(async () => {
      return new Api.messages.InvitedUsers({
        updates: new Api.Updates({ updates: [], users: [], chats: [], date: 0, seq: 0 }),
        missingInvitees: [new Api.MissingInvitee({ userId: bigInt(999) })],
      });
    });

    await assert.rejects(
      () => service.createGroup({ title: "Doomed", users: ["@someone"] }),
      /1 invitee\(s\) declined/,
    );
  });
});

describe("inviteToGroup honours missingInvitees", () => {
  it("reports a declined invite as failed, not invited", async () => {
    const chat = makeChat(10, "Group");
    const service = makeService(
      async (req) => {
        assert.ok(req instanceof Api.messages.AddChatUser, "expected messages.AddChatUser");
        return new Api.messages.InvitedUsers({
          updates: new Api.Updates({ updates: [], users: [], chats: [], date: 0, seq: 0 }),
          missingInvitees: [new Api.MissingInvitee({ userId: bigInt(777) })],
        });
      },
      { entity: chat },
    );

    const result = await service.inviteToGroup("10", ["@blocked"]);

    assert.deepEqual(result.invited, []);
    assert.deepEqual(result.failed, ["@blocked"]);
  });

  it("reports an accepted invite as invited", async () => {
    const chat = makeChat(10, "Group");
    const service = makeService(
      async () =>
        new Api.messages.InvitedUsers({
          updates: new Api.Updates({ updates: [], users: [], chats: [], date: 0, seq: 0 }),
          missingInvitees: [],
        }),
      { entity: chat },
    );

    const result = await service.inviteToGroup("10", ["@ok"]);

    assert.deepEqual(result.invited, ["@ok"]);
    assert.deepEqual(result.failed, []);
  });
});

/**
 * Issue #102: the supergroup exists before anyone is invited, so an invite error must come
 * back next to a successful result (with who was not invited and why), never as the result.
 */
describe("createGroup reports invite failures instead of failing a created group", () => {
  function makeChannel(id: number, title: string): Api.Channel {
    return new Api.Channel({
      id: bigInt(id),
      title,
      photo: new Api.ChatPhotoEmpty(),
      date: 0,
      accessHash: bigInt(1),
      megagroup: true,
    });
  }

  function rpcError(code: string): Error {
    return Object.assign(new Error(`400: ${code}`), { errorMessage: code });
  }

  const usersByName: Record<string, Api.User> = { "@friend": makeUser(101), "@somebot": makeUser(202) };
  const getEntity = async (u: string) => {
    const user = usersByName[u];
    if (!user) throw new Error(`Cannot find any entity corresponding to "${u}"`);
    return user;
  };

  it("returns the supergroup and names the invitee Telegram refused", async () => {
    const channel = makeChannel(9001, "Team");
    const invitedIds: string[] = [];
    const service = makeService(
      async (req) => {
        if (req instanceof Api.channels.CreateChannel) {
          return new Api.Updates({ updates: [], users: [], chats: [channel], date: 0, seq: 0 });
        }
        if (req instanceof Api.channels.InviteToChannel) {
          const ids = req.users.map((u) => (u as Api.InputUser).userId.toString());
          // Telegram fails the whole batch for one bot that refuses groups
          if (ids.includes("202")) throw rpcError("BOT_GROUPS_BLOCKED");
          invitedIds.push(...ids);
          return new Api.messages.InvitedUsers({
            updates: new Api.Updates({ updates: [], users: [], chats: [], date: 0, seq: 0 }),
            missingInvitees: [],
          });
        }
        if (req instanceof Api.messages.ExportChatInvite) throw rpcError("CHAT_ADMIN_REQUIRED");
        throw new Error(`unexpected request ${String(req)}`);
      },
      { getEntity },
    );

    const result = await service.createGroup({
      title: "Team",
      users: ["@friend", "@somebot", "@ghost"],
      supergroup: true,
    });

    assert.equal(result.id, "-1009001");
    assert.equal(result.type, "supergroup");
    assert.deepEqual(invitedIds, ["101"], "the valid user is still invited after the batch failed");
    assert.deepEqual(result.notInvited, [
      { user: "@ghost", reason: "user not found" },
      { user: "@somebot", reason: "BOT_GROUPS_BLOCKED" },
    ]);
  });

  it("keeps a single invite request when nothing fails", async () => {
    const channel = makeChannel(9002, "Quiet");
    let inviteCalls = 0;
    const service = makeService(
      async (req) => {
        if (req instanceof Api.channels.CreateChannel) {
          return new Api.Updates({ updates: [], users: [], chats: [channel], date: 0, seq: 0 });
        }
        if (req instanceof Api.channels.InviteToChannel) {
          inviteCalls++;
          return new Api.messages.InvitedUsers({
            updates: new Api.Updates({ updates: [], users: [], chats: [], date: 0, seq: 0 }),
            missingInvitees: [],
          });
        }
        return undefined;
      },
      { getEntity },
    );

    const result = await service.createGroup({ title: "Quiet", users: ["@friend", "@somebot"], supergroup: true });

    assert.equal(inviteCalls, 1);
    assert.equal(result.notInvited, undefined);
  });

  it("lists unresolvable users for a basic group too", async () => {
    const created = makeChat(4242, "Basic");
    const service = makeService(
      async () =>
        new Api.messages.InvitedUsers({
          updates: new Api.Updates({ updates: [], users: [], chats: [created], date: 0, seq: 0 }),
          missingInvitees: [],
        }),
      { getEntity },
    );

    const result = await service.createGroup({ title: "Basic", users: ["@friend", "@ghost"] });

    assert.equal(result.id, "-4242");
    assert.deepEqual(result.notInvited, [{ user: "@ghost", reason: "user not found" }]);
  });

  it("treats an unknown numeric invitee as not found and still invites the others", async () => {
    // Review r4: the resolver's "Cannot find chat" must count as "user not found".
    const created = makeChat(4243, "Basic");
    let invited: unknown[] = [];
    const service = makeService(
      async (req) => {
        if (req instanceof Api.messages.CreateChat) invited = req.users;
        return new Api.messages.InvitedUsers({
          updates: new Api.Updates({ updates: [], users: [], chats: [created], date: 0, seq: 0 }),
          missingInvitees: [],
        });
      },
      { getEntity },
    );

    const result = await service.createGroup({ title: "Basic", users: ["404", "@friend"] });

    assert.deepEqual(result.notInvited, [{ user: "404", reason: "user not found" }]);
    assert.equal(invited.length, 1);
  });
  it("stops on an account-wide error instead of retrying user by user, and keeps the wait", async () => {
    const channel = makeChannel(9003, "Flooded");
    let inviteCalls = 0;
    const service = makeService(
      async (req) => {
        if (req instanceof Api.channels.CreateChannel) {
          return new Api.Updates({ updates: [], users: [], chats: [channel], date: 0, seq: 0 });
        }
        if (req instanceof Api.channels.InviteToChannel) {
          inviteCalls++;
          throw new FloodWaitError({ request: req, capture: 3600 } as never);
        }
        return undefined;
      },
      { getEntity },
    );

    const result = await service.createGroup({ title: "Flooded", users: ["@friend", "@somebot"], supergroup: true });

    assert.equal(result.id, "-1009003");
    assert.equal(inviteCalls, 1, "a flood wait must not trigger per-user retries");
    assert.deepEqual(result.notInvited, [
      { user: "@friend", reason: "FLOOD_WAIT_3600" },
      { user: "@somebot", reason: "FLOOD_WAIT_3600" },
    ]);
  });

  it("does not call a flood-limited lookup 'user not found' and stops resolving", async () => {
    const channel = makeChannel(9004, "Lookup");
    const looked: string[] = [];
    const service = makeService(
      async (req) => {
        if (req instanceof Api.channels.CreateChannel) {
          return new Api.Updates({ updates: [], users: [], chats: [channel], date: 0, seq: 0 });
        }
        if (req instanceof Api.channels.InviteToChannel) {
          return new Api.messages.InvitedUsers({
            updates: new Api.Updates({ updates: [], users: [], chats: [], date: 0, seq: 0 }),
            missingInvitees: [],
          });
        }
        return undefined;
      },
      {
        getEntity: async (u: string) => {
          looked.push(u);
          if (u === "@somebot") throw new FloodWaitError({ capture: 60 } as never);
          return getEntity(u);
        },
      },
    );

    const result = await service.createGroup({
      title: "Lookup",
      users: ["@friend", "@somebot", "@later"],
      supergroup: true,
    });

    assert.deepEqual(looked, ["@friend", "@somebot"], "no lookups after the flood wait");
    assert.deepEqual(result.notInvited, [
      { user: "@somebot", reason: "FLOOD_WAIT_60" },
      { user: "@later", reason: "FLOOD_WAIT_60" },
    ]);
  });
  it("keeps the lookup error when a basic group cannot be created at all", async () => {
    let created = false;
    const service = makeService(
      async () => {
        created = true;
        return undefined;
      },
      {
        getEntity: async () => {
          throw new FloodWaitError({ capture: 3600 } as never);
        },
      },
    );

    await assert.rejects(
      () => service.createGroup({ title: "Basic", users: ["@friend", "@later"] }),
      /FLOOD_WAIT_3600/,
    );
    assert.equal(created, false, "nothing is created when nobody could be looked up");
  });
});
