import bigInt from "big-integer";
import { Api } from "teleproto/tl/index.js";
import { getDisplayName, getInputPeer } from "teleproto/Utils.js";
import { extractFloodWaitSeconds } from "./rate-limiter.js";
import { markedPeerId } from "./telegram-helpers.js";

export type ChatTypeFilter = "private" | "group" | "channel" | "contact_requests";

export interface PeriodOptions {
  /** Unix time of the first second of the period; the start of time when left out. */
  minDate?: number;
  /** Unix time right after the period; now when left out. */
  maxDate?: number;
  filterType?: ChatTypeFilter;
  limit: number;
  /** `next` of the previous answer: goes on from the chats whose newest message is that old. */
  offsetDate?: number;
  /** Aborted when the caller is about to give up: the chats found so far are returned at once. */
  signal?: AbortSignal;
}

export interface PeriodChat {
  id: string;
  name: string;
  type: "private" | "group" | "channel";
  unreadCount: number;
  isBot?: boolean;
  isContact?: boolean;
  /** The newest message of the period. */
  last: { date: string; kind: "incoming" | "outgoing" | "post" | "service" };
}

export interface PeriodChats {
  chats: PeriodChat[];
  /** Chats looked at, those without messages in the period included. */
  checked: number;
  /** Chats Telegram did not tell enough about: whether they belong to the answer is unknown. */
  unreadable: Array<{ id: string; name: string }>;
  /** The reading broke off, and there is no place to go on from. */
  cutOff?: true;
  /** Set when some chats were not looked at: where to go on from, and why the reading stopped. */
  next?: { offsetDate: number; reason: "limit" | "requests" | "flood"; waitSeconds?: number };
}

/** Sends one request; after `signal` it must not be sent, nor sent again. */
export type PeriodInvoke = <T>(request: Api.Request<unknown, T>, signal: AbortSignal) => Promise<T>;
type Ask = <T>(request: Api.Request<unknown, T>) => Promise<T>;

/** Telegram returns at most this many dialogs per request. */
const PAGE = 100;
/** Pages of dialogs one call reads. */
export const PERIOD_PAGES_MAX = 10;
/**
 * Chats one call asks for history: those written to after the period, one request each. Chats of
 * one second are never split between calls, so a call may go a few chats over this and `limit`.
 */
export const PERIOD_HISTORY_MAX = 50;
/** One call reads no longer than this: a call from another window is given up on after 28 seconds. */
export const PERIOD_TIME_MAX_MS = 20_000;
const INT32_MAX = 0x7fffffff;

interface Entry {
  dialog: Api.Dialog;
  entity?: Api.TypeUser | Api.TypeChat;
  message: Api.Message | Api.MessageService;
}

/** Channels number their messages separately, everyone else shares one numbering. */
const messageKey = (peer: Api.TypePeer | undefined, id: number) =>
  `${peer instanceof Api.PeerChannel ? peer.channelId : ""}:${id}`;

const byDateDesc = (a: Entry, b: Entry) => b.message.date - a.message.date;

/**
 * The account's chats by their newest message, newest first. Telegram puts pinned chats on top of
 * the first page whatever their date, so they are held back until their turn. A number instead of
 * a chat means the page limit is used up: chats whose newest message is that old were not listed.
 * "cut off" means that a page gave no way to ask for the next one.
 */
