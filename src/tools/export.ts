import { type FileHandle, open, truncate, unlink } from "node:fs/promises";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  buildDefaultExportPath,
  DEFAULT_EXPORT_LIMIT,
  formatJsonlRecord,
  formatMarkdownHeader,
  formatMarkdownMessage,
  MAX_EXPORT_LIMIT,
  validateExportOptions,
} from "../export-format.js";
import { writeAll } from "../media-transfer.js";
import type { TelegramService } from "../telegram-client.js";
import { prepareWritablePath } from "./file-access.js";
import { fail, ok, READ_ONLY, requireConnection } from "./shared.js";

export function registerExportTools(server: McpServer, telegram: TelegramService) {
  server.registerTool(
    "telegram-export-chat",
    {
      annotations: READ_ONLY,
      description:
        "Stream one chat's history newest-first to a local JSONL or Markdown file without changing Telegram read state. " +
        "Defaults to the OS temp folder. The allowed folders policy applies and existing files are preserved. " +
        "Optional inclusive from/to bounds accept ISO 8601 or Unix seconds. Limit defaults to 1000 and is capped at 10000. " +
        "Returns only the written path and message count.",
      inputSchema: {
        chatId: z.string().min(1).describe("Chat ID or username (e.g. @username or numeric ID)"),
        format: z.enum(["jsonl", "markdown"]).describe("Output format: 'jsonl' or 'markdown'"),
        outputPath: z
          .string()
          .optional()
          .describe(
            "Absolute destination in an allowed folder. Omit to generate a file in the OS temp folder. Existing files are preserved via numbered names.",
          ),
        from: z
          .union([z.string(), z.number()])
          .optional()
          .describe("Inclusive start: ISO 8601 or Unix seconds. A date alone starts at 00:00:00Z."),
        to: z
          .union([z.string(), z.number()])
          .optional()
          .describe("Inclusive end: ISO 8601 or Unix seconds. A date alone ends at 23:59:59Z."),
        limit: z
          .number()
          .int()
          .min(1)
          .max(MAX_EXPORT_LIMIT)
          .default(DEFAULT_EXPORT_LIMIT)
          .describe("Maximum number of newest matching messages to export (default 1000, max 10000)"),
      },
    },
    async ({ chatId, format, outputPath, from, to, limit }) => {
      let reservedPath: string | undefined;
      let handle: FileHandle | undefined;
      try {
        const validated = validateExportOptions({ chatId, format, from, to, limit });
        if (outputPath !== undefined && typeof outputPath !== "string") throw new Error("outputPath must be a string");
        const connectionError = await requireConnection(telegram);
        if (connectionError) return fail(new Error(connectionError));

        const candidate = outputPath ?? buildDefaultExportPath(validated.chatId, validated.format);
        reservedPath = await prepareWritablePath(candidate, telegram.credentialFiles);
        const file = await open(reservedPath, "w", 0o600);
        handle = file;
        const write = (text: string) =>
          writeAll((buffer, offset, length) => file.write(buffer, offset, length), Buffer.from(text));

        const markdown = validated.format === "markdown";
        const formatMessage = markdown ? formatMarkdownMessage : formatJsonlRecord;
        if (markdown) await write(formatMarkdownHeader(validated.chatId));

        let count = 0;
        for await (const batch of telegram.iterateChatHistory(validated.chatId, validated)) {
          await write(batch.map(formatMessage).join(""));
          count += batch.length;
        }
        await file.close();
        return ok(JSON.stringify({ path: reservedPath, count }));
      } catch (error) {
        if (reservedPath !== undefined) {
          // Clear any written data and close before unlinking, including on Windows.
          if (handle) {
            await handle.truncate(0).catch(() => {});
            await handle.close().catch(() => {});
          }
          await truncate(reservedPath, 0).catch(() => {});
          await unlink(reservedPath).catch(() => {});
        }
        return fail(error);
      }
    },
  );
}
