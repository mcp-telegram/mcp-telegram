import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { TelegramService } from "../telegram-client.js";
import { fail, ok, oneLine, READ_ONLY, requireConnection, WRITE } from "./shared.js";

export function registerStickerTools(server: McpServer, telegram: TelegramService) {
  server.registerTool(
    "telegram-get-sticker-set",
    {
      description:
        'Get all stickers from a sticker set by its short name. Returns each sticker with index, emoji and document ID. The index identifies the sticker in telegram-send-sticker. For a custom emoji set, send an emoji in a message with parseMode=html: <tg-emoji emoji-id="ID">E</tg-emoji>, where E is the emoji listed next to that ID; Telegram ignores the custom emoji if E differs (needs Telegram Premium).',
      inputSchema: {
        shortName: z
          .string()
          .describe(
            "Short name of the sticker set (e.g. 'AnimatedEmojis', 'HotCherry'). Find names via telegram-search-sticker-sets, telegram-get-installed-stickers or from t.me/addstickers/<shortName> and t.me/addemoji/<shortName> links",
          ),
      },
      annotations: READ_ONLY,
    },
    async ({ shortName }) => {
      const err = await requireConnection(telegram);
      if (err) return fail(new Error(err));

      try {
        const set = await telegram.getStickerSet(shortName);
        const lines: string[] = [];
        lines.push(`📦 ${oneLine(set.title)} (${set.shortName})`);
        lines.push(`${set.count} stickers`);
        lines.push("");

        for (let i = 0; i < set.stickers.length; i++) {
          const s = set.stickers[i];
          lines.push(`[${i}] ${s.emoji} id=${s.id}`);
        }

        lines.push("");
        lines.push(
          set.emojis
            ? `Send a custom emoji: telegram-send-message(chatId, text='<tg-emoji emoji-id="ID">E</tg-emoji>', parseMode="html"), where E is the emoji listed next to that ID`
            : `Send a sticker: telegram-send-sticker(chatId, stickerSet="${set.shortName}", index=N)`,
        );
        return ok(lines.join("\n"));
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "telegram-search-sticker-sets",
    {
      description: "Search for sticker sets by name or keyword. Returns the short names of matching sticker packs.",
      inputSchema: {
        query: z.string().describe("Search query (e.g. 'cat', 'love', 'pepe', 'anime')"),
      },
      annotations: READ_ONLY,
    },
    async ({ query }) => {
      const err = await requireConnection(telegram);
      if (err) return fail(new Error(err));

      try {
        const sets = await telegram.searchStickerSets(query);
        if (sets.length === 0) {
          return ok(`No sticker sets found for "${query}". Try different keywords.`);
        }
        const lines: string[] = [];
        lines.push(`Found ${sets.length} sticker set(s) for "${query}":\n`);
        for (const set of sets) {
          lines.push(`• ${oneLine(set.title)} — ${set.count} stickers`);
          lines.push(`  Short name: ${set.shortName}`);
        }
        lines.push("");
        lines.push("Use telegram-get-sticker-set(shortName) to see individual stickers.");
        return ok(lines.join("\n"));
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "telegram-get-installed-stickers",
    {
      description:
        "List all sticker sets installed by the user. Returns pack titles and short names. Set emoji=true to list installed custom emoji sets instead.",
      inputSchema: {
        emoji: z.boolean().optional().describe("List custom emoji sets instead of sticker sets"),
      },
      annotations: READ_ONLY,
    },
    async ({ emoji }) => {
      const err = await requireConnection(telegram);
      if (err) return fail(new Error(err));

      try {
        const sets = await telegram.getInstalledStickerSets(emoji);
        if (sets.length === 0) {
          return ok("No sticker sets installed.");
        }
        const lines: string[] = [];
        lines.push(`${sets.length} installed sticker set(s):\n`);
        for (const set of sets) {
          lines.push(`• ${oneLine(set.title)} — ${set.count} stickers`);
          lines.push(`  Short name: ${set.shortName}`);
        }
        return ok(lines.join("\n"));
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "telegram-send-sticker",
    {
      description:
        "Send a sticker from a sticker set to a chat. The sticker is identified by the set's short name and its index in that set, as listed by telegram-get-sticker-set.",
      inputSchema: {
        chatId: z.string().describe("Chat ID or username"),
        stickerSet: z.string().describe("Short name of the sticker set (e.g. 'HotCherry')"),
        index: z
          .number()
          .int()
          .nonnegative()
          .describe("Index of the sticker in the set (0-based, get from telegram-get-sticker-set)"),
        replyTo: z.number().int().optional().describe("Message ID to reply to"),
      },
      annotations: WRITE,
    },
    async ({ chatId, stickerSet, index, replyTo }) => {
      const err = await requireConnection(telegram);
      if (err) return fail(new Error(err));

      try {
        await telegram.sendSticker(chatId, stickerSet, index, replyTo);
        return ok(`Sticker sent from "${stickerSet}" [${index}] to ${chatId}`);
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "telegram-get-recent-stickers",
    {
      description: "Get recently used stickers. Returns each sticker with its list index and associated emoji",
      inputSchema: {},
      annotations: READ_ONLY,
    },
    async () => {
      const err = await requireConnection(telegram);
      if (err) return fail(new Error(err));

      try {
        const stickers = await telegram.getRecentStickers();
        if (stickers.length === 0) {
          return ok("No recent stickers.");
        }
        const lines: string[] = [];
        lines.push(`${stickers.length} recent sticker(s):\n`);
        for (let i = 0; i < stickers.length; i++) {
          lines.push(`[${i}] ${stickers[i].emoji}`);
        }
        return ok(lines.join("\n"));
      } catch (e) {
        return fail(e);
      }
    },
  );
}
