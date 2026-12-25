import { Api } from "teleproto/tl/index.js";
import { getInputPeer, getPeerId } from "teleproto/Utils.js";
import { extractFloodWaitSeconds } from "./rate-limiter.js";
import { CHANGING_HANDS, isNamed, type Named, type SeenUsernames, usernamesIn } from "./seen-usernames.js";

/**
 * How an @username was found:
 *   • telegram: asked Telegram, which allows a limited number of these requests a day;
 *   • remembered: found earlier, no request made;
 *   • chats: Telegram refuses lookups for now, found in the account's own chat list;
 *   • paused: Telegram refuses lookups for now, and the name is not in the chat list.
 */
export type UsernameLookupOutcome = "telegram" | "remembered" | "chats" | "paused";

/** Long enough for an assistant that reads the same chats several times a day. */
const REMEMBER_MS = 24 * 60 * 60_000;
const REMEMBER_MAX = 2000;

/** The remembered access is no longer valid, or the chat is closed: look the name up again. */
export const STALE_PEER_RE = /CHANNEL_(?:INVALID|PRIVATE)|PEER_ID_INVALID|USER_ID_INVALID/;

type Invoke = (request: unknown, dc?: unknown, options?: object) => Promise<unknown>;

const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** The username does not exist (any more). */
const NO_SUCH_USERNAME_RE = /USERNAME_(?:NOT_OCCUPIED|INVALID)/;

/** Shorter waits are slept through by teleproto; a longer one would outlast the callers' timeouts. */
const FLOOD_SLEEP_SECONDS = 10;

/** The chat that a failed request shows to be gone or closed. */
function stalePeer(request: unknown, e: unknown): string | undefined {
  const error = STALE_PEER_RE.exec(errorText(e))?.[0];
  const { peer, channel, id } = (request ?? {}) as { peer?: unknown; channel?: unknown; id?: unknown };
  // GetUsers and GetChannels take a list; with several chats in it the error does not say which.
  const target = peer ?? channel ?? (Array.isArray(id) && id.length === 1 ? id[0] : undefined);
  if (!error || !target) return undefined;
  let marked: string;
  try {
    marked = getPeerId(target as Parameters<typeof getPeerId>[0]);
  } catch {
    return undefined; // Not a chat (e.g. the account itself).
  }
  const isUser = !marked.startsWith("-");
  // The error may be about another argument: a user to be made an admin of this channel.
  if (error === "USER_ID_INVALID" ? !isUser : error.startsWith("CHANNEL_") && isUser) return undefined;
  // Also Telegram's answer to a private chat that simply has no reply threads.
  if (error === "PEER_ID_INVALID" && isUser && request instanceof Api.messages.GetReplies) return undefined;
  return marked;
}

function pausedText(seconds: number): string {
  const minutes = Math.ceil(seconds / 60);
  const wait = minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
  return (
    `Telegram has paused @username lookups for this account for another ${wait}; retrying earlier does not help. ` +
    "Meanwhile use the numeric chat ID: telegram-list-chats and telegram-search-chats show it."
  );
}

/**
 * Lookups of @usernames for one account. Telegram limits them per account and day, and the client
 * forgets every name on a reconnect, so the names live here, in memory only. Access hashes belong
 * to the account: `reset()` when another one takes over.
 */
export class UsernameLookups {
  private known = new Map<string, { peer: Api.TypeInputPeer; id: string; at: number }>();
  private pausedUntil = 0;
  private cleanup: ReturnType<typeof setTimeout> | undefined;
  onLookup: ((outcome: UsernameLookupOutcome) => void) | undefined;

  reset(): void {
    this.known.clear();
    clearTimeout(this.cleanup);
    this.cleanup = undefined;
    this.pausedUntil = 0;
  }

  /** Telegram refuses lookups for now. */
  get paused(): boolean {
    return Date.now() < this.pausedUntil;
  }

  /**
   * The chat a username was found to be within the last day. For reading only: a username can move
   * to somebody else, so anything that sends or changes must ask Telegram.
   */
  recall(name: string): Api.TypeInputPeer | undefined {
    const found = this.known.get(name);
    if (!found || Date.now() - found.at >= REMEMBER_MS) return undefined;
    this.report("remembered");
    return found.peer;
  }

  /**
   * The account's own chat with this main username; an extra one has to be asked for. For reading
   * only, like `recall`: the list may be minutes old.
   */
  findOwn(name: string, chats: unknown[]): Named | undefined {
    const own = chats.find((x): x is Named => isNamed(x) && x.username?.toLowerCase() === name);
    if (own) this.report("chats");
    return own;
  }

