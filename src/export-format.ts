import { tmpdir } from "node:os";
import { join } from "node:path";
import type { MessageMediaInfo } from "./telegram-client.js";
import { formatMedia, formatReactions, oneLine, sanitize } from "./tools/shared.js";

export type ExportFormat = "jsonl" | "markdown";
export const DEFAULT_EXPORT_LIMIT = 1000;
export const MAX_EXPORT_LIMIT = 10_000;
export const EXPORT_BATCH_SIZE = 100;

/**
 * Our own error, not `signal.reason`: after a client timeout the reason says "timed out",
 * which the rate limiter would take for a network fault and retry. A TimeoutError comes from
 * the time budget of the `serve` daemon (src/master.ts).
 */
const exportCancelled = (signal: AbortSignal) =>
  new Error(
    signal.reason instanceof Error && signal.reason.name === "TimeoutError"
      ? "Export stopped: it did not fit into the time allowed for one call. Use a smaller limit or a shorter from/to range."
      : "Export cancelled by the client",
  );

export function throwIfExportCancelled(signal?: AbortSignal): void {
  if (signal?.aborted) throw exportCancelled(signal);
}

/** Wait for `work`, but give up at once when the call is cancelled, e.g. in the middle of a flood wait. */
export async function untilExportCancelled<T>(work: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return work;
  let onAbort = () => {};
  const cancelled = new Promise<never>((_, reject) => {
    onAbort = () => reject(exportCancelled(signal));
    if (signal.aborted) onAbort();
    else signal.addEventListener("abort", onAbort, { once: true });
  });
  try {
    return await Promise.race([work, cancelled]);
  } finally {
    signal.removeEventListener("abort", onAbort);
  }
}

export interface ExportMessageRecord {
  id: number;
  date: string;
  sender: string;
  text: string;
  replyTo?: number;
  media?: MessageMediaInfo;
  reactions?: { emoji: string; count: number; me: boolean }[];
}

export interface ValidatedExportOptions {
  chatId: string;
  format: ExportFormat;
  from?: number;
  to?: number;
  limit: number;
}

export function parseExportDateBound(value: unknown, bound: "from" | "to"): number {
  const invalid = () => new Error(`${bound} must be a valid ISO 8601 date or a non-negative integer Unix timestamp`);
  if (typeof value === "number" && Number.isInteger(value) && value >= 0) return value;
  if (typeof value !== "string") throw invalid();

  const match = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(Z|[+-]\d{2}:\d{2})?)?$/.exec(
    value.trim(),
  );
  if (!match) throw invalid();
  const [, year, month, day, hours, minutes, seconds = "0", fraction = "", zone = "Z"] = match;
  const date = new Date(0);
  date.setUTCFullYear(Number(year), Number(month) - 1, Number(day));
  if (
    date.getUTCFullYear() !== Number(year) ||
    date.getUTCMonth() !== Number(month) - 1 ||
    date.getUTCDate() !== Number(day)
  ) {
    throw invalid();
  }
  const midnight = date.getTime() / 1000;
  if (hours === undefined) return midnight + (bound === "to" ? 86_399 : 0);

  const hour = Number(hours);
  const minute = Number(minutes);
  const second = Number(seconds);
  const offsetHours = zone === "Z" ? 0 : Number(zone.slice(1, 3));
  const offsetMinutes = zone === "Z" ? 0 : Number(zone.slice(4));
  if (hour > 23 || minute > 59 || second > 59 || offsetHours > 23 || offsetMinutes > 59) throw invalid();
  const offset = (offsetHours * 60 + offsetMinutes) * 60 * (zone.startsWith("-") ? -1 : 1);
  const timestamp = midnight + hour * 3600 + minute * 60 + second - offset;
  if (timestamp < 0) throw invalid();
  // Round the fractional part separately to preserve sub-millisecond lower bounds.
  return timestamp + (bound === "from" && /[1-9]/.test(fraction) ? 1 : 0);
}

