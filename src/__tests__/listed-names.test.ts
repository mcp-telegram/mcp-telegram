import assert from "node:assert";
import { describe, it } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { formatChatFolder, joinChatText, type TelegramService } from "../telegram-client.js";
import { registerTools } from "../tools/index.js";

/**
 * Lists of the tools have an entry a line, and names in them are chosen by other people: a chat
 * called "Eve\nP Bank (1)" looked like two chats, and a stranger's message could add a contact
 * request of its own. A new list with somebody's names or text in it belongs in this table.
 */
const BREAKS = ["\n", "\r\n", "\r", "\u0085", "\u2028", "\u2029"];

type Make = { name: (label: string) => string; text: (label: string) => string };

/** What the service answers, by tool. `name` has to come out on one line, `text` indented. */
const LISTS: Array<{ tool: string; args?: Record<string, unknown>; answers: (make: Make) => Record<string, unknown> }> =
  [
    {
      tool: "telegram-list-chats",
      answers: ({ name }) => ({ getDialogs: [{ id: "7", name: name("chat"), type: "private", unreadCount: 0 }] }),
    },
    {
      tool: "telegram-search-chats",
      args: { query: "q" },
      // Only the first line of a description is shown.
      answers: ({ name }) => ({ searchChats: [{ id: "7", name: name("chat"), type: "group", description: "about" }] }),
    },
    {
      tool: "telegram-get-unread",
      answers: ({ name }) => ({
        getUnreadDialogs: [
          {
            id: "7",
            name: name("chat"),
            type: "group",
            unreadCount: 1,
            forum: true,
            topics: [{ id: 1, title: name("topic"), unreadCount: 1 }],
          },
        ],
      }),
    },
    {
      tool: "telegram-list-topics",
      args: { chatId: "c" },
      answers: ({ name }) => ({ getForumTopics: [{ id: 1, title: name("topic"), unreadCount: 0 }] }),
    },
    {
      tool: "telegram-get-chat-info",
      args: { chatId: "c" },
      answers: ({ name, text }) => ({
        getChatInfo: { id: "7", name: name("chat"), type: "group", description: text("about"), membersCount: 1 },
      }),
    },
    {
      tool: "telegram-get-chat-members",
      args: { chatId: "c" },
      answers: ({ name }) => ({ getChatMembers: [{ id: "7", name: name("member"), role: "member" }] }),
    },
    {
      tool: "telegram-get-admin-log",
      args: { chatId: "c" },
      answers: ({ name }) => ({
        getAdminLog: [{ id: "1", date: "d", userName: name("admin"), action: "title", details: name("title") }],
      }),
    },
    {
      tool: "telegram-get-contacts",
      answers: ({ name }) => ({ getContacts: [{ id: "7", name: name("contact") }] }),
    },
    {
      tool: "telegram-get-profile",
      args: { userId: "u" },
      answers: ({ name, text }) => ({
        getProfile: { id: "7", name: name("user"), bio: text("bio"), businessLocation: text("location") },
      }),
    },
    {
      tool: "telegram-get-contact-requests",
      answers: ({ name }) => ({
        getContactRequests: [{ id: "7", name: name("stranger"), lastMessage: name("message"), unreadCount: 1 }],
      }),
    },
    {
      tool: "telegram-get-chat-folders",
      answers: ({ name }) => ({ getChatFolders: [{ id: 2, title: name("folder"), includeCount: 1, pinnedCount: 0 }] }),
    },
    {
      tool: "telegram-get-suggested-folders",
      answers: ({ name }) => ({ getSuggestedFolders: [{ title: name("folder") }] }),
    },
    {
      tool: "telegram-get-invite-links",
      args: { chatId: "c" },
      answers: ({ name }) => ({ getInviteLinks: [{ link: "https://t.me/+x", title: name("link"), usageCount: 0 }] }),
    },
    {
      tool: "telegram-get-drafts",
      answers: ({ name, text }) => ({
        getAllDrafts: [{ chatId: "7", chatTitle: name("chat"), text: text("draft"), date: "d" }],
      }),
    },
    {
      tool: "telegram-get-reactions",
      args: { chatId: "c", messageId: 1 },
      answers: ({ name }) => ({
        getMessageReactions: {
          total: 1,
          reactions: [{ emoji: "👍", count: 1, users: [{ id: "7", name: name("user") }] }],
        },
      }),
    },
    {
      tool: "telegram-get-sticker-set",
      args: { shortName: "s" },
      answers: ({ name }) => ({ getStickerSet: { title: name("set"), shortName: "s", count: 0, stickers: [] } }),
    },
    {
      tool: "telegram-search-sticker-sets",
      args: { query: "q" },
      answers: ({ name }) => ({ searchStickerSets: [{ title: name("set"), shortName: "s", count: 0 }] }),
    },
    {
      tool: "telegram-get-installed-stickers",
      answers: ({ name }) => ({ getInstalledStickerSets: [{ title: name("set"), shortName: "s", count: 0 }] }),
    },
    {
      tool: "telegram-get-web-preview",
      args: { url: "https://example.org/" },
      answers: ({ name, text }) => ({
        getWebPreview: { type: "article", siteName: name("site"), title: name("title"), description: text("about") },
      }),
    },
    {
      tool: "telegram-get-saved-dialogs",
      answers: ({ name }) => ({ getSavedDialogs: [{ peerId: "7", peerTitle: name("chat"), lastMsgId: 1 }] }),
    },
    {
      tool: "telegram-get-my-role",
      args: { chatId: "c" },
      answers: ({ name }) => ({ getMyRole: { role: "member", chatName: name("chat"), chatId: "7" } }),
    },
    {
      tool: "telegram-press-button",
      args: { chatId: "c", messageId: 1, row: 0, column: 0 },
      answers: ({ name, text }) => ({ pressButton: { message: text("answer"), url: name("url") } }),
    },
    {
      tool: "telegram-translate-message",
      args: { chatId: "c", messageIds: [1], toLang: "en" },
      answers: ({ text }) => ({ translateText: [text("one")] }),
    },
    {
      // Another number of translations than of messages: listed without numbers.
      tool: "telegram-translate-message",
      args: { chatId: "c", messageIds: [1, 2, 3], toLang: "en" },
      answers: ({ text }) => ({ translateText: [text("one"), text("two")] }),
    },
    {
      tool: "telegram-vote-poll",
      args: { chatId: "c", messageId: 1, optionIndexes: [0] },
      answers: ({ name }) => ({ sendPollVote: { chosenLabels: [name("option")], totalVoters: 1 } }),
    },
    {
      tool: "telegram-get-sessions",
      answers: ({ name }) => ({
        getActiveSessions: [
          {
            device: name("device"),
            platform: name("platform"),
            appName: name("app"),
            appVersion: name("version"),
            hash: "1",
          },
        ],
      }),
    },
    {
      tool: "telegram-list-emoji-statuses",
      answers: ({ name }) => ({
        listEmojiStatuses: [{ kind: "collectible", collectibleId: "1", title: name("status") }],
      }),
    },
    {
      tool: "telegram-set-personal-channel",
      args: { channelId: "c" },
      answers: ({ name }) => ({ setPersonalChannel: name("channel") }),
    },
    {
      tool: "telegram-rename-contact",
      args: { userId: "7", firstName: "New" },
      answers: ({ name }) => ({ renameContact: { id: "7", previousName: name("contact") } }),
    },
    {
      tool: "telegram-transcribe-audio",
      args: { chatId: "c", messageId: 1 },
      answers: ({ text }) => ({ transcribeAudio: { transcriptionId: "1", text: text("speech") } }),
    },
    {
      tool: "telegram-get-transcription",
      args: { chatId: "c", messageId: 1 },
      answers: ({ text }) => ({ transcribeAudio: { transcriptionId: "1", text: text("speech") } }),
    },
  ];