  /**
   * Goes in front of every request of a client. `isCurrent`: whether the client is still the one in
   * use, so that a late answer to a replaced one is not kept for another account. `seen`: what the
   * client itself knows, corrected when a username or a chat turns out to be gone.
   */
  wrap(invoke: Invoke, isCurrent: () => boolean, seen: SeenUsernames): Invoke {
    return async (request, dc, options) => {
      if (request instanceof Api.contacts.ResolveUsername) {
        const ask = () => invoke(request, dc, { floodSleepThreshold: FLOOD_SLEEP_SECONDS, ...options });
        try {
          const answer = await this.lookUp(request.username, ask, isCurrent, seen);
          // Cancelled after Telegram answered: teleproto no longer watches for that.
          (options as { abortSignal?: AbortSignal } | undefined)?.abortSignal?.throwIfAborted();
          return answer;
        } catch (e) {
          if (NO_SUCH_USERNAME_RE.test(errorText(e))) seen.forget(request.username);
          throw e;
        }
      }
      try {
        return await invoke(request, dc, options);
      } catch (e) {
        const target = stalePeer(request, e);
        if (target) {
          seen.forgetChat(target);
          if (isCurrent()) this.forgetChat(target);
        }
        throw e;
      }
    };
  }

  private async lookUp(
    username: string,
    ask: () => Promise<unknown>,
    isCurrent: () => boolean,
    seen: SeenUsernames,
  ): Promise<unknown> {
    const name = username.toLowerCase();
    if (!isCurrent() || !this.paused) {
      try {
        const answer = await seen.ask(name, async () => {
          const found = await ask();
          // Whoever was remembered is out at once; the new owner is kept when the answer is checked.
          if (isCurrent() && found instanceof Api.contacts.ResolvedPeer) this.forgetOther(name, getPeerId(found.peer));
          return found;
        });
        if (isCurrent()) this.remember(name, answer);
        this.report("telegram");
        return answer;
      } catch (e) {
        const seconds = extractFloodWaitSeconds(e, errorText(e));
        if (seconds === null || !isCurrent()) {
          const gone = NO_SUCH_USERNAME_RE.test(errorText(e)) || errorText(e) === CHANGING_HANDS;
          if (isCurrent() && gone) this.known.delete(name);
          this.report("telegram");
          throw e;
        }
        // Lookups sent together are refused together: keep the longest wait.
        this.pausedUntil = Math.max(this.pausedUntil, Date.now() + seconds * 1000);
      }
    }
    this.report("paused");
    throw new Error(pausedText((this.pausedUntil - Date.now()) / 1000));
  }

  private remember(name: string, answer: unknown): void {
    if (!(answer instanceof Api.contacts.ResolvedPeer)) return;
    const id = getPeerId(answer.peer);
    const entity = [...answer.users, ...answer.chats].find((x) => isNamed(x) && getPeerId(x) === id);
    // Whatever was remembered is outdated, even if the new answer cannot be kept.
    this.known.delete(name);
    // A partial entity has no access hash that works later.
    if (!isNamed(entity) || entity.min || !entity.accessHash) return;
    // Inserted anew, so the map stays ordered by age and the first name is the oldest.
    this.known.set(name, { peer: getInputPeer(entity), id, at: Date.now() });
    if (this.known.size > REMEMBER_MAX) this.known.delete(this.known.keys().next().value as string);
    this.scheduleCleanup();
  }

  /** Names are deleted when their day is over, not only ignored, also while the account is idle. */
  private scheduleCleanup(): void {
    const oldest = this.known.values().next().value;
    if (this.cleanup || !oldest) return;
    this.cleanup = setTimeout(
      () => {
        this.cleanup = undefined;
        for (const [name, { at }] of this.known) if (Date.now() - at >= REMEMBER_MS) this.known.delete(name);
        this.scheduleCleanup();
      },
      Math.max(0, oldest.at + REMEMBER_MS - Date.now()),
    );
    // Must not keep the process alive.
    this.cleanup.unref();
  }

  /** Telegram sends chats with their current usernames: drop the names that moved. */
  forgetMoved(answer: unknown): void {
    if (this.known.size === 0) return;
    const namesById = new Map<string, string[]>();
    for (const { id, names, partial, inside } of usernamesIn(answer)) {
      if (inside) continue;
      if (!partial) namesById.set(id, names);
      for (const name of names) if ((this.known.get(name)?.id ?? id) !== id) this.known.delete(name);
    }
    if (namesById.size === 0) return;
    for (const [name, { id }] of this.known) {
      if (namesById.get(id)?.includes(name) === false) this.known.delete(name);
    }
  }

  private forgetOther(name: string, id: string): void {
    if (this.known.get(name)?.id !== id) this.known.delete(name);
  }

  private forgetChat(id: string): void {
    for (const [name, found] of this.known) if (found.id === id) this.known.delete(name);
  }

  private report(outcome: UsernameLookupOutcome): void {
    try {
      this.onLookup?.(outcome);
    } catch {
      // Counting must not break the lookup.
    }
  }
}