async function* chatsByDate(ask: Ask, startDate?: number): AsyncGenerator<Entry | number | "cut off"> {
  const seen = new Set<string>();
  const pinned: Entry[] = [];
  let excludePinned = false;
  let lastId: string | undefined;
  let offset = {
    offsetDate: startDate === undefined ? 0 : Math.min(startDate + 1, INT32_MAX),
    offsetId: 0,
    offsetPeer: new Api.InputPeerEmpty() as Api.TypeInputPeer,
  };
  for (let page = 1; ; page++) {
    const result = await ask(new Api.messages.GetDialogs({ ...offset, excludePinned, limit: PAGE, hash: bigInt.zero }));
    if (result instanceof Api.messages.DialogsNotModified) break;
    const entities = new Map<string, Api.TypeUser | Api.TypeChat>();
    for (const entity of [...result.users, ...result.chats]) {
      if (entity instanceof Api.UserEmpty || entity instanceof Api.ChatEmpty) continue;
      entities.set(markedPeerId(entity), entity);
    }
    const messages = new Map(result.messages.map((m) => [messageKey(m.peerId, m.id), m]));
    const entries: Entry[] = [];
    let last: Entry | undefined;
    let isEmpty = true;
    for (const dialog of result.dialogs) {
      if (!(dialog instanceof Api.Dialog)) continue;
      if (!dialog.pinned) isEmpty = false;
      const entity = entities.get(markedPeerId(dialog.peer));
      const message = messages.get(messageKey(dialog.peer, dialog.topMessage));
      // A chat with its history cleared has no newest message.
      if (!message || message instanceof Api.MessageEmpty) continue;
      const entry = { dialog, entity, message };
      if (!dialog.pinned) last = entry;
      const id = markedPeerId(dialog.peer);
      if (seen.has(id)) continue;
      seen.add(id);
      if (startDate !== undefined && message.date > startDate) continue;
      (dialog.pinned ? pinned : entries).push(entry);
    }
    // A short page may have older chats behind it: only a full list or an empty page is the end.
    const isEnd = result instanceof Api.messages.Dialogs || (isEmpty && excludePinned);
    const nextId = last && markedPeerId(last.dialog.peer);
    const isStuck = !isEnd && !isEmpty && (!last || nextId === lastId);
    // The rest of the last second may be on the next page: that second is left to the next call.
    const cut = !isEnd && !isStuck && page === PERIOD_PAGES_MAX ? last?.message.date : undefined;
    pinned.sort(byDateDesc);
    for (const entry of entries.sort(byDateDesc)) {
      while (pinned.length && pinned[0].message.date >= entry.message.date) {
        if (pinned[0].message.date === cut) break;
        yield pinned.shift() as Entry;
      }
      if (entry.message.date === cut) break;
      yield entry;
    }
    if (isEnd) break;
    if (isStuck) {
      yield "cut off";
      break;
    }
    if (page === PERIOD_PAGES_MAX) {
      yield cut ?? offset.offsetDate;
      return;
    }
    if (last) {
      const { date, id } = last.message;
      const offsetPeer = inputPeerOf(last.entity);
      // Without the chat to go on from, by date alone: that second is read again, repeats are dropped.
      offset = offsetPeer
        ? { offsetDate: date, offsetId: id, offsetPeer }
        : { offsetDate: date + 1, offsetId: 0, offsetPeer: new Api.InputPeerEmpty() };
      lastId = nextId;
    }
    excludePinned = true;
  }
  yield* pinned;
}

/** Undefined when Telegram gave too little of the chat to address it (no access hash). */
function inputPeerOf(entity: Entry["entity"]): Api.TypeInputPeer | undefined {
  try {
    return entity && getInputPeer(entity);
  } catch {
    return undefined;
  }
}

function nameOf(entity: Entry["entity"]): string {
  if (!entity) return "Unknown";
  // getDisplayName knows nothing of chats closed to the account, which keep their title.
  return (getDisplayName(entity) || ("title" in entity && entity.title) || "Unknown") as string;
}

function describe({ dialog, entity }: Entry): Omit<PeriodChat, "last"> {
  const isGroup =
    dialog.peer instanceof Api.PeerChat ||
    ((entity instanceof Api.Channel || entity instanceof Api.ChannelForbidden) && Boolean(entity.megagroup));
  const isUser = entity instanceof Api.User;
  return {
    id: markedPeerId(dialog.peer),
    name: nameOf(entity),
    type: isGroup ? "group" : dialog.peer instanceof Api.PeerChannel ? "channel" : "private",
    unreadCount: dialog.unreadCount,
    // Oneself (Saved Messages) is no stranger, whether or not in the contacts.
    ...(isUser ? { isBot: Boolean(entity.bot), isContact: Boolean(entity.contact || entity.self) } : {}),
  };
}

function matches(chat: Omit<PeriodChat, "last">, filter?: ChatTypeFilter): boolean {
  if (filter === "contact_requests") return chat.type === "private" && chat.isContact === false;
  return !filter || chat.type === filter;
}

function kindOf(
  message: Entry["message"],
  type: PeriodChat["type"],
  entity: Entry["entity"],
): PeriodChat["last"]["kind"] {
  if (message instanceof Api.MessageService) return "service";
  // Telegram does not mark notes to oneself (Saved Messages) as outgoing.
  if (message.out || (entity instanceof Api.User && entity.self)) return "outgoing";
  return type === "channel" ? "post" : "incoming";
}

/**
 * Telegram's refusal for this one chat (left, private, unsupported). By name: the session and the
 * connection fail with the same numbers, and that must not look like a chat without an answer.
 */
const isChatRefusal = (e: unknown) =>
  /^(CHANNEL|CHAT|PEER_ID|USER_ID|INPUT_USER|MSG_ID)_/.test((e as { errorMessage?: string })?.errorMessage ?? "");

/** The newest message sent before `before`; undefined when the chat had none by then. */
async function lastMessageBefore(
  ask: Ask,
  peer: Api.TypeInputPeer,
  before: number,
): Promise<Entry["message"] | "unreadable" | undefined> {
  const request = new Api.messages.GetHistory({
    peer,
    offsetId: 0,
    offsetDate: before,
    addOffset: 0,
    limit: 1,
    maxId: 0,
    minId: 0,
    hash: bigInt.zero,
  });
  let result: Api.messages.TypeMessages;
  try {
    result = await ask(request);
  } catch (e) {
    if (isChatRefusal(e)) return "unreadable";
    throw e;
  }
  const message = "messages" in result ? result.messages[0] : undefined;
  // A deleted message has no date, and says nothing of the ones before it.
  return message instanceof Api.MessageEmpty ? "unreadable" : message;
}

