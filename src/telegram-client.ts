import { chmodSync, existsSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { open, readFile, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import bigInt from "big-integer";
import QRCode from "qrcode";
import { MTProxyTransport, SocksTransport, TelegramClient, type Transport, WebSocketTransport } from "teleproto";
import { _parseMessageText } from "teleproto/client/messageParse.js";
import { CustomFile } from "teleproto/client/uploads.js";
import { Logger, LogLevel } from "teleproto/extensions/Logger.js";
import { computeCheck } from "teleproto/Password.js";
import { StringSession } from "teleproto/sessions/index.js";
import { Api } from "teleproto/tl/index.js";
import { getInputUser, getPeerId } from "teleproto/Utils.js";
import { AmbiguousChatError, ChatLookupError } from "./chat-lookup-error.js";
import {
  EXPORT_BATCH_SIZE,
  type ExportMessageRecord,
  throwIfExportCancelled,
  untilExportCancelled,
} from "./export-format.js";
import { secureSessionDir } from "./lock.js";
import {
  describeMessageMedia,
  ensureExtension,
  type FileInput,
  isKnownUndownloadable,
  isRefusal,
  isUploadedFile,
  MediaReader,
  type MediaSource,
  mapMediaError,
  mapPhotoError,
  nameWithSniffedExtension,
  notDownloadable,
  photoFileName,
  photoInputFile,
  renamedInputFile,
  sendUnconfirmed,
  TelegramMediaError,
  type UploadedFile,
  type UploadStreamOptions,
  uploadStream as uploadStreamToTelegram,
  writeAll,
} from "./media-transfer.js";
import { describeContent, type MessageMediaInfo, pollAnswerLabel } from "./message-media.js";
import { findPeriodChats, type PeriodChats, type PeriodInvoke, type PeriodOptions } from "./period-chats.js";
import { extractFloodWaitSeconds, FLOOD_WAIT_ERROR_PREFIX, RateLimiter } from "./rate-limiter.js";
import { SeenUsernames, usernameIn } from "./seen-usernames.js";
import type {
  AllStoriesSummary,
  BoostsListSummary,
  BoostsStatusSummary,
  BroadcastStatsSummary,
  BusinessChatLinksSummary,
  ChannelDifferenceSummary,
  ChatPermissions,
  DiscussionMessageSummary,
  EmojiStatusSummary,
  GroupCallParticipantsSummary,
  GroupCallSummary,
  GroupsForDiscussionSummary,
  MegagroupStatsSummary,
  MessageButtonDescriptor,
  MyBoostsSummary,
  PeerStoriesSummary,
  PollSummary,
  QuickRepliesSummary,
  QuickReplyMessagesSummary,
  ReadParticipantsSummary,
  ReportResultSummary,
  ResolvedBusinessChatLinkSummary,
  SavedMusicSummary,
  StarsStatusSummary,
  StoriesByIdSummary,
  StoryPrivacy,
  StoryViewsListSummary,
  UpdatesDifferenceSummary,
} from "./telegram-helpers.js";
import {
  buildReplyTo,
  buildStoryPrivacyRules,
  describeAdminLogAction,
  describeAdminLogDetails,
  describeKeyboardButton,
  detectMediaType,
  extractDiceResult,
  extractMessageId,
  extractPeerId,
  extractStoryIdFromUpdates,
  generateRandomBigInt,
  keyboardButtonType,
  markedPeerId,
  mergeBannedRights,
  pollOptionId,
  reactionToEmoji,
  sentMessageIds,
  summarizeAllStories,
  summarizeBoostsList,
  summarizeBoostsStatus,
  summarizeBroadcastStats,
  summarizeBusinessChatLink,
  summarizeBusinessChatLinks,
  summarizeChannelDifference,
  summarizeDiscussionMessage,
  summarizeEmojiStatus,
  summarizeGroupCall,
  summarizeGroupCallParticipants,
  summarizeGroupsForDiscussion,
  summarizeMegagroupStats,
  summarizeMyBoosts,
  summarizePeer,
  summarizePeerStories,
  summarizePoll,
  summarizeQuickReplies,
  summarizeQuickReplyMessages,
  summarizeReadParticipants,
  summarizeReportResult,
  summarizeSavedMusic,
  summarizeStarsStatus,
  summarizeStoriesById,
  summarizeStoryViewsList,
  summarizeUpdatesDifference,
  toParseMode,
  topicReplyOptions,
  withRpcCode,
} from "./telegram-helpers.js";
import { oneLine } from "./tools/shared.js";
import { STALE_PEER_RE, type UsernameLookupOutcome, UsernameLookups } from "./username-lookups.js";
import { VERSION } from "./version.js";

export { ChatLookupError } from "./chat-lookup-error.js";
export type { FileInput, MediaErrorCode, MediaInfo, UploadedFile, UploadStreamOptions } from "./media-transfer.js";
export {
  isTelegramMediaError,
  isUploadedFile,
  TELEGRAM_MAX_FILE_BYTES,
  TelegramMediaError,
  UPLOAD_PART_BYTES,
} from "./media-transfer.js";
export type {
  AllStoriesSummary,
  BoostSummary,
  BoostsListSummary,
  BoostsStatusSummary,
  BroadcastStatsSummary,
  BusinessChatLinkSummary,
  BusinessChatLinksSummary,
  ChannelDifferenceSummary,
  ChatPermissions,
  CompactPeer,
  CompactStatsGraph,
  DiscussionMessageSummary,
  EmojiStatusSummary,
  GroupCallInfoSummary,
  GroupCallParticipantSummary,
  GroupCallParticipantsSummary,
  GroupCallSummary,
  GroupsForDiscussionSummary,
  MegagroupStatsSummary,
  MessageButtonDescriptor,
  MyBoostSummary,
  MyBoostsSummary,
  PeerStoriesSummary,
  PeerSummary,
  PollSummary,
  PrepaidGiveawaySummary,
  QuickRepliesSummary,
  QuickReplyMessageSummary,
  QuickReplyMessagesSummary,
  QuickReplySummary,
  ReadParticipantsSummary,
  ReportResultSummary,
  ResolvedBusinessChatLinkSummary,
  SavedMusicSummary,
  SavedMusicTrack,
  StarsAmountSummary,
  StarsStatusSummary,
  StarsSubscriptionPricingSummary,
  StarsSubscriptionSummary,
  StarsTransactionPeerSummary,
  StarsTransactionSummary,
  StatsValue,
  StoriesByIdSummary,
  StoryItemSummary,
  StoryPrivacy,
  StoryViewSummary,
  StoryViewsListSummary,
  UpdatesDifferenceSummary,
  UpdatesMessageSummary,
} from "./telegram-helpers.js";
export {
  buildStoryPrivacyRules,
  describeAdminLogAction,
  describeAdminLogDetails,
  describeKeyboardButton,
  detectMediaType,
  extractPeerId,
  extractPollMediaFromUpdates,
  extractStoryIdFromUpdates,
  markedPeerId,
  mergeBannedRights,
  peerToCompact,
  reactionToEmoji,
  summarizeAllStories,
  summarizeBoost,
  summarizeBoostsList,
  summarizeBoostsStatus,
  summarizeBroadcastStats,
  summarizeBusinessChatLink,
  summarizeBusinessChatLinks,
  summarizeChannelDifference,
  summarizeDiscussionMessage,
  summarizeEmojiStatus,
  summarizeGroupCall,
  summarizeGroupCallInfo,
  summarizeGroupCallParticipant,
  summarizeGroupCallParticipants,
  summarizeGroupsForDiscussion,
  summarizeMegagroupStats,
  summarizeMyBoost,
  summarizeMyBoosts,
  summarizePeer,
  summarizePeerStories,
  summarizePoll,
  summarizePrepaidGiveaway,
  summarizeQuickReplies,
  summarizeQuickReply,
  summarizeQuickReplyMessage,
  summarizeQuickReplyMessages,
  summarizeReadParticipants,
  summarizeReportResult,
  summarizeSavedMusic,
  summarizeStarsAmount,
  summarizeStarsStatus,
  summarizeStarsSubscription,
  summarizeStarsTransaction,
  summarizeStarsTransactionPeer,
  summarizeStoriesById,
  summarizeStoryItem,
  summarizeStoryView,
  summarizeStoryViewsList,
  summarizeUpdatesDifference,
  withRpcCode,
} from "./telegram-helpers.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const LEGACY_SESSION_FILE = join(__dirname, "..", ".telegram-session");
const DEFAULT_SESSION_DIR = join(homedir(), ".mcp-telegram");
const DEFAULT_SESSION_FILE = join(DEFAULT_SESSION_DIR, "session");

const SESSION_STRING_RE = /^[A-Za-z0-9+/=]+$/;
const MIN_SESSION_LENGTH = 100;
const NOT_CONNECTED_ERROR = "Not connected. Run telegram-status to check or telegram-login to authenticate.";

/**
 * Telegram's invite-bearing requests (`messages.createChat`, `messages.addChatUser`,
 * `channels.inviteToChannel`) do NOT return `Updates`. Their TL return type is
 * `messages.InvitedUsers`, which wraps the real `Updates` alongside the list of
 * users the server refused to add. GramJS types the field loosely enough that a
 * `result as unknown as Api.Updates` cast compiles while `.chats` is always
 * `undefined` at runtime.
 *
 * Both helpers tolerate the legacy bare-`Updates` shape so they stay correct if a
 * layer bump reverts the wrapper.
 */
function unwrapInvitedUsers(result: unknown): Api.Updates {
  if (result instanceof Api.messages.InvitedUsers) return result.updates as Api.Updates;
  return result as Api.Updates;
}

/** User IDs Telegram declined to invite (privacy settings, Premium-only DMs, limits). */
/** Telegram's RPC error code (`BOT_GROUPS_BLOCKED`, `USER_PRIVACY_RESTRICTED`, ...) or the message. */
function rpcErrorReason(e: unknown): string {
  const err = e as { errorMessage?: unknown; message?: unknown; seconds?: unknown };
  // GramJS FloodWaitError carries errorMessage "FLOOD" and the wait separately; keep the wait.
  if (typeof err?.seconds === "number" && err.errorMessage === "FLOOD") return `FLOOD_WAIT_${err.seconds}`;
  if (typeof err?.errorMessage === "string" && err.errorMessage) return err.errorMessage;
  return typeof err?.message === "string" && err.message ? err.message : String(e);
}

/**
 * RPC errors about one invitee, not the account or the chat: only these justify retrying the
 * invite user by user. Anything else (flood waits, auth, network) is reported as is.
 */
const INVITEE_ERRORS = new Set([
  "BOT_GROUPS_BLOCKED",
  "USER_PRIVACY_RESTRICTED",
  "USER_NOT_MUTUAL_CONTACT",
  "USER_CHANNELS_TOO_MUCH",
  "USER_KICKED",
  "USER_BANNED_IN_CHANNEL",
  "USER_BLOCKED",
  "USER_BOT",
  "USER_ID_INVALID",
  "USER_DELETED",
  "INPUT_USER_DEACTIVATED",
]);

function isInviteeError(e: unknown): boolean {
  const code = (e as { errorMessage?: unknown })?.errorMessage;
  return typeof code === "string" && INVITEE_ERRORS.has(code);
}

/** GramJS's "no such user" outcomes of getEntity(), as opposed to flood, auth or network errors. */
function isEntityNotFound(e: unknown): boolean {
  const code = (e as { errorMessage?: unknown })?.errorMessage;
  if (code === "USERNAME_NOT_OCCUPIED" || code === "USERNAME_INVALID" || code === "PEER_ID_INVALID") return true;
  const message = e instanceof Error ? e.message : "";
  return /Cannot find any entity|Could not find the input entity|No user has|Cannot find chat/i.test(message);
}

function missingInviteeIds(result: unknown): string[] {
  if (!(result instanceof Api.messages.InvitedUsers)) return [];
  return (result.missingInvitees ?? []).map((m) => m.userId.toString());
}

function resolveSessionPath(sessionPath?: string): string {
  return sessionPath ?? process.env.TELEGRAM_SESSION_PATH ?? DEFAULT_SESSION_FILE;
}

// Cloud password (2FA) for accounts that have two-step verification enabled.
// QR login alone cannot complete such logins — Telegram answers the imported
// login token with SESSION_PASSWORD_NEEDED, after which an SRP password check
// is required. Supplied via env so it works across all login entry points
// (standalone CLI, daemon IPC, and the telegram-login MCP tool), none of which
// can reliably prompt interactively mid-flow.
function resolveTwoFactorPassword(): string | undefined {
  return process.env.TELEGRAM_2FA_PASSWORD || undefined;
}

/** Minimal client surface the 2FA SRP step needs — lets us unit-test the
 *  branch logic with a stub instead of a live TelegramClient. */
interface SrpClient {
  invoke(request: unknown): Promise<unknown>;
}

/** The SRP digest function (GetPassword response + plaintext → InputCheckPasswordSRP).
 *  Injectable so tests can exercise the orchestration without GramJS's real crypto. */
type ComputeCheckFn = (request: Api.account.Password, password: string) => Promise<Api.TypeInputCheckPasswordSRP>;

/**
 * Complete a QR login that Telegram answered with SESSION_PASSWORD_NEEDED by
 * running the SRP cloud-password check: GetPassword → computeCheck → CheckPassword.
 *
 * Returns a discriminated outcome rather than throwing so the caller owns
 * connection teardown. The password is only used to answer the SRP challenge
 * and is never logged or persisted.
 *
 * `compute` is injectable for tests; production always uses GramJS `computeCheck`.
 */
export async function completeTwoFactorLogin(
  client: SrpClient,
  password: string | undefined,
  compute: ComputeCheckFn = computeCheck,
): Promise<{ ok: true } | { ok: false; message: string }> {
  if (!password) {
    return {
      ok: false,
      message: "2FA is enabled on this account. Set TELEGRAM_2FA_PASSWORD to your cloud password and run login again.",
    };
  }
  try {
    const passwordInfo = (await client.invoke(new Api.account.GetPassword())) as Api.account.Password;
    const check = await compute(passwordInfo, password);
    await client.invoke(new Api.auth.CheckPassword({ password: check }));
    return { ok: true };
  } catch (pwErr: unknown) {
    const reason = pwErr instanceof Error ? pwErr.message : String(pwErr);
    return {
      ok: false,
      message: `2FA password check failed: ${reason}. Verify TELEGRAM_2FA_PASSWORD is correct.`,
    };
  }
}

function resolveProxy(): Transport | undefined {
  const ip = process.env.TELEGRAM_PROXY_IP;
  const port = process.env.TELEGRAM_PROXY_PORT;
  if (!ip || !port) return undefined;

  const secret = process.env.TELEGRAM_PROXY_SECRET;
  if (secret) {
    return new MTProxyTransport({ host: ip, port: Number(port), secret });
  }

  const socksType = Number(process.env.TELEGRAM_PROXY_SOCKS_TYPE || "5");
  return new SocksTransport({
    host: ip,
    port: Number(port),
    version: socksType as 4 | 5,
    ...(process.env.TELEGRAM_PROXY_USERNAME && { username: process.env.TELEGRAM_PROXY_USERNAME }),
    ...(process.env.TELEGRAM_PROXY_PASSWORD && { password: process.env.TELEGRAM_PROXY_PASSWORD }),
  });
}

/**
 * How this client introduces itself to Telegram (`InitConnection`): what users see in
 * Settings > Devices next to the API app title. GramJS defaults to the OS name and "1.0",
 * which reads as an unknown "Linux 1.0" device.
 */
export interface TelegramClientInfo {
  deviceModel?: string;
  appVersion?: string;
  systemVersion?: string;
}

/** Explicit option, then `TELEGRAM_DEVICE_MODEL`/`TELEGRAM_APP_VERSION`/`TELEGRAM_SYSTEM_VERSION`, then defaults. */
export function resolveClientInfo(info: TelegramClientInfo = {}): {
  deviceModel: string;
  appVersion: string;
  systemVersion?: string;
} {
  const pick = (value: string | undefined, env: string) => value?.trim() || process.env[env]?.trim() || undefined;
  const systemVersion = pick(info.systemVersion, "TELEGRAM_SYSTEM_VERSION");
  return {
    deviceModel: pick(info.deviceModel, "TELEGRAM_DEVICE_MODEL") ?? "mcp-telegram",
    appVersion: pick(info.appVersion, "TELEGRAM_APP_VERSION") ?? VERSION,
    // unset keeps GramJS's own default (the OS release)
    ...(systemVersion && { systemVersion }),
  };
}

// TELEGRAM_USE_WSS=true switches the transport to WebSocket (wss://, port 443) for hosts
// where raw MTProto over TCP is filtered; plain TCP already uses port 443 in teleproto.
// One transport per client, so a proxy wins: warn early instead of silently dropping WSS.
function resolveUseWSS(proxy: Transport | undefined): boolean {
  const useWSS = process.env.TELEGRAM_USE_WSS === "true";
  if (useWSS && proxy) {
    console.error(
      "[mcp-telegram] TELEGRAM_USE_WSS=true cannot be combined with TELEGRAM_PROXY_*: a client has one transport. Ignoring TELEGRAM_USE_WSS; the proxy takes precedence.",
    );
    return false;
  }
  return useWSS;
}

// gramJS defaults its internal logger to INFO, which emits a line for every
// reconnect attempt ("Handling reconnect!", "connection closed", ...). On a
// host with a flaky path to the Telegram DC this becomes a tight reconnect
// storm that can grow the container stdout log to tens of GB and fill the
// disk. Cap it at ERROR by default so a storm can never flood stdout; allow
// override via TELEGRAM_LOG_LEVEL (none|error|warn|info|debug) for debugging.
function resolveBaseLogger(): Logger {
  const raw = (process.env.TELEGRAM_LOG_LEVEL || "error").toLowerCase();
  const level =
    raw === "none"
      ? LogLevel.NONE
      : raw === "warn"
        ? LogLevel.WARN
        : raw === "info"
          ? LogLevel.INFO
          : raw === "debug"
            ? LogLevel.DEBUG
            : LogLevel.ERROR;
  return new Logger(level);
}

function ensureSessionDir(filePath: string): void {
  secureSessionDir(dirname(filePath));
}

export type { MessageMediaInfo };

/** Position in a forum topic list for channels.GetForumTopics */
type ForumTopicsCursor = { offsetDate: number; offsetId: number; offsetTopic: number };
/** Time for reading topics in one call; what is left is reported as remaining */
const FORUM_READ_TIME_BUDGET_MS = 20_000;

/** Forum mark-as-read looks at most at this many pages of 100 topics */
const FORUM_READ_MAX_PAGES = 5;
/** Topics marked per call: each one is a request, so the rest waits for the next call instead of risking FloodWait */
const FORUM_READ_MAX_TOPICS = 100;

export type ChatEntity = Api.User | Api.Chat | Api.Channel | Api.TypeUser | Api.TypeChat;

/** A chat listed in a folder: its marked ID (accepted back by folder tools) and display name when Telegram returned one. */
export type ChatFolderPeer = { id: string; name?: string };

export type ChatFolderDetails = {
  id: number;
  title: string;
  emoticon?: string;
  /** Shared folder (chat list invite). Its chats are managed through the invite, not edit-folder. */
  shared: boolean;
  /** Category flags that pull whole chat types into the folder. */
  flags: {
    contacts: boolean;
    nonContacts: boolean;
    groups: boolean;
    broadcasts: boolean;
    bots: boolean;
    excludeMuted: boolean;
    excludeRead: boolean;
    excludeArchived: boolean;
  };
  pinnedPeers: ChatFolderPeer[];
  includePeers: ChatFolderPeer[];
  excludePeers: ChatFolderPeer[];
};

export type EditFolderResult = {
  added: number;
  removed: number;
  /** Requested in removePeers and added to the exclusions, so the folder's type filters do not bring them back. */
  excluded: string[];
  /** Requested in addPeers but already in the folder. */
  alreadyIncluded: string[];
  /** Requested in removePeers but not found in the folder. */
  notInFolder: string[];
};

/** Plain-text view of one folder for tool output; chat IDs are the ones edit-folder accepts. */
export function formatChatFolder(f: ChatFolderDetails): string {
  const flags = Object.entries(f.flags)
    .filter(([, on]) => on)
    .map(([name]) => name);
  const peers = (label: string, list: ChatFolderPeer[]) =>
    list.length === 0
      ? [`${label}: none`]
      : [
          `${label} (${list.length}):`,
          // One line per chat: a name with line breaks must not fake another entry
          ...list.map((p) => `- ${p.name ? `${oneLine(p.name)} ` : ""}(${p.id})`),
        ];
  return [
    `[${f.id}] ${f.emoticon ? `${oneLine(f.emoticon)} ` : ""}${oneLine(f.title)}${f.shared ? " (shared folder)" : ""}`,
    `Type filters: ${flags.length > 0 ? flags.join(", ") : "none"}`,
    ...peers("Pinned chats", f.pinnedPeers),
    ...peers("Included chats", f.includePeers),
    ...peers("Excluded chats", f.excludePeers),
  ].join("\n");
}

/** Tool output for edit-folder: what changed and which requested chats were no-ops. */
export function formatEditFolderResult(id: number, r: EditFolderResult): string {
  const lines = [`Folder ${id} updated`];
  if (r.added > 0) lines.push(`Added chats: ${r.added}`);
  if (r.removed > 0) lines.push(`Removed chats: ${r.removed}`);
  if (r.excluded.length > 0) lines.push(`Excluded, so type filters do not bring them back: ${r.excluded.join(", ")}`);
  if (r.alreadyIncluded.length > 0) lines.push(`Already in the folder: ${r.alreadyIncluded.join(", ")}`);
  if (r.notInFolder.length > 0) lines.push(`Not in the folder: ${r.notInFolder.join(", ")}`);
  return lines.join("\n");
}

/** Stable key of a folder peer: the marked ID GramJS uses for dialogs, "me" for Saved Messages. */
function folderPeerKey(peer: Api.TypeInputPeer): string | undefined {
  if (peer instanceof Api.InputPeerSelf) return "me";
  try {
    return getPeerId(peer);
  } catch {
    return undefined;
  }
}

const NUMERIC_ID_RE = /^-?\d+$/;

/**
 * Whether a chat reference is an address (ID, phone, username, Telegram link, the account itself)
 * and so must never be matched with display names, even if Telegram or teleproto does not know it.
 */
function isAddress(ref: string): boolean {
  return (
    ref === "me" ||
    ref.startsWith("@") ||
    // An ID or a phone: digits of any script with phone punctuation, no letters.
    (/^[\p{Nd}\p{Pd}\s()+.\u2212]+$/u.test(ref) && /\p{Nd}/u.test(ref)) ||
    /^[a-z][a-z\d+.-]*:\/\/|^tg:/i.test(ref) ||
    /(^|[/.])(t|telegram)\.(me|dog)(?![\w.-])/i.test(ref)
  );
}

/**
 * The chat reference as every resolver compares it. teleproto trims usernames and reads "Me" as
 * the account itself; unless this happens before our own checks, " @name", "9 ", "Me" or an ID
 * with an invisible character would count as display names and could pick somebody else's chat.
 */
function normalizeChatRef(ref: string): string {
  // Full-width digits and "@" as plain ones, without invisible characters and variation selectors.
  const plain = ref
    .normalize("NFKC")
    .replace(/[\p{Cf}\p{Mn}]/gu, "")
    // A line break that trim() leaves in place.
    .replace(/\u0085/g, " ")
    .trim();
  if (!plain) throw new Error("The chat is empty: pass a numeric ID, an @username or a chat name");
  if (/^(@?me|this)$/i.test(plain)) return "me";
  // A display name stays as typed: joiners and selectors are part of ordinary emoji.
  return isAddress(plain) ? plain : ref.trim();
}

/** Outcome of joinChat: chat details only when the account actually joined now. */
export type JoinChatResult =
  | { status: "joined"; id: string; title: string; type: string }
  | { status: "requested" }
  | { status: "already_member" };

/** Tool text for a joinChat outcome; shared by the stdio and hosted tool handlers. */
export function joinChatText(result: JoinChatResult, target: string): string {
  if (result.status === "requested") {
    return `Join request sent for ${target}. An admin has to approve it before the chat becomes available.`;
  }
  if (result.status === "already_member") return `Already a member of ${target}.`;
  return `Joined ${result.type}: ${oneLine(result.title)} (ID: ${result.id})`;
}

/** Tool text when list-topics finds none; a chat without Topics is the usual reason. */
export const NO_TOPICS_TEXT =
  "No forum topics: this chat does not have Topics enabled or has none. Read its messages with telegram-read-messages.";

/** Tool text when a bot did not answer a button press in time. */
export const BOT_RESPONSE_TIMEOUT_TEXT =
  "The button press was sent, but the bot did not answer in time (BOT_RESPONSE_TIMEOUT), so it is unknown whether it was handled. Check the chat with telegram-read-messages before pressing again.";

/** Tool text when get-replies finds none; Telegram does not say which of the reasons it is. */
export const NO_REPLIES_TEXT =
  "No replies: the message has none, does not exist, or cannot have a reply thread (threads exist in supergroups and under channel posts with comments). Read the chat with telegram-read-messages.";

/** Tool text when get-replies finds none below `offsetId`: the thread itself may well have replies. */
export const NO_OLDER_REPLIES_TEXT = "No replies older than this offsetId.";

/** Tool text when a post has no discussion thread. */
export const NO_DISCUSSION_TEXT =
  "No discussion thread: comments are not enabled for this post, or there is no post with this ID.";

/** Outcome of getMessageLink: a chat without links and an unknown message are answers, not failures. */
export type MessageLinkResult = { status: "ok"; link: string } | { status: "no_links" } | { status: "no_message" };

/** Tool text for a getMessageLink outcome; shared by the stdio and hosted tool handlers. */
export function messageLinkText(result: MessageLinkResult): string {
  if (result.status === "no_links") {
    return "No link: Telegram has message links only in channels and supergroups, not in private chats, basic groups, communities and direct messages of a channel.";
  }
  if (result.status === "no_message") {
    return "No link: this chat has no message with this ID. It may have been deleted, or the ID may come from another chat.";
  }
  return result.link;
}

/** How long getChatInfo waits, once, when Telegram limits the request for chat details, in seconds. */
const CHAT_DETAILS_MAX_WAIT_S = 5;

/** Lines of get-chat-info about details that were not loaded; shared by the stdio and hosted tool handlers. */
export function missingChatDetails(info: { membersCount?: number; detailsRetryAfter?: number }): string[] {
  if (info.detailsRetryAfter === undefined) return [];
  const what =
    info.membersCount == null ? "description and member count" : "description; the member count may be outdated";
  return [`Not loaded: ${what}. Telegram limits these requests right now; ask again in ${info.detailsRetryAfter} s.`];
}

/** Member count of exactly this chat among the chats of a response. */
function countInChats(chats: Api.TypeChat[] | undefined, entity: Api.Channel | Api.Chat): number | undefined {
  const same = chats?.find((c) => c.className === entity.className && c.id.toString() === entity.id.toString());
  return (same as Api.Channel | Api.Chat | undefined)?.participantsCount ?? undefined;
}

/** The wait Telegram asked for in a flood error, in seconds. */
function floodSeconds(e: unknown): number | undefined {
  const seconds = (e as { seconds?: unknown })?.seconds;
  return typeof seconds === "number" ? seconds : undefined;
}

/** Telegram's limit of message IDs per delete request. */
const DELETE_BATCH = 100;

/** Outcome of deleteMessages: which IDs were deleted, and which are not messages of that chat. */
export interface DeleteMessagesResult {
  deleted: number[];
  notFound: number[];
}

/** Tool text for a deleteMessages outcome; shared by the stdio and hosted tool handlers. */
export function deleteMessagesText({ deleted, notFound }: DeleteMessagesResult, chatId: string): string {
  if (deleted.length + notFound.length === 0) return "Nothing deleted: no message IDs given.";
  const missing = `no message with ID ${notFound.join(", ")} in this chat (already deleted, or the ID is from another chat)`;
  if (deleted.length === 0) return `Nothing deleted in ${chatId}: ${missing}.`;
  const done = `Deleted ${deleted.length} message(s) in ${chatId}`;
  return notFound.length === 0 ? done : `${done}: ${deleted.join(", ")}. Not deleted: ${missing}.`;
}

/** Tool text when the message to transcribe has no voice in it. */
export const NOT_A_VOICE_TEXT = "Nothing to transcribe: this message is not a voice or video note.";

/** Telegram's RPC error code of an error, if any. */
function rpcCode(e: unknown): string | undefined {
  const code = (e as { errorMessage?: unknown })?.errorMessage;
  return typeof code === "string" ? code : undefined;
}

/** Display name of a message sender. */
function entityName(entity: unknown): string | undefined {
  if (entity instanceof Api.User) {
    const name = [entity.firstName, entity.lastName].filter(Boolean).join(" ") || "Unknown";
    return entity.username ? `${name} (@${entity.username})` : name;
  }
  if (entity instanceof Api.Channel || entity instanceof Api.Chat) return entity.title ?? "Group";
  return undefined;
}

/**
 * Whether a full page holds fewer messages than asked for because of service entries: up to one
 * page `limit` takes a single request, except here, where older messages would look like none.
 */
function lostToService(page: unknown[], messages: unknown[], wanted: number): boolean {
  return messages.length < page.length && page.length >= Math.trunc(wanted);
}

/** What Telegram leaves in place of a message that is gone. */
function isPlaceholder(message: { className: string }): boolean {
  return message.className === "MessageEmpty";
}

type SenderNames = {
  learn: (result: Api.messages.TypeMessages) => void;
  of: (senderId: bigInt.BigInteger | undefined) => Promise<string>;
};

/** Telegram returns at most this many messages per request, whatever `limit` asks for. */
const MESSAGES_PAGE_MAX = 100;

/** How many senders missing from the pages one listing asks for at a time. */
const SENDER_LOOKUPS_MAX = 20;

/** Whether Telegram refused messages.GetReplies because the message has no reply thread. */
function isNoReplyThread(e: unknown, peer: Api.TypeInputPeer): boolean {
  const code = rpcCode(e);
  if (code === "MSG_ID_INVALID" || code === "TOPIC_ID_INVALID") return true;
  // Telegram's answer for any private chat, a reachable one too (checked live 2026-12-22): no
  // threads there. Elsewhere the code may mean a wrong ID or lost access: an InputPeerChat is
  // built from any negative number, so a basic group is not proven to exist.
  return code === "PEER_ID_INVALID" && (peer instanceof Api.InputPeerUser || peer instanceof Api.InputPeerSelf);
}
/** Errors that mean the referenced chat does not exist or is not known to this account. */
const UNKNOWN_PEER_RE =
  /Could not find the input entity|Could not find input entity|Cannot find any entity|Cannot find chat|No user has|USERNAME_NOT_OCCUPIED|USERNAME_INVALID|(?<!OFFSET_)PEER_ID_INVALID|CHANNEL_INVALID|CHAT_ID_INVALID/i;

/**
 * Find the dialog entity for a numeric chat ID (owner decision 21.12.2026):
 *   • marked (-100<id> for a channel, -<id> for a basic group): exactly that chat;
 *   • bare positive: a user with that id; if there is none, a channel or group with that bare
 *     id — what tools printed before they switched to marked IDs, so old IDs keep working.
 */
function findDialogEntityById(dialogs: { entity?: ChatEntity }[], chatId: string): ChatEntity | undefined {
  const entities = dialogs.map((d) => d.entity).filter((e): e is ChatEntity => Boolean(e?.id));
  if (chatId.startsWith("-")) {
    return entities.find((e) => !(e instanceof Api.User) && markedPeerId(e) === chatId);
  }
  const sameNumber = entities.filter((e) => e.id.toString() === chatId);
  return sameNumber.find((e) => e instanceof Api.User) ?? sameNumber[0];
}

const FLOOD_RE = /FLOOD|wait of \d+ seconds/i;

/** A failure reading the chat list, reworded if it sounds like "no such chat" (OFFSET_PEER_ID_INVALID). */
function asOperational(e: unknown): unknown {
  if (e instanceof ChatLookupError || !isUnknownPeerError(e)) return e;
  return new Error(DIALOG_LIST_UNFINISHED);
}

/** The chat itself is gone or closed; teleproto fails with a type error on a deleted one (UserEmpty). */
const GONE_PEER_RE = new RegExp(`${STALE_PEER_RE.source}|Cannot cast \\w+ to any kind of`);

/** An error that means "no such chat for this account", as opposed to a flood wait or network failure. */
function isUnknownPeerError(e: unknown): boolean {
  return UNKNOWN_PEER_RE.test(e instanceof Error ? e.message : String(e));
}

/** A marked chat ID (-100<id> channel, -<id> basic group) names exactly one chat. */
function isMarkedId(chatId: string): boolean {
  return chatId.startsWith("-");
}

/** A user, as an entity or an input peer (InputPeerSelf: the account itself). */
function isUserLike(x: unknown): boolean {
  return x instanceof Api.User || x instanceof Api.InputPeerUser || x instanceof Api.InputPeerSelf;
}

function isChatEntity(x: unknown): x is ChatEntity {
  return (
    x instanceof Api.User ||
    x instanceof Api.Chat ||
    x instanceof Api.Channel ||
    // A chat or channel the account was banned from is still that chat (get-chat-info reports it).
    x instanceof Api.ChatForbidden ||
    x instanceof Api.ChannelForbidden ||
    // Layer 237 communities are marked like channels (-100<id>).
    x instanceof Api.Community ||
    x instanceof Api.CommunityForbidden
  );
}

/** For a bare number a user wins over a channel or group with that number (owner decision 21.12.2026). */
function preferUser<A, B>(a: A | undefined, b: B | undefined): A | B | undefined {
  if (isUserLike(a)) return a;
  if (isUserLike(b)) return b;
  return a ?? b;
}

/**
 * What teleproto's getInputEntity answer is for a numeric ID: "exact" (a marked ID's very chat,
 * or a user for a bare number), "provisional" (a channel or group with a bare number) or
 * "other" (another chat, e.g. picked by display name).
 */
function inputPeerKindFor(input: unknown, chatId: string): "exact" | "provisional" | "other" {
  const channelId = /^-100([1-9]\d*)$/.exec(chatId)?.[1];
  if (channelId)
    return input instanceof Api.InputPeerChannel && input.channelId.toString() === channelId ? "exact" : "other";
  if (isMarkedId(chatId)) {
    return input instanceof Api.InputPeerChat && input.chatId.toString() === chatId.slice(1) ? "exact" : "other";
  }
  if (input instanceof Api.InputPeerUser) return input.userId.toString() === chatId ? "exact" : "other";
  // teleproto answers the account's own number with InputPeerSelf from its cache.
  if (input instanceof Api.InputPeerSelf) return "exact";
  if (input instanceof Api.InputPeerChannel && input.channelId.toString() === chatId) return "provisional";
  if (input instanceof Api.InputPeerChat && input.chatId.toString() === chatId) return "provisional";
  return "other";
}

/** Dialogs per getDialogs page; a full first page means the account may have more. */
const DIALOG_PAGE = 100;
/**
 * How deep a numeric ID is looked up after the first page of dialogs missed. The client
 * forgets peers on every reconnect (the session string keeps no entities), so a chat below
 * the first 100 dialogs could not be resolved by ID at all. Pages of 100: up to 10 requests.
 */
const DIALOG_SCAN_LIMIT = 1000;
/** The deeper list is read once per client and reused for this long. */
const DIALOG_INDEX_TTL_MS = 5 * 60_000;
/** A lookup waits this long for the deeper list; a slower read (flood wait) still finishes for later calls. */
const DIALOG_SCAN_BUDGET_MS = 15_000;
/** A read still running after this long is abandoned and the next lookup starts a new one. */
const DIALOG_READ_MAX_MS = 120_000;

/** One read of the dialog list deeper than the first page. */
interface DialogRead {
  client: TelegramClient;
  startedAt: number;
  /** Entities read so far, for a lookup that stops waiting before the read ends. */
  seen: ChatEntity[];
  state: "running" | "done" | "failed";
  /** Why a failed read stopped (a flood wait, a network error). */
  error?: unknown;
  promise: Promise<void>;
}

/** A lookup that must stop the call instead of falling back to the raw ID. */
/**
 * What a chat may be found by when the reference is no ID and no username: its full title, or
 * also a part of one. The latter is only for what leaves no trace: "ann" is a part of "Joanna
 * (landlord)", and a message must not go there, nor may her messages be marked as read.
 */
type TitleMatch = "full" | "part";

/** How many similar chats an error names. */
const SIMILAR_LIMIT = 10;

const CLIENT_CHANGED_ERROR = "The Telegram connection changed during the call; try again.";

/** Deliberately free of "not found" wording: callers treat only unknown-chat errors as final. */
const DIALOG_LIST_UNFINISHED =
  "The account's chat list could not be read in full yet (Telegram is slow or rate-limiting); try again in a minute, or use the @username.";

/** A name as the search among titles compares it. */
const partKey = (ref: string): string => oneLine(ref).toLowerCase();

/** A chat as a refusal lists it. */
function chatLine(chat: ChatEntity): { id: string; line: string } {
  const id = markedPeerId(chat);
  return { id, line: `  ${oneLine(entityName(chat) ?? ("title" in chat ? chat.title : "")) || "no name"} (${id})` };
}

const cannotFindChatError = (chatId: string) =>
  new ChatLookupError(
    `Cannot find chat "${chatId}". Use a numeric ID, @username, or run telegram-search-chats to find it.`,
  );

/** Route every RPC of this client (teleproto's own high-level methods call invoke too) through withRpcCode. */
export function withRpcCodes<T extends { invoke: (...args: never[]) => Promise<unknown> }>(client: T): T {
  const invoke = client.invoke.bind(client) as (...args: unknown[]) => Promise<unknown>;
  (client as { invoke: unknown }).invoke = async (...args: unknown[]) => {
    try {
      return await invoke(...args);
    } catch (e) {
      throw withRpcCode(e);
    }
  };
  return client;
}

/**
 * Group-only actions handle Chat and Channel. Anything else that resolves (a user, a layer-237
 * Community) would otherwise skip every write branch and still report success.
 */
function requireGroup(entity: unknown): asserts entity is Api.Chat | Api.Channel {
  if (!(entity instanceof Api.Chat || entity instanceof Api.Channel)) {
    throw new Error("This action is only available for groups, supergroups and channels");
  }
}

// Writing rights rebuilt from nothing would lift every restriction the call did not name.
const PERMISSIONS_UNREADABLE = "Could not read the chat's current permissions from Telegram; try again";

const JOIN_NEEDS_MINI_APP =
  "Joining must be confirmed in a bot mini app; open the link or chat in a Telegram app to finish";

/** Photo/document size entry as teleproto's getThumb sees it (client/methods/downloads.js). */
type ThumbLike = {
  className?: string;
  size?: number;
  sizes?: number[];
  bytes?: { length: number };
  w?: number;
  h?: number;
};

/** teleproto's getThumb ordering: ascending by byte size, PhotoPathSize outlines dropped. */
function sortThumbs(list: ThumbLike[] | undefined): ThumbLike[] {
  const key = (t: ThumbLike): number => {
    switch (t.className) {
      case "PhotoStrippedSize":
      case "PhotoCachedSize":
        return t.bytes?.length ?? 0;
      case "PhotoSize":
      case "VideoSize":
        return t.size ?? 0;
      case "PhotoSizeProgressive":
        return Math.max(...(t.sizes ?? []));
      default:
        return 0;
    }
  };
  return [...(list ?? [])].sort((a, b) => key(a) - key(b)).filter((t) => t.className !== "PhotoPathSize");
}

function pickThumb(list: ThumbLike[] | undefined, index: number | undefined): ThumbLike | undefined {
  const sorted = sortThumbs(list);
  return index === undefined ? sorted.at(-1) : sorted[index];
}

/** The longer side from which a preview shows what is on the picture. */
const PREVIEW_SIDE = 300;

/**
 * Index of the smallest picture worth looking at. The smallest of all is Telegram's blurred 40-pixel
 * placeholder, used only when there is nothing else; without big enough pictures, the largest.
 */
function previewIndex(list: ThumbLike[] | undefined): number {
  // Not an empty size nor an animated one; the placeholder is a picture without dimensions.
  const isPicture = (t: ThumbLike) => /^Photo(?:Size|SizeProgressive|CachedSize|StrippedSize)$/.test(t.className ?? "");
  const side = (t: ThumbLike) => (isPicture(t) ? Math.max(t.w ?? 0, t.h ?? 0) : -1);
  const pictures = sortThumbs(list).map((t, index) => ({ index, side: side(t) }));
  const enough = pictures.find((p) => p.side >= PREVIEW_SIDE);
  return (enough ?? pictures.reduce((a, b) => (b.side > a.side ? b : a), { index: 0, side: -1 })).index;
}

/** Inline sizes carry their bytes in the message; teleproto serves them without a network download. */
function isCachedThumb(t: ThumbLike | undefined): boolean {
  return t?.className === "PhotoCachedSize" || t?.className === "PhotoStrippedSize";
}

/** Bytes teleproto still copies for an inline size; a stripped one is expanded to a JPEG. */
function cachedThumbBytes(t: ThumbLike): number {
  const bytes = t.bytes as (ArrayLike<number> & { length: number }) | undefined;
  const length = bytes?.length ?? 0;
  // teleproto's strippedPhotoToJpg: payloads starting with 0x01 get 622 bytes of JPEG headers.
  return t.className === "PhotoStrippedSize" && length >= 3 && bytes?.[0] === 1 ? length + 622 : length;
}

/** Bytes teleproto reserves to serve this photo size (0 when it serves nothing). */
function photoReserveBytes(photo: { sizes?: ThumbLike[]; videoSizes?: ThumbLike[] }, index: number | undefined) {
  const picked = pickThumb([...(photo.sizes ?? []), ...(photo.videoSizes ?? [])], index);
  if (!picked || picked.className === "PhotoSizeEmpty") return 0;
  if (isCachedThumb(picked)) return cachedThumbBytes(picked);
  if (picked.className === "PhotoSizeProgressive") return Math.max(...(picked.sizes ?? [0]));
  return picked.size ?? 512;
}

/**
 * Answers of the poll in a message, in the order get-poll-results lists them. Votes must carry
 * each answer's own `option` bytes: the poll's creator picks them (and since layer 237 the
 * server may assign them and shuffle answers), so a position is not its option.
 */
async function loadPoll(client: TelegramClient, peer: Api.TypeEntityLike, messageId: number): Promise<Api.Poll> {
  const msgs = await client.getMessages(peer, { ids: [messageId] });
  const media = msgs[0]?.media;
  if (!(media instanceof Api.MessageMediaPoll)) throw new Error("Message is not a poll");
  return media.poll as Api.Poll;
}

function pollAnswerAt(answers: Api.TypePollAnswer[], index: number): Api.PollAnswer {
  const answer = Number.isInteger(index) ? (answers[index] as Api.PollAnswer | undefined) : undefined;
  if (!answer) throw new Error(`Option index ${index} is out of range: the poll has ${answers.length} options`);
  return answer;
}

/** The file as a photo, see photoInputFile. */
function uploadedPhoto(file: FileInput): Api.InputFile | Api.InputFileBig {
  if (!isUploadedFile(file)) throw new Error("Only an uploaded file can be asked to go as a photo, not a local path");
  return photoInputFile(file);
}

/** The answer by its identifier: a position may belong to another answer since the poll was read. */
function pollAnswerById(answers: Api.TypePollAnswer[], id: string): Api.PollAnswer {
  const answer = (answers as Api.PollAnswer[]).find((a) => pollOptionId(a.option as Uint8Array) === id.toLowerCase());
  if (!answer)
    throw new Error(`The poll has no option with ID ${id}: read its results again to see the current options`);
  return answer;
}

/**
 * The UpdateMessagePoll for `pollId` (any poll when omitted) in an answer to getPollResults,
 * sendVote or editMessage. Its `poll` is optional: results may arrive alone.
 */
function pollUpdate(
  updates: Api.TypeUpdates | undefined,
  pollId?: { equals(other: unknown): boolean },
): { poll?: Api.Poll; results?: Api.PollResults } | undefined {
  const list =
    updates instanceof Api.Updates || updates instanceof Api.UpdatesCombined
      ? updates.updates
      : updates instanceof Api.UpdateShort
        ? [updates.update]
        : [];
  for (const u of list) {
    if (!(u instanceof Api.UpdateMessagePoll)) continue;
    if (pollId && !pollId.equals(u.pollId)) continue;
    return {
      ...(u.poll instanceof Api.Poll && { poll: u.poll }),
      ...(u.results instanceof Api.PollResults && { results: u.results }),
    };
  }
  return undefined;
}

/**
 * Apply fresh poll results to the snapshot from the message. A `min` update carries public counts
 * only: the user's own marks (chosen, correct) and anything it omits stay from the snapshot.
 */
function mergePollResults(
  snapshot: Api.PollResults | undefined,
  fresh: Api.PollResults | undefined,
): Api.PollResults | undefined {
  if (!fresh) return snapshot;
  if (!fresh.min || !snapshot) return fresh;
  // Counts and their total must come from the same snapshot: a min update missing either one
  // (or with an empty vector) would pair old per-option counts with a new total (e.g. 300%).
  if (!fresh.results?.length || fresh.totalVoters == null) {
    // A snapshot that holds nothing but a total has nothing to mix with: the newer total is better.
    if (snapshot.results?.length || fresh.totalVoters == null) return snapshot;
    return new Api.PollResults({ totalVoters: fresh.totalVoters });
  }
  const own = new Map(
    (snapshot.results ?? []).map((r) => [
      Buffer.from((r as Api.PollAnswerVoters).option as Uint8Array).toString("hex"),
      r,
    ]),
  );
  const results = fresh.results?.map((r) => {
    const v = r as Api.PollAnswerVoters;
    const mine = own.get(Buffer.from(v.option as Uint8Array).toString("hex")) as Api.PollAnswerVoters | undefined;
    return new Api.PollAnswerVoters({
      option: v.option,
      voters: v.voters ?? undefined,
      chosen: mine?.chosen || undefined,
      correct: mine?.correct || undefined,
    } as ConstructorParameters<typeof Api.PollAnswerVoters>[0]);
  });
  const keep = <T>(v: T | null | undefined): T | undefined => (v === null ? undefined : v);
  return new Api.PollResults({
    hasUnreadVotes: keep(snapshot.hasUnreadVotes),
    canViewStats: keep(snapshot.canViewStats),
    results,
    totalVoters: fresh.totalVoters,
    recentVoters: keep(fresh.recentVoters ?? snapshot.recentVoters),
    solution: keep(snapshot.solution),
    solutionEntities: keep(snapshot.solutionEntities),
    solutionMedia: keep(snapshot.solutionMedia),
  });
}

/** A connect() older than this is taken for hung, and the next caller starts a new one. */
const CONNECT_JOIN_LIMIT_MS = 60_000;
const ACCOUNT_CHANGED_ERROR = "The Telegram account changed while connecting. Nothing was done, try again.";

/** One run of connect(), shared by everyone who asked for a connection meanwhile. */
type ConnectAttempt = {
  startedAt: number;
  /** Taken for hung: it may still finish, but the next caller starts a new one. */
  suspect: boolean;
  /** "replaced" when the attempt lost its client to another one and has no verdict of its own. */
  result: Promise<boolean | "replaced">;
};

export class TelegramService {
  private client: TelegramClient | null = null;
  private apiId: number;
  private apiHash: string;
  private sessionString = "";
  private connected = false;
  /** The connect() in progress. Parallel callers share it instead of building a second client. */
  private connecting: ConnectAttempt | null = null;
  /** Changes whenever the current client is dropped, so an attempt can tell it was replaced. */
  private connectionEpoch = 0;
  /** Changes when another login takes over, so a call made for the old account does not go on. */
  private accountEpoch = 0;
  private sessionPath: string;
  private readonly clientInfo: ReturnType<typeof resolveClientInfo>;
  private rateLimiter = new RateLimiter();
  private lastTypingAt = new Map<string, number>();
  private entityCache = new Map<string, ChatEntity>();
  /** What a chat name without "@" turned out to be on this connection. It stays that. */
  private foundBy = new Map<string, "username" | "title" | "part of title">();
  /**
   * Chats that reading calls have found by a part of the title, by ID (see assertIsWhatWasRead): more
   * than one if calls at the same time saw different lists. Kept until another login or a restart.
   */
  private readByPart = new Map<string, Map<string, string>>();
  /**
   * Until when searchChats answers without descriptions (see addChatDescriptions). Kept per client,
   * so it never reaches another account; a reconnect forgets it at the cost of a refused request
   * (one per search running at that moment).
   */
  private descriptionsPausedUntil = new WeakMap<TelegramClient, number>();
  /** Dialog entities read up to DIALOG_SCAN_LIMIT deep, for the client that read them. */
  private dialogIndex: { client: TelegramClient; builtAt: number; entities: ChatEntity[] } | null = null;
  /** The current deeper dialog read, shared by parallel lookups on the same client. */
  private dialogRead: DialogRead | null = null;
  /** Test seam for DIALOG_SCAN_BUDGET_MS. */
  private dialogScanBudgetMs = DIALOG_SCAN_BUDGET_MS;
  /** Outlives reconnects of the same account, unlike entityCache. */
  private readonly usernames = new UsernameLookups();
  /** Whose usernames each client has been shown. */
  private readonly seenUsernames = new WeakMap<TelegramClient, SeenUsernames>();
  /** The session string `usernames` belongs to. */
  private usernamesSession = "";
  /** Where an unfinished forum mark-as-read scan stopped, by channel id */
  private forumReadCursors = new Map<string, ForumTopicsCursor>();
  lastError = "";

  get sessionDir(): string {
    return dirname(this.sessionPath);
  }

  /** Files holding this account's credentials or daemon handles; file tools never read or write them. */
  get credentialFiles(): string[] {
    return [
      this.sessionPath,
      LEGACY_SESSION_FILE,
      join(this.sessionDir, "daemon.lock"),
      join(this.sessionDir, "daemon.sock"),
    ];
  }

  hasLocalSession(): boolean {
    return existsSync(this.sessionPath);
  }

  // ─── Session & Auth ────────────────────────────────────────────────────────

  getClient(): TelegramClient | null {
    return this.client;
  }

  /** Called for every @username lookup with how it ended; the name itself is not passed. */
  set onUsernameLookup(listener: ((outcome: UsernameLookupOutcome) => void) | undefined) {
    this.usernames.onLookup = listener;
  }

  constructor(apiId: number, apiHash: string, options?: { sessionPath?: string; clientInfo?: TelegramClientInfo }) {
    this.apiId = apiId;
    this.apiHash = apiHash;
    this.sessionPath = resolveSessionPath(options?.sessionPath);
    this.clientInfo = resolveClientInfo(options?.clientInfo);
  }

  // The session file is read, written and removed without yielding: a logout or a login landing
  // between those steps would bring back the old session or lose the new one.
  async loadSession(): Promise<boolean> {
    // Try current session path
    if (existsSync(this.sessionPath)) {
      const raw = readFileSync(this.sessionPath, "utf-8").trim();
      if (this.isValidSessionString(raw)) {
        this.sessionString = raw;
        // Fix permissions on existing files
        try {
          chmodSync(this.sessionPath, 0o600);
        } catch {
          // Best-effort hardening: the session is already loaded and usable, so a
          // filesystem that refuses chmod (mounted volume, Windows) must not fail login.
        }
        return true;
      }
    }
    // Migrate from legacy path (inside node_modules / package root)
    if (this.sessionPath === DEFAULT_SESSION_FILE && existsSync(LEGACY_SESSION_FILE)) {
      const raw = readFileSync(LEGACY_SESSION_FILE, "utf-8").trim();
      if (this.isValidSessionString(raw)) {
        this.sessionString = raw;
        ensureSessionDir(this.sessionPath);
        writeFileSync(this.sessionPath, raw, { encoding: "utf-8", mode: 0o600 });
        try {
          unlinkSync(LEGACY_SESSION_FILE);
        } catch {
          // Best-effort cleanup: migration to the new path already succeeded, so a
          // leftover legacy file is cosmetic and must not fail the migration.
        }
        return true;
      }
    }
    return false;
  }

  private isValidSessionString(value: string): boolean {
    return value.length >= MIN_SESSION_LENGTH && SESSION_STRING_RE.test(value);
  }

  /** Set session string in memory (for programmatic / hosted use) */
  setSessionString(session: string): void {
    if (session !== this.sessionString) {
      this.accountEpoch++;
      this.lastError = "";
      // An attempt in progress is about the previous account: its failure must not clear this one.
      if (this.connecting) void this.dropDeadClient();
    }
    this.sessionString = session;
  }

  /** Get the current session string (for external persistence) */
  getSessionString(): string {
    return this.sessionString;
  }

  private saveSession(session: string): void {
    this.sessionString = session;
    try {
      ensureSessionDir(this.sessionPath);
      writeFileSync(this.sessionPath, session, { encoding: "utf-8", mode: 0o600 });
    } catch {
      // File write may fail in containerized environments — session string is still in memory
    }
  }

  /**
   * True when our sticky `connected` flag disagrees with the client about the live transport.
   *
   * `this.connected` is set in connect() and cleared only by disconnect()/clearSession()/
   * logOut() — never when the MTProto socket dies. So once the client gives up reconnecting
   * the flag stays true, ensureConnected() keeps returning true, and every tool call is
   * issued on a dead client and hangs forever (issue #71).
   *
   * teleproto's main sender reports `lifecycle`: "connecting" | "connected" | "reconnecting" |
   * "dead". Only "dead" is final (user disconnect, or `reconnectRetries` exhausted). The public
   * `connected` getter is false during an ordinary reconnect too, and tearing the client down
   * then would reject the requests queued for that reconnect. Anything else, including a
   * missing or renamed property after an upgrade, reads as alive: unknown must degrade to the
   * old behaviour, never to a rebuild on every call.
   */
  private isTransportDead(): boolean {
    const sender = (this.client as unknown as { _sender?: { lifecycle?: unknown } } | null)?._sender;
    return sender?.lifecycle === "dead";
  }

  /**
   * Tear down a client whose transport is gone so connect() can rebuild from the saved
   * session. This is the in-process equivalent of killing the master: same session string,
   * fresh sender. No-op when there is no client.
   */
  private async dropDeadClient(): Promise<void> {
    this.connectionEpoch++;
    this.connecting = null;
    const dead = this.client;
    this.connected = false;
    this.client = null;
    this.entityCache.clear();
    this.foundBy.clear();
    this.dialogIndex = null;
    this.dialogRead = null;
    if (!dead) return;
    try {
      await dead.destroy();
    } catch {
      // The transport is already gone — destroy() failing is the expected case here and
      // must not stop us from rebuilding the client below.
    }
  }

  /**
   * Force the next ensureConnected() to revalidate instead of trusting the cached flag.
   * Called when a caller observed a symptom the flag can't see (e.g. a tool call that hung
   * past its budget), so recovery doesn't have to wait for GramJS to notice.
   */
  markUnhealthy(reason: string): void {
    if (!this.connected && !this.client && !this.connecting) return;
    this.lastError = `Connection marked unhealthy: ${reason}`;
    this.connected = false;
    // An attempt that hangs must not be what the next caller waits for. It is not cut short:
    // if nobody replaces it, its verdict (above all "session revoked") still counts.
    if (this.connecting) this.connecting.suspect = true;
  }

  /**
   * Build a client with the configured transport. Throws on invalid TELEGRAM_PROXY_* settings
   * (teleproto validates an MTProxy secret in the constructor, GramJS did it inside connect()).
   */
  private createClient(session: StringSession): TelegramClient {
    const proxy = resolveProxy();
    // teleproto looks a string up in the session by username and, failing that, by display name,
    // before asking Telegram. Anyone can call themselves "@someone", so a message to that username
    // could go to them. Display names are matched only by resolveChat, among the dialogs.
    session.getEntityRowsByName = () => undefined;
    const seen = new SeenUsernames();
    seen.attach(session, (answer) => {
      if (this.client === client) this.usernames.forgetMoved(answer);
    });
    const client = withRpcCodes(
      new TelegramClient(session, this.apiId, this.apiHash, {
        connectionRetries: 5,
        // GramJS applied connectionRetries to reconnects as well; teleproto splits them and
        // defaults reconnects to Infinity, which would keep calls waiting on a lost DC forever.
        reconnectRetries: 5,
        baseLogger: resolveBaseLogger(),
        ...this.clientInfo,
        transport: resolveUseWSS(proxy) ? new WebSocketTransport() : proxy,
      }),
    );
    const invoke = client.invoke.bind(client) as Parameters<UsernameLookups["wrap"]>[0];
    (client as { invoke: unknown }).invoke = this.usernames.wrap(invoke, () => this.client === client, seen);
    this.seenUsernames.set(client, seen);
    return client;
  }

  /** A client of `sessionString` comes into use: names found for another account are not for it. */
  private adoptUsernames(): void {
    if (this.usernamesSession !== this.sessionString) {
      this.usernames.reset();
      this.readByPart.clear();
    }
    this.usernamesSession = this.sessionString;
  }

  /**
   * Connect, or join the attempt already in progress. Two attempts at once used to build two
   * clients on one auth key: either the first stayed alive with nobody left to close it, or each
   * destroyed the other's and both callers were told "not connected".
   */
  async connect(): Promise<boolean> {
    const outcome = await this.obtainConnection(false);
    if (outcome !== "replaced") return outcome;
    // The newer connection is not theirs: these callers may already have been reported as timed
    // out, and going on now would send the message a second time, after its retry.
    this.lastError ||= "The connection was restarted meanwhile. Try again.";
    return false;
  }

  /**
   * Connect in order to log out. False means that Telegram cannot be reached, and the caller may
   * erase the session without revoking it. So the attempt is its own, not one that is failing
   * for somebody else, and losing it to a newer call is an error.
   */
  async connectToLogOut(): Promise<boolean> {
    const outcome = await this.obtainConnection(true);
    if (outcome === "replaced") throw new Error("Another call restarted the connection. Nothing was done, try again.");
    return outcome;
  }

  private async obtainConnection(own: boolean): Promise<boolean | "replaced"> {
    if (this.connected && this.client && !this.isTransportDead()) return true;

    const account = this.accountEpoch;
    const current = this.connecting;
    const hung = current && (current.suspect || performance.now() - current.startedAt >= CONNECT_JOIN_LIMIT_MS);
    const outcome = await (current && !hung && !own ? current : this.startAttempt()).result;
    // Not `false`: the caller would go on (telegram-logout does) and act on the new account.
    if (account !== this.accountEpoch) throw new Error(ACCOUNT_CHANGED_ERROR);
    return outcome;
  }

  private startAttempt(): ConnectAttempt {
    const result = this.openClient().finally(() => {
      if (this.connecting === attempt) this.connecting = null;
    });
    const attempt: ConnectAttempt = { startedAt: performance.now(), suspect: false, result };
    this.connecting = attempt;
    return attempt;
  }

  /** One attempt. Once replaced (the epoch moved on) it only cleans up after itself. */
  private async openClient(): Promise<boolean | "replaced"> {
    // Either we were never connected, or the flag is stale and the sender underneath is
    // dead. Drop whatever is there before building a new client, otherwise the old sender
    // leaks and its update loop keeps spinning on timeouts alongside the new one.
    const dropped = this.dropDeadClient();
    const epoch = this.connectionEpoch;
    await dropped;
    if (epoch !== this.connectionEpoch) return "replaced";

    if (!this.sessionString) {
      const loaded = await this.loadSession();
      if (epoch !== this.connectionEpoch) return "replaced";
      if (!loaded) return false;
    }

    let client: TelegramClient;
    try {
      client = this.createClient(new StringSession(this.sessionString));
    } catch (err: unknown) {
      // Bad TELEGRAM_PROXY_* settings throw while the client is built, before any network.
      this.lastError = `Connection error: ${(err as Error)?.message ?? String(err)}`;
      return false;
    }
    this.adoptUsernames();
    this.client = client;

    let verified = false;
    let failure: { errorMessage?: string; message?: string } | undefined;
    try {
      await client.connect();
      // Verify session is still valid
      if (epoch === this.connectionEpoch) await client.getMe();
      verified = true;
    } catch (err: unknown) {
      failure = err as typeof failure;
    }

    if (epoch !== this.connectionEpoch) {
      // Destroyed again in case it came up after the first destroy(). Its error, if any, is
      // not about the current client.
      void client.destroy().catch(() => {});
      return "replaced";
    }
    if (verified) {
      this.connected = true;
      // An old "session revoked" must not be taken for the reason of a later failure.
      this.lastError = "";
      return true;
    }

    // Both branches destroy(), not disconnect(): GramJS only stops the client's update loop when
    // `_destroyed` is set, and a merely disconnected client keeps pinging, failing and
    // calling `_handleReconnect` -> getMe() forever. Every revoked session used to leave such a
    // zombie retrying AUTH_KEY_UNREGISTERED (users.GetUsers) until the process restarted.
    const msg = failure?.errorMessage || failure?.message || String(failure);
    // Auth revoked: delete invalid session
    if (msg === "AUTH_KEY_UNREGISTERED" || msg === "SESSION_REVOKED" || msg === "USER_DEACTIVATED") {
      this.lastError = "Session revoked. Run telegram-login to re-authenticate.";
      await this.clearSession();
      return false;
    }
    // Network error: keep session, just report
    if (
      msg.includes("TIMEOUT") ||
      msg.includes("ECONNREFUSED") ||
      msg.includes("ENETUNREACH") ||
      msg.includes("ENOTFOUND") ||
      msg.includes("network")
    ) {
      this.lastError = `Network error: ${msg}. Run telegram-status to retry connection.`;
    }
    // Unknown error
    else {
      this.lastError = `Connection error: ${msg}`;
    }
    await this.dropDeadClient();
    return false;
  }

  async clearSession(): Promise<void> {
    // The string and the file go first and together, so nothing can load the old session
    // while the client is closing, and a login finishing meanwhile keeps its own.
    this.sessionString = "";
    this.usernamesSession = "";
    this.usernames.reset();
    try {
      if (existsSync(this.sessionPath)) unlinkSync(this.sessionPath);
    } finally {
      // Destroy, never just drop the reference: an orphaned GramJS client keeps its update
      // loop and auto-reconnect running with nobody left to stop it.
      await this.dropDeadClient();
    }
  }

  /** Ensure connection is active, auto-reconnect if session exists */
  async ensureConnected(): Promise<boolean> {
    if (this.connected && this.client && !this.isTransportDead()) {
      return true;
    }
    // Not connected, or connected-by-flag only with a dead sender underneath.
    // connect() drops the stale client and rebuilds from the saved session.
    return this.connect();
  }

  async disconnect(): Promise<void> {
    // Tear the client down whatever the flag says. It used to require `this.connected`,
    // but markUnhealthy() and a stale transport both clear the flag while leaving the
    // client (and its update loop) alive, so disconnecting such a service leaked it.
    if (this.connecting) this.lastError = "Connection was closed while connecting. Try again.";
    await this.dropDeadClient();
  }

  /**
   * Terminates the session on Telegram servers, destroys the client, and clears
   * local session (in-memory + file). Returns true only when server-side revoke
   * confirmed. False means server revoke could not be confirmed — local wipe
   * was still attempted. Throws if local file removal failed so callers can
   * surface the partial state instead of silently misreporting success.
   */
  async logOut(): Promise<boolean> {
    const wipeLocalOrThrow = async () => {
      await this.clearSession();
      // A login finishing meanwhile leaves its own file, which is not a failure.
      if (!this.sessionString && existsSync(this.sessionPath)) {
        throw new Error(`Local session file still present after clearSession: ${this.sessionPath}`);
      }
    };

    if (!this.client || !this.connected) {
      if (existsSync(this.sessionPath)) await wipeLocalOrThrow();
      else if (this.client || this.connecting) await this.disconnect();
      return false;
    }

    const client = this.client;
    const session = this.sessionString;
    let revoked = false;
    try {
      await client.invoke(new Api.auth.LogOut());
      revoked = true;
    } catch (error) {
      console.error("[telegram] auth.LogOut failed:", error);
    }
    // destroy() failure must NOT mask a successful server revoke — log and continue.
    try {
      await client.destroy();
    } catch (err) {
      console.error("[telegram] client.destroy failed during logOut:", err);
    }
    // Already destroyed above — detach it so clearSession() does not destroy it twice.
    if (this.client === client) {
      this.client = null;
      this.connected = false;
    }
    // A login to another account may have finished while Telegram was answering: keep it.
    if (this.sessionString && this.sessionString !== session) return revoked;
    await wipeLocalOrThrow();
    return revoked;
  }

  isConnected(): boolean {
    return this.connected && !this.isTransportDead();
  }

  async startQrLogin(
    onQrDataUrl: (dataUrl: string) => void,
    onQrUrl?: (url: string) => void,
    signal?: AbortSignal,
  ): Promise<{
    success: boolean;
    message: string;
  }> {
    // Early exit if already aborted — avoids creating a Telegram connection we'd immediately tear down.
    if (signal?.aborted) return { success: false, message: "QR login aborted" };

    let client: TelegramClient;
    try {
      client = this.createClient(new StringSession(""));
    } catch (err: unknown) {
      return { success: false, message: `QR login failed: ${(err as Error)?.message ?? String(err)}` };
    }

    try {
      await client.connect();
      if (signal?.aborted) {
        try {
          await client.destroy();
        } catch {
          // Abort path: the caller cancelled during connect, so teardown is best-effort.
        }
        return { success: false, message: "QR login aborted" };
      }

      let loginAccepted = false;
      let resolved = false;
      let lastQrUrl = "";

      client.addEventHandler((update: Api.TypeUpdate) => {
        if (update instanceof Api.UpdateLoginToken) {
          loginAccepted = true;
        }
      });

      const maxAttempts = 30; // 5 minutes
      for (let i = 0; i < maxAttempts && !resolved; i++) {
        if (signal?.aborted) break;
        try {
          const result = await client.invoke(
            new Api.auth.ExportLoginToken({
              apiId: this.apiId,
              apiHash: this.apiHash,
              exceptIds: [],
            }),
          );

          if (result instanceof Api.auth.LoginToken) {
            const base64url = Buffer.from(result.token).toString("base64url");
            const url = `tg://login?token=${base64url}`;
            if (url !== lastQrUrl) {
              lastQrUrl = url;
              const dataUrl = await QRCode.toDataURL(url, {
                width: 256,
                margin: 2,
              });
              onQrDataUrl(dataUrl);
              onQrUrl?.(url);
            }
          } else if (result instanceof Api.auth.LoginTokenMigrateTo) {
            await client._switchDC(result.dcId);
            const imported = await client.invoke(new Api.auth.ImportLoginToken({ token: result.token }));
            if (imported instanceof Api.auth.LoginTokenSuccess) {
              resolved = true;
              break;
            }
          } else if (result instanceof Api.auth.LoginTokenSuccess) {
            resolved = true;
            break;
          }
        } catch (err: unknown) {
          const error = err as { errorMessage?: string; message?: string };
          if (error.errorMessage === "SESSION_PASSWORD_NEEDED") {
            // The QR was scanned, but the account has two-step verification.
            // Complete the login with an SRP password check if we have the
            // cloud password; otherwise tell the user how to provide it.
            const outcome = await completeTwoFactorLogin(client, resolveTwoFactorPassword());
            if (outcome.ok) {
              resolved = true;
              break;
            }
            // destroy() (not disconnect()) to free the auth_key/socket, matching
            // every other failure exit in this method — important in daemon mode
            // where the process lives on across logins.
            try {
              await client.destroy();
            } catch {
              // Failure exit: the login outcome is already decided, so teardown is best-effort.
            }
            return { success: false, message: outcome.message };
          }
        }

        if (!resolved) {
          // Abortable sleep — wakes immediately when caller cancels
          const waitMs = loginAccepted ? 1500 : 10000;
          await new Promise<void>((resolve) => {
            const timer = setTimeout(() => {
              signal?.removeEventListener("abort", onAbort);
              resolve();
            }, waitMs);
            const onAbort = () => {
              clearTimeout(timer);
              resolve();
            };
            if (signal?.aborted) onAbort();
            else signal?.addEventListener("abort", onAbort, { once: true });
          });
        }
      }

      if (signal?.aborted && !resolved) {
        try {
          await client.destroy();
        } catch {
          // Abort path: teardown is best-effort, the abort result is returned regardless.
        }
        return { success: false, message: "QR login aborted" };
      }

      if (resolved) {
        const newSession = client.session.save() as unknown as string;
        // Persist FIRST, adopt SECOND — so if file write fails, in-memory state still
        // matches whatever's on disk; saveSession is try/catch-safe for Docker etc.
        this.saveSession(newSession);
        // Destroy the previous in-memory client to free its auth_key / socket.
        // Previously left dangling → accumulated orphan Telegram connections per relogin.
        // No await up to the adoption: a connect() failing in between would clear this login.
        const oldClient = this.client;
        this.accountEpoch++;
        this.connectionEpoch++;
        this.connecting = null;
        this.lastError = "";
        this.client = client;
        this.connected = true;
        this.adoptUsernames();
        this.entityCache.clear();
        this.foundBy.clear();
        this.dialogIndex = null;
        this.dialogRead = null;
        if (oldClient) {
          oldClient.destroy().catch(() => {});
        }
        return { success: true, message: "Telegram login successful" };
      }

      await client.destroy();
      return { success: false, message: "QR login timeout" };
    } catch (err: unknown) {
      try {
        await client.destroy();
      } catch {
        // Teardown must not mask `err`, which is the error actually reported to the caller.
      }
      return { success: false, message: `Login failed: ${(err as Error).message}` };
    }
  }

  // ─── Messages ──────────────────────────────────────────────────────────────

  async getMe(): Promise<{ id: string; username?: string; firstName?: string }> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const me = await this.client.getMe();
    const user = me as Api.User;
    return {
      id: user.id.toString(),
      username: user.username ?? undefined,
      firstName: user.firstName ?? undefined,
    };
  }

  async sendMessage(
    chatId: string,
    text: string,
    replyTo?: number,
    parseMode?: "md" | "html",
    topicId?: number,
    extra?: { quoteText?: string; effect?: string },
  ): Promise<Api.Message | Api.UpdateShortSentMessage | undefined> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const client = this.client;
    // pi-lens-ignore: sql-injection
    return this.rateLimiter.execute(async () => {
      const resolved = await this.resolvePeer(chatId);
      // Raw path: high-level client.sendMessage does not support quoteText/effect.
      // Fall back to messages.SendMessage when either is requested.
      if (extra?.quoteText || extra?.effect) {
        if (extra.quoteText && !replyTo) {
          throw new Error("quoteText requires replyTo — provide the message ID of the message you are quoting");
        }
        const replyToObj = extra.quoteText
          ? new Api.InputReplyToMessage({
              replyToMsgId: replyTo as number,
              topMsgId: topicId,
              quoteText: extra.quoteText,
            })
          : buildReplyTo(replyTo, topicId);
        // teleproto exports the md/html parser the high-level sendMessage uses.
        let parsedText = text;
        let entities: Api.TypeMessageEntity[] | undefined;
        if (parseMode) {
          [parsedText, entities] = await _parseMessageText(client, text, toParseMode(parseMode) ?? false);
        }
        const result = await client.invoke(
          new Api.messages.SendMessage({
            peer: resolved,
            message: parsedText,
            randomId: generateRandomBigInt(),
            ...(replyToObj ? { replyTo: replyToObj } : {}),
            ...(entities?.length ? { entities } : {}),
            ...(extra.effect ? { effect: bigInt(extra.effect) } : {}),
          }),
        );
        const id = extractMessageId(result);
        if (id === undefined) throw new Error("Telegram did not return a message ID for sendMessage");
        // Return a minimal UpdateShortSentMessage — it only carries `id`, avoiding fake peerId/date.
        return new Api.UpdateShortSentMessage({ id, pts: 0, ptsCount: 0, date: Math.floor(Date.now() / 1000) });
      }
      return await client.sendMessage(resolved, {
        message: text,
        ...topicReplyOptions(replyTo, topicId),
        ...(parseMode ? { parseMode: toParseMode(parseMode) } : {}),
      });
    }, `sendMessage to ${chatId}`);
  }

  /**
   * Send a file as a document.
   *
   * `opts.fileName` overrides the name the recipient sees. Without it GramJS
   * derives BOTH the document name and the MIME type from `basename(filePath)`
   * (see `utils.getAttributes`), which is wrong for any caller that materializes
   * bytes into an opaque temp file — the hosted server stores uploads as
   * `upl_<uuid>` with no extension, so recipients used to get a nameless
   * `application/octet-stream` blob.
   *
   * With a name we hand GramJS a `CustomFile` instead of the bare path, so the
   * filename attribute AND the MIME type are derived from the real name; the
   * bytes are still streamed from disk, no copy is made. `forceDocument` is
   * pinned on that path so supplying a name can never silently turn an
   * attachment into a re-compressed photo — extension-less paths already went
   * out as documents, and this keeps that contract.
   *
   * `opts.asPhoto` sends an uploaded JPEG, PNG or WebP as an ordinary photo: shown in the chat, but
   * compressed by Telegram and without its name. It takes no local path: teleproto already sends
   * .jpg and .png as photos. See sendPhotos.
   */
  async sendFile(
    chatId: string,
    filePath: FileInput,
    caption?: string,
    opts: { fileName?: string; asPhoto?: boolean } = {},
  ): Promise<void> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const fileName = opts.fileName;
    if (opts.asPhoto) {
      await this.sendPhotos(chatId, [uploadedPhoto(filePath)], [caption ?? ""]);
      return;
    }
    // pi-lens-ignore: sql-injection
    await this.rateLimiter.execute(async () => {
      const resolved = await this.resolvePeer(chatId);
      // The connection may be gone after the wait for a slot.
      const client = this.client;
      if (!client) throw new Error(NOT_CONNECTED_ERROR);
      if (isUploadedFile(filePath)) {
        // Bytes are already in Telegram; the InputFile name sets the document name and MIME.
        const name = fileName ?? nameWithSniffedExtension(filePath);
        await client.sendFile(resolved, { file: renamedInputFile(filePath, name), caption, forceDocument: true });
        return;
      }
      if (fileName) {
        const { size } = await stat(filePath);
        await client.sendFile(resolved, {
          file: new CustomFile(fileName, size, filePath),
          caption,
          forceDocument: true,
        });
        return;
      }
      await client.sendFile(resolved, { file: filePath, caption });
    }, `sendFile to ${chatId}`);
  }

  /**
   * Publish uploaded images as one photo or as an album of photos; returns the message IDs.
   *
   * Telegram makes the photos first, and refuses a bad image there, before anything is published.
   * The publication is one request with its own random IDs, so a repeat cannot make a duplicate.
   * It is repeated only after a flood wait; with any other unknown outcome the caller is told to
   * look at the chat.
   */
  private async sendPhotos(
    chatId: string,
    files: Array<Api.InputFile | Api.InputFileBig>,
    captions: string[],
    opts: { parseMode?: "md" | "html"; replyTo?: number; topicId?: number } = {},
  ): Promise<number[]> {
    const client = this.client;
    // Uploaded files belong to the client that uploaded them, and it may be gone after a wait.
    const run = <T>(what: string, call: (client: TelegramClient) => Promise<T>): Promise<T> =>
      this.rateLimiter.execute(async () => {
        if (!client || this.client !== client || !this.isConnected()) throw new Error(NOT_CONNECTED_ERROR);
        return call(client);
      }, `${what} to ${chatId}`);

    const { peer, texts } = await run("sendPhotos:peer", async (c) => ({
      peer: await c.getInputEntity(await this.resolvePeer(chatId)),
      // Without parseMode the client's own parser is used, as in teleproto's sendFile.
      texts: await Promise.all(
        captions.map((caption) => _parseMessageText(c, caption, toParseMode(opts.parseMode) ?? c.parseMode ?? false)),
      ),
    }));
    const randomIds = files.map(() => generateRandomBigInt());
    const items: Api.InputSingleMedia[] = [];
    for (const [i, file] of files.entries()) {
      const made = await run("sendPhotos:prepare", (c) =>
        c
          .invoke(new Api.messages.UploadMedia({ peer, media: new Api.InputMediaUploadedPhoto({ file }) }))
          .catch((e) => {
            throw mapPhotoError(e);
          }),
      );
      const photo = made instanceof Api.MessageMediaPhoto ? made.photo : undefined;
      if (!(photo instanceof Api.Photo))
        throw new Error("Telegram did not make a photo of the image. Nothing was sent.");
      const { id, accessHash, fileReference } = photo;
      const [message, entities] = texts[i] ?? ["", []];
      items.push(
        new Api.InputSingleMedia({
          media: new Api.InputMediaPhoto({ id: new Api.InputPhoto({ id, accessHash, fileReference }) }),
          randomId: randomIds[i],
          message,
          entities,
        }),
      );
    }

    const replyTo = buildReplyTo(opts.replyTo, opts.topicId);
    const [first] = items;
    const request =
      items.length === 1 && first
        ? new Api.messages.SendMedia({
            peer,
            media: first.media,
            message: first.message,
            randomId: first.randomId,
            entities: first.entities,
            replyTo,
          })
        : new Api.messages.SendMultiMedia({ peer, multiMedia: items, replyTo });
    const updates = await run("sendPhotos", (c) =>
      // Without teleproto's own retries, which would hide that the first try had an unknown outcome.
      c.invoke(request as Api.messages.SendMultiMedia, undefined, { maxRetryCount: 0 }).catch((e) => {
        throw isRefusal(e) ? e : sendUnconfirmed(e);
      }),
    );
    return sentMessageIds(updates, randomIds);
  }

  async sendVoice(
    chatId: string,
    filePath: FileInput,
    opts: {
      caption?: string;
      replyTo?: number;
      topicId?: number;
      parseMode?: "md" | "html";
      /** Original name of the audio. GramJS sniffs the codec from the name, so an
       * extension-less temp path yields `application/octet-stream` and no
       * DocumentAttributeAudio. See sendFile for the full rationale. */
      fileName?: string;
    } = {},
  ): Promise<{ id: number }> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const client = this.client;
    // pi-lens-ignore: sql-injection
    return this.rateLimiter.execute(async () => {
      const resolved = await this.resolvePeer(chatId);
      const file = isUploadedFile(filePath)
        ? renamedInputFile(filePath, opts.fileName ?? nameWithSniffedExtension(filePath))
        : opts.fileName
          ? new CustomFile(opts.fileName, (await stat(filePath)).size, filePath)
          : filePath;
      // Duration is intentionally auto-detected by GramJS from the audio file —
      // letting the AI override it would mis-report playback length in the Telegram UI.
      const message = await client.sendFile(resolved, {
        file,
        voiceNote: true,
        caption: opts.caption,
        parseMode: toParseMode(opts.parseMode),
        ...topicReplyOptions(opts.replyTo, opts.topicId),
      });
      return { id: message.id };
    }, `sendVoice to ${chatId}`);
  }

  async sendVideoNote(
    chatId: string,
    filePath: FileInput,
    opts: {
      duration?: number;
      length?: number;
      replyTo?: number;
      topicId?: number;
    } = {},
  ): Promise<{ id: number }> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const client = this.client;
    // pi-lens-ignore: sql-injection
    return this.rateLimiter.execute(async () => {
      const resolved = await this.resolvePeer(chatId);
      if (isUploadedFile(filePath)) {
        // An .mp4 name gives video/mp4, and the explicit round attribute makes it a video note.
        // `videoNote: true` is not passed: GramJS then adds a voice-audio attribute to the video.
        const message = await client.sendFile(resolved, {
          file: renamedInputFile(filePath, ensureExtension(filePath.fileName, "mp4")),
          attributes: [
            new Api.DocumentAttributeVideo({
              roundMessage: true,
              duration: opts.duration ?? 0,
              w: opts.length ?? 0,
              h: opts.length ?? 0,
            }),
          ],
          ...topicReplyOptions(opts.replyTo, opts.topicId),
        });
        return { id: message.id };
      }
      const attributes =
        opts.duration || opts.length
          ? [
              new Api.DocumentAttributeVideo({
                roundMessage: true,
                duration: opts.duration ?? 0,
                w: opts.length ?? 0,
                h: opts.length ?? 0,
              }),
            ]
          : undefined;
      const message = await client.sendFile(resolved, {
        file: filePath,
        videoNote: true,
        ...topicReplyOptions(opts.replyTo, opts.topicId),
        ...(attributes ? { attributes } : {}),
      });
      return { id: message.id };
    }, `sendVideoNote to ${chatId}`);
  }

  async sendContact(
    chatId: string,
    phone: string,
    firstName: string,
    opts: {
      lastName?: string;
      vcard?: string;
      replyTo?: number;
      topicId?: number;
    } = {},
  ): Promise<{ id: number }> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const client = this.client;
    // pi-lens-ignore: sql-injection
    return this.rateLimiter.execute(async () => {
      const resolved = await this.resolvePeer(chatId);
      const media = new Api.InputMediaContact({
        phoneNumber: phone,
        firstName,
        lastName: opts.lastName ?? "",
        vcard: opts.vcard ?? "",
      });
      const result = await client.invoke(
        new Api.messages.SendMedia({
          peer: resolved,
          media,
          message: "",
          randomId: generateRandomBigInt(),
          replyTo: buildReplyTo(opts.replyTo, opts.topicId),
        }),
      );
      const id = extractMessageId(result);
      if (id === undefined) throw new Error("Telegram did not return a message ID for sendContact");
      return { id };
    }, `sendContact to ${chatId}`);
  }

  async sendDice(
    chatId: string,
    emoji: string,
    opts: { replyTo?: number; topicId?: number } = {},
  ): Promise<{ id: number; value?: number }> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const client = this.client;
    // pi-lens-ignore: sql-injection
    return this.rateLimiter.execute(async () => {
      const resolved = await this.resolvePeer(chatId);
      const result = await client.invoke(
        new Api.messages.SendMedia({
          peer: resolved,
          media: new Api.InputMediaDice({ emoticon: emoji }),
          message: "",
          randomId: generateRandomBigInt(),
          replyTo: buildReplyTo(opts.replyTo, opts.topicId),
        }),
      );
      const dice = extractDiceResult(result);
      if (!dice) {
        const id = extractMessageId(result);
        if (id === undefined) throw new Error("Telegram did not return a message ID for sendDice");
        return { id };
      }
      return dice;
    }, `sendDice to ${chatId}`);
  }

  async sendLocation(
    chatId: string,
    latitude: number,
    longitude: number,
    opts: {
      accuracyRadius?: number;
      livePeriod?: number;
      heading?: number;
      proximityRadius?: number;
      replyTo?: number;
      topicId?: number;
    } = {},
  ): Promise<{ id: number }> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const client = this.client;
    // pi-lens-ignore: sql-injection
    return this.rateLimiter.execute(async () => {
      const resolved = await this.resolvePeer(chatId);
      const geoPoint = new Api.InputGeoPoint({
        lat: latitude,
        long: longitude,
        ...(opts.accuracyRadius !== undefined ? { accuracyRadius: opts.accuracyRadius } : {}),
      });
      const media = opts.livePeriod
        ? new Api.InputMediaGeoLive({
            geoPoint,
            period: opts.livePeriod,
            ...(opts.heading !== undefined ? { heading: opts.heading } : {}),
            ...(opts.proximityRadius !== undefined ? { proximityNotificationRadius: opts.proximityRadius } : {}),
          })
        : new Api.InputMediaGeoPoint({ geoPoint });
      const result = await client.invoke(
        new Api.messages.SendMedia({
          peer: resolved,
          media,
          message: "",
          randomId: generateRandomBigInt(),
          replyTo: buildReplyTo(opts.replyTo, opts.topicId),
        }),
      );
      const id = extractMessageId(result);
      if (id === undefined) throw new Error("Telegram did not return a message ID for sendLocation");
      return { id };
    }, `sendLocation to ${chatId}`);
  }

  async sendVenue(
    chatId: string,
    latitude: number,
    longitude: number,
    title: string,
    address: string,
    opts: {
      provider?: string;
      venueId?: string;
      venueType?: string;
      replyTo?: number;
      topicId?: number;
    } = {},
  ): Promise<{ id: number }> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const client = this.client;
    // pi-lens-ignore: sql-injection
    return this.rateLimiter.execute(async () => {
      const resolved = await this.resolvePeer(chatId);
      const media = new Api.InputMediaVenue({
        geoPoint: new Api.InputGeoPoint({ lat: latitude, long: longitude }),
        title,
        address,
        provider: opts.provider ?? "foursquare",
        venueId: opts.venueId ?? "",
        venueType: opts.venueType ?? "",
      });
      const result = await client.invoke(
        new Api.messages.SendMedia({
          peer: resolved,
          media,
          message: "",
          randomId: generateRandomBigInt(),
          replyTo: buildReplyTo(opts.replyTo, opts.topicId),
        }),
      );
      const id = extractMessageId(result);
      if (id === undefined) throw new Error("Telegram did not return a message ID for sendVenue");
      return { id };
    }, `sendVenue to ${chatId}`);
  }

  async sendAlbum(
    chatId: string,
    items: Array<{ filePath: FileInput; caption?: string; fileName?: string }>,
    opts: {
      caption?: string;
      parseMode?: "md" | "html";
      replyTo?: number;
      topicId?: number;
      /** Send uploaded images as ordinary photos, all of them (see sendFile). */
      asPhotos?: boolean;
    } = {},
  ): Promise<{ ids: number[] }> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    if (items.length < 2 || items.length > 10) {
      throw new Error("Album requires 2-10 items");
    }
    if (opts.asPhotos) {
      // Photos and documents do not mix in one album, so an item that is no photo stops the call.
      const photos = items.map((it) => uploadedPhoto(it.filePath));
      const captions = items.map((it, i) => (i === 0 ? (opts.caption ?? it.caption ?? "") : (it.caption ?? "")));
      const ids = await this.sendPhotos(chatId, photos, captions, opts);
      if (ids.length !== photos.length)
        throw sendUnconfirmed(new Error(`${ids.length} message IDs for ${photos.length} photos`));
      return { ids };
    }
    const client = this.client;
    // pi-lens-ignore: sql-injection
    return this.rateLimiter.execute(async () => {
      const resolved = await this.resolvePeer(chatId);
      // Album-level caption lands on the first item; per-item captions stay as provided.
      const captions = items.map((it, i) => (i === 0 ? (opts.caption ?? it.caption ?? "") : (it.caption ?? "")));
      // Named items travel as CustomFile so Telegram gets the real name + MIME
      // instead of `basename(tempPath)`. forceDocument is pinned for the whole
      // album in that case: album members must be homogeneous, and extension-less
      // temp paths already went out as documents — naming them must not silently
      // promote images to compressed photos and break the grouping.
      const named = items.some((it) => it.fileName || isUploadedFile(it.filePath));
      const files = await Promise.all(
        items.map(async (it) => {
          const path = it.filePath;
          if (isUploadedFile(path)) return renamedInputFile(path, it.fileName ?? nameWithSniffedExtension(path));
          return it.fileName ? new CustomFile(it.fileName, (await stat(path)).size, path) : path;
        }),
      );
      // GramJS sendFile auto-detects `file: string[]` and takes the _sendAlbum path,
      // which invokes messages.UploadMedia per item + messages.SendMultiMedia.
      const result = (await client.sendFile(resolved, {
        file: files,
        caption: captions,
        ...(named ? { forceDocument: true } : {}),
        parseMode: toParseMode(opts.parseMode),
        ...topicReplyOptions(opts.replyTo, opts.topicId),
      })) as unknown as Api.Message | Api.Message[] | undefined;
      const ids = Array.isArray(result)
        ? result.filter((m): m is Api.Message => m instanceof Api.Message).map((m) => m.id)
        : result instanceof Api.Message
          ? [result.id]
          : [];
      if (ids.length === 0) throw new Error("Telegram did not return any message IDs for sendAlbum");
      return { ids };
    }, `sendAlbum to ${chatId}`);
  }

  /** Stream a message's original file to `downloadPath` without holding it in memory. */
  async downloadMedia(chatId: string, messageId: number, downloadPath: string): Promise<string> {
    const reader = await this.openMedia(chatId, messageId);
    const handle = await open(downloadPath, "w");
    try {
      for await (const chunk of reader.stream()) {
        await writeAll((buf, offset, length) => handle.write(buf, offset, length), chunk);
      }
    } catch (e) {
      // Leave an empty file so the caller's reservation cleanup can remove it.
      await handle.truncate(0).catch(() => {});
      throw e;
    } finally {
      await handle.close();
    }
    return downloadPath;
  }

  /** Load a message for media access, with coded errors for a missing message or media. */
  private async loadMediaMessage(chatId: string, messageId: number): Promise<Api.Message> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const resolved = await this.resolvePeerToRead(chatId);
    const messages = await this.client.getMessages(resolved, { ids: [messageId] });
    const message = messages[0];
    if (!message) {
      throw new TelegramMediaError("MESSAGE_NOT_FOUND", `Message ${messageId} was not found in this chat.`);
    }
    if (!message.media) throw new TelegramMediaError("NO_MEDIA", `Message ${messageId} has no media.`);
    return message;
  }

  private async loadMediaSource(chatId: string, messageId: number): Promise<MediaSource> {
    return describeMessageMedia((await this.loadMediaMessage(chatId, messageId)).media);
  }

  /**
   * Locate a message's original file and return a reader for byte ranges of it.
   * One message lookup serves every read; an expired file reference reloads it once.
   */
  async openMedia(chatId: string, messageId: number): Promise<MediaReader> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const client = this.client;
    const source = await this.loadMediaSource(chatId, messageId);
    return new MediaReader(client, source, () => this.loadMediaSource(chatId, messageId));
  }

  /** Size, MIME type and name of a message's original file, without downloading it. */
  async getMediaInfo(chatId: string, messageId: number) {
    return (await this.openMedia(chatId, messageId)).info;
  }

  /** Read `length` bytes at `offset` of a message's original file straight from Telegram. */
  async readMediaRange(
    chatId: string,
    messageId: number,
    offset: number,
    length: number,
    signal?: AbortSignal,
  ): Promise<Buffer> {
    signal?.throwIfAborted();
    return (await this.openMedia(chatId, messageId)).readRange(offset, length, signal);
  }

  /** Stream a message's original file from `offset` in chunks of at most 512 KiB. */
  async *streamMedia(
    chatId: string,
    messageId: number,
    opts: { offset?: number; signal?: AbortSignal } = {},
  ): AsyncGenerator<Buffer> {
    opts.signal?.throwIfAborted();
    const reader = await this.openMedia(chatId, messageId);
    yield* reader.stream(opts.offset ?? 0, opts.signal);
  }

  /**
   * Upload `size` bytes from `source` into Telegram as they arrive, without disk or
   * full buffering. Pass the result to sendFile, sendVoice, sendVideoNote, sendAlbum,
   * sendStory or setProfilePhoto instead of a path. `fileName` decides the MIME type.
   */
  async uploadStream(
    source: AsyncIterable<Uint8Array>,
    size: number,
    fileName: string,
    signal?: AbortSignal,
    opts?: UploadStreamOptions,
  ): Promise<UploadedFile> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    return uploadStreamToTelegram(this.client, source, size, fileName, signal, opts);
  }

  /**
   * Download a message's media into memory.
   *
   * When `options.thumb` is given, GramJS fetches that thumbnail size instead of
   * the full file (`0` = smallest, larger indexes = bigger previews, `"preview"` = the smallest
   * one on which the picture can be made out, about 320 pixels). This keeps
   * payloads tiny — useful for callers that inline the bytes and pay per byte
   * (e.g. base64 in an LLM context). If the message has no thumbnail at that
   * index, GramJS returns an empty/`undefined` buffer; we transparently fall
   * back to the full file so the caller always gets bytes. `isThumb` reports
   * which one was served.
   *
   * Note: GramJS signals "no bytes" inconsistently — `undefined` for a missing
   * thumbnail, but `Buffer.alloc(0)` for undownloadable media (geo/poll/dice,
   * documents without a file, and several failure paths). An empty Buffer is
   * truthy, so we guard on `.length`, not truthiness, in both the fallback and
   * the final failure check — otherwise a 0-byte buffer would be returned as a
   * "successful" (but garbage) download.
   */
  async downloadMediaAsBuffer(
    chatId: string,
    messageId: number,
    options?: { thumb?: number | "preview"; maxBytes?: number; signal?: AbortSignal },
  ): Promise<{ buffer: Buffer; mimeType: string; isThumb: boolean; fileName?: string }> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const maxBytes = options?.maxBytes;
    if (maxBytes !== undefined && (!Number.isSafeInteger(maxBytes) || maxBytes <= 0)) {
      throw new Error("maxBytes must be a positive safe integer");
    }
    const guard = (downloaded = 0): void => {
      options?.signal?.throwIfAborted();
      if (maxBytes !== undefined && downloaded > maxBytes) throw new Error(`Media exceeds ${maxBytes} byte limit`);
    };
    guard();
    const message = await this.loadMediaMessage(chatId, messageId);
    guard();
    // Fail with the media type up front instead of GramJS's "not implemented" or empty bytes.
    if (isKnownUndownloadable(message.media)) throw notDownloadable(message.media);
    // SAFETY: media variants expose document/photo metadata only on those media (directly or
    // inside a link preview); every field here is optional, and actual downloaded bytes are
    // separately bounded even when metadata is absent or understates the size.
    type DocumentMeta = {
      id?: unknown;
      accessHash?: unknown;
      fileReference?: Buffer;
      dcId?: number;
      size?: { toString(): string };
      attributes?: { fileName?: string }[];
      thumbs?: ThumbLike[];
    };
    type PhotoMeta = { sizes?: ThumbLike[]; videoSizes?: ThumbLike[] };
    const media = message.media as unknown as {
      document?: DocumentMeta;
      photo?: PhotoMeta;
      webpage?: { document?: DocumentMeta; photo?: PhotoMeta };
    };
    // teleproto downloads a link preview's document, else its photo.
    const document = media.document ?? media.webpage?.document;
    const photo = document ? undefined : (media.photo ?? media.webpage?.photo);
    const checkFullSize = (): void => {
      if (document?.size !== undefined) guard(Number(document.size.toString()));
      if (photo) guard(photoReserveBytes(photo, undefined));
    };
    // teleproto invokes this after each chunk (at most 512 KiB). A thrown error
    // closes its iterator; the final guard also covers cached photo sizes,
    // which don't invoke progressCallback. teleproto allocates the whole file
    // before the first chunk, so metadata must deny large documents BEFORE the
    // call. signal is cooperative, not a way to cancel a blocked MTProto request.
    const progressCallback = (downloaded: { toString(): string }): void => guard(Number(downloaded.toString()));
    const guarded = maxBytes !== undefined || options?.signal ? { progressCallback } : {};
    let isThumb = false;
    let buffer: Buffer | undefined;
    const client = this.client;
    const download = async (params: object): Promise<Buffer | undefined> => {
      try {
        return (await client.downloadMedia(message, params)) as Buffer | undefined;
      } catch (e) {
        // teleproto throws for media GramJS answered with no bytes (stories, paid media, empty):
        // keep the coded error callers of ./service handle.
        if (e instanceof Error && /^Cannot download media of type /.test(e.message)) return undefined;
        throw mapMediaError(e);
      }
    };
    // A progressive document thumbnail: teleproto would request it by type but size the buffer by
    // the ORIGINAL (doc.size), so fetch that size directly with its own, bounded size.
    const downloadProgressiveThumb = async (doc: DocumentMeta, t: ThumbLike & { type?: string }) => {
      const size = Math.max(...(t.sizes ?? []));
      guard(size);
      try {
        return (await client.downloadFile(
          new Api.InputDocumentFileLocation({
            id: doc.id as Api.long,
            accessHash: doc.accessHash as Api.long,
            fileReference: doc.fileReference ?? Buffer.alloc(0),
            thumbSize: t.type ?? "",
          }),
          { fileSize: bigInt(size), dcId: doc.dcId, ...guarded },
        )) as Buffer | undefined;
      } catch (e) {
        throw mapMediaError(e);
      }
    };
    // teleproto reserves the whole target buffer before the first chunk, sized from metadata it
    // picks itself. Mirror that pick and bound it BEFORE the call. A missing or empty document
    // thumbnail makes teleproto fetch the ORIGINAL (sized doc.size) under a thumb request, so such
    // a request goes straight to the full path and its size check.
    const sizes = document ? document.thumbs : [...(photo?.sizes ?? []), ...(photo?.videoSizes ?? [])];
    const thumb = options?.thumb === "preview" ? previewIndex(sizes) : options?.thumb;
    let thumbAvailable = false;
    if (thumb !== undefined && Number.isInteger(thumb) && thumb >= 0) {
      if (document) {
        const picked = pickThumb(document.thumbs, thumb) as (ThumbLike & { type?: string }) | undefined;
        if (picked?.className === "PhotoSizeProgressive" && picked.type && picked.sizes?.length) {
          buffer = await downloadProgressiveThumb(document, picked);
          isThumb = !!buffer?.length;
        }
        thumbAvailable = !buffer?.length && (isCachedThumb(picked) || typeof picked?.size === "number");
        if (picked && isCachedThumb(picked)) guard(cachedThumbBytes(picked));
        else if (thumbAvailable && typeof picked?.size === "number") guard(picked.size);
      } else if (photo) {
        guard(photoReserveBytes(photo, thumb));
        thumbAvailable = true;
      } else {
        thumbAvailable = true;
      }
    }
    if (thumbAvailable && !buffer?.length) {
      buffer = await download({ thumb, ...guarded });
      isThumb = !!buffer?.length;
    }
    // No thumb requested, or this media has no thumbnail at that size → full file.
    if (!buffer?.length) {
      checkFullSize();
      buffer = await download(guarded);
    }
    if (!buffer?.length) {
      throw new TelegramMediaError(
        "MEDIA_UNAVAILABLE",
        "Telegram returned no bytes for this media. It may have expired, been deleted, or be a view-once photo or video.",
      );
    }
    guard(buffer.length);

    const mimeType = this.detectMimeType(buffer, message.media);
    const fileName = document?.attributes?.find((a) => typeof a.fileName === "string")?.fileName;
    return { buffer, mimeType, isThumb, ...(fileName !== undefined && { fileName }) };
  }

  /** Explicit capability for cloud callers: old core versions fail closed
   * instead of silently ignoring a size cap passed as an unknown option. */
  async downloadMediaBounded(
    chatId: string,
    messageId: number,
    options: { maxBytes: number; thumb?: number | "preview"; signal?: AbortSignal },
  ): Promise<{ buffer: Buffer; mimeType: string; isThumb: boolean; fileName?: string }> {
    return this.downloadMediaAsBuffer(chatId, messageId, options);
  }

  /** Detect MIME type from buffer magic bytes, falling back to media metadata */
  private detectMimeType(buffer: Buffer, media: unknown): string {
    // Check magic bytes first
    if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "image/jpeg";
    if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return "image/png";
    if (buffer[0] === 0x47 && buffer[1] === 0x49 && buffer[2] === 0x46) return "image/gif";
    if (
      buffer[0] === 0x52 &&
      buffer[1] === 0x49 &&
      buffer[2] === 0x46 &&
      buffer[3] === 0x46 &&
      buffer[8] === 0x57 &&
      buffer[9] === 0x45 &&
      buffer[10] === 0x42 &&
      buffer[11] === 0x50
    )
      return "image/webp";
    // Fall back to document mimeType
    const m = media as unknown as Record<string, unknown>;
    const doc = m.document as unknown as Record<string, unknown> | undefined;
    if (doc?.mimeType) return doc.mimeType as string;
    if (m.photo) return "image/jpeg";
    return "application/octet-stream";
  }

  async pinMessage(chatId: string, messageId: number, silent = false): Promise<void> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const resolved = await this.resolvePeer(chatId);
    await this.client.pinMessage(resolved, messageId, { notify: !silent });
  }

  async unpinMessage(chatId: string, messageId: number): Promise<void> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const resolved = await this.resolvePeer(chatId);
    await this.client.unpinMessage(resolved, messageId);
  }

  // ─── Dialogs ───────────────────────────────────────────────────────────────

  async getDialogs(
    limit = 20,
    offsetDate?: number,
    filterType?: "private" | "group" | "channel" | "contact_requests",
  ): Promise<
    Array<{
      id: string;
      name: string;
      type: string;
      unreadCount: number;
      isBot?: boolean;
      isContact?: boolean;
    }>
  > {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const fetchLimit = filterType ? limit * 3 : limit;
    const dialogs = await this.client.getDialogs({ limit: fetchLimit, ...(offsetDate ? { offsetDate } : {}) });
    const mapped = dialogs.map((d) => {
      const type = d.isGroup ? "group" : d.isChannel ? "channel" : "private";
      const isUser = d.entity instanceof Api.User;
      return {
        id: d.id?.toString() ?? "",
        name: d.title ?? d.name ?? "Unknown",
        type,
        unreadCount: d.unreadCount,
        ...(isUser
          ? { isBot: Boolean((d.entity as Api.User).bot), isContact: Boolean((d.entity as Api.User).contact) }
          : {}),
      };
    });
    if (filterType === "contact_requests") {
      return mapped.filter((d) => d.type === "private" && d.isContact === false).slice(0, limit);
    }
    return filterType ? mapped.filter((d) => d.type === filterType).slice(0, limit) : mapped;
  }

  /** Chats with a message in the period, see findPeriodChats. A flood wait ends the reading at once. */
  async getChatsInPeriod(options: PeriodOptions): Promise<PeriodChats> {
    const client = this.client;
    if (!client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const invoke: PeriodInvoke = async (request, signal) => {
      // Passed around the rate limiter, which would wait and try again with chats in hand.
      const answer = await this.rateLimiter.execute(async () => {
        try {
          signal.throwIfAborted();
          return { result: await this.invokeAs(client, request, { floodSleepThreshold: 0, abortSignal: signal }) };
        } catch (final) {
          const isFlood = extractFloodWaitSeconds(final, rpcCode(final) ?? String(final)) !== null;
          if (!isFlood && !signal.aborted) throw final;
          return { final };
        }
      }, "getChatsInPeriod");
      if ("final" in answer) throw answer.final;
      return answer.result;
    };
    const found = await findPeriodChats(invoke, options);
    // A reading that ran out of time ends without waiting for its last request.
    this.assertSameClient(client);
    return found;
  }

  async getUnreadDialogs(limit = 20): Promise<
    Array<{
      id: string;
      name: string;
      type: string;
      unreadCount: number;
      isBot?: boolean;
      isContact?: boolean;
      forum?: boolean;
      topics?: Array<{ id: number; title: string; unreadCount: number }>;
    }>
  > {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const dialogs = await this.client.getDialogs({ limit: limit * 3 });
    // A forum keeps unread counters per topic, so the chat counter can be 0 while topics are unread;
    // forums are checked topic by topic below and dropped there if nothing is unread, so the limit
    // is applied after that check
    const unread = dialogs.filter(
      (d) => d.unreadCount > 0 || (d.entity instanceof Api.Channel && Boolean(d.entity.forum)),
    );
    const results = await Promise.all(
      unread.map(async (d) => {
        const isUser = d.entity instanceof Api.User;
        const isForum = d.entity instanceof Api.Channel && Boolean(d.entity.forum);
        const base = {
          id: d.id?.toString() ?? "",
          name: d.title ?? d.name ?? "Unknown",
          type: d.isGroup ? "group" : d.isChannel ? "channel" : "private",
          unreadCount: d.unreadCount,
          ...(isUser
            ? { isBot: Boolean((d.entity as Api.User).bot), isContact: Boolean((d.entity as Api.User).contact) }
            : {}),
        };
        if (isForum) {
          try {
            const forumTopics = await this.getForumTopics(d.id?.toString() ?? "");
            // Forum flag set but Telegram returned no topics (CHANNEL_FORUM_MISSING): fall back to the chat counter.
            if (forumTopics.length === 0) return d.unreadCount > 0 ? { ...base, forum: true } : null;
            const unreadTopics = forumTopics
              .filter((t) => t.unreadCount > 0)
              .map((t) => ({ id: t.id, title: t.title, unreadCount: t.unreadCount }));
            const realUnread = unreadTopics.reduce((sum, t) => sum + t.unreadCount, 0);
            if (realUnread === 0) return null;
            return {
              ...base,
              unreadCount: realUnread,
              forum: true,
              topics: unreadTopics.length > 0 ? unreadTopics : undefined,
            };
          } catch {
            // Topics unknown: only the chat counter is left to go by
            return d.unreadCount > 0 ? { ...base, forum: true } : null;
          }
        }
        return base;
      }),
    );
    return results.filter((r) => r !== null).slice(0, limit);
  }

  async getContactRequests(limit = 20): Promise<
    Array<{
      id: string;
      name: string;
      username?: string;
      isBot: boolean;
      unreadCount: number;
      lastMessage?: string;
      lastMessageDate?: number;
    }>
  > {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const dialogs = await this.client.getDialogs({ limit: limit * 5 });
    return dialogs
      .filter((d) => {
        if (d.isGroup || d.isChannel) return false;
        // Saved Messages is a dialog with oneself, not a request
        return d.entity instanceof Api.User && !d.entity.contact && !d.entity.self;
      })
      .slice(0, limit)
      .map((d) => {
        const user = d.entity as Api.User;
        const msg = d.message;
        return {
          id: d.id?.toString() ?? "",
          name: [user.firstName, user.lastName].filter(Boolean).join(" ") || "Unknown",
          username: user.username ?? undefined,
          isBot: Boolean(user.bot),
          unreadCount: d.unreadCount,
          lastMessage: msg?.message ?? undefined,
          lastMessageDate: msg?.date ?? undefined,
        };
      });
  }

  // ─── Contacts ──────────────────────────────────────────────────────────────

  async addContact(userId: string, firstName: string, lastName?: string, phone?: string): Promise<void> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const entity = await this.client.getInputEntity(await this.numericSafe(userId));
    await this.client.invoke(
      new Api.contacts.AddContact({
        id: entity,
        firstName,
        lastName: lastName ?? "",
        phone: phone ?? "",
      }),
    );
  }

  /** Resolve a reference to a user entity; throws if it points at a group or channel. */
  private async resolveUser(userId: string): Promise<Api.User> {
    if (!this.client) throw new Error(NOT_CONNECTED_ERROR);
    const entity = await this.client.getEntity(await this.resolvePeer(userId));
    if (!(entity instanceof Api.User)) throw new Error(`${userId} is not a user`);
    return entity;
  }

  /**
   * Change how a contact is named in this account's address book only. The user's own
   * profile is untouched and they are not notified. Refuses non-contacts so a rename
   * never silently turns into adding someone.
   */
  /**
   * Fresh contact state of one peer. getEntity always asks Telegram (users.GetUsers),
   * unlike the entity cache behind getChatInfo, and costs one small request instead of
   * downloading the whole contact list.
   */
  async getContactStatus(userId: string): Promise<{ id: string; kind: "user" | "bot" | "other"; isContact: boolean }> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    // Числовой ID стабилен - через диалоги (нужен access hash). Username, с @ или без, - прямо
    // в GramJS, мимо entityCache и поиска по названию диалога: username мог сменить владельца
    const ref = NUMERIC_ID_RE.test(userId) ? await this.resolveNumericPeer(userId) : userId === "@me" ? "me" : userId;
    const entity = await this.client.getEntity(ref);
    if (!(entity instanceof Api.User)) return { id: markedPeerId(entity), kind: "other", isContact: false };
    return { id: markedPeerId(entity), kind: entity.bot ? "bot" : "user", isContact: Boolean(entity.contact) };
  }

  async renameContact(
    userId: string,
    firstName: string,
    lastName?: string,
  ): Promise<{ id: string; previousName: string }> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const user = await this.resolveUser(userId);
    if (!user.contact) throw new Error(`${userId} is not in your contacts`);
    const previousName = [user.firstName, user.lastName].filter(Boolean).join(" ");
    await this.client.invoke(
      new Api.contacts.AddContact({
        id: getInputUser(user),
        firstName,
        lastName: lastName ?? "",
        // Keep the stored number: the rename must not change anything else about the contact
        phone: user.phone ?? "",
      }),
    );
    return { id: user.id.toString(), previousName };
  }

  /**
   * Remove users from this account's address book. Chats, message history and blocks
   * are not touched. Users that are not contacts are reported, not sent to Telegram.
   */
  async deleteContacts(userIds: string[]): Promise<{ deleted: string[]; notContacts: string[] }> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const targets: Api.User[] = [];
    const deleted: string[] = [];
    const notContacts: string[] = [];
    for (const ref of userIds) {
      const user = await this.resolveUser(ref);
      if (!user.contact) {
        notContacts.push(ref);
        continue;
      }
      if (targets.some((u) => u.id.equals(user.id))) continue;
      targets.push(user);
      deleted.push(ref);
    }
    if (targets.length > 0) {
      await this.client.invoke(new Api.contacts.DeleteContacts({ id: targets.map((u) => getInputUser(u)) }));
    }
    return { deleted, notContacts };
  }

  async blockUser(userId: string): Promise<void> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const entity = await this.client.getInputEntity(await this.numericSafe(userId));
    await this.client.invoke(new Api.contacts.Block({ id: entity }));
  }

  async reportSpam(chatId: string): Promise<void> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const peer = await this.client.getInputEntity(await this.numericSafe(chatId));
    await this.client.invoke(new Api.messages.ReportSpam({ peer }));
  }

  // ─── Read state ────────────────────────────────────────────────────────────

  /**
   * Mark a chat as read. In a forum the chat history and each topic keep their own read state,
   * so every topic that still has unread messages is read separately, like the official apps do.
   */
  async markAsRead(chatId: string): Promise<{
    topicsMarked?: number;
    topicsFailed?: number;
    topicError?: string;
    topicsRemaining?: number;
    topicsNotChecked?: boolean;
  }> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const client = this.client;
    const entity = await this.resolveChat(chatId);
    await client.markAsRead(entity);
    if (!(entity instanceof Api.Channel) || !entity.forum) return {};

    // A scan stopped by the page cap resumes where it ended, so repeated calls reach every topic
    const channelKey = entity.id.toString();
    const scan = await this.listForumTopicsForRead(entity, this.forumReadCursors.get(channelKey));
    const allUnread = scan.topics.filter((t) => t.unreadCount > 0);
    let topicsMarked = 0;
    let topicsFailed = 0;
    let topicError: string | undefined;
    // GramJS sleeps through FloodWaits up to 60 s on its own, so the loop also has a time budget
    const deadline = Date.now() + FORUM_READ_TIME_BUDGET_MS;
    for (const topic of allUnread.slice(0, FORUM_READ_MAX_TOPICS)) {
      if (Date.now() > deadline) break;
      try {
        await this.rateLimiter.execute(
          () =>
            client.invoke(
              new Api.messages.ReadDiscussion({ peer: entity, msgId: topic.id, readMaxId: topic.topMessage }),
            ),
          `markAsRead topic ${topic.id} in ${chatId}`,
          // Waiting out a FloodWait per topic could hang the call for minutes and then keep sending
          { throwOnFloodWait: true },
        );
        topicsMarked++;
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        // Telegram asked to slow down: stop here, the rest is reported as remaining
        if (message.startsWith(FLOOD_WAIT_ERROR_PREFIX)) {
          topicError = message;
          break;
        }
        // One broken topic must not leave the rest unread; report the count and the first cause
        topicsFailed++;
        topicError ??= message;
      }
    }
    const topicsRemaining = allUnread.length - topicsMarked - topicsFailed;
    // Move on to the next range only when this one is fully read; otherwise the next call rescans it
    if (topicsRemaining === 0 && topicsFailed === 0) {
      if (scan.next) this.forumReadCursors.set(channelKey, scan.next);
      else this.forumReadCursors.delete(channelKey);
    }
    return {
      topicsMarked,
      ...(topicsFailed > 0 ? { topicsFailed } : {}),
      ...(topicError ? { topicError } : {}),
      ...(topicsRemaining > 0 ? { topicsRemaining } : {}),
      // Topics past the scan cap were not looked at yet: say so instead of reporting the forum as done
      ...(scan.next ? { topicsNotChecked: true } : {}),
    };
  }

  /**
   * Topics of a forum with their read state, from `from` (or the start) for at most FORUM_READ_MAX_PAGES pages.
   * `next` is set when the list goes on past the cap.
   */
  private async listForumTopicsForRead(
    channel: Api.Channel,
    from?: ForumTopicsCursor,
  ): Promise<{ topics: Array<{ id: number; topMessage: number; unreadCount: number }>; next?: ForumTopicsCursor }> {
    if (!this.client) throw new Error(NOT_CONNECTED_ERROR);
    const pageSize = 100;
    const out: Array<{ id: number; topMessage: number; unreadCount: number }> = [];
    let cursor: ForumTopicsCursor = from ?? { offsetDate: 0, offsetId: 0, offsetTopic: 0 };
    for (let page = 0; page < FORUM_READ_MAX_PAGES; page++) {
      const result = await this.client.invoke(
        new Api.messages.GetForumTopics({
          peer: channel,
          limit: pageSize,
          offsetDate: cursor.offsetDate,
          offsetId: cursor.offsetId,
          offsetTopic: cursor.offsetTopic,
        }),
      );
      const topics = result.topics.filter((t): t is Api.ForumTopic => t instanceof Api.ForumTopic);
      for (const t of topics) out.push({ id: t.id, topMessage: t.topMessage, unreadCount: t.unreadCount });
      const last = topics.at(-1);
      // Only an empty page is the end: the server may return fewer topics than asked, and the total
      // count changes as topics are deleted. A cursor that does not move would loop, so it ends the scan too.
      if (!last || last.id === cursor.offsetTopic) return { topics: out };
      // The cursor follows the order the server used: by creation date, or by the last message
      const lastMessage = result.messages.find((m) => m.id === last.topMessage);
      cursor = {
        offsetDate:
          !result.orderByCreateDate && (lastMessage instanceof Api.Message || lastMessage instanceof Api.MessageService)
            ? lastMessage.date
            : last.date,
        offsetId: last.topMessage,
        offsetTopic: last.id,
      };
    }
    return { topics: out, next: cursor };
  }

  async getMessageById(
    chatId: string,
    messageId: number,
  ): Promise<{
    id: number;
    text: string;
    sender: string;
    date: string;
    media?: MessageMediaInfo;
    reactions?: { emoji: string; count: number; me: boolean }[];
  } | null> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const resolved = await this.resolvePeer(chatId, "part");
    const messages = await this.client.getMessages(resolved, { ids: [messageId] });
    const m = messages[0];
    if (!m || m.id !== messageId) return null;
    return {
      id: m.id,
      text: m.message ?? "",
      sender: await this.resolveSenderName(m.senderId),
      date: new Date((m.date ?? 0) * 1000).toISOString(),
      media: describeContent(m),
      reactions: this.extractReactions(m.reactions),
    };
  }

  async forwardMessage(fromChatId: string, toChatId: string, messageIds: number[]): Promise<void> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const resolvedFrom = await this.resolvePeer(fromChatId);
    const resolvedTo = await this.resolvePeer(toChatId);
    await this.client.forwardMessages(resolvedTo, { messages: messageIds, fromPeer: resolvedFrom });
  }

  async editMessage(chatId: string, messageId: number, newText: string): Promise<void> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    // pi-lens-ignore: sql-injection
    await this.rateLimiter.execute(async () => {
      const resolved = await this.resolvePeer(chatId);
      await this.client?.editMessage(resolved, { message: messageId, text: newText });
    }, `editMessage ${messageId} in ${chatId}`);
  }

  /**
   * Delete messages for everyone, only those that are in this chat. Outside channels message IDs
   * are numbered per account and messages.DeleteMessages has no chat, so an ID from another
   * private chat or group would delete the message there.
   */
  async deleteMessages(chatId: string, messageIds: number[]): Promise<DeleteMessagesResult> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const client = this.client;
    const ids = [...new Set(messageIds)];
    const { peer, deleted } = await this.rateLimiter.execute(async () => {
      const peer = await client.getInputEntity(await this.resolvePeer(chatId));
      // teleproto leaves out messages of other chats.
      const found = await client.getMessages(peer, { ids: [...ids] });
      const here = new Set(found.map((m) => m?.id));
      return { peer, deleted: ids.filter((id) => here.has(id)) };
    }, "deleteMessages lookup");
    this.assertSameClient(client);
    // The chat is left out of both retry contexts: they are logged, and it can be a phone number.
    // Separate from the lookup: retried together after a network error, deleted messages would look missing.
    for (let done = 0; done < deleted.length; done += DELETE_BATCH) {
      try {
        await this.rateLimiter.execute(async () => {
          this.assertSameClient(client);
          await client.deleteMessages(peer, deleted.slice(done, done + DELETE_BATCH), { revoke: true });
        }, "deleteMessages");
      } catch (e) {
        if (done === 0) throw e;
        const reason = e instanceof Error ? e.message : String(e);
        throw new Error(`${reason}. Already deleted before this error: ${deleted.slice(0, done).join(", ")}`);
      }
    }
    return { deleted, notFound: ids.filter((id) => !deleted.includes(id)) };
  }

  async getScheduledMessages(chatId: string): Promise<
    Array<{
      id: number;
      date: string;
      text: string;
      media?: MessageMediaInfo;
    }>
  > {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    return this.rateLimiter.execute(async () => {
      const resolved = await this.resolvePeer(chatId, "part");
      const peer = await this.client?.getInputEntity(resolved);
      if (!peer) throw new Error(`Cannot resolve peer for ${chatId}`);
      const result = await this.client?.invoke(new Api.messages.GetScheduledHistory({ peer, hash: bigInt(0) }));
      if (!result || result instanceof Api.messages.MessagesNotModified) return [];
      const messages = (result as Api.messages.Messages | Api.messages.MessagesSlice | Api.messages.ChannelMessages)
        .messages;
      return messages
        .filter((m): m is Api.Message => m instanceof Api.Message)
        .map((m) => ({
          id: m.id,
          date: new Date((m.date ?? 0) * 1000).toISOString(),
          text: m.message ?? "",
          media: describeContent(m),
        }));
    }, `getScheduledMessages in ${chatId}`);
  }

  async deleteScheduledMessages(chatId: string, messageIds: number[]): Promise<void> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    await this.rateLimiter.execute(async () => {
      const resolved = await this.resolvePeer(chatId);
      const peer = await this.client?.getInputEntity(resolved);
      if (!peer) throw new Error(`Cannot resolve peer for ${chatId}`);
      await this.client?.invoke(new Api.messages.DeleteScheduledMessages({ peer, id: messageIds }));
    }, `deleteScheduledMessages in ${chatId}`);
  }

  /**
   * messages.GetReplies, newest first, in as many requests as `limit` needs. `invoke` sends one
   * request, so a retry repeats that page only.
   */
  private async fetchReplies(
    invoke: (request: Api.messages.GetReplies) => Promise<Api.messages.TypeMessages>,
    names: SenderNames,
    peer: Api.TypeInputPeer,
    msgId: number,
    limit: number,
    offsetId = 0,
  ): Promise<Api.Message[]> {
    const wanted = limit > MESSAGES_PAGE_MAX ? Math.trunc(limit) : limit;
    // Once a second page is needed, the reading goes on until it has enough or meets an empty page.
    let paged = wanted > MESSAGES_PAGE_MAX;
    const found: Api.Message[] = [];
    let before = Math.trunc(offsetId);
    for (;;) {
      const result = await invoke(
        new Api.messages.GetReplies({
          peer,
          msgId,
          offsetId: before,
          offsetDate: 0,
          addOffset: 0,
          limit: paged ? MESSAGES_PAGE_MAX : wanted,
          maxId: 0,
          minId: 0,
          hash: bigInt(0),
        }),
      );
      const page = "messages" in result ? result.messages : [];
      const last = page.at(-1)?.id;
      // A page can come short with older messages left, so only an empty one ends the thread.
      if (last === undefined || last <= 0 || (before > 0 && last >= before)) return found;
      names.learn(result);
      // Service messages are not returned, so they do not count towards the limit either.
      const messages = page.filter((m): m is Api.Message => m instanceof Api.Message);
      found.push(...messages);
      if (found.length >= wanted) return wanted > 0 ? found.slice(0, wanted) : found;
      paged ||= lostToService(page, messages, wanted);
      if (!paged) return found;
      before = last;
    }
  }

  /** One request bound to `client`: fails if another account took its place before or meanwhile. */
  private async invokeAs<T>(
    client: TelegramClient,
    request: Api.Request<unknown, T>,
    options?: { floodSleepThreshold: number; abortSignal?: AbortSignal },
  ): Promise<T> {
    this.assertSameClient(client);
    try {
      return (await client.invoke(request as never, undefined, options)) as T;
    } finally {
      // On failure too: an error of the replaced client says nothing about the chat.
      this.assertSameClient(client);
    }
  }

  /** Sender names of one listing: taken from the listing's own users and chats, else asked once each. */
  private senderNames(client: TelegramClient): SenderNames {
    const names = new Map<string, Promise<string>>();
    const lanes: Promise<unknown>[] = Array(SENDER_LOOKUPS_MAX).fill(Promise.resolve());
    let lookups = 0;
    const ask = (senderId: bigInt.BigInteger | undefined) => {
      const lane = lookups++ % SENDER_LOOKUPS_MAX;
      const name = lanes[lane].then(() => {
        // The queue outlives a failed listing: never ask another account for this one's senders.
        this.assertSameClient(client);
        return this.resolveSenderName(senderId);
      });
      lanes[lane] = name;
      return name;
    };
    return {
      learn: (result) => {
        if (!("messages" in result)) return;
        for (const entity of [...result.users, ...result.chats]) {
          // A `min` entity may be cut down, so such a sender is asked for.
          if ((entity as { min?: boolean }).min) continue;
          const name = entityName(entity);
          if (name !== undefined) names.set(markedPeerId(entity), Promise.resolve(name));
        }
      },
      of: async (senderId) => {
        const key = senderId?.toString() ?? "";
        const name = names.get(key) ?? ask(senderId);
        names.set(key, name);
        const resolved = await name;
        // Names come from the current client: after a relogin they would be another account's.
        this.assertSameClient(client);
        return resolved;
      },
    };
  }

  /**
   * Replies to a message, older than `offsetId` when it is given; empty when the message has no
   * reply thread (see isNoReplyThread).
   */
  async getReplies(
    chatId: string,
    messageId: number,
    limit = 20,
    offsetId?: number,
  ): Promise<
    Array<{
      id: number;
      text: string;
      sender: string;
      date: string;
      media?: MessageMediaInfo;
      reactions?: { emoji: string; count: number; me: boolean }[];
    }>
  > {
    const client = this.client;
    if (!client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const context = `getReplies for ${messageId} in ${chatId}`;
    const peer = await this.rateLimiter.execute(
      async () => client.getInputEntity(await this.resolvePeerToRead(chatId)),
      context,
    );
    if (!peer) throw new Error(`Cannot resolve peer for ${chatId}`);
    const names = this.senderNames(client);
    let answered = false;
    const invoke = async (request: Api.messages.GetReplies) => {
      const result = await this.rateLimiter.execute(() => this.invokeAs(client, request), context);
      answered = true;
      return result;
    };
    let messages: Api.Message[];
    try {
      messages = await this.fetchReplies(invoke, names, peer, messageId, limit, offsetId);
    } catch (e) {
      // Only the first answer tells that there is no thread; later the thread was cut off midway.
      if (!answered && isNoReplyThread(e, peer)) return [];
      throw e;
    }
    return Promise.all(
      messages.map(async (m) => ({
        id: m.id,
        text: m.message ?? "",
        sender: await names.of(m.senderId),
        date: new Date((m.date ?? 0) * 1000).toISOString(),
        media: describeContent(m),
        reactions: this.extractReactions(m.reactions),
      })),
    );
  }

  /** Link to a message, or why there is none (see MessageLinkResult). */
  async getMessageLink(chatId: string, messageId: number, thread = false): Promise<MessageLinkResult> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    return this.rateLimiter.execute(async () => {
      const entity = await this.resolveChat(chatId, "part");
      if (entity instanceof Api.User || entity instanceof Api.Chat || entity instanceof Api.Community) {
        return { status: "no_links" };
      }
      if (!(entity instanceof Api.Channel)) {
        const forbidden =
          entity instanceof Api.ChannelForbidden ||
          entity instanceof Api.ChatForbidden ||
          entity instanceof Api.CommunityForbidden;
        throw new Error(
          forbidden ? "No link: this account has no access to the chat any more" : "No link: the chat is not available",
        );
      }
      // Direct messages of a channel are a channel of their own, but without links.
      if (entity.monoforum) return { status: "no_links" };
      let result: Api.ExportedMessageLink | undefined;
      try {
        result = await this.client?.invoke(
          new Api.channels.ExportMessageLink({ channel: entity, id: messageId, thread }),
        );
      } catch (e) {
        const code = rpcCode(e);
        if (code === "MESSAGE_ID_INVALID") return { status: "no_message" };
        if (code === "CHANNEL_MONOFORUM_UNSUPPORTED") return { status: "no_links" };
        throw e;
      }
      if (!result) throw new Error("Failed to export message link");
      return { status: "ok", link: result.link };
    }, `getMessageLink for ${messageId} in ${chatId}`);
  }

  async getUnreadMentions(
    chatId: string,
    limit = 20,
  ): Promise<
    Array<{
      id: number;
      text: string;
      sender: string;
      date: string;
      media?: MessageMediaInfo;
      reactions?: { emoji: string; count: number; me: boolean }[];
    }>
  > {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    return this.rateLimiter.execute(async () => {
      const resolved = await this.resolvePeer(chatId);
      const peer = await this.client?.getInputEntity(resolved);
      if (!peer) throw new Error(`Cannot resolve peer for ${chatId}`);
      const result = await this.client?.invoke(
        new Api.messages.GetUnreadMentions({
          peer,
          offsetId: 0,
          addOffset: 0,
          limit,
          maxId: 0,
          minId: 0,
        }),
      );
      if (!result || result instanceof Api.messages.MessagesNotModified) return [];
      const typedResult = result as Api.messages.Messages | Api.messages.MessagesSlice | Api.messages.ChannelMessages;
      const messages = typedResult.messages;
      const items = await Promise.all(
        messages
          .filter((m): m is Api.Message => m instanceof Api.Message)
          .map(async (m) => ({
            id: m.id,
            text: m.message ?? "",
            sender: await this.resolveSenderName(m.senderId),
            date: new Date((m.date ?? 0) * 1000).toISOString(),
            media: describeContent(m),
            reactions: this.extractReactions(m.reactions),
          })),
      );
      // Only mark all as read when we received the complete set; if truncated, marking all
      // would silently clear mentions the caller hasn't seen yet.
      const totalCount = "count" in typedResult ? typedResult.count : items.length;
      if (items.length > 0 && items.length >= totalCount) {
        try {
          await this.client?.invoke(new Api.messages.ReadMentions({ peer }));
        } catch {
          // best-effort; don't discard fetched items on mark-read failure
        }
      }
      return items;
    }, `getUnreadMentions in ${chatId}`);
  }

  async getUnreadReactions(
    chatId: string,
    limit = 20,
  ): Promise<
    Array<{
      id: number;
      text: string;
      sender: string;
      date: string;
      media?: MessageMediaInfo;
      reactions?: { emoji: string; count: number; me: boolean }[];
    }>
  > {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    return this.rateLimiter.execute(async () => {
      const resolved = await this.resolvePeer(chatId);
      const peer = await this.client?.getInputEntity(resolved);
      if (!peer) throw new Error(`Cannot resolve peer for ${chatId}`);
      const result = await this.client?.invoke(
        new Api.messages.GetUnreadReactions({
          peer,
          offsetId: 0,
          addOffset: 0,
          limit,
          maxId: 0,
          minId: 0,
        }),
      );
      if (!result || result instanceof Api.messages.MessagesNotModified) return [];
      const typedResult = result as Api.messages.Messages | Api.messages.MessagesSlice | Api.messages.ChannelMessages;
      const messages = typedResult.messages;
      const items = await Promise.all(
        messages
          .filter((m): m is Api.Message => m instanceof Api.Message)
          .map(async (m) => ({
            id: m.id,
            text: m.message ?? "",
            sender: await this.resolveSenderName(m.senderId),
            date: new Date((m.date ?? 0) * 1000).toISOString(),
            media: describeContent(m),
            reactions: this.extractReactions(m.reactions),
          })),
      );
      // Only mark all as read when we received the complete set; if truncated, marking all
      // would silently clear reactions the caller hasn't seen yet.
      const totalCount = "count" in typedResult ? typedResult.count : items.length;
      if (items.length > 0 && items.length >= totalCount) {
        try {
          await this.client?.invoke(new Api.messages.ReadReactions({ peer }));
        } catch {
          // best-effort; don't discard fetched items on mark-read failure
        }
      }
      return items;
    }, `getUnreadReactions in ${chatId}`);
  }

  async translateText(chatId: string, messageIds: number[], toLang: string): Promise<string[]> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    return this.rateLimiter.execute(async () => {
      const resolved = await this.resolvePeer(chatId);
      const peer = await this.client?.getInputEntity(resolved);
      if (!peer) throw new Error(`Cannot resolve peer for ${chatId}`);
      const result = await this.client?.invoke(new Api.messages.TranslateText({ peer, id: messageIds, toLang }));
      if (!result) return [];
      return result.result.map((t) => (t instanceof Api.TextWithEntities ? t.text : ""));
    }, `translateText in ${chatId}`);
  }

  async sendTyping(
    chatId: string,
    action: "typing" | "upload_photo" | "upload_document" | "cancel" = "typing",
  ): Promise<void> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    return this.rateLimiter.execute(async () => {
      let stamped = false;
      if (action !== "cancel") {
        const now = Date.now();
        const last = this.lastTypingAt.get(chatId) ?? 0;
        if (now - last < 10_000) return;
        this.lastTypingAt.set(chatId, now);
        stamped = true;
      }
      try {
        const resolved = await this.resolvePeer(chatId);
        const peer = await this.client?.getInputEntity(resolved);
        if (!peer) throw new Error(`Cannot resolve peer for ${chatId}`);
        let sendAction: Api.TypeSendMessageAction;
        switch (action) {
          case "cancel":
            sendAction = new Api.SendMessageCancelAction();
            break;
          case "upload_photo":
            sendAction = new Api.SendMessageUploadPhotoAction({ progress: 0 });
            break;
          case "upload_document":
            sendAction = new Api.SendMessageUploadDocumentAction({ progress: 0 });
            break;
          default:
            sendAction = new Api.SendMessageTypingAction();
        }
        await this.client?.invoke(new Api.messages.SetTyping({ peer, action: sendAction }));
        if (action === "cancel") {
          this.lastTypingAt.delete(chatId);
        }
      } catch (err) {
        if (stamped) this.lastTypingAt.delete(chatId);
        throw err;
      }
    }, `sendTyping in ${chatId}`);
  }

  // ─── Chat lookup & info ────────────────────────────────────────────────────

  /**
   * Resolve a chat by ID, username, or display name.
   * Falls back to searching user's dialogs if getEntity() fails.
   * `match` is "part" only where nothing is sent, changed, marked as read or spent.
   */
  async resolveChat(ref: string, match: TitleMatch = "full"): Promise<ChatEntity> {
    const client = this.client;
    if (!client) throw new Error(NOT_CONNECTED_ERROR);
    const chatId = normalizeChatRef(ref);

    // A number is an ID, never a name: one path for every numeric lookup (see resolveNumericPeer).
    if (NUMERIC_ID_RE.test(chatId)) {
      const found = await this.resolveNumericPeer(chatId);
      if (isChatEntity(found)) return found;
      // Only an input peer is known; callers here need the chat itself. InputPeerSelf carries no
      // number: it stands for the account's own user, which is the requested number.
      const self = found instanceof Api.InputPeerSelf;
      const want = self ? chatId : markedPeerId(found);
      const isWanted = (x: unknown): x is ChatEntity =>
        isChatEntity(x) && markedPeerId(x) === want && (!self || (x instanceof Api.User && Boolean(x.self)));
      let entity: unknown;
      try {
        entity = await client.getEntity(found);
      } catch (e) {
        if (e instanceof ChatLookupError) throw e;
        // Telegram did not return it right now: the first page of dialogs may hold it (as on main).
        const page = await client.getDialogs({ limit: DIALOG_PAGE }).catch(() => []);
        this.assertSameClient(client);
        entity = page.map((d) => d.entity).find(isWanted);
        if (!entity) throw e;
      }
      this.assertSameClient(client);
      if (!isWanted(entity)) throw cannotFindChatError(chatId);
      // Cached like any resolved chat; for a bare number only a user (a channel stays provisional).
      if (isMarkedId(chatId) || entity instanceof Api.User) this.entityCache.set(chatId, entity);
      return entity;
    }

    // The account itself: a failure here must not fall through to a dialog called "Me".
    if (chatId === "me") {
      const me = await client.getEntity("me");
      this.assertSameClient(client);
      return me;
    }

    const cached = this.entityCache.get(chatId);
    // A chat that a reading call found by a part of its title is not good enough to write to.
    const isKnownWell = match === "part" || this.foundBy.get(chatId) !== "part of title";
    if (cached && isKnownWell && this.isStillAt(client, chatId, cached)) {
      if (match === "full") this.assertIsWhatWasRead(chatId, cached);
      return cached;
    }

    // An address is nothing else: a chat titled "@name" may belong to anyone.
    // Nor does what was a username turn into the title of some other chat.
    const assertMayBeTitle = () => {
      const wasUsername = this.foundBy.get(chatId) === "username" || this.seenUsernames.get(client)?.hasMoved(chatId);
      if (isAddress(chatId) || wasUsername) throw cannotFindChatError(chatId);
    };

    // First try direct resolve (username, phone)
    try {
      // teleproto looks a name up every time; Telegram may have just shown whose it is.
      const name = isAddress(chatId) || this.foundBy.get(chatId) === "username" ? usernameIn(chatId) : undefined;
      const shown = name && this.seenUsernames.get(client)?.fresh(name);
      let entity: ChatEntity | undefined;
      if (shown) {
        entity = await client.getEntity(shown).catch((e: unknown) => {
          if (GONE_PEER_RE.test(e instanceof Error ? e.message : String(e))) return undefined;
          throw e;
        });
        // The answer may be the very one that shows the username gone.
        if (entity && !this.isStillAt(client, chatId, entity)) entity = undefined;
        const seen = this.seenUsernames.get(client);
        // Not a newer owner that came up meanwhile.
        if (!entity && seen?.fresh(name as string) === shown) seen.forget(name as string);
      }
      entity ??= await client.getEntity(chatId);
      this.assertSameClient(client);
      if (match === "full") this.assertIsWhatWasRead(chatId, entity);
      this.entityCache.set(chatId, entity);
      if (!isAddress(chatId)) this.foundBy.set(chatId, "username");
      return entity;
    } catch (e) {
      if (e instanceof ChatLookupError) throw e;
      // A flood wait or a network failure does not say that there is no such username.
      if (!isUnknownPeerError(e)) throw e;
      assertMayBeTitle();
      // Fall through to dialog search
    }

    const dialogs = await client.getDialogs({ limit: DIALOG_PAGE });
    this.assertSameClient(client);
    // Another call may have found the username meanwhile.
    assertMayBeTitle();

    // Search dialogs by display name
    const query = chatId.toLowerCase();

    // Exact match first, then partial (for reading); several chats with one name are never guessed between.
    // The whole name is compared as the lists show it: copied from an answer, it has to find its own
    // chat. A part of a name is not, or a chat that was no match before could be taken for another.
    const shownName = (name: string) => oneLine(name).toLowerCase();
    const exact = dialogs.filter((d) => shownName(d.title ?? "") === shownName(chatId));
    const similar = exact.length > 0 ? [] : dialogs.filter((d) => d.title?.toLowerCase().includes(query));
    const list = (chats: typeof dialogs) =>
      chats.map((d) => `  ${oneLine(d.title ?? "")} (${d.entity ? markedPeerId(d.entity) : "?"})`).join("\n");
    if (match === "full" && similar.length > 0) {
      const more = similar.length > SIMILAR_LIMIT ? `\n  and ${similar.length - SIMILAR_LIMIT} more` : "";
      throw new AmbiguousChatError(
        `There is no chat "${oneLine(chatId)}". Nothing was done: only a part of a name matches, and that may be somebody else. ` +
          `Ask the user which chat is meant, then repeat with its ID:\n${list(similar.slice(0, SIMILAR_LIMIT))}${more}`,
      );
    }
    const named = exact.length > 0 ? exact : similar;
    if (named.length === 1 && named[0].entity) {
      if (match === "full") this.assertIsWhatWasRead(chatId, named[0].entity);
      this.entityCache.set(chatId, named[0].entity);
      const kind = exact.length > 0 ? "title" : "part of title";
      this.foundBy.set(chatId, kind);
      if (kind === "part of title") {
        const { id, line } = chatLine(named[0].entity);
        const key = partKey(chatId);
        this.readByPart.set(key, (this.readByPart.get(key) ?? new Map()).set(id, line));
      }
      // Unless another call that is still asking finds that it is a username.
      this.seenUsernames.get(client)?.ifFound(chatId, () => {
        if (this.client !== client || this.foundBy.get(chatId) !== kind) return;
        this.entityCache.delete(chatId);
        this.foundBy.delete(chatId);
      });
      return named[0].entity;
    }
    if (named.length > 1) {
      throw new AmbiguousChatError(
        `Multiple chats match "${oneLine(chatId)}". Use the numeric ID instead:\n${list(named)}`,
      );
    }

    throw cannotFindChatError(chatId);
  }

  /**
   * The words that a reading call took for a part of a chat's title may lead to another chat now: a
   * newcomer is called so, or has the username. An answer to what was read must not go there. This
   * does not depend on the caches of names, which calls that run at the same time rewrite.
   */
  private assertIsWhatWasRead(ref: string, entity: ChatEntity): void {
    const found = chatLine(entity);
    const others = this.otherThanRead(ref, found.id);
    if (others.length === 0) return;
    throw new AmbiguousChatError(
      `Multiple chats match "${oneLine(ref)}". Nothing was done: ${others.length === 1 ? "the first one was" : "the others were"} found before by a part of the name, and the last one goes by it. ` +
        `Ask the user which chat is meant, then repeat with its ID:\n${[...others, found.line].join("\n")}`,
    );
  }

  /** Chats read by `ref` as a part of their title, as a refusal lists them, except `id`. */
  private otherThanRead(ref: string, id?: string): string[] {
    const read = isAddress(ref) ? undefined : this.readByPart.get(partKey(ref));
    return [...(read ?? [])].filter(([other]) => other !== id).map(([, line]) => line);
  }

  /**
   * Whether a chat kept under `ref` may still be used for it: one found by its username only while
   * Telegram has recently shown that username on it. A chat found by its title stays, as before.
   */
  private isStillAt(client: TelegramClient, ref: string, entity: ChatEntity): boolean {
    const name = usernameIn(ref);
    const seen = this.seenUsernames.get(client);
    const kind = this.foundBy.get(ref);
    if (!name || !seen || kind === "title" || kind === "part of title") return true;
    const owner = seen.fresh(name);
    return owner !== undefined && getPeerId(owner) === getPeerId(entity);
  }

  /**
   * Resolve chatId to a peer that teleproto methods accept: "me", an @username as is, a numeric
   * ID through resolveNumericPeer, anything else by display name among the dialogs (see resolveChat).
   */
  private async resolvePeer(ref: string, match: TitleMatch = "full"): Promise<string | ChatEntity | Api.TypeInputPeer> {
    const chatId = normalizeChatRef(ref);
    // The account itself is never looked for among the dialogs: a chat may be called "Me".
    if (chatId === "me") return "me";
    // @usernames resolve directly via contacts.ResolveUsername
    if (chatId.startsWith("@")) return chatId;
    if (NUMERIC_ID_RE.test(chatId)) return this.resolveNumericPeer(chatId);
    // Everything else — resolve display name via dialogs
    return this.resolveChat(chatId, match);
  }

  /**
   * resolvePeer for reading messages: an @username found within the last day is not looked up
   * again, and while Telegram refuses lookups it is searched for among the account's chats. Never
   * for sending or changing, nor where the answer names the chat's ID: both sources may be behind
   * a username that has moved to somebody else.
   */
  private async resolvePeerToRead(ref: string): Promise<string | ChatEntity | Api.TypeInputPeer> {
    const client = this.client;
    const chatId = normalizeChatRef(ref);
    const name = chatId === "me" || NUMERIC_ID_RE.test(chatId) ? undefined : usernameIn(chatId);
    if (!client || !name) return this.resolvePeer(ref, "part");
    // A name without "@" may be meant as a title: that is for resolveChat to tell, once.
    const kind = isAddress(chatId) ? "username" : this.foundBy.get(chatId);
    if (kind === "title" || kind === "part of title") return this.resolvePeer(ref, "part");
    const seen = this.seenUsernames.get(client);
    let known: Api.TypeInputPeer | ChatEntity | undefined = this.usernames.recall(name);
    if (!known && kind === "username") known = seen?.last(name);
    // The list may be older than the news that the username has left.
    if (!known && this.usernames.paused && !seen?.inDoubt(chatId)) {
      const { entities } = await this.deeperDialogEntities(client);
      this.assertSameClient(client);
      if (!seen?.inDoubt(chatId)) known = this.usernames.findOwn(name, entities);
    }
    if (known) {
      if (!isAddress(chatId)) this.foundBy.set(chatId, "username");
      return known;
    }
    return this.resolvePeer(ref, "part");
  }

  /**
   * Resolve a numeric ID to an entity or input peer whose ID it really is (owner decision
   * 21.12.2026): a marked ID (-100<id>, -<id>) is exactly that chat; a bare number is a user if
   * one is known, else a channel or group with that number. Sources, each checked against the
   * ID: teleproto's answer, the account's dialogs (also below the first 100), teleproto's cached
   * input peer. Never returns the raw number — teleproto would resolve it on its own and may
   * pick a chat by display name. "Cannot find chat" only when the chat is really unknown; a flood
   * wait, a network error or an unfinished dialog read is reported as itself.
   */
  private async resolveNumericPeer(chatId: string): Promise<ChatEntity | Api.TypeInputPeer> {
    const client = this.client;
    if (!client) throw new Error(NOT_CONNECTED_ERROR);
    const bare = !isMarkedId(chatId);

    const cached = this.entityCache.get(chatId);
    if (cached) return cached;

    // 1. teleproto's own answer. For a bare number a channel or group is only provisional: a user
    //    with that number wins if one turns up.
    // The first operational failure (flood wait, network) seen on the way: reported instead of
    // "Cannot find chat" if nothing is found, since the chat may well exist.
    let operational: unknown;
    const noteError = (e: unknown) => {
      if (e instanceof ChatLookupError) throw e;
      if (!operational && e && !isUnknownPeerError(e)) operational = e;
    };

    // 0. What teleproto already holds for exactly this chat, without a request (as a direct
    //    getInputEntity on main did): a user for a bare number, the chat itself for a marked ID.
    const markedChannel = /^-100([1-9]\d*)$/.exec(chatId)?.[1];
    const own = bare
      ? await this.cachedInputPeer(client, "user", chatId)
      : markedChannel
        ? await this.cachedInputPeer(client, "channel", markedChannel)
        : await this.cachedInputPeer(client, "chat", chatId.slice(1));
    if (own) return own;

    // 1. teleproto's own lookup, one request like a direct getInputEntity on main (getEntity would
    //    fetch the chat a second time). Checked by class and number: it can answer by display name.
    let provisional: Api.TypeInputPeer | undefined;
    try {
      const input = await client.getInputEntity(chatId);
      this.assertSameClient(client);
      const kind = inputPeerKindFor(input, chatId);
      if (kind === "exact") return input;
      if (kind === "provisional") provisional = input;
    } catch (e) {
      // A flood wait on teleproto's own lookup: going on would only repeat the request later.
      if (FLOOD_RE.test(e instanceof Error ? e.message : String(e))) throw e;
      noteError(e);
    }

    // 2. The account's dialogs (see findDialogByNumericId).
    let match: ChatEntity | undefined;
    try {
      match = await this.findDialogByNumericId(chatId, client, () => client.getDialogs({ limit: DIALOG_PAGE }));
    } catch (e) {
      // Reading the chat list failed: whatever its wording (OFFSET_PEER_ID_INVALID…), that does
      // not tell whether this chat exists.
      noteError(asOperational(e));
    }
    this.assertSameClient(client);
    const found: ChatEntity | Api.TypeInputPeer | undefined = preferUser(match, provisional);

    // 3. For a bare number, a user teleproto now knows (the reads above fill its cache with every
    //    peer of their responses, not only dialogs) comes before any channel or group.
    if (bare && !isUserLike(found)) {
      const user = await this.cachedInputPeer(client, "user", chatId);
      if (user) return user;
      // A channel or group for a bare number stands only when the search for a user with that
      // number completed: after a flood wait or an unfinished read it would be a guess.
      if (operational) throw operational;
    }
    if (found) {
      // A channel or group for a bare number is not cached: a user with it may become known later.
      if ((!bare || found instanceof Api.User) && isChatEntity(found)) this.entityCache.set(chatId, found);
      return found;
    }

    // 4. teleproto's cached input peer (with access hash) for a chat getEntity could not fetch,
    //    e.g. a private or left channel. Kept only if it is this very ID.
    // No request here: every network lookup has been made above, and the dialog reads may have
    // filled teleproto's cache since step 0.
    const wanted: Array<["channel" | "chat", string]> = bare
      ? [
          ["channel", chatId],
          ["chat", chatId],
        ]
      : markedChannel
        ? [["channel", markedChannel]]
        : [["chat", chatId.slice(1)]];
    for (const [kind, id] of wanted) {
      const input = await this.cachedInputPeer(client, kind, id);
      if (input) return input;
    }
    if (operational) throw operational;
    throw cannotFindChatError(chatId);
  }

  /**
   * A numeric ID goes through the resolver (checked identity, dialogs, contract for bare
   * numbers); anything else (username, phone, "me") is passed on to teleproto as before. `match` is
   * "part" only where nothing is sent or changed, as in resolveChat.
   */
  private async numericSafe(ref: string, match: TitleMatch = "full"): Promise<string | ChatEntity | Api.TypeInputPeer> {
    const id = normalizeChatRef(ref);
    if (NUMERIC_ID_RE.test(id)) return this.resolveNumericPeer(id);
    // Here a name can only be a username, which is somebody else than the chat that was read.
    const read = match === "full" ? this.otherThanRead(id) : [];
    if (read.length > 0) {
      throw new AmbiguousChatError(
        `Multiple chats match "${oneLine(id)}". Nothing was done: these were found before by a part of the name, and here it would be taken for a username. ` +
          `Repeat with the ID, or with "@" for the username:\n${read.join("\n")}`,
      );
    }
    return id;
  }

  /**
   * The input peer teleproto already holds for exactly this chat — a user, channel or basic
   * group with this number — without any request. Its fast cache only under that chat's own key
   * (teleproto's lookup would also try the other two forms of the number), then, for a user or
   * channel, its session row. Every answer must be that kind with that number: the session falls
   * back to display names, and "-100<n>" is also how a channel with another number is marked.
   */
  private async cachedInputPeer(
    client: TelegramClient,
    kind: "user" | "channel" | "chat",
    id: string,
  ): Promise<Api.TypeInputPeer | undefined> {
    const key = kind === "user" ? id : kind === "channel" ? `-100${id}` : `-${id}`;
    const isIt = (p: unknown, fromFastCache: boolean): p is Api.TypeInputPeer => {
      if (kind === "user") {
        // teleproto caches the account itself as InputPeerSelf.
        if (p instanceof Api.InputPeerSelf) return fromFastCache;
        return p instanceof Api.InputPeerUser && p.userId.toString() === id;
      }
      if (kind === "channel") return p instanceof Api.InputPeerChannel && p.channelId.toString() === id;
      return p instanceof Api.InputPeerChat && p.chatId.toString() === id;
    };
    const cache = (
      client as unknown as { _entityCache?: { users?: unknown; chats?: unknown; get?(k: string): unknown } }
    )._entityCache;
    const map = kind === "user" ? cache?.users : cache?.chats;
    if (map instanceof Map && map.has(key)) {
      try {
        const peer = cache?.get?.(key);
        if (isIt(peer, true)) return peer;
      } catch {
        // Expired between has() and get(): try the session.
      }
    }
    // A basic group needs no access hash, and teleproto's session turns any PeerChat into an
    // input peer without a row: it proves nothing about the group, so only the cache counts.
    if (kind === "chat") return undefined;
    const session = (client as unknown as { session?: { getInputEntity?(k: unknown): unknown } }).session;
    if (typeof session?.getInputEntity !== "function") return undefined;
    const peer =
      kind === "user" ? new Api.PeerUser({ userId: bigInt(id) }) : new Api.PeerChannel({ channelId: bigInt(id) });
    let found: unknown;
    try {
      found = await session.getInputEntity(peer);
    } catch {
      found = undefined;
    }
    this.assertSameClient(client);
    return isIt(found, false) ? found : undefined;
  }

  /** Stop a lookup whose client was replaced meanwhile (reconnect, relogin to another account). */
  private assertSameClient(client: TelegramClient): void {
    if (this.client !== client) throw new ChatLookupError(CLIENT_CHANGED_ERROR);
  }

  /**
   * Find a numeric ID among the account's dialogs: the fresh deeper list if there is one, else
   * the first page, then the deeper list when that page was full. A failed first-page fetch
   * propagates. A failed or unfinished deeper read gives what it read so far; if that holds no
   * user for the number (and nothing at all for a marked ID), it is reported as an operational
   * error, not as "no such chat": the chat may sit in the part not read yet.
   */
  private async findDialogByNumericId(
    chatId: string,
    client: TelegramClient,
    firstPage: () => Promise<{ entity?: ChatEntity }[]>,
  ): Promise<ChatEntity | undefined> {
    const index = this.dialogIndex;
    const fresh = index?.client === client && Date.now() - index.builtAt < DIALOG_INDEX_TTL_MS;
    const fromIndex = fresh
      ? findDialogEntityById(
          index.entities.map((entity) => ({ entity })),
          chatId,
        )
      : undefined;
    if (fromIndex && (isMarkedId(chatId) || fromIndex instanceof Api.User)) return fromIndex;
    // A chat joined after the list was read sits on the first page.
    const page = await firstPage();
    this.assertSameClient(client);
    const onPage = preferUser(findDialogEntityById(page, chatId), fromIndex);
    // Done when the page found the chat for sure: a marked ID, or a user for a bare number.
    if (onPage && (isMarkedId(chatId) || onPage instanceof Api.User)) return onPage;
    // A bare number matched only a channel or group so far: a user with it may sit deeper.
    if (fresh || page.length < DIALOG_PAGE) return onPage;
    const { entities, complete, error } = await this.deeperDialogEntities(client);
    this.assertSameClient(client);
    const found = preferUser(
      findDialogEntityById(
        entities.map((entity) => ({ entity })),
        chatId,
      ),
      onPage,
    );
    if (complete || found instanceof Api.User || (found && isMarkedId(chatId))) return found;
    throw asOperational(error instanceof Error ? error : new Error(DIALOG_LIST_UNFINISHED));
  }

  /**
   * The dialog list read once per client (at most DIALOG_SCAN_LIMIT dialogs) and reused for
   * DIALOG_INDEX_TTL_MS, so a client repeating unknown IDs costs at most one read per window.
   * A lookup waits at most dialogScanBudgetMs and then gets what was read so far; the read goes
   * on for later lookups, and one running longer than DIALOG_READ_MAX_MS is replaced. A read
   * by a replaced client is never stored; a failed read is retried by the next lookup.
   */
  private async deeperDialogEntities(
    client: TelegramClient,
  ): Promise<{ entities: ChatEntity[]; complete: boolean; error?: unknown }> {
    const index = this.dialogIndex;
    if (index?.client === client && Date.now() - index.builtAt < DIALOG_INDEX_TTL_MS) {
      return { entities: index.entities, complete: true };
    }

    let read = this.dialogRead;
    const reusable =
      read?.client === client && read.state === "running" && Date.now() - read.startedAt < DIALOG_READ_MAX_MS;
    if (!read || !reusable) {
      const seen: ChatEntity[] = [];
      const current: DialogRead = { client, startedAt: Date.now(), seen, state: "running", promise: Promise.resolve() };
      current.promise = (async () => {
        try {
          for await (const dialog of client.iterDialogs({ limit: DIALOG_SCAN_LIMIT })) {
            // Replaced (too slow) or dropped with its client: stop reading for nobody. A truncated
            // list must not pass for a complete one to lookups still waiting on it.
            if (this.dialogRead !== current) throw new Error(DIALOG_LIST_UNFINISHED);
            if (dialog.entity) seen.push(dialog.entity as ChatEntity);
          }
          current.state = "done";
          if (this.client === client && this.dialogRead === current) {
            this.dialogIndex = { client, builtAt: Date.now(), entities: seen };
          }
        } catch (e) {
          current.state = "failed";
          current.error = e;
        }
      })();
      this.dialogRead = current;
      read = current;
    }

    let timer: ReturnType<typeof setTimeout> | undefined;
    const budget = new Promise<void>((resolve) => {
      // Not unref'd: a lookup waiting only on this timer must keep the process alive (it is
      // cleared in finally as soon as the read settles).
      timer = setTimeout(resolve, this.dialogScanBudgetMs);
    });
    try {
      await Promise.race([read.promise, budget]);
    } finally {
      clearTimeout(timer);
    }
    return { entities: [...read.seen], complete: read.state === "done", error: read.error };
  }

  async getChatInfo(chatId: string): Promise<{
    id: string;
    name: string;
    type: string;
    username?: string;
    description?: string;
    membersCount?: number;
    isBot?: boolean;
    isContact?: boolean;
    forum?: boolean;
    /** Set when Telegram limited the request for details: seconds until the description and count can be asked for. */
    detailsRetryAfter?: number;
  }> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const client = this.client;
    const entity = await this.resolveChat(chatId, "part");
    this.assertSameClient(client);
    let detailsRetryAfter: number | undefined;
    if (entity instanceof Api.User) {
      const parts = [entity.firstName, entity.lastName].filter(Boolean);
      return {
        id: markedPeerId(entity),
        name: parts.join(" ") || "Unknown",
        type: "private",
        username: entity.username ?? undefined,
        isBot: Boolean(entity.bot),
        isContact: Boolean(entity.contact),
      };
    }
    if (entity instanceof Api.Channel) {
      let membersCount = entity.participantsCount ?? undefined;
      let description: string | undefined;
      try {
        // Without a usable access hash ask by the exact ID; if Telegram refuses, the basic info stays.
        // Given the entity instead, teleproto would look it up first and sleep through that limit.
        const channel =
          (await this.knownInputChannel(client, entity)) ??
          new Api.InputChannel({ channelId: entity.id, accessHash: bigInt(0) });
        const full = await this.chatDetails(client, new Api.channels.GetFullChannel({ channel }));
        if (full.fullChat instanceof Api.ChannelFull) {
          membersCount = full.fullChat.participantsCount ?? countInChats(full.chats, entity) ?? membersCount;
          description = full.fullChat.about || undefined;
        }
      } catch (e) {
        // May fail for some channels — fall back to basic info
        detailsRetryAfter = this.pauseDescriptions(client, e);
      }
      this.assertSameClient(client);
      return {
        id: markedPeerId(entity),
        name: entity.title,
        type: entity.megagroup ? "group" : "channel",
        username: entity.username ?? undefined,
        description,
        membersCount,
        forum: Boolean(entity.forum) || undefined,
        ...(detailsRetryAfter !== undefined && { detailsRetryAfter }),
      };
    }
    if (entity instanceof Api.Chat) {
      let membersCount = entity.participantsCount ?? undefined;
      let description: string | undefined;
      try {
        const full = await this.chatDetails(client, new Api.messages.GetFullChat({ chatId: entity.id }));
        if (full.fullChat instanceof Api.ChatFull) {
          const list = full.fullChat.participants;
          membersCount =
            (list instanceof Api.ChatParticipants ? list.participants.length : countInChats(full.chats, entity)) ??
            membersCount;
          description = full.fullChat.about || undefined;
        }
      } catch (e) {
        // Fall back to basic info
        detailsRetryAfter = this.pauseDescriptions(client, e);
      }
      this.assertSameClient(client);
      return {
        id: markedPeerId(entity),
        name: entity.title,
        type: "group",
        description,
        membersCount,
        ...(detailsRetryAfter !== undefined && { detailsRetryAfter }),
      };
    }
    // E.g. a channel or group the account was banned from (ChannelForbidden/ChatForbidden).
    return { id: entity?.id ? markedPeerId(entity) : chatId, name: "Unknown", type: "unknown" };
  }

  /** Resolve sender ID to a display name */
  private async resolveSenderName(senderId: bigInt.BigInteger | undefined): Promise<string> {
    if (!senderId || !this.client) return "unknown";
    try {
      const entity = await this.client.getEntity(senderId);
      // teleproto may answer an unknown number by display name, or a user's number with a channel
      // that shares it: only the very sender (same marked ID) counts.
      if (!entity || markedPeerId(entity) !== senderId.toString()) return senderId.toString();
      return entityName(entity) ?? senderId.toString();
    } catch {
      return senderId.toString();
    }
  }

  /**
   * Yield read-only history one page at a time, newest first. An aborted `signal` ends it at once.
   * Bound to the account connected at the moment of this call, not of the first read.
   */
  iterateChatHistory(
    chatId: string,
    options: { from?: number; to?: number; limit: number; signal?: AbortSignal },
  ): AsyncGenerator<ExportMessageRecord[], void, undefined> {
    return this.readChatHistory(this.client, chatId, options);
  }

  private async *readChatHistory(
    client: TelegramClient | null,
    chatId: string,
    options: { from?: number; to?: number; limit: number; signal?: AbortSignal },
  ): AsyncGenerator<ExportMessageRecord[], void, undefined> {
    if (!client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const { signal } = options;
    throwIfExportCancelled(signal);
    this.assertSameClient(client);
    const peer = await untilExportCancelled(
      this.resolvePeerToRead(chatId).then((resolved) => {
        throwIfExportCancelled(signal);
        this.assertSameClient(client);
        return client.getInputEntity(resolved);
      }),
      signal,
    );
    this.assertSameClient(client);
    if (!peer) throw new Error(`Cannot resolve peer for ${chatId}`);

    const senderCache = new Map<string, string>();
    const userName = (user: Api.User) => {
      const name = [user.firstName, user.lastName].filter(Boolean).join(" ") || "Unknown";
      return user.username ? `${name} (@${user.username})` : name;
    };
    const hydrateSenderCache = (users: Api.TypeUser[], chats: Api.TypeChat[]) => {
      for (const user of users) {
        if (!(user instanceof Api.User)) continue;
        const name = userName(user);
        senderCache.set(`user:${user.id}`, name);
        if (user.self) senderCache.set("self", name);
      }
      for (const chat of chats) {
        if (chat instanceof Api.Channel) senderCache.set(`channel:${chat.id}`, chat.title ?? "Channel");
        if (chat instanceof Api.Chat) senderCache.set(`chat:${chat.id}`, chat.title ?? "Group");
      }
    };
    const resolveCachedSender = async (message: Api.Message): Promise<string> => {
      // Raw GetHistory results do not initialize senderId. DMs can also omit fromId.
      const source = message.fromId ?? message.peerId;
      if (!message.fromId && source instanceof Api.PeerUser && message.out) {
        const cached = senderCache.get("self");
        if (cached !== undefined) return cached;
        const self = await client.getMe().catch(() => undefined);
        const name = self instanceof Api.User ? userName(self) : "me";
        senderCache.set("self", name);
        return name;
      }

      let key: string;
      if (source instanceof Api.PeerUser) key = `user:${source.userId}`;
      else if (source instanceof Api.PeerChannel) key = `channel:${source.channelId}`;
      else if (source instanceof Api.PeerChat) key = `chat:${source.chatId}`;
      else return "unknown";

      const cached = senderCache.get(key);
      if (cached !== undefined) return cached;
      // Use the marked ID, so a channel or group ID cannot resolve to a user with the same ID.
      const name = await this.resolveSenderName(bigInt(getPeerId(source)));
      senderCache.set(key, name);
      return name;
    };

    let offsetId = 0;
    let offsetDate = options.to === undefined ? 0 : Math.min(options.to + 1, 0x7fffffff);
    let emitted = 0;
    while (emitted < options.limit) {
      const limit = Math.min(EXPORT_BATCH_SIZE, options.limit - emitted);
      const request = new Api.messages.GetHistory({
        peer,
        offsetId,
        offsetDate,
        addOffset: 0,
        limit,
        maxId: 0,
        minId: 0,
        hash: bigInt(0),
      });
      const page = this.rateLimiter.execute(async () => {
        // Checked on every attempt, so a retry after a flood wait does not send another request.
        throwIfExportCancelled(signal);
        this.assertSameClient(client);
        try {
          return await client.invoke(request, undefined, { abortSignal: signal });
        } catch (error) {
          throwIfExportCancelled(signal);
          throw error;
        }
      }, `exportChatHistory for ${chatId}`);
      const result = await untilExportCancelled(page, signal);
      this.assertSameClient(client);
      if (!result || result instanceof Api.messages.MessagesNotModified) break;
      const rawMessages = result.messages;
      if (!rawMessages.length) break;
      const nextOffsetId = rawMessages.reduce((min, message) => Math.min(min, message.id), rawMessages[0].id);
      if (offsetId !== 0 && nextOffsetId >= offsetId) break;
      hydrateSenderCache(result.users, result.chats);

      const batch: ExportMessageRecord[] = [];
      let hitFromBound = false;
      for (const message of rawMessages) {
        if (message instanceof Api.MessageEmpty) continue;
        const date = message.date ?? 0;
        if (options.to !== undefined && date > options.to) continue;
        if (options.from !== undefined && date < options.from) {
          hitFromBound = true;
          break;
        }
        if (!(message instanceof Api.Message)) continue;

        const sender = await untilExportCancelled(resolveCachedSender(message), signal);
        // Names come from the current client: after a relogin they would be another account's contacts.
        this.assertSameClient(client);

        batch.push({
          id: message.id,
          date: new Date(date * 1000).toISOString(),
          sender,
          text: message.message ?? "",
          replyTo: message.replyTo instanceof Api.MessageReplyHeader ? message.replyTo.replyToMsgId : undefined,
          media: describeContent(message),
          reactions: this.extractReactions(message.reactions),
        });
        if (++emitted >= options.limit) break;
      }
      if (batch.length) yield batch;
      if (hitFromBound || emitted >= options.limit) break;
      offsetId = nextOffsetId;
      offsetDate = 0;
    }
  }

  async getMessages(
    chatId: string,
    limit = 10,
    offsetId?: number,
    minDate?: number,
    maxDate?: number,
  ): Promise<
    Array<{
      id: number;
      text: string;
      sender: string;
      date: string;
      media?: MessageMediaInfo;
      reactions?: { emoji: string; count: number; me: boolean }[];
    }>
  > {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const resolved = await this.resolvePeerToRead(chatId);
    const opts: Record<string, unknown> = {
      limit,
      ...(offsetId ? { offsetId } : {}),
      ...(maxDate ? { offsetDate: maxDate } : {}),
    };
    const messages = await this.client.getMessages(resolved, opts);
    let filtered = messages;
    if (minDate) {
      // A deleted message has no date; its number may be the only one to continue from.
      filtered = filtered.filter((m) => isPlaceholder(m) || (m.date ?? 0) >= minDate);
    }
    const results = await Promise.all(
      filtered.map(async (m) => ({
        id: m.id,
        text: m.message ?? "",
        sender: await this.resolveSenderName(m.senderId),
        date: new Date((m.date ?? 0) * 1000).toISOString(),
        media: describeContent(m),
        reactions: this.extractReactions(m.reactions),
      })),
    );
    return results;
  }

  async searchChats(
    query: string,
    limit = 10,
  ): Promise<
    Array<{
      id: string;
      name: string;
      type: string;
      username?: string;
      membersCount?: number;
      description?: string;
    }>
  > {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const client = this.client;
    const result = await client.invoke(new Api.contacts.Search({ q: query, limit }));
    this.assertSameClient(client);
    const chats: Array<{
      id: string;
      name: string;
      type: string;
      username?: string;
      membersCount?: number;
      description?: string;
    }> = [];
    for (const user of result.users) {
      if (user instanceof Api.User) {
        const parts = [user.firstName, user.lastName].filter(Boolean);
        chats.push({
          id: markedPeerId(user),
          name: parts.join(" ") || "Unknown",
          type: "private",
          username: user.username ?? undefined,
        });
      }
    }
    for (const chat of result.chats) {
      if (chat instanceof Api.Chat) {
        chats.push({
          id: markedPeerId(chat),
          name: chat.title,
          type: "group",
          membersCount: chat.participantsCount ?? undefined,
        });
      } else if (chat instanceof Api.Channel) {
        chats.push({
          id: markedPeerId(chat),
          name: chat.title,
          type: chat.megagroup ? "group" : "channel",
          username: chat.username ?? undefined,
          membersCount: chat.participantsCount ?? undefined,
        });
      }
    }

    await this.addChatDescriptions(client, chats, new Map(result.chats.map((c) => [markedPeerId(c), c])));

    return chats;
  }

  /**
   * Add descriptions and exact member counts to found channels and groups. They are a bonus:
   * Telegram limits these requests (about 40 in a row, then a 30 s wait), and teleproto would
   * sleep through that wait with the search result already in hand. So a flood wait ends the
   * enrichment at once and pauses it until the wait is over; the search answers without it.
   */
  private async addChatDescriptions(
    client: TelegramClient,
    chats: { id: string; type: string; membersCount?: number; description?: string }[],
    found: Map<string, Api.TypeChat>,
  ): Promise<void> {
    const noSleep = { floodSleepThreshold: 0 };
    // Another account may sign in, or a parallel search may meet the limit, during any await.
    const stopped = () => this.client !== client || Date.now() < (this.descriptionsPausedUntil.get(client) ?? 0);
    for (const chat of chats) {
      if (chat.type === "private") continue;
      if (stopped()) return;
      const entity = found.get(chat.id);
      try {
        if (entity instanceof Api.Channel) {
          const channel = await this.knownInputChannel(client, entity);
          if (!channel) continue;
          if (stopped()) return;
          const full = await client.invoke(new Api.channels.GetFullChannel({ channel }), undefined, noSleep);
          if (full.fullChat instanceof Api.ChannelFull) {
            chat.description = full.fullChat.about || undefined;
            chat.membersCount = full.fullChat.participantsCount ?? chat.membersCount;
          }
        } else if (entity instanceof Api.Chat) {
          const full = await client.invoke(new Api.messages.GetFullChat({ chatId: entity.id }), undefined, noSleep);
          if (full.fullChat instanceof Api.ChatFull) {
            chat.description = full.fullChat.about || undefined;
          }
        }
      } catch (e) {
        if (this.pauseDescriptions(client, e) !== undefined) return;
        // Anything else concerns this chat only (private channels, etc.): go on without it.
      }
    }
  }

  /**
   * Chat details for getChatInfo, which already knows the name, ID and type. searchChats can use
   * this limit up, and teleproto would sleep through a wait of up to a minute, several times in a
   * row. Here a short wait is allowed once; a longer or a second one is thrown.
   */
  private async chatDetails(
    client: TelegramClient,
    request: Api.channels.GetFullChannel | Api.messages.GetFullChat,
  ): Promise<Api.messages.ChatFull> {
    const send = () => client.invoke(request, undefined, { floodSleepThreshold: 0 });
    try {
      return await send();
    } catch (e) {
      // Before waiting: a parallel search must not spend the same limit meanwhile.
      const seconds = this.pauseDescriptions(client, e);
      if (seconds === undefined || seconds > CHAT_DETAILS_MAX_WAIT_S) throw e;
      await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
      this.assertSameClient(client);
      return send();
    }
  }

  /**
   * If Telegram refused a request for chat details with a flood wait, pause the optional ones in
   * searchChats until it is over and return the wait in seconds.
   */
  private pauseDescriptions(client: TelegramClient, e: unknown): number | undefined {
    const seconds = floodSeconds(e);
    if (seconds === undefined) return undefined;
    // A parallel request may already have been told to wait longer.
    const known = this.descriptionsPausedUntil.get(client) ?? 0;
    this.descriptionsPausedUntil.set(client, Math.max(known, Date.now() + seconds * 1000));
    return seconds;
  }

  /**
   * The input channel of a channel entity, without any request: from the entity itself or, when it
   * is partial (min, no access hash), from teleproto's cache for exactly this ID. Left to
   * teleproto, a partial entity is looked up again: with a request that may sleep through a
   * flood wait, or by display name, which can answer with another channel.
   */
  private async knownInputChannel(
    client: TelegramClient,
    entity: Api.Channel,
  ): Promise<Api.TypeInputChannel | undefined> {
    if (!entity.min && entity.accessHash) {
      return new Api.InputChannel({ channelId: entity.id, accessHash: entity.accessHash });
    }
    const peer = await this.cachedInputPeer(client, "channel", entity.id.toString());
    return peer instanceof Api.InputPeerChannel
      ? new Api.InputChannel({ channelId: peer.channelId, accessHash: peer.accessHash })
      : undefined;
  }

  /**
   * Newest first. Older pages are asked for by date: `offsetPeer` would need an access hash that
   * global results often lack. A page starts with the last second of the previous one, so repeats
   * are dropped; of one second, only the first page of matches can be listed.
   */
  async searchGlobal(
    query: string,
    limit = 20,
    minDate?: number,
    maxDate?: number,
  ): Promise<
    Array<{
      id: number;
      text: string;
      sender: string;
      date: string;
      chat: { id: string; name: string; type: string; username?: string };
      media?: MessageMediaInfo;
      reactions?: { emoji: string; count: number; me: boolean }[];
    }>
  > {
    const client = this.client;
    if (!client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const chatsMap = new Map<string, { id: string; name: string; type: string; username?: string }>();
    const found = new Map<string, Api.Message>();
    const names = this.senderNames(client);
    const wanted = limit > MESSAGES_PAGE_MAX ? Math.trunc(limit) : limit;
    let size = Math.min(wanted, MESSAGES_PAGE_MAX);
    // Once a second page is needed, the search goes on until it has enough or meets an empty page.
    let paged = wanted > MESSAGES_PAGE_MAX;
    // Telegram takes zero and below as "no bound".
    let before = Math.max(0, Math.trunc(maxDate || 0));
    for (;;) {
      const result = await this.invokeAs(
        client,
        new Api.messages.SearchGlobal({
          q: query,
          filter: new Api.InputMessagesFilterEmpty(),
          minDate: minDate || 0,
          maxDate: before,
          offsetRate: 0,
          offsetPeer: new Api.InputPeerEmpty(),
          offsetId: 0,
          limit: size,
        }),
      );

      if ("chats" in result) {
        for (const chat of result.chats) {
          if (chat instanceof Api.Channel) {
            chatsMap.set(markedPeerId(chat), {
              id: markedPeerId(chat),
              name: chat.title,
              type: chat.megagroup ? "group" : "channel",
              username: chat.username ?? undefined,
            });
          } else if (chat instanceof Api.Chat) {
            chatsMap.set(markedPeerId(chat), {
              id: markedPeerId(chat),
              name: chat.title,
              type: "group",
            });
          }
        }
      }
      if ("users" in result) {
        for (const user of result.users) {
          if (user instanceof Api.User) {
            const parts = [user.firstName, user.lastName].filter(Boolean);
            chatsMap.set(markedPeerId(user), {
              id: markedPeerId(user),
              name: parts.join(" ") || "Unknown",
              type: "private",
              username: user.username ?? undefined,
            });
          }
        }
      }

      names.learn(result);
      const page = "messages" in result ? result.messages : [];
      // The cursor follows every dated entry, service messages too.
      let first = 0;
      let last = 0;
      const listed: Api.Message[] = [];
      for (const m of page) {
        if (m instanceof Api.Message) listed.push(m);
        if ("date" in m && m.date) {
          first ||= m.date;
          last = m.date;
        }
      }
      for (const m of listed) found.set(`${m.peerId ? markedPeerId(m.peerId) : ""}:${m.id}`, m);
      // Only an empty page is the end: a short one may have older matches behind it.
      const widest = size === MESSAGES_PAGE_MAX;
      paged ||= lostToService(page, listed, wanted);
      if (!paged || !last || found.size >= wanted) break;
      // Go on with the rest of that last second. When a page of the widest size holds that second
      // alone, asking again would return the same page: go past it. A page that opens with a deleted
      // message, which has no date, is asked for again once: that message may be newer.
      const alone = first === last && (page[0] instanceof Api.MessageEmpty ? before === last + 1 : true);
      const next = widest && alone ? last : last + 1;
      // The bound only goes down, so a server that ignores it cannot keep the loop alive.
      if ((before && (widest ? next >= before : next > before)) || next <= (minDate || 0)) break;
      before = next;
      size = MESSAGES_PAGE_MAX;
    }

    const messages = wanted > 0 ? [...found.values()].slice(0, wanted) : [...found.values()];
    const results = await Promise.all(
      messages.map(async (m) => {
        // Marked, like the chatsMap keys: a channel and a user can share the bare number
        const chatId = m.peerId ? markedPeerId(m.peerId) : "";

        return {
          id: m.id,
          text: m.message ?? "",
          sender: await names.of(m.senderId),
          date: new Date((m.date ?? 0) * 1000).toISOString(),
          chat: chatsMap.get(chatId) || { id: chatId, name: "Unknown", type: "unknown" },
          media: describeContent(m),
          reactions: this.extractReactions(m.reactions),
        };
      }),
    );
    return results;
  }

  async searchMessages(
    chatId: string,
    query: string,
    limit = 20,
    minDate?: number,
    maxDate?: number,
  ): Promise<
    Array<{
      id: number;
      text: string;
      sender: string;
      date: string;
      media?: MessageMediaInfo;
      reactions?: { emoji: string; count: number; me: boolean }[];
    }>
  > {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const resolved = await this.resolvePeerToRead(chatId);
    const messages = await this.client.getMessages(resolved, {
      search: query,
      limit,
      ...(maxDate ? { offsetDate: maxDate } : {}),
    });
    let filtered = messages;
    if (minDate) {
      // A deleted message has no date; its number may be the only one to continue from.
      filtered = filtered.filter((m) => isPlaceholder(m) || (m.date ?? 0) >= minDate);
    }
    const results = await Promise.all(
      filtered.map(async (m) => ({
        id: m.id,
        text: m.message ?? "",
        sender: await this.resolveSenderName(m.senderId),
        date: new Date((m.date ?? 0) * 1000).toISOString(),
        media: describeContent(m),
        reactions: this.extractReactions(m.reactions),
      })),
    );
    return results;
  }

  // ─── Search ────────────────────────────────────────────────────────────────

  async getContacts(limit = 50): Promise<Array<{ id: string; name: string; username?: string; phone?: string }>> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const result = await this.client.invoke(new Api.contacts.GetContacts({ hash: bigInt(0) }));
    if (!(result instanceof Api.contacts.Contacts)) return [];
    const contacts: Array<{ id: string; name: string; username?: string; phone?: string }> = [];
    for (const user of result.users) {
      if (user instanceof Api.User) {
        const parts = [user.firstName, user.lastName].filter(Boolean);
        contacts.push({
          id: user.id.toString(),
          name: parts.join(" ") || "Unknown",
          username: user.username ?? undefined,
          phone: user.phone ?? undefined,
        });
      }
    }
    return contacts.slice(0, limit);
  }

  async getChatMembers(
    chatId: string,
    limit = 50,
  ): Promise<Array<{ id: string; name: string; username?: string; role: string }>> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const entity = await this.resolveChat(chatId, "part");

    if (entity instanceof Api.Channel) {
      const result = await this.client.invoke(
        new Api.channels.GetParticipants({
          channel: entity,
          filter: new Api.ChannelParticipantsRecent(),
          offset: 0,
          limit,
          hash: bigInt.zero,
        }),
      );
      if (!(result instanceof Api.channels.ChannelParticipants)) return [];

      const userMap = new Map<string, Api.User>();
      for (const u of result.users) {
        if (u instanceof Api.User) userMap.set(u.id.toString(), u);
      }

      return result.participants.map((p) => {
        const userId = this.getParticipantUserId(p);
        const user = userMap.get(userId);
        const parts = user ? [user.firstName, user.lastName].filter(Boolean) : [];
        return {
          id: userId,
          name: parts.join(" ") || "Unknown",
          username: user?.username ?? undefined,
          role: this.getParticipantRole(p),
        };
      });
    }

    // Basic group — use getParticipants (no role info available)
    const participants = await this.client.getParticipants(entity, { limit });
    return participants
      .filter((p): p is Api.User => p instanceof Api.User)
      .map((p) => {
        const parts = [p.firstName, p.lastName].filter(Boolean);
        return {
          id: p.id.toString(),
          name: parts.join(" ") || "Unknown",
          username: p.username ?? undefined,
          role: "member",
        };
      });
  }

  async getMyRole(chatId: string): Promise<{ role: string; chatId: string; chatName: string }> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const entity = await this.resolveChat(chatId, "part");
    const me = await this.getMe();

    if (entity instanceof Api.Channel) {
      // `channels.getParticipant#a0ab6cc6 channel:InputChannel participant:InputPeer` — the
      // participant field is an InputPeer, not an InputUser. Passing InputUserSelf compiles
      // (GramJS types both as TypeEntityLike) but fails at request-serialization time with
      // "Cannot cast InputUserSelf to any kind of InputPeer", which made this tool fail 100%
      // of its production calls. InputPeerSelf is the correct self reference here.
      let result: Api.channels.ChannelParticipant;
      try {
        result = await this.client.invoke(
          new Api.channels.GetParticipant({ channel: entity, participant: new Api.InputPeerSelf() }),
        );
      } catch (e) {
        // Not being in the chat is the answer to "what is my role", not a failure.
        if (rpcCode(e) === "USER_NOT_PARTICIPANT") {
          return { role: "not a member", chatId: markedPeerId(entity), chatName: entity.title ?? "Unknown" };
        }
        throw e;
      }
      return {
        role: this.getParticipantRole(result.participant),
        chatId: markedPeerId(entity),
        chatName: entity.title ?? "Unknown",
      };
    }

    if (entity instanceof Api.Chat) {
      // Basic group — check if creator
      if (entity.creator) {
        return { role: "creator", chatId: markedPeerId(entity), chatName: entity.title ?? "Unknown" };
      }
      if (entity.adminRights) {
        return { role: "admin", chatId: markedPeerId(entity), chatName: entity.title ?? "Unknown" };
      }
      return { role: "member", chatId: markedPeerId(entity), chatName: entity.title ?? "Unknown" };
    }

    if (entity instanceof Api.User) {
      return { role: "user", chatId: markedPeerId(entity), chatName: me.username ?? "self" };
    }

    return { role: "unknown", chatId: entity?.id ? markedPeerId(entity) : chatId, chatName: "Unknown" };
  }

  private getParticipantUserId(p: Api.TypeChannelParticipant): string {
    if (p instanceof Api.ChannelParticipantCreator) return p.userId.toString();
    if (p instanceof Api.ChannelParticipantAdmin) return p.userId.toString();
    if (p instanceof Api.ChannelParticipantSelf) return p.userId.toString();
    if (p instanceof Api.ChannelParticipantBanned) return (p.peer as Api.PeerUser)?.userId?.toString() ?? "0";
    if (p instanceof Api.ChannelParticipant) return p.userId.toString();
    return "0";
  }

  private getParticipantRole(p: Api.TypeChannelParticipant): string {
    if (p instanceof Api.ChannelParticipantCreator) return "creator";
    if (p instanceof Api.ChannelParticipantAdmin) return "admin";
    if (p instanceof Api.ChannelParticipantBanned) {
      // Also sent for members with partial restrictions; only viewMessages keeps the user out of the chat.
      if (p.bannedRights.viewMessages) return "banned";
      return p.left ? "left" : "restricted";
    }
    if (p instanceof Api.ChannelParticipantLeft) return "left";
    return "member";
  }

  async getProfile(userId: string): Promise<{
    id: string;
    name: string;
    username?: string;
    phone?: string;
    bio?: string;
    photo: boolean;
    lastSeen?: string;
    premium?: boolean;
    birthday?: string;
    commonChatsCount?: number;
    personalChannelId?: string;
    businessWorkHours?: string;
    businessLocation?: string;
  }> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const entity = await this.client.getEntity(await this.numericSafe(userId, "part"));
    if (!(entity instanceof Api.User)) throw new Error("Entity is not a user");

    const inputEntity = await this.client.getInputEntity(entity);
    const fullResult = await this.client.invoke(
      new Api.users.GetFullUser({ id: inputEntity as unknown as Api.TypeInputUser }),
    );
    const full = fullResult.fullUser;
    const bio = full.about ?? undefined;

    const parts = [entity.firstName, entity.lastName].filter(Boolean);
    let lastSeen: string | undefined;
    if (entity.status instanceof Api.UserStatusOnline) {
      lastSeen = "online";
    } else if (entity.status instanceof Api.UserStatusOffline) {
      lastSeen = new Date(entity.status.wasOnline * 1000).toISOString();
    } else if (entity.status instanceof Api.UserStatusRecently) {
      lastSeen = "recently";
    } else if (entity.status instanceof Api.UserStatusLastWeek) {
      lastSeen = "last week";
    } else if (entity.status instanceof Api.UserStatusLastMonth) {
      lastSeen = "last month";
    }

    let birthday: string | undefined;
    if (full.birthday) {
      const b = full.birthday as { day: number; month: number; year?: number };
      birthday = b.year
        ? `${b.year}-${String(b.month).padStart(2, "0")}-${String(b.day).padStart(2, "0")}`
        : `${String(b.month).padStart(2, "0")}-${String(b.day).padStart(2, "0")}`;
    }

    let businessWorkHours: string | undefined;
    if (full.businessWorkHours) {
      const wh = full.businessWorkHours as { timezoneId?: string };
      businessWorkHours = wh.timezoneId ?? "configured";
    }

    let businessLocation: string | undefined;
    if (full.businessLocation) {
      const loc = full.businessLocation as { address?: string };
      businessLocation = loc.address ?? "configured";
    }

    return {
      id: entity.id.toString(),
      name: parts.join(" ") || "Unknown",
      username: entity.username ?? undefined,
      phone: entity.phone ?? undefined,
      bio,
      photo: !!entity.photo,
      lastSeen,
      premium: entity.premium || undefined,
      birthday,
      commonChatsCount: full.commonChatsCount || undefined,
      personalChannelId: full.personalChannelId
        ? markedPeerId(new Api.PeerChannel({ channelId: full.personalChannelId }))
        : undefined,
      businessWorkHours,
      businessLocation,
    };
  }

  /**
   * List the songs pinned to a user's profile (`users.getSavedMusic`).
   */
  async getSavedMusic(userId?: string, opts: { offset?: number; limit?: number } = {}): Promise<SavedMusicSummary> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const offset = opts.offset ?? 0;
    const limit = opts.limit ?? 50;
    // resolvePeer first: getInputEntity alone throws "Could not find the input entity" for
    // display-name fragments and uncached bare numeric ids. "me" is the self default.
    const resolved = await this.resolvePeer(userId ?? "me", "part");
    // The InputPeer → InputUser conversion is mandatory. getBytes() delegates field 2 to the
    // object's own constructor id, and unlike generated requests this class has no AUTO_CASTS
    // resolve() to repair an InputPeer. getInputUser also rejects channels/groups loudly.
    const id = getInputUser(await this.client.getInputEntity(resolved));
    return this.rateLimiter.execute(
      async () => {
        const response = await this.client?.api.users.getSavedMusic({ id, offset, limit, hash: bigInt(0) });
        if (!response) throw new Error("users.getSavedMusic returned nothing");
        return summarizeSavedMusic(response, offset);
      },
      `getSavedMusic ${userId ?? "me"}`,
    );
  }

  // ─── Profiles & Media ──────────────────────────────────────────────────────

  async downloadProfilePhoto(
    entityId: string,
    options?: { isBig?: boolean; savePath?: string },
  ): Promise<{ buffer: Buffer; mimeType: string } | { filePath: string } | null> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const entity = await this.client.getEntity(await this.numericSafe(entityId, "part"));

    const buffer = (await this.client.downloadProfilePhoto(entity, {
      isBig: options?.isBig !== false,
    })) as Buffer | undefined;

    if (!buffer || buffer.length === 0) return null;

    const mimeType = this.detectMimeFromBuffer(buffer);

    if (options?.savePath) {
      await writeFile(options.savePath, buffer);
      return { filePath: options.savePath };
    }

    return { buffer, mimeType };
  }

  /** Detect MIME type from buffer magic bytes */
  private detectMimeFromBuffer(buffer: Buffer): string {
    if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "image/jpeg";
    if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return "image/png";
    if (buffer[0] === 0x47 && buffer[1] === 0x49 && buffer[2] === 0x46) return "image/gif";
    if (
      buffer[0] === 0x52 &&
      buffer[1] === 0x49 &&
      buffer[2] === 0x46 &&
      buffer[3] === 0x46 &&
      buffer[8] === 0x57 &&
      buffer[9] === 0x45 &&
      buffer[10] === 0x42 &&
      buffer[11] === 0x50
    )
      return "image/webp";
    return "image/jpeg"; // Telegram profile photos are almost always JPEG
  }

  /** Extract reactions from a message into a simple format */
  private extractReactions(
    reactions?: Api.MessageReactions,
  ): { emoji: string; count: number; me: boolean }[] | undefined {
    if (!reactions?.results?.length) return undefined;
    const items: { emoji: string; count: number; me: boolean }[] = [];
    for (const r of reactions.results) {
      let emoji: string;
      if (r.reaction instanceof Api.ReactionEmoji) {
        emoji = r.reaction.emoticon;
      } else if (r.reaction instanceof Api.ReactionCustomEmoji) {
        emoji = `custom:${r.reaction.documentId}`;
      } else if (r.reaction instanceof Api.ReactionPaid) {
        emoji = "⭐";
      } else {
        continue;
      }
      items.push({ emoji, count: r.count, me: r.chosenOrder != null });
    }
    return items.length > 0 ? items : undefined;
  }

  // ─── Reactions ─────────────────────────────────────────────────────────────

  async sendReaction(
    chatId: string,
    messageId: number,
    emoji?: string | string[],
    addToExisting = false,
  ): Promise<{ emoji: string; count: number; me: boolean }[] | undefined> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const resolved = await this.resolvePeer(chatId);
    const peer = await this.client.getInputEntity(resolved);

    const reactionList: Api.TypeReaction[] = [];
    if (emoji) {
      const emojis = Array.isArray(emoji) ? emoji : [emoji];

      if (addToExisting) {
        // Fetch current reactions to preserve them
        const msgs = await this.client.getMessages(resolved, { ids: [messageId] });
        const msg = msgs[0];
        if (msg?.reactions?.results) {
          for (const r of msg.reactions.results) {
            if (r.chosenOrder != null) {
              reactionList.push(r.reaction);
            }
          }
        }
      }

      for (const e of emojis) {
        reactionList.push(new Api.ReactionEmoji({ emoticon: e }));
      }
    }
    // empty array = remove all reactions

    const result = await this.client.invoke(
      new Api.messages.SendReaction({
        peer,
        msgId: messageId,
        reaction: reactionList,
      }),
    );

    // Extract updated reactions from the response
    if ("updates" in result) {
      for (const upd of result.updates) {
        if (upd instanceof Api.UpdateMessageReactions) {
          return this.extractReactions(upd.reactions);
        }
      }
    }

    return undefined;
  }

  async getMessageReactions(
    chatId: string,
    messageId: number,
  ): Promise<{
    reactions: {
      emoji: string;
      count: number;
      users: { id: string; name: string }[];
    }[];
    total: number;
  }> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const resolved = await this.resolvePeer(chatId, "part");
    const peer = await this.client.getInputEntity(resolved);

    // First get the message to know which reactions exist
    const msgs = await this.client.getMessages(resolved, { ids: [messageId] });
    const msg = msgs[0];
    if (!msg?.reactions?.results?.length) {
      return { reactions: [], total: 0 };
    }

    const reactionsOut: {
      emoji: string;
      count: number;
      users: { id: string; name: string }[];
    }[] = [];

    for (const rc of msg.reactions.results) {
      let emoji: string;
      if (rc.reaction instanceof Api.ReactionEmoji) {
        emoji = rc.reaction.emoticon;
      } else if (rc.reaction instanceof Api.ReactionCustomEmoji) {
        emoji = `custom:${rc.reaction.documentId}`;
      } else if (rc.reaction instanceof Api.ReactionPaid) {
        emoji = "⭐";
      } else {
        continue;
      }

      const users: { id: string; name: string }[] = [];

      // Try to get the list of users who reacted (may fail if canSeeList is false)
      if (msg.reactions.canSeeList) {
        try {
          const list = await this.client.invoke(
            new Api.messages.GetMessageReactionsList({
              peer,
              id: messageId,
              reaction: rc.reaction,
              limit: 50,
            }),
          );
          if (list instanceof Api.messages.MessageReactionsList) {
            for (const r of list.reactions) {
              const userId = r.peerId instanceof Api.PeerUser ? r.peerId.userId.toString() : "";
              if (userId) {
                const name = await this.resolveSenderName(bigInt(userId));
                users.push({ id: userId, name });
              }
            }
          }
        } catch {
          // canSeeList may be false or request may fail for channels
        }
      }

      reactionsOut.push({ emoji, count: rc.count, users });
    }

    const total = reactionsOut.reduce((sum, r) => sum + r.count, 0);
    return { reactions: reactionsOut, total };
  }

  async setDefaultReaction(emoji: string): Promise<void> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    await this.rateLimiter.execute(async () => {
      await this.client?.invoke(
        new Api.messages.SetDefaultReaction({
          reaction: new Api.ReactionEmoji({ emoticon: emoji }),
        }),
      );
    }, `setDefaultReaction ${emoji}`);
  }

  async getTopReactions(limit: number): Promise<Array<{ emoji: string }>> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    return this.rateLimiter.execute(async () => {
      const result = await this.client?.invoke(new Api.messages.GetTopReactions({ limit, hash: bigInt(0) }));
      if (!result || result instanceof Api.messages.ReactionsNotModified) return [];
      const out: Array<{ emoji: string }> = [];
      for (const r of result.reactions) {
        const emoji = reactionToEmoji(r);
        if (emoji) out.push({ emoji });
      }
      return out;
    }, "getTopReactions");
  }

  async getRecentReactions(limit: number): Promise<Array<{ emoji: string }>> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    return this.rateLimiter.execute(async () => {
      const result = await this.client?.invoke(new Api.messages.GetRecentReactions({ limit, hash: bigInt(0) }));
      if (!result || result instanceof Api.messages.ReactionsNotModified) return [];
      const out: Array<{ emoji: string }> = [];
      for (const r of result.reactions) {
        const emoji = reactionToEmoji(r);
        if (emoji) out.push({ emoji });
      }
      return out;
    }, "getRecentReactions");
  }

  // ─── Scheduled & Polls ─────────────────────────────────────────────────────

  async sendScheduledMessage(
    chatId: string,
    text: string,
    scheduleDate: number,
    replyTo?: number,
    parseMode?: "md" | "html",
  ): Promise<void> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const resolved = await this.resolvePeer(chatId);
    await this.client.sendMessage(resolved, {
      message: text,
      schedule: scheduleDate,
      ...(replyTo ? { replyTo } : {}),
      ...(parseMode ? { parseMode: toParseMode(parseMode) } : {}),
    });
  }

  async createPoll(
    chatId: string,
    question: string,
    answers: string[],
    options?: { multipleChoice?: boolean; quiz?: boolean; correctAnswer?: number },
  ): Promise<number> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    if (options?.quiz) {
      const { correctAnswer } = options;
      if (correctAnswer == null || !Number.isInteger(correctAnswer) || !(correctAnswer in answers)) {
        throw new Error(`A quiz needs correctAnswer: the 0-based index of an option, 0 to ${answers.length - 1}`);
      }
    }
    const peer = await this.client.getInputEntity(await this.numericSafe(chatId));
    // InputPollAnswer, as the official clients send it: with PollAnswer and option bytes of our own
    // Telegram rejects every quiz with QUIZ_CORRECT_ANSWER_INVALID.
    const pollAnswers = answers.map(
      (text) => new Api.InputPollAnswer({ text: new Api.TextWithEntities({ text, entities: [] }) }),
    );
    const poll = new Api.Poll({
      id: bigInt(Date.now()),
      question: new Api.TextWithEntities({ text: question, entities: [] }),
      answers: pollAnswers,
      multipleChoice: options?.multipleChoice ?? false,
      quiz: options?.quiz ?? false,
      hash: bigInt(0),
    });
    const result = await this.client.invoke(
      new Api.messages.SendMedia({
        peer,
        media: new Api.InputMediaPoll({
          poll,
          ...(options?.quiz && options.correctAnswer != null ? { correctAnswers: [options.correctAnswer] } : {}),
        }),
        message: "",
        randomId: bigInt(Math.floor(Math.random() * 1e15)),
      }),
    );
    // Extract message ID from result
    if (result instanceof Api.Updates || result instanceof Api.UpdatesCombined) {
      for (const update of result.updates) {
        if (update instanceof Api.UpdateMessageID) {
          return update.id;
        }
      }
    }
    return 0;
  }

  // ─── Poll interaction ──────────────────────────────────────────────────────

  async sendPollVote(
    chatId: string,
    messageId: number,
    optionIndexes: number[],
    /** Identifiers of the same options, in the same order. When given, they decide. */
    optionIds?: string[],
  ): Promise<{ totalVoters: number; chosenLabels: string[]; isRetracted: boolean }> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    // An empty list retracts the vote, so a mismatch must not pass for one.
    if (optionIds && optionIds.length !== optionIndexes.length) {
      throw new Error(
        `optionIds must name the same options as optionIndexes: ${optionIds.length} and ${optionIndexes.length} given`,
      );
    }
    const peer = await this.resolvePeer(chatId);
    const client = this.client;
    // Map positions to the poll's own option bytes ONCE, outside the retrying call: a retry that
    // re-read a reshuffled poll would otherwise vote for a different answer than the first try.
    const poll = await this.rateLimiter.execute(
      () => loadPoll(client, peer, messageId),
      `sendPollVote:read ${chatId}/${messageId}`,
    );
    const answers = poll.answers ?? [];
    const chosen = optionIds
      ? optionIds.map((id) => pollAnswerById(answers, id))
      : optionIndexes.map((i) => pollAnswerAt(answers, i));
    const options = chosen.map((a) => Buffer.from(a.option as Uint8Array));
    const chosenLabels = chosen.map(pollAnswerLabel);
    return this.rateLimiter.execute(async () => {
      const result = await client.invoke(new Api.messages.SendVote({ peer, msgId: messageId, options }));
      // Counts may arrive without the poll object, so read results on their own, for this poll.
      const results = pollUpdate(result, poll.id)?.results;
      return {
        totalVoters: results?.totalVoters ?? 0,
        chosenLabels,
        isRetracted: optionIndexes.length === 0,
      };
    }, `sendPollVote ${chatId}/${messageId}`);
  }

  async getPollResults(chatId: string, messageId: number): Promise<PollSummary> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const peer = await this.resolvePeer(chatId, "part");
    const client = this.client;
    return this.rateLimiter.execute(async () => {
      const msgs = await client.getMessages(peer, { ids: [messageId] });
      if (!(msgs[0]?.media instanceof Api.MessageMediaPoll)) {
        throw new Error("Message is not a poll");
      }
      const pollMedia = msgs[0].media as Api.MessageMediaPoll;
      let poll = pollMedia.poll as Api.Poll;
      let results = pollMedia.results as Api.PollResults | undefined;
      // Refresh from the server: the answer is an UpdateMessagePoll with fresh counts and, when
      // the poll itself changed (closed, answers added), the new poll. Never mix the two.
      try {
        const updates = await client.invoke(
          new Api.messages.GetPollResults({ peer, msgId: messageId, pollHash: poll.hash }),
        );
        const fresh = pollUpdate(updates, poll.id);
        const merged = mergePollResults(results, fresh?.results);
        // Poll and counts are taken together: when the update's counts were unusable (a partial
        // min update) its poll is not applied either, or a fresh "closed" would hide that the
        // old counts are withheld.
        if (!(fresh?.results && merged === results)) poll = fresh?.poll ?? poll;
        results = merged;
      } catch {
        // ignore — use whatever is in the message
      }
      return summarizePoll(poll, results);
    }, `getPollResults ${chatId}/${messageId}`);
  }

  async getPollVoters(
    chatId: string,
    messageId: number,
    opts?: { optionIndex?: number; optionId?: string; limit?: number; offset?: string },
  ): Promise<{
    total: number;
    nextOffset?: string;
    voters: Array<{
      peerId: string;
      name?: string;
      username?: string;
      /** Identifiers of the chosen options, as in getPollResults. */
      options: string[];
      /** Their texts; the identifier itself for an option that is no longer in the poll. */
      optionLabels: string[];
      date: number;
    }>;
  }> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const peer = await this.resolvePeer(chatId, "part");
    const client = this.client;
    // Read once, outside the retrying call (see sendPollVote).
    const poll = await this.rateLimiter.execute(
      () => loadPoll(client, peer, messageId),
      `getPollVoters:read ${chatId}/${messageId}`,
    );
    // Telegram answers MSG_ID_INVALID here, as if the message did not exist.
    if (!poll.publicVoters) throw new Error("The poll is anonymous: Telegram does not show who voted");
    const answers = poll.answers ?? [];
    const labels = new Map(
      (answers as Api.PollAnswer[]).map((a) => [pollOptionId(a.option as Uint8Array), pollAnswerLabel(a)]),
    );
    const filter =
      opts?.optionId !== undefined
        ? pollAnswerById(answers, opts.optionId)
        : opts?.optionIndex !== undefined
          ? pollAnswerAt(answers, opts.optionIndex)
          : undefined;
    const option = filter && Buffer.from(filter.option as Uint8Array);
    return this.rateLimiter.execute(async () => {
      const result = (await client.invoke(
        new Api.messages.GetPollVotes({
          peer,
          id: messageId,
          option,
          offset: opts?.offset,
          limit: opts?.limit ?? 20,
        }),
      )) as Api.messages.VotesList;

      // Build user map
      const userMap = new Map<string, { name?: string; username?: string }>();
      for (const u of result.users ?? []) {
        const user = u as Api.User;
        const id = user.id?.toString() ?? "";
        userMap.set(id, {
          name: [user.firstName, user.lastName].filter(Boolean).join(" ") || undefined,
          username: user.username ?? undefined,
        });
      }

      const voters = (result.votes ?? []).map((v) => {
        const vote = v as Api.MessagePeerVote | Api.MessagePeerVoteInputOption | Api.MessagePeerVoteMultiple;
        const peerId = extractPeerId(vote.peer);
        const info = userMap.get(peerId) ?? {};
        let options: string[] = [];
        if ("option" in vote && vote.option) {
          options = [pollOptionId(vote.option as Uint8Array)];
        } else if ("options" in vote && vote.options) {
          options = (vote.options as Uint8Array[]).map(pollOptionId);
        } else if (option) {
          // Asked about one option, Telegram does not repeat it in each vote.
          options = [pollOptionId(option)];
        }
        return {
          peerId,
          name: info.name,
          username: info.username,
          options,
          optionLabels: options.map((id) => labels.get(id) || id),
          date: vote.date,
        };
      });

      return { total: result.count, nextOffset: result.nextOffset || undefined, voters };
    }, `getPollVoters ${chatId}/${messageId}`);
  }

  async closePoll(chatId: string, messageId: number): Promise<{ totalVoters: number }> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const peer = await this.resolvePeer(chatId);
    const client = this.client;
    return this.rateLimiter.execute(async () => {
      // Step 1: fetch existing poll
      const msgs = await client.getMessages(peer, { ids: [messageId] });
      if (!(msgs[0]?.media instanceof Api.MessageMediaPoll)) {
        throw new Error("Message is not a poll");
      }
      const pollMedia = msgs[0].media as Api.MessageMediaPoll;
      const originalPoll = pollMedia.poll as Api.Poll;

      // Step 2: build closed poll (preserve all flags)
      const closedPoll = new Api.Poll({
        id: originalPoll.id,
        question: originalPoll.question,
        answers: originalPoll.answers,
        closed: true,
        publicVoters: originalPoll.publicVoters,
        multipleChoice: originalPoll.multipleChoice,
        quiz: originalPoll.quiz,
        openAnswers: originalPoll.openAnswers,
        revotingDisabled: originalPoll.revotingDisabled,
        shuffleAnswers: originalPoll.shuffleAnswers,
        hideResultsUntilClose: originalPoll.hideResultsUntilClose,
        creator: originalPoll.creator,
        subscribersOnly: originalPoll.subscribersOnly,
        closePeriod: originalPoll.closePeriod,
        closeDate: originalPoll.closeDate,
        countriesIso2: originalPoll.countriesIso2,
        hash: originalPoll.hash,
      });

      // Step 3: edit message to close poll
      const result = await client.invoke(
        new Api.messages.EditMessage({
          peer,
          id: messageId,
          media: new Api.InputMediaPoll({ poll: closedPoll }),
        }),
      );

      // Updated voter count from the edit's updates; results may arrive without the poll object.
      const totalVoters =
        pollUpdate(result, originalPoll.id)?.results?.totalVoters ??
        (pollMedia.results as Api.PollResults)?.totalVoters ??
        0;
      return { totalVoters };
    }, `closePoll ${chatId}/${messageId}`);
  }

  // ─── Audio transcription ───────────────────────────────────────────────────

  /** Transcribe a voice or video note; null when the message is neither. */
  async transcribeAudio(
    chatId: string,
    messageId: number,
  ): Promise<{
    transcriptionId: string;
    text: string;
    pending: boolean;
    trialRemainsNum?: number;
    trialRemainsUntilDate?: number;
  } | null> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const peer = await this.resolvePeer(chatId);
    const client = this.client;
    return this.rateLimiter.execute(async () => {
      let result: Api.messages.TranscribedAudio;
      try {
        result = (await client.invoke(
          new Api.messages.TranscribeAudio({ peer, msgId: messageId }),
        )) as Api.messages.TranscribedAudio;
      } catch (e) {
        if (rpcCode(e) === "MSG_VOICE_MISSING") return null;
        throw e;
      }
      return {
        transcriptionId: result.transcriptionId.toString(),
        text: result.text ?? "",
        pending: result.pending ?? false,
        trialRemainsNum: result.trialRemainsNum,
        trialRemainsUntilDate: result.trialRemainsUntilDate,
      };
    }, `transcribeAudio ${chatId}/${messageId}`);
  }

  async rateTranscription(chatId: string, messageId: number, transcriptionId: string, good: boolean): Promise<void> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const peer = await this.resolvePeer(chatId);
    const client = this.client;
    await this.rateLimiter.execute(async () => {
      await client.invoke(
        new Api.messages.RateTranscribedAudio({
          peer,
          msgId: messageId,
          transcriptionId: bigInt(transcriptionId),
          good,
        }),
      );
    }, `rateTranscription ${chatId}/${messageId}`);
  }

  // ─── Fact-check ────────────────────────────────────────────────────────────

  async getFactCheck(
    chatId: string,
    messageIds: number[],
  ): Promise<Array<{ messageId: number; needCheck: boolean; country?: string; text?: string; hash: string }>> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const peer = await this.resolvePeer(chatId, "part");
    const client = this.client;
    return this.rateLimiter.execute(async () => {
      const result = (await client.invoke(
        new Api.messages.GetFactCheck({ peer, msgId: messageIds }),
      )) as Api.FactCheck[];
      return result.map((fc, i) => ({
        messageId: messageIds[i],
        needCheck: fc.needCheck ?? false,
        country: fc.country,
        text: (fc.text as Api.TextWithEntities | undefined)?.text,
        hash: fc.hash.toString(),
      }));
    }, `getFactCheck ${chatId}`);
  }

  async editFactCheck(
    chatId: string,
    messageId: number,
    text: string,
    _opts?: { parseMode?: "md" | "html" },
  ): Promise<void> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const peer = await this.resolvePeer(chatId);
    const client = this.client;
    await this.rateLimiter.execute(async () => {
      // Build TextWithEntities — basic plain text (no entity parsing for fact-checks)
      const textObj = new Api.TextWithEntities({ text, entities: [] });
      await client.invoke(new Api.messages.EditFactCheck({ peer, msgId: messageId, text: textObj }));
    }, `editFactCheck ${chatId}/${messageId}`);
  }

  async deleteFactCheck(chatId: string, messageId: number): Promise<void> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const peer = await this.resolvePeer(chatId);
    const client = this.client;
    await this.rateLimiter.execute(async () => {
      await client.invoke(new Api.messages.DeleteFactCheck({ peer, msgId: messageId }));
    }, `deleteFactCheck ${chatId}/${messageId}`);
  }

  // ─── Paid reactions ────────────────────────────────────────────────────────

  async sendPaidReaction(
    chatId: string,
    messageId: number,
    count: number,
    opts?: { private?: boolean },
  ): Promise<{ count: number }> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const peer = await this.resolvePeer(chatId);
    const client = this.client;
    return this.rateLimiter.execute(async () => {
      const randomId = generateRandomBigInt();
      await client.invoke(
        new Api.messages.SendPaidReaction({
          peer,
          msgId: messageId,
          count,
          randomId,
          ...(opts?.private !== undefined && {
            private: opts.private ? new Api.PaidReactionPrivacyAnonymous() : new Api.PaidReactionPrivacyDefault(),
          }),
        }),
      );
      return { count };
    }, `sendPaidReaction ${chatId}/${messageId}`);
  }

  async togglePaidReactionPrivacy(chatId: string, messageId: number, privateFlag: boolean): Promise<void> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const peer = await this.resolvePeer(chatId);
    const client = this.client;
    await this.rateLimiter.execute(async () => {
      await client.invoke(
        new Api.messages.TogglePaidReactionPrivacy({
          peer,
          msgId: messageId,
          private: privateFlag ? new Api.PaidReactionPrivacyAnonymous() : new Api.PaidReactionPrivacyDefault(),
        }),
      );
    }, `togglePaidReactionPrivacy ${chatId}/${messageId}`);
  }

  async getPaidReactionPrivacy(): Promise<{ private: boolean; sendAs?: string }> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const client = this.client;
    return this.rateLimiter.execute(async () => {
      const result = await client.invoke(new Api.messages.GetPaidReactionPrivacy());
      let list: Api.TypeUpdate[] = [];
      if (result instanceof Api.Updates || result instanceof Api.UpdatesCombined) {
        list = result.updates;
      } else if (result instanceof Api.UpdateShort) {
        list = [result.update];
      }
      for (const u of list) {
        if (u instanceof Api.UpdatePaidReactionPrivacy) {
          // Peer: reactions are shown as one of your channels; report its marked ID, no access hash.
          if (u.private instanceof Api.PaidReactionPrivacyPeer) {
            // Also covers the *FromMessage input peers, which carry the same id fields
            const { channelId, userId, chatId } = u.private.peer as {
              channelId?: bigInt.BigInteger;
              userId?: bigInt.BigInteger;
              chatId?: bigInt.BigInteger;
            };
            const peer =
              channelId !== undefined
                ? new Api.PeerChannel({ channelId })
                : userId !== undefined
                  ? new Api.PeerUser({ userId })
                  : chatId !== undefined
                    ? new Api.PeerChat({ chatId })
                    : undefined;
            return { private: false, ...(peer && { sendAs: markedPeerId(peer) }) };
          }
          return { private: u.private instanceof Api.PaidReactionPrivacyAnonymous };
        }
      }
      return { private: false };
    }, "getPaidReactionPrivacy");
  }

  async getForumTopics(
    chatId: string,
    limit = 100,
  ): Promise<
    Array<{
      id: number;
      title: string;
      unreadCount: number;
      unreadMentions: number;
      iconColor: number;
      closed: boolean;
      pinned: boolean;
    }>
  > {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const entity = await this.resolveChat(chatId, "part");
    // A basic group cannot have Topics: no topics, not an error.
    if (entity instanceof Api.Chat) return [];
    if (!(entity instanceof Api.Channel)) throw new Error("Forum topics are only available in supergroups");
    let result: Api.messages.ForumTopics;
    try {
      result = await this.client.invoke(
        new Api.messages.GetForumTopics({
          peer: entity,
          limit,
          offsetTopic: 0,
          offsetDate: 0,
          offsetId: 0,
        }),
      );
    } catch (e) {
      // A supergroup without Topics simply has none.
      if (rpcCode(e) === "CHANNEL_FORUM_MISSING") return [];
      throw e;
    }
    const topics: Array<{
      id: number;
      title: string;
      unreadCount: number;
      unreadMentions: number;
      iconColor: number;
      closed: boolean;
      pinned: boolean;
    }> = [];
    for (const topic of result.topics) {
      if (topic instanceof Api.ForumTopic) {
        topics.push({
          id: topic.id,
          title: topic.title,
          unreadCount: topic.unreadCount,
          unreadMentions: topic.unreadMentionsCount,
          iconColor: topic.iconColor,
          closed: Boolean(topic.closed),
          pinned: Boolean(topic.pinned),
        });
      }
    }
    return topics;
  }

  async getTopicMessages(
    chatId: string,
    topicId: number,
    limit = 20,
    offsetId?: number,
  ): Promise<
    Array<{
      id: number;
      text: string;
      sender: string;
      date: string;
      media?: MessageMediaInfo;
      reactions?: { emoji: string; count: number; me: boolean }[];
    }>
  > {
    const client = this.client;
    if (!client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const resolved = await this.resolvePeerToRead(chatId);
    const peer = await client.getInputEntity(resolved);
    const names = this.senderNames(client);
    const invoke = (request: Api.messages.GetReplies) => this.invokeAs(client, request);
    const messages = await this.fetchReplies(invoke, names, peer, topicId, limit, offsetId);
    const results = await Promise.all(
      messages.map(async (m) => ({
        id: m.id,
        text: m.message ?? "",
        sender: await names.of(m.senderId),
        date: new Date((m.date ?? 0) * 1000).toISOString(),
        media: describeContent(m),
        reactions: this.extractReactions(m.reactions),
      })),
    );
    return results;
  }

  /** Check if a chat entity is a forum (has topics enabled) */
  async isForum(chatId: string): Promise<boolean> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    try {
      const entity = await this.resolveChat(chatId, "part");
      if (entity instanceof Api.Channel) {
        return Boolean(entity.forum);
      }
    } catch {
      // Probe semantics: an unresolvable chat simply is not a forum, so report false
      // instead of turning a lookup miss into a tool error.
    }
    return false;
  }

  // ─── Chat membership & management ──────────────────────────────────────────

  /**
   * Join a group or channel. A join request awaiting admin approval and an existing membership
   * are outcomes, not failures: Telegram reports them as INVITE_REQUEST_SENT and
   * USER_ALREADY_PARTICIPANT errors, which are returned here as `status`.
   */
  async joinChat(target: string): Promise<JoinChatResult> {
    try {
      return { status: "joined", ...(await this.joinChatOrThrow(target)) };
    } catch (e) {
      const code = rpcCode(e);
      if (code === "INVITE_REQUEST_SENT") return { status: "requested" };
      if (code === "USER_ALREADY_PARTICIPANT") return { status: "already_member" };
      throw e;
    }
  }

  private async joinChatOrThrow(target: string): Promise<{ id: string; title: string; type: string }> {
    if (!this.client) throw new Error(NOT_CONNECTED_ERROR);

    // Extract invite hash from various link formats
    const inviteMatch = target.match(/(?:t\.me\/\+|t\.me\/joinchat\/|tg:\/\/join\?invite=)([a-zA-Z0-9_-]+)/);

    if (inviteMatch) {
      const result = await this.client.invoke(new Api.messages.ImportChatInvite({ hash: inviteMatch[1] }));
      if (result instanceof Api.messages.ChatInviteJoinResultWebView) throw new Error(JOIN_NEEDS_MINI_APP);
      const updates = result instanceof Api.messages.ChatInviteJoinResultOk ? result.updates : undefined;
      const chat = (updates as Api.Updates | undefined)?.chats?.[0];
      if (!chat) throw new Error("Failed to join via invite link");
      return {
        id: markedPeerId(chat),
        title: (chat as Api.Channel | Api.Chat).title ?? "Unknown",
        type: chat.className === "Channel" ? "channel" : "group",
      };
    }

    // Public channel/group by username
    const username = target.replace(/^@/, "").replace(/^https?:\/\/t\.me\//, "");
    // A numeric ID is checked like everywhere else (teleproto could pick a chat by display name).
    // With "@" or as a link it is certainly a username, whatever was read by the same word.
    const isUsername = username !== target && !NUMERIC_ID_RE.test(normalizeChatRef(username));
    const entity = await this.client.getEntity(
      isUsername ? normalizeChatRef(username) : await this.numericSafe(username),
    );

    if (entity instanceof Api.Chat) {
      throw new Error("Basic groups cannot be joined by username; use an invite link instead.");
    }
    if (entity instanceof Api.Channel) {
      // Since layer 237 joining can also stop at a bot mini app confirmation, not only via invite.
      const result = await this.client.invoke(new Api.channels.JoinChannel({ channel: entity }));
      if (result instanceof Api.messages.ChatInviteJoinResultWebView) throw new Error(JOIN_NEEDS_MINI_APP);
      return {
        id: markedPeerId(entity),
        title: entity.title ?? "Unknown",
        type: entity.className === "Channel" ? "channel" : "group",
      };
    }

    throw new Error("Target is not a group or channel. Use username, @username, or invite link.");
  }

  async createGroup(options: {
    title: string;
    users: string[];
    supergroup?: boolean;
    forum?: boolean;
    description?: string;
  }): Promise<{
    id: string;
    title: string;
    type: string;
    inviteLink?: string;
    missingInvitees?: string[];
    notInvited?: Array<{ user: string; reason: string }>;
  }> {
    if (!this.client) throw new Error(NOT_CONNECTED_ERROR);

    const { title, users, supergroup = false, forum = false, description } = options;
    // Users that never made it into the group, with the reason. The group exists either way, so
    // these are reported next to a successful result instead of turning it into an error.
    const notInvited: Array<{ user: string; reason: string }> = [];
    let stoppedBy: string | undefined;
    const resolveInvitees = async (): Promise<Array<{ user: string; input: Api.InputUser }>> => {
      const resolved: Array<{ user: string; input: Api.InputUser }> = [];
      for (const [i, u] of users.entries()) {
        try {
          const entity = await this.client?.getEntity(await this.numericSafe(u));
          if (entity instanceof Api.User) {
            resolved.push({
              user: u,
              input: new Api.InputUser({ userId: entity.id, accessHash: entity.accessHash ?? bigInt.zero }),
            });
          } else {
            notInvited.push({ user: u, reason: "not a user" });
          }
        } catch (e) {
          // First, as its text names chats, and a name can hold any words.
          if (e instanceof AmbiguousChatError) {
            notInvited.push({ user: u, reason: 'several chats match, pass the ID or the username with "@"' });
            continue;
          }
          if (isEntityNotFound(e)) {
            notInvited.push({ user: u, reason: "user not found" });
            continue;
          }
          // A flood wait, a dead session or a network failure is not about this user: keep the
          // real reason and stop asking Telegram for the rest instead of hammering it.
          const reason = rpcErrorReason(e);
          stoppedBy = reason;
          for (const rest of users.slice(i)) notInvited.push({ user: rest, reason });
          break;
        }
      }
      return resolved;
    };

    if (supergroup || forum) {
      // Create supergroup/channel via channels.CreateChannel
      const result = await this.client.invoke(
        new Api.channels.CreateChannel({
          title,
          about: description ?? "",
          megagroup: true,
          forum: forum || undefined,
        }),
      );

      const chat = (result as Api.Updates).chats?.[0];
      if (!chat) throw new Error("Failed to create supergroup");

      const channelId = markedPeerId(chat);

      // Invite users. The supergroup already exists at this point: an invite error must not
      // become the tool's result, or the user is told "failed" while an empty group sits in
      // their chat list (issue #102, e.g. BOT_GROUPS_BLOCKED for a bot that refuses groups).
      const missingInvitees: string[] = [];
      const invitees = await resolveInvitees();
      if (invitees.length > 0) {
        const invite = (batch: Api.InputUser[]) =>
          this.client?.invoke(new Api.channels.InviteToChannel({ channel: chat as Api.Channel, users: batch }));
        try {
          // One request for the whole list on the common path.
          missingInvitees.push(...missingInviteeIds(await invite(invitees.map((i) => i.input))));
        } catch (batchError) {
          if (!isInviteeError(batchError)) {
            // Flood wait, revoked session, network: retrying user by user would only repeat
            // it (and ignore the wait). Report it for everyone and stop.
            const reason = rpcErrorReason(batchError);
            for (const { user } of invitees) notInvited.push({ user, reason });
          } else {
            // Telegram rejects the whole batch for a single bad invitee, so retry one by one to
            // invite everyone it can and name exactly who failed and why.
            for (const [i, { user, input }] of invitees.entries()) {
              try {
                missingInvitees.push(...missingInviteeIds(await invite([input])));
              } catch (e) {
                notInvited.push({ user, reason: rpcErrorReason(e) });
                if (!isInviteeError(e)) {
                  for (const rest of invitees.slice(i + 1))
                    notInvited.push({ user: rest.user, reason: rpcErrorReason(e) });
                  break;
                }
              }
            }
          }
        }
      }

      // Get invite link
      let inviteLink: string | undefined;
      try {
        const exported = await this.client.invoke(new Api.messages.ExportChatInvite({ peer: chat as Api.Channel }));
        if (exported instanceof Api.ChatInviteExported) {
          inviteLink = exported.link;
        }
      } catch {
        // The invite link is optional enrichment (needs admin rights); the chat data
        // returned below is still valid without it.
      }

      return {
        id: channelId,
        title,
        type: forum ? "forum" : "supergroup",
        inviteLink,
        ...(missingInvitees.length > 0 && { missingInvitees }),
        ...(notInvited.length > 0 && { notInvited }),
      };
    }

    // Create basic group via messages.CreateChat. Unlike the supergroup path nothing exists
    // until this call succeeds, so a CreateChat error is the true outcome and is rethrown.
    const inputUsers = (await resolveInvitees()).map((i) => i.input);

    if (inputUsers.length === 0) {
      // A flood wait or a dead session during lookup is the real cause; "no valid user" would hide it.
      const blocking =
        stoppedBy ?? notInvited.find((n) => n.reason !== "user not found" && n.reason !== "not a user")?.reason;
      if (blocking) throw new Error(`Could not look up the users to create a basic group: ${blocking}`);
      throw new Error("At least one valid user is required to create a basic group");
    }

    const result = await this.client.invoke(
      new Api.messages.CreateChat({
        title,
        users: inputUsers,
      }),
    );

    // messages.CreateChat returns `messages.InvitedUsers` ({ updates, missingInvitees }),
    // not `Updates` directly — reading `.chats` off the raw result always yielded
    // undefined and threw "Failed to create group" for a group Telegram had already
    // created. See unwrapInvitedUsers().
    const updates = unwrapInvitedUsers(result);
    const chat = updates.chats?.[0];
    if (!chat) {
      // invoke() already resolved without throwing, so this is not a transport or
      // RPC error (those surface on their own via invoke()); it's Telegram
      // acknowledging the request without handing back the chat we expected. The
      // clearest signal available at this point is what did come back, so report
      // that shape instead of a dead-end message: how many invitees Telegram
      // declined (a full house can accompany a chat-less response) and the raw
      // update/chat counts, so this is at least attributable in telemetry.
      const missing = missingInviteeIds(result);
      const declinedNote = missing.length > 0 ? `; ${missing.length} invitee(s) declined` : "";
      throw new Error(
        `Failed to create group: Telegram's response had no chat (updates: ${updates.updates?.length ?? 0}, chats: ${updates.chats?.length ?? 0}${declinedNote})`,
      );
    }

    const missingInvitees = missingInviteeIds(result);
    return {
      id: markedPeerId(chat),
      title,
      type: "group",
      ...(missingInvitees.length > 0 && { missingInvitees }),
      ...(notInvited.length > 0 && { notInvited }),
    };
  }

  async inviteToGroup(chatId: string, users: string[]): Promise<{ invited: string[]; failed: string[] }> {
    if (!this.client) throw new Error(NOT_CONNECTED_ERROR);

    const entity = await this.resolveChat(chatId);
    requireGroup(entity);
    const invited: string[] = [];
    const failed: string[] = [];

    for (const u of users) {
      try {
        const user = await this.client.getEntity(await this.numericSafe(u));
        if (!(user instanceof Api.User)) {
          failed.push(u);
          continue;
        }
        const inputUser = new Api.InputUser({ userId: user.id, accessHash: user.accessHash ?? bigInt.zero });

        let res: unknown;
        if (entity instanceof Api.Channel) {
          res = await this.client.invoke(new Api.channels.InviteToChannel({ channel: entity, users: [inputUser] }));
        } else if (entity instanceof Api.Chat) {
          res = await this.client.invoke(
            new Api.messages.AddChatUser({ chatId: entity.id, userId: inputUser, fwdLimit: 50 }),
          );
        }
        // Telegram answers 200 while silently declining users whose privacy settings
        // forbid the invite; they come back in `missingInvitees`. Reporting those as
        // invited made the tool claim work it had not done.
        if (missingInviteeIds(res).length > 0) failed.push(u);
        else invited.push(u);
      } catch {
        failed.push(u);
      }
    }

    return { invited, failed };
  }

  async kickUser(chatId: string, userId: string): Promise<void> {
    if (!this.client) throw new Error(NOT_CONNECTED_ERROR);

    const entity = await this.resolveChat(chatId);
    requireGroup(entity);
    const user = await this.client.getEntity(await this.numericSafe(userId));
    if (!(user instanceof Api.User)) throw new Error("Target is not a user");
    const inputUser = new Api.InputUser({ userId: user.id, accessHash: user.accessHash ?? bigInt.zero });

    if (entity instanceof Api.Channel) {
      // Kick = ban + unban (removes without permanent ban)
      await this.client.invoke(
        new Api.channels.EditBanned({
          channel: entity,
          participant: inputUser,
          bannedRights: new Api.ChatBannedRights({ untilDate: 0, viewMessages: true }),
        }),
      );
      await this.client.invoke(
        new Api.channels.EditBanned({
          channel: entity,
          participant: inputUser,
          bannedRights: new Api.ChatBannedRights({ untilDate: 0 }),
        }),
      );
    } else if (entity instanceof Api.Chat) {
      await this.client.invoke(new Api.messages.DeleteChatUser({ chatId: entity.id, userId: inputUser }));
    }
  }

  async banUser(chatId: string, userId: string): Promise<void> {
    if (!this.client) throw new Error(NOT_CONNECTED_ERROR);

    const entity = await this.resolveChat(chatId);
    const user = await this.client.getEntity(await this.numericSafe(userId));
    if (!(user instanceof Api.User)) throw new Error("Target is not a user");
    if (!(entity instanceof Api.Channel)) throw new Error("Ban is only supported for supergroups and channels");

    const inputUser = new Api.InputUser({ userId: user.id, accessHash: user.accessHash ?? bigInt.zero });
    await this.client.invoke(
      new Api.channels.EditBanned({
        channel: entity,
        participant: inputUser,
        bannedRights: new Api.ChatBannedRights({ untilDate: 0, viewMessages: true }),
      }),
    );
  }

  async unbanUser(chatId: string, userId: string): Promise<void> {
    if (!this.client) throw new Error(NOT_CONNECTED_ERROR);

    const entity = await this.resolveChat(chatId);
    const user = await this.client.getEntity(await this.numericSafe(userId));
    if (!(user instanceof Api.User)) throw new Error("Target is not a user");
    if (!(entity instanceof Api.Channel)) throw new Error("Unban is only supported for supergroups and channels");

    const inputUser = new Api.InputUser({ userId: user.id, accessHash: user.accessHash ?? bigInt.zero });
    await this.client.invoke(
      new Api.channels.EditBanned({
        channel: entity,
        participant: inputUser,
        bannedRights: new Api.ChatBannedRights({ untilDate: 0 }),
      }),
    );
  }

  async editGroup(
    chatId: string,
    options: { title?: string; description?: string; photoPath?: string },
  ): Promise<void> {
    if (!this.client) throw new Error(NOT_CONNECTED_ERROR);

    const entity = await this.resolveChat(chatId);
    requireGroup(entity);

    if (options.title) {
      if (entity instanceof Api.Channel) {
        await this.client.invoke(new Api.channels.EditTitle({ channel: entity, title: options.title }));
      } else if (entity instanceof Api.Chat) {
        await this.client.invoke(new Api.messages.EditChatTitle({ chatId: entity.id, title: options.title }));
      }
    }

    if (options.description != null) {
      await this.client.invoke(new Api.messages.EditChatAbout({ peer: entity, about: options.description }));
    }

    if (options.photoPath) {
      const fileData = await readFile(options.photoPath);
      const uploaded = await this.client.uploadFile({
        file: new CustomFile(options.photoPath, fileData.length, options.photoPath, fileData),
        workers: 1,
      });
      const inputPhoto = new Api.InputChatUploadedPhoto({ file: uploaded });

      if (entity instanceof Api.Channel) {
        await this.client.invoke(new Api.channels.EditPhoto({ channel: entity, photo: inputPhoto }));
      } else if (entity instanceof Api.Chat) {
        await this.client.invoke(new Api.messages.EditChatPhoto({ chatId: entity.id, photo: inputPhoto }));
      }
    }
  }

  async leaveGroup(chatId: string): Promise<void> {
    if (!this.client) throw new Error(NOT_CONNECTED_ERROR);

    const entity = await this.resolveChat(chatId);

    if (entity instanceof Api.Channel) {
      await this.client.invoke(new Api.channels.LeaveChannel({ channel: entity }));
    } else if (entity instanceof Api.Chat) {
      await this.client.invoke(
        new Api.messages.DeleteChatUser({
          chatId: entity.id,
          userId: new Api.InputUserSelf(),
        }),
      );
    } else {
      throw new Error("Target is not a group or channel");
    }
  }

  async setAdmin(chatId: string, userId: string, options?: { title?: string }): Promise<void> {
    if (!this.client) throw new Error(NOT_CONNECTED_ERROR);

    const entity = await this.resolveChat(chatId);
    if (!(entity instanceof Api.Channel)) throw new Error("Set admin is only supported for supergroups and channels");

    const user = await this.client.getEntity(await this.numericSafe(userId));
    if (!(user instanceof Api.User)) throw new Error("Target is not a user");

    const inputUser = new Api.InputUser({ userId: user.id, accessHash: user.accessHash ?? bigInt.zero });
    await this.client.invoke(
      new Api.channels.EditAdmin({
        channel: entity,
        userId: inputUser,
        adminRights: new Api.ChatAdminRights({
          changeInfo: true,
          postMessages: true,
          editMessages: true,
          deleteMessages: true,
          banUsers: true,
          inviteUsers: true,
          pinMessages: true,
          manageCall: true,
        }),
        rank: options?.title ?? "",
      }),
    );
  }

  async removeAdmin(chatId: string, userId: string): Promise<void> {
    if (!this.client) throw new Error(NOT_CONNECTED_ERROR);

    const entity = await this.resolveChat(chatId);
    if (!(entity instanceof Api.Channel))
      throw new Error("Remove admin is only supported for supergroups and channels");

    const user = await this.client.getEntity(await this.numericSafe(userId));
    if (!(user instanceof Api.User)) throw new Error("Target is not a user");

    const inputUser = new Api.InputUser({ userId: user.id, accessHash: user.accessHash ?? bigInt.zero });
    await this.client.invoke(
      new Api.channels.EditAdmin({
        channel: entity,
        userId: inputUser,
        adminRights: new Api.ChatAdminRights({}),
        rank: "",
      }),
    );
  }

  // ─── Chat settings & moderation ────────────────────────────────────────────

  async unblockUser(userId: string): Promise<void> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const entity = await this.client.getInputEntity(await this.numericSafe(userId));
    await this.client.invoke(new Api.contacts.Unblock({ id: entity }));
  }

  async muteChat(chatId: string, muteUntil: number): Promise<void> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const resolved = await this.resolvePeer(chatId);
    const peer = await this.client.getInputEntity(resolved);
    await this.client.invoke(
      new Api.account.UpdateNotifySettings({
        peer,
        settings: new Api.InputPeerNotifySettings({ muteUntil }),
      }),
    );
  }

  async archiveChat(chatId: string, archive: boolean): Promise<void> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    return this.rateLimiter.execute(async () => {
      const resolved = await this.resolvePeer(chatId);
      const peer = await this.client?.getInputEntity(resolved);
      if (!peer) throw new Error(`Cannot resolve peer for ${chatId}`);
      await this.client?.invoke(
        new Api.folders.EditPeerFolders({
          folderPeers: [new Api.InputFolderPeer({ peer, folderId: archive ? 1 : 0 })],
        }),
      );
    }, `archiveChat ${chatId}`);
  }

  async pinDialog(chatId: string, pin: boolean): Promise<void> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    return this.rateLimiter.execute(async () => {
      const resolved = await this.resolvePeer(chatId);
      const peer = await this.client?.getInputEntity(resolved);
      if (!peer) throw new Error(`Cannot resolve peer for ${chatId}`);
      await this.client?.invoke(
        new Api.messages.ToggleDialogPin({
          peer,
          pinned: pin,
        }),
      );
    }, `pinDialog ${chatId}`);
  }

  async markDialogUnread(chatId: string, unread: boolean): Promise<void> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    return this.rateLimiter.execute(async () => {
      const resolved = await this.resolvePeer(chatId);
      const peer = await this.client?.getInputEntity(resolved);
      if (!peer) throw new Error(`Cannot resolve peer for ${chatId}`);
      await this.client?.invoke(
        new Api.messages.MarkDialogUnread({
          peer,
          unread,
        }),
      );
    }, `markDialogUnread ${chatId}`);
  }

  async getAdminLog(
    chatId: string,
    limit = 20,
    q?: string,
  ): Promise<
    Array<{
      id: string;
      date: string;
      userId: string;
      userName: string;
      action: string;
      details: string;
    }>
  > {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    return this.rateLimiter.execute(async () => {
      const entity = await this.resolveChat(chatId, "part");
      if (!(entity instanceof Api.Channel)) {
        throw new Error("Admin log is only available for supergroups and channels");
      }
      const result = await this.client?.invoke(
        new Api.channels.GetAdminLog({
          channel: entity,
          q: q ?? "",
          maxId: bigInt(0),
          minId: bigInt(0),
          limit,
        }),
      );
      if (!result) return [];

      const userMap = new Map<string, Api.User>();
      for (const u of result.users) {
        if (u instanceof Api.User) userMap.set(u.id.toString(), u);
      }

      const describeUser = (userId: bigInt.BigInteger): string => {
        const user = userMap.get(userId.toString());
        if (!user) return userId.toString();
        const parts = [user.firstName, user.lastName].filter(Boolean);
        const name = parts.join(" ") || "Unknown";
        return user.username ? `${name} (@${user.username})` : name;
      };

      return result.events.map((event) => ({
        id: event.id.toString(),
        date: new Date((event.date ?? 0) * 1000).toISOString(),
        userId: event.userId.toString(),
        userName: describeUser(event.userId),
        action: describeAdminLogAction(event.action),
        details: describeAdminLogDetails(event.action, describeUser),
      }));
    }, `getAdminLog for ${chatId}`);
  }

  async setChatPermissions(chatId: string, permissions: ChatPermissions): Promise<void> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    if (Object.values(permissions).every((v) => v === undefined)) return;
    return this.rateLimiter.execute(async () => {
      const entity = await this.resolveChat(chatId);
      let currentRights: Record<string, unknown> | undefined;
      if (entity instanceof Api.Channel) {
        const full = await this.client?.invoke(new Api.channels.GetFullChannel({ channel: entity }));
        const fullChannel = full?.chats?.find(
          (c): c is Api.Channel => c instanceof Api.Channel && c.id.equals(entity.id),
        );
        if (!fullChannel) throw new Error(PERMISSIONS_UNREADABLE);
        currentRights = (fullChannel.defaultBannedRights as unknown as Record<string, unknown>) ?? undefined;
      } else if (entity instanceof Api.Chat) {
        const full = await this.client?.invoke(new Api.messages.GetFullChat({ chatId: entity.id }));
        const fullChat = full?.chats?.find((c): c is Api.Chat => c instanceof Api.Chat && c.id.equals(entity.id));
        if (!fullChat) throw new Error(PERMISSIONS_UNREADABLE);
        currentRights = (fullChat.defaultBannedRights as unknown as Record<string, unknown>) ?? undefined;
      } else {
        // Other kinds (users, layer-237 communities): their current rights are not read here,
        // and writing a mask rebuilt from nothing would lift every restriction not named.
        throw new Error("Default permissions can only be changed for groups and supergroups");
      }
      const peer = await this.client?.getInputEntity(entity);
      if (!peer) throw new Error(`Cannot resolve peer for ${chatId}`);
      await this.client?.invoke(
        new Api.messages.EditChatDefaultBannedRights({
          peer,
          bannedRights: new Api.ChatBannedRights({ untilDate: 0, ...mergeBannedRights(currentRights, permissions) }),
        }),
      );
    }, `setChatPermissions ${chatId}`);
  }

  async setSlowMode(chatId: string, seconds: number): Promise<void> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const allowed = [0, 10, 30, 60, 300, 900, 3600];
    if (!allowed.includes(seconds)) {
      throw new Error(`Invalid slow mode interval. Allowed values: ${allowed.join(", ")} (seconds)`);
    }
    return this.rateLimiter.execute(async () => {
      const entity = await this.resolveChat(chatId);
      if (!(entity instanceof Api.Channel)) {
        throw new Error("Slow mode is only available for supergroups");
      }
      await this.client?.invoke(new Api.channels.ToggleSlowMode({ channel: entity, seconds }));
    }, `setSlowMode ${chatId}`);
  }

  async toggleChannelSignatures(chatId: string, enabled: boolean): Promise<void> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    return this.rateLimiter.execute(async () => {
      const entity = await this.resolveChat(chatId);
      if (!(entity instanceof Api.Channel)) {
        throw new Error("Channel signatures are only available for broadcast channels (not groups or supergroups)");
      }
      if (entity.megagroup) {
        throw new Error("Channel signatures are only available for broadcast channels, not supergroups");
      }
      await this.client?.invoke(new Api.channels.ToggleSignatures({ channel: entity, signaturesEnabled: enabled }));
    }, `toggleChannelSignatures ${chatId}`);
  }

  async toggleAntiSpam(chatId: string, enabled: boolean): Promise<void> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    return this.rateLimiter.execute(async () => {
      const entity = await this.resolveChat(chatId);
      if (!(entity instanceof Api.Channel)) {
        throw new Error("Aggressive anti-spam is only available for supergroups");
      }
      if (!entity.megagroup) {
        throw new Error("Aggressive anti-spam is only available for supergroups, not broadcast channels");
      }
      await this.client?.invoke(new Api.channels.ToggleAntiSpam({ channel: entity, enabled }));
    }, `toggleAntiSpam ${chatId}`);
  }

  async toggleForumMode(chatId: string, enabled: boolean): Promise<void> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    return this.rateLimiter.execute(async () => {
      const entity = await this.resolveChat(chatId);
      if (!(entity instanceof Api.Channel)) {
        throw new Error("Forum mode is only available for supergroups");
      }
      if (!entity.megagroup) {
        throw new Error("Forum mode is only available for supergroups, not broadcast channels");
      }
      // `tabs` and `sidebar` are required Bools since layer 237: omitting them serialized as
      // false and reset the group's topic layout on every call. Keep what the group has NOW:
      // the resolved entity may be cached from before a change made in another app.
      const fresh = await this.client?.invoke(new Api.channels.GetChannels({ id: [entity] }));
      const layout = fresh?.chats.find((c): c is Api.Channel => c instanceof Api.Channel && c.id.equals(entity.id));
      if (!layout) throw new Error("Could not read the group's current forum layout from Telegram; try again");
      await this.client?.invoke(
        new Api.channels.ToggleForum({
          channel: entity,
          enabled,
          tabs: layout.forumTabs ?? false,
          sidebar: layout.forumSidebar ?? false,
        }),
      );
      this.entityCache.delete(chatId);
    }, `toggleForumMode ${chatId}`);
  }

  async togglePrehistoryHidden(chatId: string, hidden: boolean): Promise<void> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    return this.rateLimiter.execute(async () => {
      const entity = await this.resolveChat(chatId);
      if (!(entity instanceof Api.Channel)) {
        throw new Error("Prehistory visibility is only available for supergroups");
      }
      if (!entity.megagroup) {
        throw new Error("Prehistory visibility is only available for supergroups, not broadcast channels");
      }
      await this.client?.invoke(new Api.channels.TogglePreHistoryHidden({ channel: entity, enabled: hidden }));
    }, `togglePrehistoryHidden ${chatId}`);
  }

  async setChatAvailableReactions(
    chatId: string,
    reactions: { type: "all"; allowCustom?: boolean } | { type: "some"; emoji: string[] } | { type: "none" },
  ): Promise<void> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    return this.rateLimiter.execute(async () => {
      const entity = await this.resolveChat(chatId);
      if (!(entity instanceof Api.Channel) && !(entity instanceof Api.Chat)) {
        throw new Error("Chat reactions can only be configured for groups, supergroups, and channels");
      }
      let availableReactions: Api.TypeChatReactions;
      if (reactions.type === "all") {
        availableReactions = new Api.ChatReactionsAll({ allowCustom: reactions.allowCustom });
      } else if (reactions.type === "none") {
        availableReactions = new Api.ChatReactionsNone();
      } else {
        if (reactions.emoji.length === 0) {
          throw new Error('reactions.emoji must be non-empty when type is "some" (use type:"none" to disable)');
        }
        availableReactions = new Api.ChatReactionsSome({
          reactions: reactions.emoji.map((emoticon) => new Api.ReactionEmoji({ emoticon })),
        });
      }
      await this.client?.invoke(new Api.messages.SetChatAvailableReactions({ peer: entity, availableReactions }));
    }, `setChatAvailableReactions ${chatId}`);
  }

  async approveChatJoinRequest(chatId: string, userId: string, approved: boolean): Promise<void> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    return this.rateLimiter.execute(async () => {
      const entity = await this.resolveChat(chatId);
      if (!(entity instanceof Api.Channel)) {
        throw new Error("Join request approval is only supported for supergroups and channels, not basic groups");
      }
      const user = await this.client?.getEntity(await this.numericSafe(userId));
      if (!(user instanceof Api.User)) {
        throw new Error("Target is not a user");
      }
      const inputUser = new Api.InputUser({ userId: user.id, accessHash: user.accessHash ?? bigInt.zero });
      await this.client?.invoke(new Api.messages.HideChatJoinRequest({ peer: entity, userId: inputUser, approved }));
    }, `approveChatJoinRequest ${chatId}/${userId}`);
  }

  // ─── Inline bots & buttons ─────────────────────────────────────────────────

  async getInlineBotResults(
    bot: string,
    chatId: string,
    query: string,
    offset?: string,
  ): Promise<{
    queryId: string;
    nextOffset?: string;
    cacheTime: number;
    gallery: boolean;
    results: Array<{ id: string; type: string; title?: string; description?: string; url?: string }>;
  }> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    return this.rateLimiter.execute(async () => {
      const peer = await this.resolveChat(chatId);
      const botEntity = await this.client?.getEntity(await this.numericSafe(bot));
      if (!(botEntity instanceof Api.User)) {
        throw new Error(`'${bot}' is not a user/bot`);
      }
      if (!botEntity.bot) {
        throw new Error(`'${bot}' is not a bot (inline queries require a bot account)`);
      }
      const inputBot = new Api.InputUser({
        userId: botEntity.id,
        accessHash: botEntity.accessHash ?? bigInt.zero,
      });
      const result = await this.client?.invoke(
        new Api.messages.GetInlineBotResults({
          bot: inputBot,
          peer,
          query,
          offset: offset ?? "",
        }),
      );
      if (!result) throw new Error("No inline bot results returned");
      return {
        queryId: result.queryId.toString(),
        nextOffset: result.nextOffset,
        cacheTime: result.cacheTime,
        gallery: result.gallery === true,
        results: result.results.map((r) => {
          if (r instanceof Api.BotInlineResult) {
            return { id: r.id, type: r.type, title: r.title, description: r.description, url: r.url };
          }
          const mr = r as Api.BotInlineMediaResult;
          return { id: mr.id, type: mr.type, title: mr.title, description: mr.description };
        }),
      };
    }, `getInlineBotResults via ${bot}`);
  }

  async sendInlineBotResult(
    chatId: string,
    queryId: string,
    resultId: string,
    options?: { replyTo?: number; silent?: boolean; hideVia?: boolean; clearDraft?: boolean },
  ): Promise<{ messageId: number }> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    return this.rateLimiter.execute(async () => {
      const peer = await this.resolveChat(chatId);
      const randomId = bigInt(Math.floor(Math.random() * 1e15));
      const replyTo = options?.replyTo ? new Api.InputReplyToMessage({ replyToMsgId: options.replyTo }) : undefined;
      const result = await this.client?.invoke(
        new Api.messages.SendInlineBotResult({
          peer,
          queryId: bigInt(queryId),
          id: resultId,
          randomId,
          ...(replyTo ? { replyTo } : {}),
          ...(options?.silent ? { silent: true } : {}),
          ...(options?.hideVia ? { hideVia: true } : {}),
          ...(options?.clearDraft ? { clearDraft: true } : {}),
        }),
      );
      if (!result) throw new Error("No response from SendInlineBotResult");
      if (result instanceof Api.Updates || result instanceof Api.UpdatesCombined) {
        for (const update of result.updates) {
          if (update instanceof Api.UpdateMessageID && update.randomId?.equals(randomId)) {
            return { messageId: update.id };
          }
        }
      }
      if (result instanceof Api.UpdateShortSentMessage) {
        return { messageId: result.id };
      }
      return { messageId: 0 };
    }, `sendInlineBotResult ${resultId} to ${chatId}`);
  }

  async pressButton(
    chatId: string,
    messageId: number,
    options: { buttonIndex?: { row: number; column: number }; data?: string },
  ): Promise<{
    alert?: boolean;
    hasUrl?: boolean;
    nativeUi?: boolean;
    message?: string;
    url?: string;
    cacheTime: number;
    /** The bot did not answer within Telegram's limit (BOT_RESPONSE_TIMEOUT); the press was sent, its handling is unknown. */
    timedOut?: boolean;
  }> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    return this.rateLimiter.execute(async () => {
      const entity = await this.resolveChat(chatId);

      let data: Buffer;
      if (options.buttonIndex) {
        const { row, column } = options.buttonIndex;
        const messages = await this.client?.getMessages(entity, { ids: [messageId] });
        const msg = messages?.[0];
        if (!msg) throw new Error(`Message ${messageId} not found in ${chatId}`);
        const markup = (msg as Api.Message).replyMarkup;
        if (!markup) throw new Error(`Message ${messageId} has no reply markup`);
        if (!(markup instanceof Api.ReplyInlineMarkup)) {
          throw new Error(
            `Message ${messageId} reply markup is ${markup.className} (only ReplyInlineMarkup has callable buttons)`,
          );
        }
        const rowEntry = markup.rows[row];
        if (!rowEntry) throw new Error(`Row ${row} out of bounds (message has ${markup.rows.length} rows)`);
        const button = rowEntry.buttons[column];
        if (!button) {
          throw new Error(`Column ${column} out of bounds in row ${row} (row has ${rowEntry.buttons.length} buttons)`);
        }
        const { type } = button;
        if (!(type instanceof Api.InlineButtonTypeCallback)) {
          throw new Error(
            `Button at (${row},${column}) is ${keyboardButtonType(button)}, not callable — use the appropriate tool for URL/switch-inline/game buttons`,
          );
        }
        if (type.requiresPassword) {
          throw new Error(
            `Button at (${row},${column}) requires 2FA password confirmation — not supported by telegram-press-button`,
          );
        }
        data = Buffer.from(type.data as Uint8Array);
      } else if (options.data !== undefined) {
        data = Buffer.from(options.data, "base64");
      } else {
        throw new Error("Either buttonIndex or data must be provided");
      }

      let answer: Api.messages.BotCallbackAnswer | undefined;
      try {
        answer = await this.client?.invoke(
          new Api.messages.GetBotCallbackAnswer({
            peer: entity,
            msgId: messageId,
            data,
          }),
        );
      } catch (e) {
        // The press was sent; whether the bot handled it is unknown. Never press again here.
        if (rpcCode(e) === "BOT_RESPONSE_TIMEOUT") return { timedOut: true, cacheTime: 0 };
        throw e;
      }
      if (!answer) throw new Error("No callback answer returned");
      return {
        alert: answer.alert,
        hasUrl: answer.hasUrl,
        nativeUi: answer.nativeUi,
        message: answer.message,
        url: answer.url,
        cacheTime: answer.cacheTime,
      };
    }, `pressButton ${chatId}/${messageId}`);
  }

  async getMessageButtons(
    chatId: string,
    messageId: number,
  ): Promise<{
    markupType: string;
    buttons: MessageButtonDescriptor[];
  }> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    return this.rateLimiter.execute(async () => {
      const entity = await this.resolveChat(chatId, "part");
      const messages = await this.client?.getMessages(entity, { ids: [messageId] });
      const msg = messages?.[0];
      if (!msg) throw new Error(`Message ${messageId} not found in ${chatId}`);
      const markup = (msg as Api.Message).replyMarkup;
      if (!markup) {
        return { markupType: "none", buttons: [] };
      }
      if (!(markup instanceof Api.ReplyInlineMarkup) && !(markup instanceof Api.ReplyKeyboardMarkup)) {
        return { markupType: markup.className, buttons: [] };
      }
      const buttons: MessageButtonDescriptor[] = [];
      markup.rows.forEach((rowEntry, row) => {
        rowEntry.buttons.forEach((button, col) => {
          buttons.push(describeKeyboardButton(button, row, col));
        });
      });
      return { markupType: markup.className, buttons };
    }, `getMessageButtons ${chatId}/${messageId}`);
  }

  async getBroadcastStats(
    chatId: string,
    options?: { dark?: boolean; includeGraphs?: boolean },
  ): Promise<BroadcastStatsSummary> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    return this.rateLimiter.execute(async () => {
      const entity = await this.resolveChat(chatId, "part");
      if (!(entity instanceof Api.Channel)) {
        throw new Error("Broadcast stats are only available for channels");
      }
      if (entity.megagroup) {
        throw new Error(
          "Broadcast stats are only available for broadcast channels, not supergroups (use telegram-get-megagroup-stats)",
        );
      }
      let result: Api.stats.BroadcastStats;
      try {
        const response = await this.client?.invoke(
          new Api.stats.GetBroadcastStats({ channel: entity, dark: options?.dark }),
        );
        if (!response) {
          throw new Error("channel has no stats (may require Telegram Premium admin)");
        }
        result = response as Api.stats.BroadcastStats;
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        if (/CHAT_ADMIN_REQUIRED|ADMIN_RANK_INVALID/i.test(msg)) {
          throw new Error("Access denied: channel stats require admin rights (and may require Telegram Premium)");
        }
        if (/STATS_UNAVAILABLE|BROADCAST_REQUIRED|PARTICIPANTS_TOO_FEW/i.test(msg)) {
          throw new Error("channel has no stats (may require Telegram Premium admin)");
        }
        throw e;
      }
      return summarizeBroadcastStats(result, options?.includeGraphs === true);
    }, `getBroadcastStats ${chatId}`);
  }

  async getMegagroupStats(
    chatId: string,
    options?: { dark?: boolean; includeGraphs?: boolean },
  ): Promise<MegagroupStatsSummary> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    return this.rateLimiter.execute(
      async () => {
        const entity = await this.resolveChat(chatId, "part");
        if (!(entity instanceof Api.Channel)) {
          throw new Error("Megagroup stats are only available for supergroups");
        }
        if (!entity.megagroup) {
          throw new Error(
            "Megagroup stats are only available for supergroups, not broadcast channels (use telegram-get-broadcast-stats)",
          );
        }
        let result: Api.stats.MegagroupStats;
        try {
          const response = await this.client?.invoke(
            new Api.stats.GetMegagroupStats({ channel: entity, dark: options?.dark }),
          );
          if (!response) {
            throw new Error("supergroup has no stats yet (needs more activity/members)");
          }
          result = response as Api.stats.MegagroupStats;
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          if (/CHAT_ADMIN_REQUIRED|ADMIN_RANK_INVALID/i.test(msg)) {
            throw new Error(
              "Telegram refused the supergroup statistics: they need admin rights and a large enough group (the creator of a small one gets this answer too).",
            );
          }
          if (/STATS_UNAVAILABLE|PARTICIPANTS_TOO_FEW|MEGAGROUP_REQUIRED/i.test(msg)) {
            throw new Error("supergroup has no stats yet (needs more activity/members)");
          }
          throw e;
        }
        return summarizeMegagroupStats(result, options?.includeGraphs === true);
      },
      `getMegagroupStats ${chatId}`,
      { throwOnFloodWait: true },
    );
  }

  // ─── Stats & updates ───────────────────────────────────────────────────────

  async getUpdatesState(): Promise<{
    pts: number;
    qts: number;
    date: number;
    seq: number;
    unreadCount: number;
  }> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    return this.rateLimiter.execute(async () => {
      const state = await this.client?.invoke(new Api.updates.GetState());
      if (!state) throw new Error("updates.GetState returned no state");
      return {
        pts: state.pts,
        qts: state.qts,
        date: state.date,
        seq: state.seq,
        unreadCount: state.unreadCount,
      };
    }, "getUpdatesState");
  }

  async getUpdates(cursor: {
    pts: number;
    date: number;
    qts: number;
    ptsLimit?: number;
    ptsTotalLimit?: number;
  }): Promise<UpdatesDifferenceSummary> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const ptsLimit = Math.min(cursor.ptsLimit ?? 100, 1000);
    const ptsTotalLimit = Math.min(cursor.ptsTotalLimit ?? 1000, 1000);
    return this.rateLimiter.execute(async () => {
      const diff = await this.client?.invoke(
        new Api.updates.GetDifference({
          pts: cursor.pts,
          date: cursor.date,
          qts: cursor.qts,
          ptsLimit,
          ptsTotalLimit,
        }),
      );
      if (!diff) throw new Error("updates.GetDifference returned nothing");
      return summarizeUpdatesDifference(diff, cursor);
    }, "getUpdates");
  }

  async getChannelUpdates(
    chatId: string,
    cursor: { pts: number; limit?: number; force?: boolean },
  ): Promise<ChannelDifferenceSummary> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const limit = Math.min(cursor.limit ?? 100, 1_000);
    return this.rateLimiter.execute(async () => {
      const entity = await this.resolveChat(chatId, "part");
      if (!(entity instanceof Api.Channel)) {
        throw new Error("Channel updates are only available for channels/supergroups");
      }
      const diff = await this.client?.invoke(
        new Api.updates.GetChannelDifference({
          channel: entity,
          filter: new Api.ChannelMessagesFilterEmpty(),
          pts: cursor.pts,
          limit,
          force: cursor.force,
        }),
      );
      if (!diff) throw new Error("updates.GetChannelDifference returned nothing");
      return summarizeChannelDifference(diff, markedPeerId(entity), cursor.pts);
    }, `getChannelUpdates ${chatId}`);
  }

  // ─── Forum topics ──────────────────────────────────────────────────────────

  async createForumTopic(
    chatId: string,
    title: string,
    iconColor?: number,
    iconEmojiId?: string,
  ): Promise<{ id: number; title: string }> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    return this.rateLimiter.execute(async () => {
      const entity = await this.resolveChat(chatId);
      if (!(entity instanceof Api.Channel) || !entity.forum) {
        throw new Error("Forum topics are only available in forum supergroups");
      }
      const randomId = bigInt(Math.floor(Math.random() * 1e15));
      const result = await this.client?.invoke(
        new Api.messages.CreateForumTopic({
          peer: entity,
          title,
          iconColor,
          iconEmojiId: iconEmojiId ? bigInt(iconEmojiId) : undefined,
          randomId,
        }),
      );
      let topicId = 0;
      if (result instanceof Api.Updates || result instanceof Api.UpdatesCombined) {
        for (const update of result.updates) {
          if (
            update instanceof Api.UpdateNewChannelMessage &&
            update.message instanceof Api.MessageService &&
            update.message.action instanceof Api.MessageActionTopicCreate
          ) {
            topicId = update.message.id;
            break;
          }
        }
        if (topicId === 0) {
          for (const update of result.updates) {
            if (update instanceof Api.UpdateMessageID && update.randomId?.equals(randomId)) {
              topicId = update.id;
              break;
            }
          }
        }
      }
      if (topicId === 0) {
        throw new Error("Failed to determine created topic ID");
      }
      return { id: topicId, title };
    }, `createForumTopic ${chatId}`);
  }

  async editForumTopic(
    chatId: string,
    topicId: number,
    options: { title?: string; iconEmojiId?: string; closed?: boolean; hidden?: boolean },
  ): Promise<void> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    return this.rateLimiter.execute(async () => {
      const entity = await this.resolveChat(chatId);
      if (!(entity instanceof Api.Channel) || !entity.forum) {
        throw new Error("Forum topics are only available in forum supergroups");
      }
      await this.client?.invoke(
        new Api.messages.EditForumTopic({
          peer: entity,
          topicId,
          title: options.title,
          iconEmojiId: options.iconEmojiId ? bigInt(options.iconEmojiId) : undefined,
          closed: options.closed,
          hidden: options.hidden,
        }),
      );
    }, `editForumTopic ${chatId}/${topicId}`);
  }

  async deleteForumTopic(chatId: string, topicId: number): Promise<void> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    return this.rateLimiter.execute(async () => {
      const entity = await this.resolveChat(chatId);
      if (!(entity instanceof Api.Channel) || !entity.forum) {
        throw new Error("Forum topics are only available in forum supergroups");
      }
      await this.client?.invoke(
        new Api.messages.DeleteTopicHistory({
          peer: entity,
          topMsgId: topicId,
        }),
      );
    }, `deleteForumTopic ${chatId}/${topicId}`);
  }

  // ─── Invite links & folders ────────────────────────────────────────────────

  async exportInviteLink(
    chatId: string,
    options?: { expireDate?: number; usageLimit?: number; requestNeeded?: boolean; title?: string },
  ): Promise<string> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const resolved = await this.resolvePeer(chatId);
    const peer = await this.client.getInputEntity(resolved);
    const result = await this.client.invoke(
      new Api.messages.ExportChatInvite({
        peer,
        expireDate: options?.expireDate,
        usageLimit: options?.usageLimit,
        requestNeeded: options?.requestNeeded,
        title: options?.title,
      }),
    );
    if (result instanceof Api.ChatInviteExported) {
      return result.link;
    }
    throw new Error("Failed to export invite link");
  }

  async getInviteLinks(
    chatId: string,
    limit = 20,
    adminId?: string,
  ): Promise<Array<{ link: string; title?: string; expired: boolean; revoked: boolean; usageCount: number }>> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const resolved = await this.resolvePeer(chatId, "part");
    const peer = await this.client.getInputEntity(resolved);
    const admin = adminId
      ? await this.client.getInputEntity(await this.resolvePeer(adminId, "part"))
      : new Api.InputUserSelf();
    const result = await this.client.invoke(
      new Api.messages.GetExportedChatInvites({
        peer,
        adminId: admin,
        limit,
      }),
    );
    return result.invites
      .filter((inv): inv is Api.ChatInviteExported => inv instanceof Api.ChatInviteExported)
      .map((inv) => {
        const expiredByDate = inv.expireDate ? inv.expireDate < Math.floor(Date.now() / 1000) : false;
        const expiredByUsage =
          inv.usageLimit != null && inv.usageLimit > 0 && inv.usage != null ? inv.usage >= inv.usageLimit : false;
        return {
          link: inv.link,
          title: inv.title,
          expired: expiredByDate || expiredByUsage,
          revoked: inv.revoked ?? false,
          usageCount: inv.usage ?? 0,
        };
      });
  }

  async revokeInviteLink(chatId: string, link: string): Promise<void> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const resolved = await this.resolvePeer(chatId);
    const peer = await this.client.getInputEntity(resolved);
    await this.client.invoke(
      new Api.messages.EditExportedChatInvite({
        peer,
        link,
        revoked: true,
      }),
    );
  }

  async getChatFolders(): Promise<
    Array<{ id: number; title: string; emoticon?: string; pinnedCount: number; includeCount: number }>
  > {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const result = await this.client.invoke(new Api.messages.GetDialogFilters());
    const filters = "filters" in result ? result.filters : [];
    return filters
      .filter(
        (f): f is Api.DialogFilter | Api.DialogFilterChatlist =>
          f instanceof Api.DialogFilter || f instanceof Api.DialogFilterChatlist,
      )
      .map((f) => ({
        id: f.id,
        title: typeof f.title === "string" ? f.title : f.title.text,
        emoticon: f.emoticon,
        pinnedCount: f.pinnedPeers?.length ?? 0,
        includeCount: f.includePeers?.length ?? 0,
      }));
  }

  /** Full setup of one folder: category flags and the pinned, included and excluded chats with names. */
  async getChatFolder(id: number): Promise<ChatFolderDetails> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const result = await this.client.invoke(new Api.messages.GetDialogFilters());
    const filters = "filters" in result ? result.filters : [];
    const f = filters.find(
      (x): x is Api.DialogFilter | Api.DialogFilterChatlist =>
        (x instanceof Api.DialogFilter || x instanceof Api.DialogFilterChatlist) && x.id === id,
    );
    if (!f) throw new Error(`Folder with id=${id} not found`);

    const pinned = f.pinnedPeers ?? [];
    const include = f.includePeers ?? [];
    const exclude = f instanceof Api.DialogFilter ? (f.excludePeers ?? []) : [];
    const names = await this.folderPeerNames([...pinned, ...include, ...exclude]);
    const describe = (peers: Api.TypeInputPeer[]): ChatFolderPeer[] =>
      peers.flatMap((p) => {
        const key = folderPeerKey(p);
        return key ? [{ id: key, name: names.get(key) }] : [];
      });
    const flag = (name: keyof ChatFolderDetails["flags"]) => f instanceof Api.DialogFilter && f[name] === true;

    return {
      id: f.id,
      title: typeof f.title === "string" ? f.title : f.title.text,
      emoticon: f.emoticon,
      shared: f instanceof Api.DialogFilterChatlist,
      flags: {
        contacts: flag("contacts"),
        nonContacts: flag("nonContacts"),
        groups: flag("groups"),
        broadcasts: flag("broadcasts"),
        bots: flag("bots"),
        excludeMuted: flag("excludeMuted"),
        excludeRead: flag("excludeRead"),
        excludeArchived: flag("excludeArchived"),
      },
      pinnedPeers: describe(pinned),
      includePeers: describe(include),
      excludePeers: describe(exclude),
    };
  }

  /** Display names for folder peers: one batched request per peer kind; a failed batch only loses its names. */
  private async folderPeerNames(peers: Api.TypeInputPeer[]): Promise<Map<string, string>> {
    const client = this.client;
    const names = new Map<string, string>();
    if (!client) return names;

    const users: Api.InputUser[] = [];
    const channels: Api.InputChannel[] = [];
    const chats: bigInt.BigInteger[] = [];
    for (const p of peers) {
      if (p instanceof Api.InputPeerSelf) names.set("me", "Saved Messages");
      else if (p instanceof Api.InputPeerUser)
        users.push(new Api.InputUser({ userId: p.userId, accessHash: p.accessHash }));
      else if (p instanceof Api.InputPeerChannel)
        channels.push(new Api.InputChannel({ channelId: p.channelId, accessHash: p.accessHash }));
      else if (p instanceof Api.InputPeerChat) chats.push(p.chatId);
    }

    const remember = (entities: Array<Api.TypeUser | Api.TypeChat>) => {
      for (const e of entities) {
        let name: string | undefined;
        if (e instanceof Api.User) name = [e.firstName, e.lastName].filter(Boolean).join(" ") || e.username;
        else if (e instanceof Api.Chat || e instanceof Api.Channel) name = e.title;
        if (!name) continue;
        try {
          names.set(getPeerId(e), name);
        } catch {
          // No ID: skip the name, the chat itself stays in the list
        }
      }
    };

    if (users.length > 0) {
      try {
        remember(await client.invoke(new Api.users.GetUsers({ id: users })));
      } catch {
        // Names are best effort: chat IDs are returned either way
      }
    }
    if (channels.length > 0) {
      try {
        const res = await client.invoke(new Api.channels.GetChannels({ id: channels }));
        remember(res.chats);
      } catch {
        // Best effort, see above
      }
    }
    if (chats.length > 0) {
      try {
        const res = await client.invoke(new Api.messages.GetChats({ id: chats }));
        remember(res.chats);
      } catch {
        // Best effort, see above
      }
    }
    return names;
  }

  async setAutoDelete(chatId: string, period: number): Promise<void> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const resolved = await this.resolvePeer(chatId);
    const peer = await this.client.getInputEntity(resolved);
    await this.client.invoke(new Api.messages.SetHistoryTTL({ peer, period }));
  }

  // ─── Folder management (v1.33.0) ───────────────────────────────────────────

  async createFolder(opts: {
    title: string;
    emoticon?: string;
    contacts?: boolean;
    nonContacts?: boolean;
    groups?: boolean;
    broadcasts?: boolean;
    bots?: boolean;
    excludeMuted?: boolean;
    excludeRead?: boolean;
    excludeArchived?: boolean;
    includePeers?: string[];
    excludePeers?: string[];
    pinnedPeers?: string[];
  }): Promise<number> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const client = this.client;
    const filtersResult = await client.invoke(new Api.messages.GetDialogFilters());
    const existing = "filters" in filtersResult ? filtersResult.filters : [];
    const usedIds = existing
      .filter((f): f is Api.DialogFilter | Api.DialogFilterChatlist => "id" in f)
      .map((f) => f.id);
    let newId = 2;
    while (usedIds.includes(newId)) newId++;

    const toInput = async (ids: string[]) => {
      const peers: Api.TypeInputPeer[] = [];
      for (const id of ids) {
        const resolved = await this.resolvePeer(id);
        peers.push(await client.getInputEntity(resolved));
      }
      return peers;
    };

    const includePeers = await toInput(opts.includePeers ?? []);
    const excludePeers = await toInput(opts.excludePeers ?? []);
    const pinnedPeers = await toInput(opts.pinnedPeers ?? []);

    await client.invoke(
      new Api.messages.UpdateDialogFilter({
        id: newId,
        filter: new Api.DialogFilter({
          id: newId,
          title: new Api.TextWithEntities({ text: opts.title, entities: [] }),
          emoticon: opts.emoticon,
          contacts: opts.contacts,
          nonContacts: opts.nonContacts,
          groups: opts.groups,
          broadcasts: opts.broadcasts,
          bots: opts.bots,
          excludeMuted: opts.excludeMuted,
          excludeRead: opts.excludeRead,
          excludeArchived: opts.excludeArchived,
          pinnedPeers,
          includePeers,
          excludePeers,
        }),
      }),
    );
    return newId;
  }

  async editFolder(
    id: number,
    opts: {
      title?: string;
      emoticon?: string;
      contacts?: boolean;
      nonContacts?: boolean;
      groups?: boolean;
      broadcasts?: boolean;
      bots?: boolean;
      excludeMuted?: boolean;
      excludeRead?: boolean;
      excludeArchived?: boolean;
      includePeers?: string[];
      excludePeers?: string[];
      pinnedPeers?: string[];
      /** Chats to add to the folder, keeping the ones already there. */
      addPeers?: string[];
      /** Chats to take out of the folder (included or pinned), keeping the rest. */
      removePeers?: string[];
    },
  ): Promise<EditFolderResult> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const client = this.client;
    const incremental = (opts.addPeers?.length ?? 0) > 0 || (opts.removePeers?.length ?? 0) > 0;
    if (incremental && opts.includePeers !== undefined) {
      throw new Error("Pass either includePeers (replace the list) or addPeers/removePeers (change it), not both");
    }
    const filtersResult = await client.invoke(new Api.messages.GetDialogFilters());
    const existing = "filters" in filtersResult ? filtersResult.filters : [];
    const current = existing.find((f): f is Api.DialogFilter => f instanceof Api.DialogFilter && f.id === id);
    if (!current) {
      const shared = existing.some((f) => f instanceof Api.DialogFilterChatlist && f.id === id);
      throw new Error(
        shared
          ? `Folder with id=${id} is a shared folder; its chats are managed through its invite link`
          : `Folder with id=${id} not found`,
      );
    }

    const toInput = async (ids: string[]) => {
      const peers: Api.TypeInputPeer[] = [];
      for (const id of ids) {
        const resolved = await this.resolvePeer(id);
        peers.push(await client.getInputEntity(resolved));
      }
      return peers;
    };

    let includePeers = opts.includePeers !== undefined ? await toInput(opts.includePeers) : [...current.includePeers];
    let excludePeers = opts.excludePeers !== undefined ? await toInput(opts.excludePeers) : [...current.excludePeers];
    let pinnedPeers = opts.pinnedPeers !== undefined ? await toInput(opts.pinnedPeers) : [...current.pinnedPeers];
    const result: EditFolderResult = { added: 0, removed: 0, excluded: [], alreadyIncluded: [], notInFolder: [] };

    if (incremental) {
      // Saved Messages may be stored as InputPeerSelf or as a user peer with our own ID: one key for both
      const selfId = (await client.getMe()).id.toString();
      const keyOf = (p: Api.TypeInputPeer) => {
        const key = folderPeerKey(p);
        return key === selfId ? "me" : key;
      };
      // Bare ID as tools printed it before marked IDs (users: 123, channels: 123 for -100123, basic groups: 123 for -123)
      const rawId = (p: Api.TypeInputPeer) =>
        p instanceof Api.InputPeerUser
          ? p.userId.toString()
          : p instanceof Api.InputPeerChannel
            ? p.channelId.toString()
            : p instanceof Api.InputPeerChat
              ? p.chatId.toString()
              : undefined;
      /** Folder key a reference points at: matched against the folder first, resolved through Telegram only if needed. */
      const keyForRef = async (ref: string, folder: Api.TypeInputPeer[]): Promise<string | undefined> => {
        if (ref === "me" || ref === "@me" || ref === selfId) return "me";
        const numeric = NUMERIC_ID_RE.test(ref);
        if (numeric && folder.some((p) => keyOf(p) === ref)) return ref;
        // Resolve before matching bare IDs: a user and a channel can share the same number
        try {
          return keyOf((await toInput([ref]))[0]);
        } catch (e) {
          // Only "no such chat" means "not in the folder"; a flood wait or network error must fail the edit
          if (e instanceof AmbiguousChatError || !isUnknownPeerError(e)) throw e;
          // Unresolvable (e.g. a chat we left): fall back to the folder's own peers, only when unambiguous
          if (!numeric) return undefined;
          const byRaw = folder.filter((p) => rawId(p) === ref);
          return byRaw.length === 1 ? keyOf(byRaw[0]) : undefined;
        }
      };

      // With type filters on, a chat taken off the list would come back through its category, so it is excluded too
      const categories = ["contacts", "nonContacts", "groups", "broadcasts", "bots"] as const;
      const hasCategories = categories.some((k) => (opts[k] !== undefined ? opts[k] : current[k]) === true);
      for (const ref of opts.removePeers ?? []) {
        const listed = [...includePeers, ...pinnedPeers];
        const key = await keyForRef(ref, listed);
        const match = key === undefined ? undefined : listed.find((p) => keyOf(p) === key);
        if (match) {
          includePeers = includePeers.filter((p) => keyOf(p) !== key);
          pinnedPeers = pinnedPeers.filter((p) => keyOf(p) !== key);
          result.removed++;
        }
        if (hasCategories && key !== undefined) {
          if (!excludePeers.some((p) => keyOf(p) === key)) {
            excludePeers.push(match ?? (await toInput([ref]))[0]);
            result.excluded.push(ref);
          }
        } else if (!match) {
          result.notInFolder.push(ref);
        }
      }

      for (const ref of opts.addPeers ?? []) {
        const key = await keyForRef(ref, [...includePeers, ...pinnedPeers]);
        if (key !== undefined && [...includePeers, ...pinnedPeers].some((p) => keyOf(p) === key)) {
          result.alreadyIncluded.push(ref);
          continue;
        }
        const [peer] = await toInput([ref]);
        includePeers.push(peer);
        // An explicit add wins over an earlier explicit exclusion
        const added = keyOf(peer);
        excludePeers = excludePeers.filter((p) => keyOf(p) !== added);
        result.added++;
      }
    }

    const titleText =
      opts.title !== undefined ? opts.title : typeof current.title === "string" ? current.title : current.title.text;

    await client.invoke(
      new Api.messages.UpdateDialogFilter({
        id,
        filter: new Api.DialogFilter({
          id,
          title: new Api.TextWithEntities({ text: titleText, entities: [] }),
          emoticon: opts.emoticon !== undefined ? opts.emoticon : current.emoticon,
          contacts: opts.contacts !== undefined ? opts.contacts : current.contacts,
          nonContacts: opts.nonContacts !== undefined ? opts.nonContacts : current.nonContacts,
          groups: opts.groups !== undefined ? opts.groups : current.groups,
          broadcasts: opts.broadcasts !== undefined ? opts.broadcasts : current.broadcasts,
          bots: opts.bots !== undefined ? opts.bots : current.bots,
          excludeMuted: opts.excludeMuted !== undefined ? opts.excludeMuted : current.excludeMuted,
          excludeRead: opts.excludeRead !== undefined ? opts.excludeRead : current.excludeRead,
          excludeArchived: opts.excludeArchived !== undefined ? opts.excludeArchived : current.excludeArchived,
          pinnedPeers,
          includePeers,
          excludePeers,
        }),
      }),
    );
    return result;
  }

  async deleteFolder(id: number): Promise<void> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    await this.client.invoke(new Api.messages.UpdateDialogFilter({ id }));
  }

  async reorderFolders(ids: number[]): Promise<void> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    await this.client.invoke(new Api.messages.UpdateDialogFiltersOrder({ order: ids }));
  }

  async getSuggestedFolders(): Promise<Array<{ title: string; emoticon?: string }>> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const result = await this.client.invoke(new Api.messages.GetSuggestedDialogFilters());
    return result
      .filter(
        (s): s is Api.DialogFilterSuggested & { filter: Api.DialogFilter | Api.DialogFilterChatlist } =>
          s.filter instanceof Api.DialogFilter || s.filter instanceof Api.DialogFilterChatlist,
      )
      .map((s) => ({
        title: typeof s.filter.title === "string" ? s.filter.title : s.filter.title.text,
        emoticon: (s.filter as Api.DialogFilter).emoticon,
      }));
  }

  async toggleDialogFilterTags(enabled: boolean): Promise<void> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    await this.client.invoke(new Api.messages.ToggleDialogFilterTags({ enabled }));
  }

  // ─── Global privacy (v1.33.0) ──────────────────────────────────────────────

  async getGlobalPrivacySettings(): Promise<{
    archiveAndMuteNewNoncontactPeers: boolean;
    keepArchivedUnmuted: boolean;
    keepArchivedFolders: boolean;
    hideReadMarks: boolean;
    newNoncontactPeersRequirePremium: boolean;
  }> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const s = await this.client.invoke(new Api.account.GetGlobalPrivacySettings());
    return {
      archiveAndMuteNewNoncontactPeers: s.archiveAndMuteNewNoncontactPeers ?? false,
      keepArchivedUnmuted: s.keepArchivedUnmuted ?? false,
      keepArchivedFolders: s.keepArchivedFolders ?? false,
      hideReadMarks: s.hideReadMarks ?? false,
      newNoncontactPeersRequirePremium: s.newNoncontactPeersRequirePremium ?? false,
    };
  }

  async setGlobalPrivacySettings(opts: {
    archiveAndMuteNewNoncontactPeers?: boolean;
    keepArchivedUnmuted?: boolean;
    keepArchivedFolders?: boolean;
    hideReadMarks?: boolean;
    newNoncontactPeersRequirePremium?: boolean;
  }): Promise<void> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    if (Object.values(opts).every((v) => v === undefined)) return;
    const current = await this.client.invoke(new Api.account.GetGlobalPrivacySettings());
    // A deserialized absent optional field reads as null; pass it on as "not set".
    const keep = <T>(v: T | null | undefined): T | undefined => (v === null ? undefined : v);
    await this.client.invoke(
      new Api.account.SetGlobalPrivacySettings({
        settings: new Api.GlobalPrivacySettings({
          // Settings this tool does not expose are sent back as they are: rebuilding the object
          // from the exposed fields only dropped the layer-237 ones (gift button, paid messages
          // from non-contacts, disallowed gifts) on every change.
          displayGiftsButton: keep(current.displayGiftsButton),
          noncontactPeersPaidStars: keep(current.noncontactPeersPaidStars),
          disallowedGifts: keep(current.disallowedGifts),
          archiveAndMuteNewNoncontactPeers:
            opts.archiveAndMuteNewNoncontactPeers ?? current.archiveAndMuteNewNoncontactPeers,
          keepArchivedUnmuted: opts.keepArchivedUnmuted ?? current.keepArchivedUnmuted,
          keepArchivedFolders: opts.keepArchivedFolders ?? current.keepArchivedFolders,
          hideReadMarks: opts.hideReadMarks ?? current.hideReadMarks,
          newNoncontactPeersRequirePremium:
            opts.newNoncontactPeersRequirePremium ?? current.newNoncontactPeersRequirePremium,
        }),
      }),
    );
  }

  // ─── Account & privacy ─────────────────────────────────────────────────────

  async getActiveSessions(): Promise<
    Array<{
      hash: string;
      device: string;
      platform: string;
      appName: string;
      appVersion: string;
      ip: string;
      country: string;
      dateActive: string;
      current: boolean;
    }>
  > {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const result = await this.client.invoke(new Api.account.GetAuthorizations());
    return result.authorizations.map((a) => ({
      hash: a.hash.toString(),
      device: a.deviceModel,
      platform: a.platform,
      appName: a.appName,
      appVersion: a.appVersion,
      ip: a.ip,
      country: a.country,
      dateActive: new Date(a.dateActive * 1000).toISOString(),
      current: a.current ?? false,
    }));
  }

  async terminateSession(hash: string): Promise<void> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    await this.client.invoke(new Api.account.ResetAuthorization({ hash: bigInt(hash) }));
  }

  async terminateAllOtherSessions(): Promise<void> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    await this.client.invoke(new Api.auth.ResetAuthorizations());
  }

  private static PRIVACY_KEYS: Record<string, () => Api.TypeInputPrivacyKey> = {
    phone_number: () => new Api.InputPrivacyKeyPhoneNumber(),
    last_seen: () => new Api.InputPrivacyKeyStatusTimestamp(),
    profile_photo: () => new Api.InputPrivacyKeyProfilePhoto(),
    forwards: () => new Api.InputPrivacyKeyForwards(),
    calls: () => new Api.InputPrivacyKeyPhoneCall(),
    groups: () => new Api.InputPrivacyKeyChatInvite(),
    bio: () => new Api.InputPrivacyKeyAbout(),
  };

  async setPrivacy(
    setting: string,
    rule: "everyone" | "contacts" | "nobody",
    allowUsers?: string[],
    disallowUsers?: string[],
  ): Promise<void> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const keyFactory = TelegramService.PRIVACY_KEYS[setting];
    if (!keyFactory)
      throw new Error(
        `Unknown privacy setting: ${setting}. Valid: ${Object.keys(TelegramService.PRIVACY_KEYS).join(", ")}`,
      );

    const rules: Api.TypeInputPrivacyRule[] = [];

    // Exceptions must come before the general rule so they are not shadowed
    if (disallowUsers?.length) {
      const users: Api.InputUser[] = [];
      const invalid: string[] = [];
      for (const u of disallowUsers) {
        const inputEntity = await this.client.getInputEntity(await this.numericSafe(u));
        if (inputEntity instanceof Api.InputPeerUser) {
          users.push(new Api.InputUser({ userId: inputEntity.userId, accessHash: inputEntity.accessHash }));
        } else {
          invalid.push(u);
        }
      }
      if (invalid.length > 0) {
        throw new Error(`disallowUsers entries are not valid users: ${invalid.join(", ")}`);
      }
      if (users.length > 0) {
        rules.push(new Api.InputPrivacyValueDisallowUsers({ users }));
      }
    }
    if (allowUsers?.length) {
      const users: Api.InputUser[] = [];
      const invalid: string[] = [];
      for (const u of allowUsers) {
        const inputEntity = await this.client.getInputEntity(await this.numericSafe(u));
        if (inputEntity instanceof Api.InputPeerUser) {
          users.push(new Api.InputUser({ userId: inputEntity.userId, accessHash: inputEntity.accessHash }));
        } else {
          invalid.push(u);
        }
      }
      if (invalid.length > 0) {
        throw new Error(`allowUsers entries are not valid users: ${invalid.join(", ")}`);
      }
      if (users.length > 0) {
        rules.push(new Api.InputPrivacyValueAllowUsers({ users }));
      }
    }

    if (rule === "everyone") rules.push(new Api.InputPrivacyValueAllowAll());
    else if (rule === "contacts")
      rules.push(new Api.InputPrivacyValueAllowContacts(), new Api.InputPrivacyValueDisallowAll());
    else rules.push(new Api.InputPrivacyValueDisallowAll());

    await this.client.invoke(new Api.account.SetPrivacy({ key: keyFactory(), rules }));
  }

  async updateProfile(options: { firstName?: string; lastName?: string; bio?: string }): Promise<void> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    await this.client.invoke(
      new Api.account.UpdateProfile({
        firstName: options.firstName,
        lastName: options.lastName,
        about: options.bio,
      }),
    );
  }

  async updateUsername(username: string): Promise<void> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    await this.client.invoke(new Api.account.UpdateUsername({ username }));
  }

  // ─── Stickers ──────────────────────────────────────────────────────────────

  async getStickerSet(shortName: string): Promise<{
    title: string;
    shortName: string;
    count: number;
    emojis: boolean;
    stickers: Array<{
      id: string;
      accessHash: string;
      emoji: string;
    }>;
  }> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const result = await this.client.invoke(
      new Api.messages.GetStickerSet({
        stickerset: new Api.InputStickerSetShortName({ shortName }),
        hash: 0,
      }),
    );
    if (result instanceof Api.messages.StickerSetNotModified) {
      throw new Error("Sticker set was not modified");
    }
    const set = result.set;
    const packs = result.packs;
    // Build emoji map: document id -> emoji
    const emojiMap = new Map<string, string>();
    for (const pack of packs) {
      for (const docId of pack.documents) {
        emojiMap.set(docId.toString(), pack.emoticon);
      }
    }
    return {
      title: set.title,
      shortName: set.shortName,
      count: set.count,
      emojis: Boolean(set.emojis),
      stickers: result.documents.map((doc) => ({
        id: (doc as Api.Document).id.toString(),
        accessHash: (doc as Api.Document).accessHash.toString(),
        // A custom emoji entity must wrap exactly the document's own alt emoji,
        // otherwise Telegram drops it; a document can sit in several packs, so
        // the pack map is only the fallback.
        emoji:
          (doc as Api.Document).attributes?.find(
            (a): a is Api.DocumentAttributeCustomEmoji => a instanceof Api.DocumentAttributeCustomEmoji,
          )?.alt ||
          emojiMap.get((doc as Api.Document).id.toString()) ||
          "",
      })),
    };
  }

  async searchStickerSets(query: string): Promise<
    Array<{
      title: string;
      shortName: string;
      count: number;
    }>
  > {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const result = await this.client.invoke(
      new Api.messages.SearchStickerSets({
        q: query,
        hash: bigInt(0),
      }),
    );
    if (result instanceof Api.messages.FoundStickerSetsNotModified) {
      return [];
    }
    return result.sets.map((covered) => {
      const set = covered.set;
      return {
        title: set.title,
        shortName: set.shortName,
        count: set.count,
      };
    });
  }

  async getInstalledStickerSets(emoji = false): Promise<
    Array<{
      title: string;
      shortName: string;
      count: number;
    }>
  > {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const request = emoji
      ? new Api.messages.GetEmojiStickers({ hash: bigInt(0) })
      : new Api.messages.GetAllStickers({ hash: bigInt(0) });
    const result = await this.client.invoke(request);
    if (result instanceof Api.messages.AllStickersNotModified) {
      return [];
    }
    return result.sets.map((set) => ({
      title: set.title,
      shortName: set.shortName,
      count: set.count,
    }));
  }

  async sendSticker(
    chatId: string,
    stickerSetShortName: string,
    stickerIndex: number,
    replyTo?: number,
  ): Promise<Api.Message | Api.UpdateShortSentMessage | undefined> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    return await this.rateLimiter.execute(async () => {
      if (!Number.isInteger(stickerIndex)) {
        throw new Error(`Sticker index must be an integer, got ${stickerIndex}`);
      }
      // Fetch raw sticker set to get the actual Api.Document with valid fileReference
      const rawResult = await this.client?.invoke(
        new Api.messages.GetStickerSet({
          stickerset: new Api.InputStickerSetShortName({ shortName: stickerSetShortName }),
          hash: 0,
        }),
      );
      if (!rawResult || rawResult instanceof Api.messages.StickerSetNotModified) {
        throw new Error("Sticker set not found");
      }
      const stickerSet = rawResult as Api.messages.StickerSet;
      if (stickerIndex < 0 || stickerIndex >= stickerSet.documents.length) {
        throw new Error(`Sticker index ${stickerIndex} out of range (0-${stickerSet.documents.length - 1})`);
      }
      const sticker = stickerSet.documents[stickerIndex];
      if (!(sticker instanceof Api.Document)) {
        throw new Error("Selected sticker is not a valid document");
      }
      const resolved = await this.resolvePeer(chatId);
      return await this.client?.sendFile(resolved, {
        file: sticker,
        ...(replyTo ? { replyTo } : {}),
      });
    }, `sendSticker to ${chatId}`);
  }

  // ─── Drafts & saved dialogs ────────────────────────────────────────────────

  async saveDraft(chatId: string, text: string, replyTo?: number): Promise<void> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    await this.rateLimiter.execute(async () => {
      const resolved = await this.resolvePeer(chatId);
      const peer = await this.client?.getInputEntity(resolved);
      if (!peer) throw new Error(`Cannot resolve peer for ${chatId}`);
      const effectiveReplyTo = text === "" ? undefined : replyTo;
      await this.client?.invoke(
        new Api.messages.SaveDraft({
          peer,
          message: text,
          ...(effectiveReplyTo ? { replyTo: new Api.InputReplyToMessage({ replyToMsgId: effectiveReplyTo }) } : {}),
        }),
      );
    }, `saveDraft in ${chatId}`);
  }

  async getAllDrafts(): Promise<
    Array<{
      chatId: string;
      chatTitle: string;
      text: string;
      date: string;
    }>
  > {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    return this.rateLimiter.execute(async () => {
      const result = await this.client?.invoke(new Api.messages.GetAllDrafts());
      if (!result) return [];
      const updates = result instanceof Api.Updates || result instanceof Api.UpdatesCombined ? result.updates : [];
      const users = result instanceof Api.Updates || result instanceof Api.UpdatesCombined ? result.users : [];
      const chats = result instanceof Api.Updates || result instanceof Api.UpdatesCombined ? result.chats : [];

      const userMap = new Map<string, Api.User>();
      for (const u of users) {
        if (u instanceof Api.User) userMap.set(u.id.toString(), u);
      }
      const chatMap = new Map<string, Api.Chat | Api.Channel>();
      for (const c of chats) {
        if (c instanceof Api.Chat || c instanceof Api.Channel) chatMap.set(markedPeerId(c), c);
      }

      const resolvePeerTitle = (peer: Api.TypePeer): { id: string; title: string } => {
        if (peer instanceof Api.PeerUser) {
          const user = userMap.get(peer.userId.toString());
          if (user) {
            const parts = [user.firstName, user.lastName].filter(Boolean);
            const name = parts.join(" ") || "Unknown";
            return {
              id: peer.userId.toString(),
              title: user.username ? `${name} (@${user.username})` : name,
            };
          }
          return { id: peer.userId.toString(), title: peer.userId.toString() };
        }
        if (peer instanceof Api.PeerChat) {
          const chat = chatMap.get(markedPeerId(peer));
          return { id: markedPeerId(peer), title: chat?.title ?? markedPeerId(peer) };
        }
        if (peer instanceof Api.PeerChannel) {
          const channel = chatMap.get(markedPeerId(peer));
          return { id: markedPeerId(peer), title: channel?.title ?? markedPeerId(peer) };
        }
        return { id: "unknown", title: "unknown" };
      };

      const drafts: Array<{ chatId: string; chatTitle: string; text: string; date: string }> = [];
      for (const update of updates) {
        if (update instanceof Api.UpdateDraftMessage && update.draft instanceof Api.DraftMessage) {
          const { id, title } = resolvePeerTitle(update.peer);
          drafts.push({
            chatId: id,
            chatTitle: title,
            text: update.draft.message ?? "",
            date: new Date((update.draft.date ?? 0) * 1000).toISOString(),
          });
        }
      }
      return drafts;
    }, "getAllDrafts");
  }

  async clearAllDrafts(): Promise<void> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    await this.rateLimiter.execute(async () => {
      await this.client?.invoke(new Api.messages.ClearAllDrafts());
    }, "clearAllDrafts");
  }

  async getSavedDialogs(limit: number): Promise<Array<{ peerId: string; peerTitle: string; lastMsgId: number }>> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    return this.rateLimiter.execute(async () => {
      const result = await this.client?.invoke(
        new Api.messages.GetSavedDialogs({
          offsetDate: 0,
          offsetId: 0,
          offsetPeer: new Api.InputPeerEmpty(),
          limit,
          hash: bigInt(0),
        }),
      );
      if (!result || result instanceof Api.messages.SavedDialogsNotModified) return [];

      const userMap = new Map<string, Api.User>();
      for (const u of result.users) {
        if (u instanceof Api.User) userMap.set(u.id.toString(), u);
      }
      const chatMap = new Map<string, Api.Chat | Api.Channel>();
      for (const c of result.chats) {
        if (c instanceof Api.Chat || c instanceof Api.Channel) chatMap.set(markedPeerId(c), c);
      }

      const resolvePeerTitle = (peer: Api.TypePeer): { id: string; title: string } => {
        if (peer instanceof Api.PeerUser) {
          const user = userMap.get(peer.userId.toString());
          if (user) {
            const parts = [user.firstName, user.lastName].filter(Boolean);
            const name = parts.join(" ") || "Unknown";
            return {
              id: peer.userId.toString(),
              title: user.username ? `${name} (@${user.username})` : name,
            };
          }
          return { id: peer.userId.toString(), title: peer.userId.toString() };
        }
        if (peer instanceof Api.PeerChat) {
          const chat = chatMap.get(markedPeerId(peer));
          return { id: markedPeerId(peer), title: chat?.title ?? markedPeerId(peer) };
        }
        if (peer instanceof Api.PeerChannel) {
          const channel = chatMap.get(markedPeerId(peer));
          return { id: markedPeerId(peer), title: channel?.title ?? markedPeerId(peer) };
        }
        return { id: "unknown", title: "unknown" };
      };

      const dialogs: Array<{ peerId: string; peerTitle: string; lastMsgId: number }> = [];
      for (const d of result.dialogs) {
        if (d instanceof Api.SavedDialog) {
          const { id, title } = resolvePeerTitle(d.peer);
          dialogs.push({
            peerId: id,
            peerTitle: title,
            lastMsgId: d.topMessage,
          });
        }
      }
      return dialogs;
    }, "getSavedDialogs");
  }

  async getWebPreview(url: string): Promise<{
    type: string;
    url?: string;
    title?: string;
    description?: string;
    siteName?: string;
  } | null> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    return this.rateLimiter.execute(async () => {
      const result = await this.client?.invoke(new Api.messages.GetWebPagePreview({ message: url }));
      if (!result) return null;
      const media = result.media;
      if (!(media instanceof Api.MessageMediaWebPage)) return null;
      const page = media.webpage;
      if (page instanceof Api.WebPageEmpty) {
        return { type: "empty", url: page.url };
      }
      if (page instanceof Api.WebPagePending) {
        return { type: "pending", url: page.url };
      }
      if (page instanceof Api.WebPage) {
        return {
          type: page.type ?? "article",
          url: page.url,
          title: page.title,
          description: page.description,
          siteName: page.siteName,
        };
      }
      return null;
    }, "getWebPreview");
  }

  async getRecentStickers(): Promise<Array<{ id: string; accessHash: string; emoji: string }>> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const result = await this.client.invoke(new Api.messages.GetRecentStickers({ hash: bigInt(0) }));
    if (result instanceof Api.messages.RecentStickersNotModified) {
      return [];
    }
    const emojiMap = new Map<string, string>();
    for (const pack of result.packs) {
      for (const docId of pack.documents) {
        emojiMap.set(docId.toString(), pack.emoticon);
      }
    }
    return result.stickers.map((doc) => ({
      id: (doc as Api.Document).id.toString(),
      accessHash: (doc as Api.Document).accessHash.toString(),
      emoji: emojiMap.get((doc as Api.Document).id.toString()) || "",
    }));
  }

  // ─── Stories ───────────────────────────────────────────────────────────────

  async getAllStories(options?: { next?: boolean; hidden?: boolean; state?: string }): Promise<AllStoriesSummary> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    return this.rateLimiter.execute(async () => {
      const response = await this.client?.invoke(
        new Api.stories.GetAllStories({
          next: options?.next,
          hidden: options?.hidden,
          state: options?.state,
        }),
      );
      if (!response) throw new Error("stories.GetAllStories returned nothing");
      return summarizeAllStories(response);
    }, "getAllStories");
  }

  async getPeerStories(chatId: string): Promise<PeerStoriesSummary | null> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const peer = await this.resolvePeer(chatId, "part");
    return this.rateLimiter.execute(async () => {
      const response = await this.client?.invoke(new Api.stories.GetPeerStories({ peer }));
      if (!response) throw new Error("stories.GetPeerStories returned nothing");
      return summarizePeerStories(response.stories);
    }, `getPeerStories ${chatId}`);
  }

  async getStoriesById(chatId: string, ids: number[]): Promise<StoriesByIdSummary> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const peer = await this.resolvePeer(chatId, "part");
    return this.rateLimiter.execute(async () => {
      const response = await this.client?.invoke(new Api.stories.GetStoriesByID({ peer, id: ids }));
      if (!response) throw new Error("stories.GetStoriesByID returned nothing");
      return summarizeStoriesById(response);
    }, `getStoriesById ${chatId}`);
  }

  async getStoryViewsList(
    chatId: string,
    options: {
      id: number;
      q?: string;
      justContacts?: boolean;
      reactionsFirst?: boolean;
      forwardsFirst?: boolean;
      offset?: string;
      limit?: number;
    },
  ): Promise<StoryViewsListSummary> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const peer = await this.resolvePeer(chatId, "part");
    return this.rateLimiter.execute(async () => {
      const response = await this.client?.invoke(
        new Api.stories.GetStoryViewsList({
          peer,
          id: options.id,
          q: options.q,
          justContacts: options.justContacts,
          reactionsFirst: options.reactionsFirst,
          forwardsFirst: options.forwardsFirst,
          offset: options.offset ?? "",
          limit: options.limit ?? 50,
        }),
      );
      if (!response) throw new Error("stories.GetStoryViewsList returned nothing");
      return summarizeStoryViewsList(response);
    }, `getStoryViewsList ${chatId}/${options.id}`);
  }

  // ─── Boosts ────────────────────────────────────────────────────────────────

  async getMyBoosts(): Promise<MyBoostsSummary> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    return this.rateLimiter.execute(async () => {
      const response = await this.client?.invoke(new Api.premium.GetMyBoosts());
      if (!response) throw new Error("premium.GetMyBoosts returned nothing");
      return summarizeMyBoosts(response);
    }, "getMyBoosts");
  }

  async getBoostsStatus(chatId: string): Promise<BoostsStatusSummary> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const peer = await this.resolvePeer(chatId, "part");
    return this.rateLimiter.execute(async () => {
      const response = await this.client?.invoke(new Api.premium.GetBoostsStatus({ peer }));
      if (!response) throw new Error("premium.GetBoostsStatus returned nothing");
      return summarizeBoostsStatus(response);
    }, `getBoostsStatus ${chatId}`);
  }

  async getBoostsList(
    chatId: string,
    options: { gifts?: boolean; offset?: string; limit?: number } = {},
  ): Promise<BoostsListSummary> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const peer = await this.resolvePeer(chatId, "part");
    return this.rateLimiter.execute(async () => {
      const response = await this.client?.invoke(
        new Api.premium.GetBoostsList({
          peer,
          gifts: options.gifts,
          offset: options.offset ?? "",
          limit: options.limit ?? 50,
        }),
      );
      if (!response) throw new Error("premium.GetBoostsList returned nothing");
      return summarizeBoostsList(response);
    }, `getBoostsList ${chatId}`);
  }

  async getBusinessChatLinks(): Promise<BusinessChatLinksSummary> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    return this.rateLimiter.execute(async () => {
      const response = await this.client?.invoke(new Api.account.GetBusinessChatLinks());
      if (!response) throw new Error("account.GetBusinessChatLinks returned nothing");
      return summarizeBusinessChatLinks(response);
    }, "getBusinessChatLinks");
  }

  // ─── Profile write (v1.32.0) ───────────────────────────────────────────────

  async setEmojiStatus(opts: { documentId?: string; collectibleId?: string; untilUnix?: number }): Promise<void> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const client = this.client;
    return this.rateLimiter.execute(async () => {
      let emojiStatus: Api.TypeEmojiStatus;
      if (opts.collectibleId) {
        emojiStatus = new Api.InputEmojiStatusCollectible({
          collectibleId: bigInt(opts.collectibleId),
          until: opts.untilUnix,
        });
      } else if (opts.documentId) {
        emojiStatus = new Api.EmojiStatus({
          documentId: bigInt(opts.documentId),
          until: opts.untilUnix,
        });
      } else {
        emojiStatus = new Api.EmojiStatusEmpty();
      }
      await client.invoke(new Api.account.UpdateEmojiStatus({ emojiStatus }));
    }, "setEmojiStatus");
  }

  async listEmojiStatuses(
    kind: "default" | "recent" | "channel_default" | "collectible",
    limit: number,
  ): Promise<EmojiStatusSummary[]> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const client = this.client;
    return this.rateLimiter.execute(async () => {
      const hash = bigInt(0);
      let resp: Api.account.TypeEmojiStatuses;
      if (kind === "recent") {
        resp = await client.invoke(new Api.account.GetRecentEmojiStatuses({ hash }));
      } else if (kind === "channel_default") {
        resp = await client.invoke(new Api.account.GetChannelDefaultEmojiStatuses({ hash }));
      } else if (kind === "collectible") {
        resp = await client.invoke(new Api.account.GetCollectibleEmojiStatuses({ hash }));
      } else {
        resp = await client.invoke(new Api.account.GetDefaultEmojiStatuses({ hash }));
      }
      if (resp.className === "account.EmojiStatusesNotModified") return [];
      const statuses = (resp as Api.account.EmojiStatuses).statuses ?? [];
      return statuses.slice(0, limit).map(summarizeEmojiStatus);
    }, `listEmojiStatuses ${kind}`);
  }

  async clearRecentEmojiStatuses(): Promise<void> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const client = this.client;
    return this.rateLimiter.execute(async () => {
      await client.invoke(new Api.account.ClearRecentEmojiStatuses());
    }, "clearRecentEmojiStatuses");
  }

  async setProfileColor(opts: { forProfile: boolean; color?: number; backgroundEmojiId?: string }): Promise<void> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const client = this.client;
    return this.rateLimiter.execute(async () => {
      await client.invoke(
        new Api.account.UpdateColor({
          forProfile: opts.forProfile || undefined,
          color:
            opts.color !== undefined || opts.backgroundEmojiId
              ? new Api.PeerColor({
                  color: opts.color,
                  backgroundEmojiId: opts.backgroundEmojiId ? bigInt(opts.backgroundEmojiId) : undefined,
                })
              : undefined,
        }),
      );
    }, "setProfileColor");
  }

  async setBirthday(opts: { day?: number; month?: number; year?: number; clear?: boolean }): Promise<void> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const client = this.client;
    return this.rateLimiter.execute(async () => {
      const birthday =
        opts.clear || !opts.day || !opts.month
          ? undefined
          : new Api.Birthday({ day: opts.day, month: opts.month, year: opts.year });
      await client.invoke(new Api.account.UpdateBirthday({ birthday }));
    }, "setBirthday");
  }

  async setPersonalChannel(opts: { channelId?: string; clear?: boolean }): Promise<string | null> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const client = this.client;
    return this.rateLimiter.execute(
      async () => {
        if (opts.clear) {
          await client.invoke(new Api.account.UpdatePersonalChannel({ channel: new Api.InputChannelEmpty() }));
          return null;
        }
        const entity = await client.getInputEntity(await this.numericSafe(opts.channelId ?? ""));
        if (!(entity instanceof Api.InputPeerChannel)) {
          throw new Error(`Not a channel: ${opts.channelId}`);
        }
        const channel = new Api.InputChannel({
          channelId: entity.channelId,
          accessHash: entity.accessHash,
        });
        await client.invoke(new Api.account.UpdatePersonalChannel({ channel }));
        const info = await client.getEntity(entity);
        return "title" in info ? (info as { title: string }).title : (opts.channelId ?? "");
      },
      `setPersonalChannel ${opts.channelId ?? "clear"}`,
    );
  }

  async setProfilePhoto(opts: {
    filePath: FileInput;
    isVideo: boolean;
    videoStartTs?: number;
    fallback: boolean;
  }): Promise<{ id: string }> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const client = this.client;
    const source = opts.filePath;
    // Telegram checks the upload's extension (PHOTO_EXT_INVALID), so give it one that matches.
    const uploadName = (name: string, mimeType?: string) =>
      opts.isVideo ? ensureExtension(name, "mp4") : photoFileName(name, mimeType);
    return this.rateLimiter.execute(async () => {
      const inputFile = isUploadedFile(source)
        ? renamedInputFile(source, uploadName(source.fileName, source.mimeType))
        : await client.uploadFile({
            file: new CustomFile(
              uploadName(source.split("/").pop() || "upload"),
              (await import("node:fs")).statSync(source).size,
              source,
            ),
            workers: 4,
          });
      const request = opts.isVideo
        ? new Api.photos.UploadProfilePhoto({
            fallback: opts.fallback || undefined,
            video: inputFile,
            videoStartTs: opts.videoStartTs,
          })
        : new Api.photos.UploadProfilePhoto({
            fallback: opts.fallback || undefined,
            file: inputFile,
          });
      const result = await client.invoke(request);
      const photo = result.photo as Api.Photo;
      return { id: photo.id.toString() };
    }, "setProfilePhoto");
  }

  async deleteProfilePhotos(photoIds: string[]): Promise<{ deleted: string[]; missing: string[] }> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const client = this.client;
    return this.rateLimiter.execute(async () => {
      const me = await client.getMe();
      const all = await client.invoke(
        new Api.photos.GetUserPhotos({
          userId: me.id,
          offset: 0,
          maxId: bigInt(0),
          limit: 100,
        }),
      );
      const byId = new Map<string, Api.Photo>();
      for (const p of all.photos) {
        if (p instanceof Api.Photo) byId.set(p.id.toString(), p);
      }
      const inputs: Api.InputPhoto[] = [];
      const missing: string[] = [];
      for (const pid of photoIds) {
        const photo = byId.get(pid);
        if (!photo) {
          missing.push(pid);
          continue;
        }
        inputs.push(
          new Api.InputPhoto({
            id: photo.id,
            accessHash: photo.accessHash,
            fileReference: photo.fileReference,
          }),
        );
      }
      if (inputs.length === 0) {
        throw new Error(`No matching photos found. Missing IDs: ${missing.join(", ")}`);
      }
      const deletedIds = await client.invoke(new Api.photos.DeletePhotos({ id: inputs }));
      return { deleted: deletedIds.map((x) => x.toString()), missing };
    }, "deleteProfilePhotos");
  }

  // ─── Business write (v1.32.0) ──────────────────────────────────────────────

  private async buildBusinessRecipients(opts: {
    audience: "all_new" | "contacts_only" | "non_contacts" | "existing_only";
    includeUsers?: string[];
    excludeUsers?: string[];
  }): Promise<Api.InputBusinessRecipients> {
    const flags: Partial<{
      existingChats: boolean;
      contacts: boolean;
      nonContacts: boolean;
      excludeSelected: boolean;
      users: Api.InputUser[];
    }> = {};
    switch (opts.audience) {
      case "all_new":
        flags.contacts = true;
        flags.nonContacts = true;
        break;
      case "contacts_only":
        flags.contacts = true;
        break;
      case "non_contacts":
        flags.nonContacts = true;
        break;
      case "existing_only":
        flags.existingChats = true;
        break;
    }
    if (opts.includeUsers?.length) {
      flags.users = await this.resolveInputUsers(opts.includeUsers);
    } else if (opts.excludeUsers?.length) {
      flags.users = await this.resolveInputUsers(opts.excludeUsers);
      flags.excludeSelected = true;
    }
    return new Api.InputBusinessRecipients({ ...flags });
  }

  private async resolveInputUsers(ids: string[]): Promise<Api.InputUser[]> {
    if (!this.client) throw new Error(NOT_CONNECTED_ERROR);
    const client = this.client;
    const result: Api.InputUser[] = [];
    for (const id of ids) {
      const entity = await client.getInputEntity(await this.numericSafe(id));
      if (entity instanceof Api.InputPeerUser) {
        result.push(new Api.InputUser({ userId: entity.userId, accessHash: entity.accessHash }));
      } else {
        throw new Error(`Not a user: ${id}`);
      }
    }
    return result;
  }

  private async parseEntities(
    text: string,
    parseMode?: "md" | "html",
  ): Promise<{ text: string; entities?: Api.TypeMessageEntity[] }> {
    if (!this.client || !parseMode) return { text };
    const [parsedText, entities] = await _parseMessageText(this.client, text, toParseMode(parseMode) ?? false);
    return { text: parsedText, entities: entities?.length ? entities : undefined };
  }

  async setBusinessWorkHours(opts: {
    timezone?: string;
    openNow?: boolean;
    schedule?: Array<{ day: string; openFrom: string; openTo: string }>;
    clear?: boolean;
  }): Promise<void> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const client = this.client;
    return this.rateLimiter.execute(async () => {
      if (opts.clear) {
        await client.invoke(new Api.account.UpdateBusinessWorkHours({}));
        return;
      }
      const dayOffsets: Record<string, number> = {
        mon: 0,
        tue: 1,
        wed: 2,
        thu: 3,
        fri: 4,
        sat: 5,
        sun: 6,
      };
      const weeklyOpen = (opts.schedule ?? []).map((s) => {
        const [fh, fm] = s.openFrom.split(":").map(Number);
        const [th, tm] = s.openTo.split(":").map(Number);
        const base = (dayOffsets[s.day] ?? 0) * 1440;
        return new Api.BusinessWeeklyOpen({
          startMinute: base + fh * 60 + fm,
          endMinute: base + th * 60 + tm,
        });
      });
      await client.invoke(
        new Api.account.UpdateBusinessWorkHours({
          businessWorkHours: new Api.BusinessWorkHours({
            openNow: opts.openNow,
            timezoneId: opts.timezone ?? "",
            weeklyOpen,
          }),
        }),
      );
    }, "setBusinessWorkHours");
  }

  async setBusinessLocation(opts: {
    address?: string;
    latitude?: number;
    longitude?: number;
    clear?: boolean;
  }): Promise<void> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const client = this.client;
    return this.rateLimiter.execute(async () => {
      if (opts.clear) {
        await client.invoke(new Api.account.UpdateBusinessLocation({}));
        return;
      }
      const geoPoint =
        opts.latitude !== undefined && opts.longitude !== undefined
          ? new Api.InputGeoPoint({ lat: opts.latitude, long: opts.longitude })
          : undefined;
      await client.invoke(new Api.account.UpdateBusinessLocation({ geoPoint, address: opts.address }));
    }, "setBusinessLocation");
  }

  async setBusinessGreeting(opts: {
    shortcutId?: number;
    audience: "all_new" | "contacts_only" | "non_contacts" | "existing_only";
    includeUsers?: string[];
    excludeUsers?: string[];
    noActivityDays: number;
    clear?: boolean;
  }): Promise<void> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const client = this.client;
    return this.rateLimiter.execute(async () => {
      if (opts.clear) {
        await client.invoke(new Api.account.UpdateBusinessGreetingMessage({}));
        return;
      }
      const recipients = await this.buildBusinessRecipients({
        audience: opts.audience,
        includeUsers: opts.includeUsers,
        excludeUsers: opts.excludeUsers,
      });
      await client.invoke(
        new Api.account.UpdateBusinessGreetingMessage({
          message: new Api.InputBusinessGreetingMessage({
            shortcutId: opts.shortcutId ?? 0,
            recipients,
            noActivityDays: opts.noActivityDays,
          }),
        }),
      );
    }, "setBusinessGreeting");
  }

  async setBusinessAway(opts: {
    shortcutId?: number;
    schedule: "always" | "outside_hours" | "custom";
    customFrom?: number;
    customTo?: number;
    offlineOnly: boolean;
    audience: "all_new" | "contacts_only" | "non_contacts" | "existing_only";
    includeUsers?: string[];
    excludeUsers?: string[];
    clear?: boolean;
  }): Promise<void> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const client = this.client;
    return this.rateLimiter.execute(async () => {
      if (opts.clear) {
        await client.invoke(new Api.account.UpdateBusinessAwayMessage({}));
        return;
      }
      const scheduleObj =
        opts.schedule === "always"
          ? new Api.BusinessAwayMessageScheduleAlways()
          : opts.schedule === "outside_hours"
            ? new Api.BusinessAwayMessageScheduleOutsideWorkHours()
            : new Api.BusinessAwayMessageScheduleCustom({
                startDate: opts.customFrom ?? 0,
                endDate: opts.customTo ?? 0,
              });
      const recipients = await this.buildBusinessRecipients({
        audience: opts.audience,
        includeUsers: opts.includeUsers,
        excludeUsers: opts.excludeUsers,
      });
      await client.invoke(
        new Api.account.UpdateBusinessAwayMessage({
          message: new Api.InputBusinessAwayMessage({
            offlineOnly: opts.offlineOnly || undefined,
            shortcutId: opts.shortcutId ?? 0,
            schedule: scheduleObj,
            recipients,
          }),
        }),
      );
    }, "setBusinessAway");
  }

  async setBusinessIntro(opts: {
    title?: string;
    description?: string;
    stickerId?: string;
    stickerAccessHash?: string;
    stickerFileReference?: string;
    clear?: boolean;
  }): Promise<void> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const client = this.client;
    return this.rateLimiter.execute(async () => {
      if (opts.clear) {
        await client.invoke(new Api.account.UpdateBusinessIntro({}));
        return;
      }
      const sticker =
        opts.stickerId && opts.stickerAccessHash && opts.stickerFileReference
          ? new Api.InputDocument({
              id: bigInt(opts.stickerId),
              accessHash: bigInt(opts.stickerAccessHash),
              fileReference: Buffer.from(opts.stickerFileReference, "hex"),
            })
          : undefined;
      await client.invoke(
        new Api.account.UpdateBusinessIntro({
          intro: new Api.InputBusinessIntro({
            title: opts.title ?? "",
            description: opts.description ?? "",
            sticker,
          }),
        }),
      );
    }, "setBusinessIntro");
  }

  async createBusinessChatLink(opts: {
    message: string;
    title?: string;
    parseMode?: "md" | "html";
  }): Promise<BusinessChatLinksSummary["links"][0] & { slug: string }> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const client = this.client;
    return this.rateLimiter.execute(async () => {
      const { text, entities } = await this.parseEntities(opts.message, opts.parseMode);
      const result = await client.invoke(
        new Api.account.CreateBusinessChatLink({
          link: new Api.InputBusinessChatLink({
            message: text,
            entities,
            title: opts.title,
          }),
        }),
      );
      const summary = summarizeBusinessChatLink(result as Api.TypeBusinessChatLink);
      const slug = (result as Api.BusinessChatLink).link.split("/").pop() ?? "";
      return { ...summary, slug };
    }, "createBusinessChatLink");
  }

  async editBusinessChatLink(opts: {
    slug: string;
    message: string;
    title?: string;
    parseMode?: "md" | "html";
  }): Promise<BusinessChatLinksSummary["links"][0]> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const client = this.client;
    return this.rateLimiter.execute(async () => {
      const { text, entities } = await this.parseEntities(opts.message, opts.parseMode);
      const result = await client.invoke(
        new Api.account.EditBusinessChatLink({
          slug: opts.slug,
          link: new Api.InputBusinessChatLink({
            message: text,
            entities,
            title: opts.title,
          }),
        }),
      );
      return summarizeBusinessChatLink(result as Api.TypeBusinessChatLink);
    }, `editBusinessChatLink ${opts.slug}`);
  }

  async deleteBusinessChatLink(slug: string): Promise<void> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const client = this.client;
    return this.rateLimiter.execute(async () => {
      await client.invoke(new Api.account.DeleteBusinessChatLink({ slug }));
    }, `deleteBusinessChatLink ${slug}`);
  }

  async resolveBusinessChatLink(slug: string): Promise<ResolvedBusinessChatLinkSummary> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const client = this.client;
    return this.rateLimiter.execute(async () => {
      const result = await client.invoke(new Api.account.ResolveBusinessChatLink({ slug }));
      const r = result as Api.account.ResolvedBusinessChatLinks;
      return {
        peer: summarizePeer(r.peer),
        message: r.message,
        entityCount: r.entities?.length ?? 0,
      };
    }, `resolveBusinessChatLink ${slug}`);
  }

  // ─── Group calls ───────────────────────────────────────────────────────────

  async getGroupCall(chatId: string, options: { limit?: number } = {}): Promise<GroupCallSummary> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    return this.rateLimiter.execute(async () => {
      const call = await this.resolveInputGroupCall(chatId);
      const response = await this.client?.invoke(new Api.phone.GetGroupCall({ call, limit: options.limit ?? 0 }));
      if (!response) throw new Error("phone.GetGroupCall returned nothing");
      return summarizeGroupCall(response);
    }, `getGroupCall ${chatId}`);
  }

  async getGroupCallParticipants(
    chatId: string,
    options: { ids?: string[]; sources?: number[]; offset?: string; limit?: number } = {},
  ): Promise<GroupCallParticipantsSummary> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    return this.rateLimiter.execute(async () => {
      const call = await this.resolveInputGroupCall(chatId);
      const ids: Api.TypeEntityLike[] = [];
      for (const id of options.ids ?? []) {
        ids.push(await this.resolvePeer(id, "part"));
      }
      const response = await this.client?.invoke(
        new Api.phone.GetGroupParticipants({
          call,
          ids,
          sources: options.sources ?? [],
          offset: options.offset ?? "",
          limit: options.limit ?? 100,
        }),
      );
      if (!response) throw new Error("phone.GetGroupParticipants returned nothing");
      return summarizeGroupCallParticipants(response);
    }, `getGroupCallParticipants ${chatId}`);
  }

  // ─── Stars ─────────────────────────────────────────────────────────────────

  async getStarsStatus(chatId: string): Promise<StarsStatusSummary> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const peer = await this.resolvePeer(chatId, "part");
    return this.rateLimiter.execute(async () => {
      const response = await this.client?.invoke(new Api.payments.GetStarsStatus({ peer }));
      if (!response) throw new Error("payments.GetStarsStatus returned nothing");
      return summarizeStarsStatus(response);
    }, `getStarsStatus ${chatId}`);
  }

  async getStarsTransactions(
    chatId: string,
    options: {
      inbound?: boolean;
      outbound?: boolean;
      ascending?: boolean;
      subscriptionId?: string;
      offset?: string;
      limit?: number;
    } = {},
  ): Promise<StarsStatusSummary> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const peer = await this.resolvePeer(chatId, "part");
    return this.rateLimiter.execute(async () => {
      const response = await this.client?.invoke(
        new Api.payments.GetStarsTransactions({
          peer,
          inbound: options.inbound,
          outbound: options.outbound,
          ascending: options.ascending,
          subscriptionId: options.subscriptionId,
          offset: options.offset ?? "",
          limit: options.limit ?? 50,
        }),
      );
      if (!response) throw new Error("payments.GetStarsTransactions returned nothing");
      return summarizeStarsStatus(response);
    }, `getStarsTransactions ${chatId}`);
  }

  // ─── Star Gifts (v1.34.0) ──────────────────────────────────────────────────

  async getAvailableStarGifts(): Promise<
    Array<{
      id: string;
      stars: string;
      convertStars: string;
      limited: boolean;
      availabilityRemains?: number;
      availabilityTotal?: number;
      upgradeStars?: string;
    }>
  > {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const result = await this.client.invoke(new Api.payments.GetStarGifts({ hash: 0 }));
    if (result.className === "payments.StarGiftsNotModified") return [];
    const gifts = result.className === "payments.StarGifts" ? result.gifts : [];
    return gifts
      .filter((g): g is Api.StarGift => g instanceof Api.StarGift)
      .map((g) => ({
        id: g.id.toString(),
        stars: g.stars.toString(),
        convertStars: g.convertStars.toString(),
        limited: g.limited ?? false,
        availabilityRemains: g.availabilityRemains,
        availabilityTotal: g.availabilityTotal,
        upgradeStars: g.upgradeStars?.toString(),
      }));
  }

  async getSavedStarGifts(
    chatId: string,
    opts: {
      limit?: number;
      offset?: string;
      excludeUnsaved?: boolean;
      excludeSaved?: boolean;
      excludeUnlimited?: boolean;
      excludeLimited?: boolean;
      excludeUnique?: boolean;
      sortByValue?: boolean;
    } = {},
  ): Promise<{
    count: number;
    nextOffset?: string;
    gifts: Array<{
      giftId: string;
      giftKind: "regular" | "unique";
      giftTitle?: string;
      stars?: string;
      convertStars?: string;
      msgId?: number;
      savedId?: string;
      fromPeerId?: string;
      date: number;
      unsaved: boolean;
      canUpgrade: boolean;
      upgradeStars?: string;
    }>;
  }> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const client = this.client;
    const peer = await this.resolvePeer(chatId, "part");
    const resolved = await client.getInputEntity(peer);
    const result = await client.invoke(
      new Api.payments.GetSavedStarGifts({
        peer: resolved,
        offset: opts.offset ?? "",
        limit: opts.limit ?? 20,
        excludeUnsaved: opts.excludeUnsaved,
        excludeSaved: opts.excludeSaved,
        excludeUnlimited: opts.excludeUnlimited,
        excludeUpgradable: opts.excludeLimited,
        excludeUnupgradable: opts.excludeLimited,
        excludeUnique: opts.excludeUnique,
        sortByValue: opts.sortByValue,
      }),
    );
    const r = result as Api.payments.SavedStarGifts;
    return {
      count: r.count,
      nextOffset: r.nextOffset,
      gifts: r.gifts.map((sg) => {
        const gift = sg.gift;
        if (gift instanceof Api.StarGift) {
          return {
            giftId: gift.id.toString(),
            giftKind: "regular" as const,
            stars: gift.stars.toString(),
            convertStars: gift.convertStars.toString(),
            msgId: sg.msgId ?? undefined,
            savedId: sg.savedId?.toString(),
            fromPeerId: sg.fromId ? summarizePeer(sg.fromId).id : undefined,
            date: sg.date,
            unsaved: sg.unsaved ?? false,
            canUpgrade: sg.canUpgrade ?? false,
            upgradeStars: sg.upgradeStars?.toString(),
          };
        }
        const u = gift as Api.StarGiftUnique;
        return {
          giftId: u.id.toString(),
          giftKind: "unique" as const,
          giftTitle: u.title,
          msgId: sg.msgId ?? undefined,
          savedId: sg.savedId?.toString(),
          fromPeerId: sg.fromId ? summarizePeer(sg.fromId).id : undefined,
          date: sg.date,
          unsaved: sg.unsaved ?? false,
          canUpgrade: false,
        };
      }),
    };
  }

  async saveStarGift(opts: { msgId?: number; chatId?: string; savedId?: string; unsave?: boolean }): Promise<void> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const client = this.client;
    let stargift: Api.TypeInputSavedStarGift;
    if (opts.msgId !== undefined) {
      stargift = new Api.InputSavedStarGiftUser({ msgId: opts.msgId });
    } else if (opts.chatId && opts.savedId) {
      const peer = await this.resolvePeer(opts.chatId);
      const inputPeer = await client.getInputEntity(peer);
      stargift = new Api.InputSavedStarGiftChat({ peer: inputPeer, savedId: bigInt(opts.savedId) });
    } else {
      throw new Error("Provide msgId (user gift) or both chatId and savedId (chat gift)");
    }
    await client.invoke(new Api.payments.SaveStarGift({ stargift, unsave: opts.unsave }));
  }

  async convertStarGift(opts: { msgId?: number; chatId?: string; savedId?: string }): Promise<void> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const client = this.client;
    let stargift: Api.TypeInputSavedStarGift;
    if (opts.msgId !== undefined) {
      stargift = new Api.InputSavedStarGiftUser({ msgId: opts.msgId });
    } else if (opts.chatId && opts.savedId) {
      const peer = await this.resolvePeer(opts.chatId);
      const inputPeer = await client.getInputEntity(peer);
      stargift = new Api.InputSavedStarGiftChat({ peer: inputPeer, savedId: bigInt(opts.savedId) });
    } else {
      throw new Error("Provide msgId (user gift) or both chatId and savedId (chat gift)");
    }
    await client.invoke(new Api.payments.ConvertStarGift({ stargift }));
  }

  async getStarsTopupOptions(): Promise<Array<{ stars: string; currency: string; amount: string; extended: boolean }>> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const result = await this.client.invoke(new Api.payments.GetStarsTopupOptions());
    return result.map((o) => ({
      stars: o.stars.toString(),
      currency: o.currency,
      amount: o.amount.toString(),
      extended: o.extended ?? false,
    }));
  }

  async getStarsSubscriptions(
    chatId: string,
    opts: { offset?: string; missingBalance?: boolean } = {},
  ): Promise<{
    subscriptions: Array<{
      id: string;
      peerId: string;
      untilDate: number;
      periodSeconds: number;
      priceStars: string;
      canceled: boolean;
      title?: string;
    }>;
    nextOffset?: string;
  }> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const peer = await this.resolvePeer(chatId, "part");
    const result = await this.client.invoke(
      new Api.payments.GetStarsSubscriptions({ peer, offset: opts.offset ?? "", missingBalance: opts.missingBalance }),
    );
    const r = result as Api.payments.StarsStatus;
    const subs = r.subscriptions ?? [];
    return {
      subscriptions: subs.map((s) => ({
        id: s.id,
        peerId: summarizePeer(s.peer).id,
        untilDate: s.untilDate,
        periodSeconds: s.pricing.period,
        priceStars: s.pricing.amount.toString(),
        canceled: s.canceled ?? false,
        title: s.title,
      })),
      nextOffset: r.subscriptionsNextOffset,
    };
  }

  async changeStarsSubscription(chatId: string, subscriptionId: string, canceled: boolean): Promise<void> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const peer = await this.resolvePeer(chatId);
    await this.client.invoke(new Api.payments.ChangeStarsSubscription({ peer, subscriptionId, canceled }));
  }

  // ─── Quick replies ─────────────────────────────────────────────────────────

  async getQuickReplies(hash?: string): Promise<QuickRepliesSummary> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    return this.rateLimiter.execute(async () => {
      const response = await this.client?.invoke(
        new Api.messages.GetQuickReplies({ hash: hash ? bigInt(hash) : bigInt(0) }),
      );
      if (!response) throw new Error("messages.GetQuickReplies returned nothing");
      return summarizeQuickReplies(response);
    }, "getQuickReplies");
  }

  async getQuickReplyMessages(
    shortcutId: number,
    options: { ids?: number[]; hash?: string } = {},
  ): Promise<QuickReplyMessagesSummary> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    return this.rateLimiter.execute(async () => {
      const response = await this.client?.invoke(
        new Api.messages.GetQuickReplyMessages({
          shortcutId,
          id: options.ids,
          hash: options.hash ? bigInt(options.hash) : bigInt(0),
        }),
      );
      if (!response) throw new Error("messages.GetQuickReplyMessages returned nothing");
      return summarizeQuickReplyMessages(response);
    }, `getQuickReplyMessages ${shortcutId}`);
  }

  // ─── Stories Write ─────────────────────────────────────────────────────────

  async sendStory(
    chatId: string,
    filePath: FileInput,
    opts: {
      type?: "photo" | "video";
      caption?: string;
      parseMode?: "md" | "html";
      privacy: StoryPrivacy;
      allowUserIds?: string[];
      disallowUserIds?: string[];
      period?: number;
      pinned?: boolean;
      noforwards?: boolean;
    },
  ): Promise<{ id: number | undefined; period: number }> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const client = this.client;
    const peer = await this.resolvePeer(chatId);
    return this.rateLimiter.execute(async () => {
      const inputPeer = await client.getInputEntity(peer);
      let uploaded: Api.TypeInputFile;
      let mediaType: "photo" | "video";
      if (isUploadedFile(filePath)) {
        const sniffed = filePath.mimeType;
        mediaType =
          opts.type ??
          (sniffed?.startsWith("image/")
            ? "photo"
            : sniffed?.startsWith("video/")
              ? "video"
              : detectMediaType(filePath.fileName));
        // A photo upload needs an image extension or Telegram answers PHOTO_EXT_INVALID.
        const name =
          mediaType === "photo" ? photoFileName(filePath.fileName, sniffed) : nameWithSniffedExtension(filePath);
        uploaded = renamedInputFile(filePath, name);
      } else {
        const fileData = await readFile(filePath);
        uploaded = await client.uploadFile({
          file: new CustomFile(filePath, fileData.length, filePath, fileData),
          workers: 4,
        });
        mediaType = opts.type ?? detectMediaType(filePath);
      }
      const media: Api.TypeInputMedia =
        mediaType === "photo"
          ? new Api.InputMediaUploadedPhoto({ file: uploaded })
          : new Api.InputMediaUploadedDocument({
              file: uploaded,
              mimeType: "video/mp4",
              attributes: [new Api.DocumentAttributeVideo({ duration: 0, w: 0, h: 0, supportsStreaming: true })],
            });
      const privacyRules = buildStoryPrivacyRules(opts.privacy, opts.allowUserIds, opts.disallowUserIds);
      let caption = opts.caption;
      let entities: Api.TypeMessageEntity[] | undefined;
      if (opts.caption && opts.parseMode) {
        [caption, entities] = await _parseMessageText(client, opts.caption, toParseMode(opts.parseMode) ?? false);
      }
      const result = await client.invoke(
        new Api.stories.SendStory({
          peer: inputPeer,
          media,
          privacyRules,
          caption,
          ...(entities?.length ? { entities } : {}),
          randomId: generateRandomBigInt(),
          period: opts.period ?? 86400,
          pinned: opts.pinned,
          noforwards: opts.noforwards,
        }),
      );
      const id = extractStoryIdFromUpdates(result) || undefined;
      return { id, period: opts.period ?? 86400 };
    }, `sendStory ${chatId}`);
  }

  async editStory(
    chatId: string,
    storyId: number,
    opts: {
      filePath?: string;
      type?: "photo" | "video";
      caption?: string;
      parseMode?: "md" | "html";
      privacy?: StoryPrivacy;
      allowUserIds?: string[];
      disallowUserIds?: string[];
    },
  ): Promise<{ changed: string[] }> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const client = this.client;
    const peer = await this.resolvePeer(chatId);
    return this.rateLimiter.execute(async () => {
      const inputPeer = await client.getInputEntity(peer);
      const changed: string[] = [];
      let media: Api.TypeInputMedia | undefined;
      if (opts.filePath) {
        changed.push("media");
        const fileData = await readFile(opts.filePath);
        const uploaded = await client.uploadFile({
          file: new CustomFile(opts.filePath, fileData.length, opts.filePath, fileData),
          workers: 4,
        });
        const mediaType = opts.type ?? detectMediaType(opts.filePath);
        media =
          mediaType === "photo"
            ? new Api.InputMediaUploadedPhoto({ file: uploaded })
            : new Api.InputMediaUploadedDocument({
                file: uploaded,
                mimeType: "video/mp4",
                attributes: [new Api.DocumentAttributeVideo({ duration: 0, w: 0, h: 0, supportsStreaming: true })],
              });
      }
      let caption = opts.caption;
      let entities: Api.TypeMessageEntity[] | undefined;
      if (opts.caption !== undefined) {
        changed.push("caption");
        if (opts.caption && opts.parseMode) {
          [caption, entities] = await _parseMessageText(client, opts.caption, toParseMode(opts.parseMode) ?? false);
        }
      }
      let privacyRules: Api.TypeInputPrivacyRule[] | undefined;
      if (opts.privacy) {
        changed.push("privacy");
        privacyRules = buildStoryPrivacyRules(opts.privacy, opts.allowUserIds, opts.disallowUserIds);
      }
      await client.invoke(
        new Api.stories.EditStory({
          peer: inputPeer,
          id: storyId,
          ...(media ? { media } : {}),
          ...(caption !== undefined ? { caption } : {}),
          ...(entities?.length ? { entities } : {}),
          ...(privacyRules ? { privacyRules } : {}),
        }),
      );
      return { changed };
    }, `editStory ${chatId}/${storyId}`);
  }

  async deleteStories(chatId: string, ids: number[]): Promise<{ deleted: number[] }> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const peer = await this.resolvePeer(chatId);
    return this.rateLimiter.execute(async () => {
      const deleted = await this.client?.invoke(new Api.stories.DeleteStories({ peer, id: ids }));
      return { deleted: (deleted as number[]) ?? [] };
    }, `deleteStories ${chatId}`);
  }

  async sendStoryReaction(chatId: string, storyId: number, emoji: string, addToRecent?: boolean): Promise<void> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const peer = await this.resolvePeer(chatId);
    return this.rateLimiter.execute(async () => {
      const reaction: Api.TypeReaction =
        emoji === "" ? new Api.ReactionEmpty() : new Api.ReactionEmoji({ emoticon: emoji });
      await this.client?.invoke(new Api.stories.SendReaction({ peer, storyId, reaction, addToRecent }));
    }, `sendStoryReaction ${chatId}/${storyId}`);
  }

  async exportStoryLink(chatId: string, storyId: number): Promise<{ link: string }> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const peer = await this.resolvePeer(chatId, "part");
    return this.rateLimiter.execute(async () => {
      const result = await this.client?.invoke(new Api.stories.ExportStoryLink({ peer, id: storyId }));
      if (!result) throw new Error("stories.ExportStoryLink returned nothing");
      return { link: (result as Api.ExportedStoryLink).link };
    }, `exportStoryLink ${chatId}/${storyId}`);
  }

  async readStories(chatId: string, maxId: number): Promise<{ ids: number[] }> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const peer = await this.resolvePeer(chatId);
    return this.rateLimiter.execute(async () => {
      const ids = await this.client?.invoke(new Api.stories.ReadStories({ peer, maxId }));
      return { ids: (ids as number[]) ?? [] };
    }, `readStories ${chatId}/${maxId}`);
  }

  async toggleStoryPinned(chatId: string, ids: number[], pinned: boolean): Promise<{ affected: number[] }> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const peer = await this.resolvePeer(chatId);
    return this.rateLimiter.execute(async () => {
      const affected = await this.client?.invoke(new Api.stories.TogglePinned({ peer, id: ids, pinned }));
      return { affected: (affected as number[]) ?? [] };
    }, `toggleStoryPinned ${chatId}`);
  }

  async toggleStoryPinnedToTop(chatId: string, ids: number[]): Promise<{ ok: boolean }> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const peer = await this.resolvePeer(chatId);
    return this.rateLimiter.execute(async () => {
      await this.client?.invoke(new Api.stories.TogglePinnedToTop({ peer, id: ids }));
      return { ok: true };
    }, `toggleStoryPinnedToTop ${chatId}`);
  }

  async activateStealthMode(past?: boolean, future?: boolean): Promise<void> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    return this.rateLimiter.execute(async () => {
      await this.client?.invoke(new Api.stories.ActivateStealthMode({ past: past ?? false, future: future ?? false }));
    }, "activateStealthMode");
  }

  async getStoriesArchive(chatId: string, offsetId: number, limit: number): Promise<StoriesByIdSummary> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const peer = await this.resolvePeer(chatId, "part");
    return this.rateLimiter.execute(async () => {
      const result = await this.client?.invoke(new Api.stories.GetStoriesArchive({ peer, offsetId, limit }));
      if (!result) throw new Error("stories.GetStoriesArchive returned nothing");
      return summarizeStoriesById(result);
    }, `getStoriesArchive ${chatId}`);
  }

  async reportStory(chatId: string, ids: number[], option: string, message: string): Promise<ReportResultSummary> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const peer = await this.resolvePeer(chatId);
    return this.rateLimiter.execute(async () => {
      const optionBytes = Buffer.from(option, "base64");
      const result = await this.client?.invoke(new Api.stories.Report({ peer, id: ids, option: optionBytes, message }));
      if (!result) throw new Error("stories.Report returned nothing");
      return summarizeReportResult(result);
    }, `reportStory ${chatId}`);
  }

  // ─── Discussion & Read Receipts ────────────────────────────────────────────

  /** Discussion thread of a channel post; null when the post has none or does not exist. */
  async getDiscussionMessage(chatId: string, messageId: number): Promise<DiscussionMessageSummary | null> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const peer = await this.resolvePeer(chatId, "part");
    return this.rateLimiter.execute(async () => {
      let result: Api.messages.TypeDiscussionMessage | undefined;
      try {
        result = await this.client?.invoke(new Api.messages.GetDiscussionMessage({ peer, msgId: messageId }));
      } catch (e) {
        if (rpcCode(e) === "MSG_ID_INVALID") return null;
        throw e;
      }
      if (!result) throw new Error("messages.GetDiscussionMessage returned nothing");
      return summarizeDiscussionMessage(result as Api.messages.DiscussionMessage);
    }, `getDiscussionMessage ${chatId}/${messageId}`);
  }

  async getGroupsForDiscussion(): Promise<GroupsForDiscussionSummary> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    return this.rateLimiter.execute(async () => {
      const result = await this.client?.invoke(new Api.channels.GetGroupsForDiscussion());
      if (!result) throw new Error("channels.GetGroupsForDiscussion returned nothing");
      return summarizeGroupsForDiscussion(result as Api.messages.TypeChats);
    }, "getGroupsForDiscussion");
  }

  async getMessageReadParticipants(chatId: string, messageId: number): Promise<ReadParticipantsSummary> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const peer = await this.resolvePeer(chatId, "part");
    return this.rateLimiter.execute(async () => {
      const result = await this.client?.invoke(new Api.messages.GetMessageReadParticipants({ peer, msgId: messageId }));
      if (!result) throw new Error("messages.GetMessageReadParticipants returned nothing");
      return summarizeReadParticipants(result as Api.TypeReadParticipantDate[], messageId);
    }, `getMessageReadParticipants ${chatId}/${messageId}`);
  }

  async getOutboxReadDate(chatId: string, messageId: number): Promise<{ readAt: string | null }> {
    if (!this.client || !this.connected) throw new Error(NOT_CONNECTED_ERROR);
    const peer = await this.resolvePeer(chatId, "part");
    return this.rateLimiter.execute(async () => {
      try {
        const result = await this.client?.invoke(new Api.messages.GetOutboxReadDate({ peer, msgId: messageId }));
        if (!result) return { readAt: null };
        const date = (result as Api.OutboxReadDate).date;
        return { readAt: new Date(date * 1000).toISOString() };
      } catch (e) {
        if (/NOT_READ_YET/i.test(rpcErrorReason(e)) || /NOT_READ_YET/i.test((e as Error).message ?? "")) {
          return { readAt: null };
        }
        throw e;
      }
    }, `getOutboxReadDate ${chatId}/${messageId}`);
  }

  private async resolveInputGroupCall(chatId: string): Promise<Api.TypeInputGroupCall> {
    const entity = await this.resolveChat(chatId, "part");
    let call: Api.TypeInputGroupCall | undefined;
    if (entity instanceof Api.Channel) {
      const full = await this.client?.invoke(new Api.channels.GetFullChannel({ channel: entity }));
      if (full?.fullChat instanceof Api.ChannelFull) {
        call = full.fullChat.call;
      }
    } else if (entity instanceof Api.Chat) {
      const full = await this.client?.invoke(new Api.messages.GetFullChat({ chatId: entity.id }));
      if (full?.fullChat instanceof Api.ChatFull) {
        call = full.fullChat.call;
      }
    } else {
      throw new Error("Group calls are only available for groups/supergroups/channels");
    }
    if (!call) {
      throw new Error(`No active group call in chat ${chatId}`);
    }
    return call;
  }
}