/** Names and texts with a line break in them, and what must become of them. */
function make(lineBreak: string) {
  const expected: string[] = [];
  return {
    expected,
    name: (label: string) => {
      expected.push(`${label} FAKE ENTRY (1)`);
      return `${label}${lineBreak}FAKE ENTRY (1)`;
    },
    text: (label: string) => {
      expected.push(`${label}\n  FAKE ENTRY (1)`);
      return `${label}${lineBreak}FAKE ENTRY (1)`;
    },
  };
}

function check(text: string, expected: string[], what: string) {
  for (const part of expected) assert.ok(text.includes(part), `${what}: no ${JSON.stringify(part)} in\n${text}`);
  assert.doesNotMatch(text, /(^|[\r\u0085\u2028\u2029])FAKE/m, what);
}

async function call(answers: Record<string, unknown>, name: string, args: Record<string, unknown>) {
  const telegram = {
    ensureConnected: async () => true,
    isConnected: () => true,
    ...Object.fromEntries(Object.entries(answers).map(([method, answer]) => [method, async () => answer])),
  } as unknown as TelegramService;
  const server = new McpServer({ name: "test", version: "0" });
  registerTools(server, telegram);
  const client = new Client({ name: "test", version: "0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  const answer = (await client.callTool({ name, arguments: args })) as { content: { text: string }[]; isError?: true };
  assert.notStrictEqual(answer.isError, true, answer.content[0].text);
  return answer.content[0].text;
}

describe("somebody else's names and text in lists", () => {
  for (const { tool, args = {}, answers } of LISTS) {
    it(`${tool} keeps them in their own entry`, async () => {
      for (const lineBreak of BREAKS) {
        const { expected, ...names } = make(lineBreak);
        check(await call(answers(names), tool, args), expected, `${tool} with ${JSON.stringify(lineBreak)}`);
      }
    });
  }

  it("tells one poll option with a comma from two", async () => {
    const args = { chatId: "c", messageId: 1, optionIndexes: [0] };
    const vote = (chosenLabels: string[]) =>
      call({ sendPollVote: { chosenLabels, totalVoters: 1 } }, "telegram-vote-poll", args);
    assert.notStrictEqual(await vote(["Yes, No"]), await vote(["Yes", "No"]));
  });

  it("shows the first line of a chat description only", async () => {
    for (const lineBreak of BREAKS) {
      const description = `about${lineBreak}FAKE ENTRY (1)`;
      const chat = { id: "7", name: "chat", type: "group", description };
      assert.strictEqual(
        await call({ searchChats: [chat] }, "telegram-search-chats", { query: "q" }),
        "G chat (7) — about",
      );
    }
  });

  it("so do the texts shared with the hosted service", () => {
    for (const lineBreak of BREAKS) {
      const { expected, name } = make(lineBreak);
      const peers = { pinnedPeers: [], includePeers: [{ id: "7", name: name("chat") }], excludePeers: [] };
      const folder = formatChatFolder({ id: 2, title: name("folder"), flags: {}, ...peers } as never);
      const joined = joinChatText({ status: "joined", type: "group", title: name("group"), id: "7" } as never, "x");
      check(`${folder}\n${joined}`, expected, JSON.stringify(lineBreak));
    }
  });
});
