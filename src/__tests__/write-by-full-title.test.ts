import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import bigInt from "big-integer";
import { Api } from "teleproto";
import { ChatLookupError, TelegramService } from "../telegram-client.js";
import { registerTools } from "../tools/index.js";

/**
 * "ann" is a part of "Joanna (landlord)": a message to "ann" used to go there, when no username
 * matched and that was the only chat with such letters in its name.
 */
/** Before adding one: it must not send, change, mark as read or spend a quota. */
const READERS = [
  "downloadProfilePhoto",
  "exportStoryLink",
  "getAdminLog",
  "getBoostsList",
  "getBoostsStatus",
  "getBroadcastStats",
  "getChannelUpdates",
  "getChatInfo",
  "getChatMembers",
  "getDiscussionMessage",
  "getFactCheck",
  "getForumTopics",
  "getGroupCallParticipants",
  "getInviteLinks",
  "getMegagroupStats",
  "getMessageButtons",
  "getMessageById",
  "getMessageLink",
  "getMessageReactions",
  "getMessageReadParticipants",
  "getMessages",
  "getMyRole",
  "getOutboxReadDate",
  "getPeerStories",
  "getPollResults",
  "getPollVoters",
  "getProfile",
  "getReplies",
  "getSavedMusic",
  "getSavedStarGifts",
  "getScheduledMessages",
  "getStarsStatus",
  "getStarsSubscriptions",
  "getStarsTransactions",
  "getStoriesArchive",
  "getStoriesById",
  "getStoryViewsList",
  "getTopicMessages",
  "isForum",
  "loadMediaMessage",
  "readChatHistory",
  "resolveInputGroupCall",
  "resolvePeerToRead",
  "searchMessages",
];

type Internals = { client: unknown; connected: boolean };

const group = (id: number, title: string) =>
  new Api.Channel({
    id: bigInt(id),
    accessHash: bigInt(1),
    title,
    megagroup: true,
    photo: new Api.ChatPhotoEmpty(),
    date: 0,
  });

function setup(...titles: string[]) {
  const service = new TelegramService(1, "hash");
  const sent: string[] = [];
  const read: string[] = [];
  let lookups = 0;
  const dialogs = titles.map((title, i) => ({
    title,
    entity: new Api.User({ id: bigInt(i + 10), accessHash: bigInt(1), firstName: title }),
  }));
  const nameOf = (peer: unknown) => (peer as Api.User | undefined)?.firstName ?? String(peer);
  const folder = new Api.DialogFilter({
    id: 2,
    title: new Api.TextWithEntities({ text: "before", entities: [] }),
    pinnedPeers: [],
    includePeers: [new Api.InputPeerUser({ userId: bigInt(10), accessHash: bigInt(1) })],
    excludePeers: [],
  });
  const client: Record<string, unknown> = {
    getEntity: async (ref: unknown) => {
      if (ref instanceof Api.User || ref instanceof Api.Channel) return ref;
      lookups++;
      throw new Error(`No user has "${String(ref)}" as username`);
    },
    getInputEntity: async (peer: unknown) => peer,
    getDialogs: async () => dialogs,
    getMe: async () => new Api.User({ id: bigInt(1), self: true }),
    getMessages: async (peer: unknown, { ids }: { ids?: number[] } = {}) => {
      read.push(nameOf(peer));
      return (ids ?? []).map(
        (id) => new Api.Message({ id, peerId: new Api.PeerUser({ userId: bigInt(10) }), date: 0, message: "" }),
      );
    },
    invoke: async (request: { className: string; peer?: unknown }) => {
      if (request.className === "messages.GetDialogFilters") return { filters: [folder] };
      if (request.className === "messages.Search") read.push(nameOf(request.peer));
      else sent.push(request.className);
      return new Api.Updates({ updates: [], users: [], chats: [], date: 0, seq: 0 });
    },
  };
  // Whatever else is called on the client does something.
  for (const name of ["sendMessage", "editMessage", "deleteMessages", "forwardMessages", "pinMessage", "markAsRead"]) {
    client[name] = async (peer: unknown) => {
      sent.push(name === "sendMessage" ? nameOf(peer) : name);
      return { id: 1 };
    };
  }
  Object.assign(service as unknown as Internals, { connected: true, client });
  const asGroups = () => {
    for (const d of dialogs) Object.assign(d, { entity: group(10, d.title) });
  };
  /** A chat that turns up later: as a dialog, or as the owner of the username. */
  const add = (title: string, id: number) => {
    dialogs.push({ title, entity: new Api.User({ id: bigInt(id), accessHash: bigInt(1), firstName: title }) });
  };
  const own = (username: string, id: number) => {
    const user = new Api.User({ id: bigInt(id), accessHash: bigInt(1), firstName: "Stranger", username });
    client.getEntity = async (ref: unknown) => {
      if (String(ref).toLowerCase() === username) return user;
      if (ref instanceof Api.User) return ref;
      throw new Error(`No user has "${String(ref)}" as username`);
    };
  };
  const rename = (i: number, title: string) => {
    const { id, accessHash } = dialogs[i].entity;
    dialogs[i] = { title, entity: new Api.User({ id, accessHash, firstName: title }) };
  };
  const remove = (i: number) => void dialogs.splice(i, 1);
  /** The next list of dialogs is made only when it is let through. */
  const holdNextDialogs = () => {
    let show = () => {};
    let ask = () => {};
    const asked = new Promise<void>((resolve) => (ask = resolve));
    const shown = new Promise<void>((resolve) => (show = resolve));
    client.getDialogs = async () => {
      client.getDialogs = async () => dialogs;
      ask();
      await shown;
      return dialogs;
    };
    return { asked, show: () => show() };
  };
  return { service, asGroups, add, own, rename, remove, holdNextDialogs, sent, read, lookups: () => lookups };
}