export function validateExportOptions(raw: {
  chatId: unknown;
  format: unknown;
  from?: unknown;
  to?: unknown;
  limit?: unknown;
}): ValidatedExportOptions {
  const { chatId, format } = raw;
  const limit = raw.limit === undefined ? DEFAULT_EXPORT_LIMIT : raw.limit;
  if (typeof chatId !== "string" || !chatId.trim()) throw new Error("chatId must be a non-empty string");
  if (format !== "jsonl" && format !== "markdown") throw new Error("format must be jsonl or markdown");
  if (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > MAX_EXPORT_LIMIT) {
    throw new Error(`limit must be an integer between 1 and ${MAX_EXPORT_LIMIT}`);
  }
  const from = raw.from === undefined ? undefined : parseExportDateBound(raw.from, "from");
  const to = raw.to === undefined ? undefined : parseExportDateBound(raw.to, "to");
  if (from !== undefined && to !== undefined && from > to) throw new Error("from must be at or before to");
  return { chatId: chatId.trim(), format, from, to, limit };
}

export function buildDefaultExportPath(
  chatId: string,
  format: ExportFormat,
  now = new Date(),
  baseDir = tmpdir(),
): string {
  const safeChat = chatId
    .replace(/^@/, "")
    .replace(/[^a-zA-Z0-9_-]/g, "_")
    .replace(/_+/g, "_")
    .replace(/-+/g, "-")
    .replace(/^[_-]+/, "")
    .slice(0, 48)
    .replace(/[_-]+$/, "");
  const stamp = now.toISOString().replace(/[:.]/g, "-");
  return join(baseDir, `telegram-export-${safeChat || "chat"}-${stamp}.${format === "jsonl" ? "jsonl" : "md"}`);
}

export function formatJsonlRecord(msg: ExportMessageRecord): string {
  const { id, date, sender, text, replyTo, media, reactions } = msg;
  const record: ExportMessageRecord = {
    id,
    date: sanitize(date),
    sender: sanitize(oneLine(sender)),
    text: sanitize(text),
    replyTo,
    media: media && {
      ...media,
      type: sanitize(media.type),
      fileName: media.fileName === undefined ? undefined : sanitize(media.fileName),
      title: media.title === undefined ? undefined : sanitize(media.title),
      text: media.text === undefined ? undefined : sanitize(media.text),
      options: media.options?.map(sanitize),
    },
    reactions: reactions?.length ? reactions.map((r) => ({ ...r, emoji: sanitize(r.emoji) })) : undefined,
  };
  return `${JSON.stringify(record)}\n`;
}

export function formatMarkdownHeader(chatId: string): string {
  return `# Telegram Chat Export: ${escapeInline(chatId)}\n\n`;
}

function escapeInline(text: string): string {
  return sanitize(oneLine(text)).replace(/[\\`*_[\]<>~&]/g, "\\$&");
}

function fenced(text: string): string {
  const longestRun = (text.match(/`+/g) ?? []).reduce((longest, run) => Math.max(longest, run.length), 0);
  const fence = "`".repeat(Math.max(3, longestRun + 1));
  return `${fence}\n${text}\n${fence}`;
}

export function formatMarkdownMessage(msg: ExportMessageRecord): string {
  const sections = [`### [#${msg.id}] ${sanitize(oneLine(msg.date))} — ${escapeInline(msg.sender)}`];
  if (msg.replyTo !== undefined) sections.push(`> Reply to #${msg.replyTo}`);
  if (msg.text) sections.push(fenced(sanitize(msg.text.replace(/\r\n?/g, "\n"))));
  if (msg.media) sections.push(`Media: [${escapeInline(formatMedia(msg.media).trim().slice(1, -1))}]`);
  if (msg.reactions?.length) sections.push(`Reactions: ${sanitize(formatReactions(msg.reactions)).trim()}`);
  return `${sections.join("\n\n")}\n\n---\n\n`;
}