class OutOfTime extends Error {}

/** `work`, or OutOfTime as soon as `stop` comes, even if `work` is in a pause before a retry. */
function untilStopped<T>(work: Promise<T>, stop: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const onStop = () => reject(new OutOfTime("The call ran out of time before it checked any chat. Try again later."));
    stop.addEventListener("abort", onStop, { once: true });
    if (stop.aborted) onStop();
    work.then(resolve, reject).finally(() => stop.removeEventListener("abort", onStop));
  });
}

const floodSeconds = (e: unknown) =>
  extractFloodWaitSeconds(e, (e as { errorMessage?: string })?.errorMessage ?? String((e as Error)?.message ?? e));

/**
 * Chats with a message in the period. The chat list only knows the newest message of a chat, so a
 * chat written to after the period is asked for its last message before the end of it. The work of
 * one call is bounded; `next` says where the following call goes on.
 */
export async function findPeriodChats(invoke: PeriodInvoke, options: PeriodOptions): Promise<PeriodChats> {
  // Messages carry whole seconds, and Telegram takes nothing else.
  const from = Math.ceil(options.minDate ?? 0);
  const before = Math.min(Math.ceil(options.maxDate ?? INT32_MAX), INT32_MAX);
  const start = options.offsetDate === undefined ? undefined : Math.floor(options.offsetDate);
  // At least one chat a call, or the next one would start from the same place.
  const limit = Math.max(1, options.limit);
  const found: PeriodChats = { chats: [], checked: 0, unreadable: [] };
  const late = new AbortController();
  const stop = options.signal ? AbortSignal.any([options.signal, late.signal]) : late.signal;
  const ask: Ask = (request) => untilStopped(invoke(request, stop), stop);
  let asked = 0;
  let askedDate: number | undefined;
  let first: number | undefined;
  let reached: number | undefined;
  const timer = setTimeout(() => late.abort(), PERIOD_TIME_MAX_MS);
  try {
    for await (const entry of chatsByDate(ask, start)) {
      if (entry === "cut off") {
        found.cutOff = true;
        continue;
      }
      if (typeof entry === "number") {
        // Everything down to there was read; the period may have ended earlier.
        if (entry >= from) found.next = { offsetDate: entry, reason: "requests" };
        break;
      }
      const { date } = entry.message;
      if (date < from) break;
      const chat = describe(entry);
      const wanted = matches(chat, options.filterType);
      const afterPeriod = date >= before;
      // Never between two chats of the same second: the next call could not tell them apart.
      if (date !== reached) {
        if (found.chats.length >= limit) {
          found.next = { offsetDate: date, reason: "limit" };
          break;
        }
      }
      if (wanted && afterPeriod && asked >= PERIOD_HISTORY_MAX && date !== askedDate) {
        found.next = { offsetDate: date, reason: "requests" };
        break;
      }
      reached = date;
      first ??= date;
      // Without the chat itself neither its type nor its address is known.
      if (!entry.entity) {
        found.checked++;
        found.unreadable.push({ id: chat.id, name: chat.name });
        continue;
      }
      if (!wanted) continue;
      let message: Entry["message"] | "unreadable" | undefined = entry.message;
      if (afterPeriod) {
        const peer = inputPeerOf(entry.entity);
        if (peer) {
          asked++;
          askedDate = date;
        }
        message = peer ? await lastMessageBefore(ask, peer, before) : "unreadable";
      }
      found.checked++;
      if (message === "unreadable") {
        found.unreadable.push({ id: chat.id, name: chat.name });
        continue;
      }
      if (!message || message.date < from) continue;
      const last = {
        date: new Date(message.date * 1000).toISOString(),
        kind: kindOf(message, chat.type, entry.entity),
      };
      found.chats.push({ ...chat, last });
    }
  } catch (e) {
    // Nothing read yet: the caller gets the error itself. Otherwise the last second is read again:
    // it may hold more chats, so one already listed can come twice.
    if (reached === undefined) throw e;
    const waitSeconds = floodSeconds(e);
    if (waitSeconds !== null) found.next = { offsetDate: reached, reason: "flood", waitSeconds };
    // Chats of another type are not counted as checked, but passing them is progress too.
    else if (!(e instanceof OutOfTime) || (found.checked === 0 && reached === first)) throw e;
    // Still in the second the call began with: the next one would end here too.
    else if (reached === start) found.cutOff = true;
    else found.next = { offsetDate: reached, reason: "requests" };
  } finally {
    clearTimeout(timer);
  }
  return found;
}