const refusal = async (action: Promise<unknown>) => {
  const err = await action.then(
    () => assert.fail("it was done"),
    (e: unknown) => e,
  );
  assert.ok(err instanceof ChatLookupError, String(err));
  return (err as Error).message;
};

describe("sending and changing takes a chat by its full name only", () => {
  it("a part of a name is refused, naming the chat and its ID", async () => {
    for (const [ref, title] of [
      ["ann", "Joanna (landlord)"],
      ["анна", "Марианна Бухгалтерия"],
      ["newshub", "Newshub Desk"],
    ]) {
      const t = setup(title, "Mom");
      const message = await refusal(t.service.sendMessage(ref, "hi"));
      assert.ok(message.startsWith(`There is no chat "${ref}". Nothing was done`), message);
      assert.ok(message.endsWith(`\n  ${title} (10)`), message);
      assert.deepEqual(t.sent, []);
    }
  });

  it("the full name works in any case, also next to longer ones", async () => {
    const t = setup("Joanna", "Anna", "Anna Work");
    await t.service.sendMessage("anna", "hi");
    assert.deepEqual(t.sent, ["Anna"]);
  });

  it("other changes are refused as well, and by the full name they reach the chat", async () => {
    const changes: Record<string, (s: TelegramService, chat: string) => Promise<unknown>> = {
      editMessage: (s, chat) => s.editMessage(chat, 1, "x"),
      deleteMessages: (s, chat) => s.deleteMessages(chat, [1]),
      forwardTo: (s, chat) => s.forwardMessage("me", chat, [1]),
      forwardFrom: (s, chat) => s.forwardMessage(chat, "me", [1]),
      pinMessage: (s, chat) => s.pinMessage(chat, 1),
      markAsRead: (s, chat) => s.markAsRead(chat),
      leaveGroup: (s, chat) => s.leaveGroup(chat),
      sendReaction: (s, chat) => s.sendReaction(chat, 1, "👍"),
      muteChat: (s, chat) => s.muteChat(chat, 0),
      // Named like reading, but they mark as read or spend a quota.
      getUnreadMentions: (s, chat) => s.getUnreadMentions(chat, 5),
      getUnreadReactions: (s, chat) => s.getUnreadReactions(chat, 5),
      translateText: (s, chat) => s.translateText(chat, [1], "en"),
      transcribeAudio: (s, chat) => s.transcribeAudio(chat, 1),
    };
    for (const [name, change] of Object.entries(changes)) {
      const [part, full] = [setup("Joanna"), setup("Joanna")];
      if (name === "leaveGroup") for (const t of [part, full]) t.asGroups();
      await part.service.getMessages("ann", 5); // what reading has found is no way around
      assert.match(await refusal(change(part.service, "ann")), /^There is no chat "ann"/, name);
      assert.deepEqual(part.sent, [], name);
      await change(full.service, "joanna").catch(() => {}); // the stub answers nothing useful
      assert.ok(full.sent.length > 0, name);
    }
  });

  it("is final, whatever words the titles have", async () => {
    for (const title of ["Joanna network", "Joanna internal", "Joanna flood_wait_1", "Joanna CHANNEL_INVALID"]) {
      const t = setup(title);
      assert.match(await refusal(t.service.sendMessage("ann", "hi")), /^There is no chat "ann"/, title);
      assert.equal(t.lookups(), 1, `${title}: asked once`);
      assert.match(
        await refusal(t.service.editFolder(2, { removePeers: ["ann"], title: "after" })),
        /^There is no chat "ann"/,
        title,
      );
      assert.deepEqual(t.sent, []);
    }
    const twins = setup("Ann network", "Ann network");
    assert.match(await refusal(twins.service.sendMessage("ann network", "hi")), /^Multiple chats match/);
    assert.equal(twins.lookups(), 1);
  });

  it("reading still takes a part of a name, and does not open the way for sending", async () => {
    const t = setup("Joanna");
    await t.service.getMessages("ann", 5);
    await t.service.getMessages("ann", 5);
    assert.deepEqual(t.read, ["Joanna", "Joanna"]);
    assert.equal(t.lookups(), 1, "reading again asks Telegram nothing");
    await refusal(t.service.sendMessage("ann", "hi"));
    assert.deepEqual(t.sent, []);
    await t.service.getMessages("ann", 5);
    await t.service.getMessageById("ann", 1);
    await t.service.searchMessages("ann", "x", 5);
    assert.equal(t.read.length, 5);
  });

  it("an answer to a chat read by a part of its name does not go to a newcomer called so", async () => {
    const newcomers: Array<[string, (t: ReturnType<typeof setup>) => void]> = [
      ["Ann (42)", (t) => t.add("Ann", 42)],
      ["Stranger (@ann) (42)", (t) => t.own("ann", 42)],
    ];
    for (const [shown, appear] of newcomers) {
      const t = setup("Joanna");
      await t.service.getMessages("ann", 5);
      appear(t);
      for (const attempt of [1, 2]) {
        const ref = attempt === 1 ? "ann" : "ANN";
        const message = await refusal(t.service.sendMessage(ref, "hi"));
        assert.ok(message.startsWith(`Multiple chats match "${ref}". Nothing was done`), message);
        assert.ok(message.endsWith(`\n  Joanna (10)\n  ${shown}`), message);
        await t.service.getMessages("ann", 5); // still the chat that was read
      }
      assert.deepEqual([t.sent, t.read], [[], ["Joanna", "Joanna", "Joanna"]]);

      const unread = setup("Joanna");
      appear(unread);
      await unread.service.sendMessage("ann", "hi");
      assert.deepEqual(unread.sent, [shown.split(" ")[0]], "nothing else was read under this name");
    }
  });

  it("nor when a second reading call, begun at the same time, has found the newcomer", async () => {
    const t = setup("Joanna");
    const late = t.holdNextDialogs();
    const second = t.service.getMessages("ann", 5);
    await late.asked;
    await t.service.getMessages("ann", 5);
    t.add("Ann", 42);
    late.show();
    await second;
    assert.deepEqual(t.read, ["Joanna", "Ann"]);
    assert.match(
      await refusal(t.service.sendMessage("ann", "hi")),
      /^Multiple chats match "ann".*\n {2}Joanna \(10\)\n {2}Ann \(42\)$/s,
    );
    assert.deepEqual(t.sent, []);
  });

  it("nor when calls at the same time have read two chats by the same part", async () => {
    const t = setup("Joanna");
    const late = t.holdNextDialogs();
    const second = t.service.getMessages("ann", 5);
    await late.asked;
    await t.service.getMessages("ann", 5);
    t.remove(0);
    t.add("Hannah", 42);
    late.show();
    await second;
    t.rename(0, "Ann");
    assert.match(
      await refusal(t.service.sendMessage("ann", "hi")),
      /^Multiple chats match "ann".*\n {2}Joanna \(10\)\n {2}Ann \(42\)$/s,
    );
    assert.deepEqual([t.sent, t.read], [[], ["Joanna", "Hannah"]]);
  });

  it("the chat that was read is written to once it is called so itself", async () => {
    const t = setup("Joanna");
    await t.service.getMessages("ann", 5);
    t.rename(0, "Ann");
    await t.service.sendMessage("ann", "hi");
    assert.equal(t.sent.length, 1);
  });

  it("a tool passes the refusal on, though it takes other errors with such words for a missing Premium", async () => {
    type Handler = (args: unknown) => Promise<{ content: { text: string }[] }>;
    const ask = async (service: TelegramService, name: string, args: unknown) => {
      const tools = new Map<string, Handler>();
      const server = { registerTool: (tool: string, _config: unknown, handler: Handler) => tools.set(tool, handler) };
      registerTools(server as unknown as McpServer, service);
      return (await tools.get(name)?.(args))?.content[0].text ?? "";
    };
    const args = { chatId: "ann", messageIds: [1], toLang: "en" };
    const t = setup("Joanna Premium");
    assert.match(await ask(t.service, "telegram-translate-message", args), /no chat "ann"[\s\S]*Joanna Premium \(10\)/);
    assert.deepEqual(t.sent, []);
    const views = await ask(setup("Ann Premium", "Ann Premium").service, "telegram-get-story-views", {
      chat: "ann premium",
      storyId: 1,
    });
    assert.match(views, /Multiple chats match/);
    const paid = setup("Ann");
    (paid.service as unknown as { client: { invoke: unknown } }).client.invoke = async () => {
      throw new Error("PREMIUM_ACCOUNT_REQUIRED");
    };
    assert.match(await ask(paid.service, "telegram-translate-message", args), /requires Telegram Premium/);
  });

  it("several similar chats are all named, up to ten", async () => {
    const few = await refusal(setup("Joanna", "Hanna").service.sendMessage("ann", "hi"));
    assert.match(few, /Joanna \(10\)\n {2}Hanna \(11\)$/);
    const many = setup(...Array.from({ length: 13 }, (_, i) => `Joanna ${i}`));
    const message = await refusal(many.service.sendMessage("ann", "hi"));
    assert.equal(message.split("\n").length, 12);
    assert.match(message, /\n {2}and 3 more$/);
  });

  it("a name that is nowhere is not found, as before", async () => {
    assert.match(await refusal(setup("Mom").service.sendMessage("ann", "hi")), /^Cannot find chat "ann"/);
  });

  it("a part of a name is enough only for these methods, which leave no trace", () => {
    const source = readFileSync(new URL("../telegram-client.ts", import.meta.url), "utf8");
    const byPart = new Set<string>();
    let method = "";
    for (const line of source.split("\n")) {
      method = /^ {2}(?:private )?async \*?(\w+)\(/.exec(line)?.[1] ?? method;
      if (/["']part["']\)|this\.resolvePeerToRead\(/.test(line)) byPart.add(method);
    }
    assert.deepEqual([...byPart].sort(), READERS);
  });
});
