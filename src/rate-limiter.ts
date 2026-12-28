import { ChatLookupError } from "./chat-lookup-error.js";

/**
 * Rate limiter and retry logic for Telegram API calls.
 * Handles FLOOD_WAIT errors and implements exponential backoff.
 *
 * Emits structured events on stderr so downstream log collectors (e.g. cloud
 * SigNoz) can aggregate by `event` and `context`. Format:
 *   [rate-limiter] event {"event":"flood_wait","context":"X","seconds":N,...}
 */

/** Start of the error thrown on FloodWait when `throwOnFloodWait` is set; callers match on it */
export const FLOOD_WAIT_ERROR_PREFIX = "Rate limit: Telegram requires";

export interface RateLimiterOptions {
  /** Maximum number of requests per second (default: 20) */
  maxRequestsPerSecond?: number;
  /** Maximum number of retry attempts (default: 3) */
  maxRetries?: number;
  /** Initial retry delay in milliseconds (default: 1000) */
  initialRetryDelay?: number;
  /** Maximum retry delay in milliseconds (default: 60000) */
  maxRetryDelay?: number;
}

export class RateLimiter {
  private minInterval: number;
  private maxRetries: number;
  private initialRetryDelay: number;
  private maxRetryDelay: number;
  // Serializes concurrent calls so each waits for the previous slot to clear
  private slotQueue: Promise<void> = Promise.resolve();

  constructor(options: RateLimiterOptions = {}) {
    const maxRequestsPerSecond = options.maxRequestsPerSecond ?? 20;
    this.minInterval = 1000 / maxRequestsPerSecond;
    this.maxRetries = options.maxRetries ?? 3;
    this.initialRetryDelay = options.initialRetryDelay ?? 1000;
    this.maxRetryDelay = options.maxRetryDelay ?? 60000;
  }

  /**
   * Execute a function with rate limiting and automatic retry.
   * @param throwOnFloodWait If true, throw immediately on FLOOD_WAIT instead of sleeping (use for
   *   endpoints with very long rate-limit windows like stats APIs).
   */
  async execute<T>(fn: () => Promise<T>, context = "API call", options?: { throwOnFloodWait?: boolean }): Promise<T> {
    return this.executeWithRetry(fn, context, 0, options);
  }

  private async executeWithRetry<T>(
    fn: () => Promise<T>,
    context: string,
    attempt: number,
    options?: { throwOnFloodWait?: boolean },
  ): Promise<T> {
    await this.waitForSlot();

    try {
      return await fn();
    } catch (error) {
      if (error instanceof ChatLookupError) throw error;
      const errorMessage =
        (error as { errorMessage?: string }).errorMessage || (error as Error).message || String(error);

      // FLOOD_WAIT — wait the exact time Telegram requires (or throw immediately if requested)
      const waitSeconds = extractFloodWaitSeconds(error, errorMessage);
      if (waitSeconds !== null) {
        if (options?.throwOnFloodWait) {
          throw new Error(
            `${FLOOD_WAIT_ERROR_PREFIX} a ${waitSeconds}s wait for ${context}. Try again in ${Math.ceil(waitSeconds / 60)} minute(s).`,
          );
        }
        if (attempt >= this.maxRetries) {
          throw new Error(
            `Rate limit exceeded after ${this.maxRetries} retries. Telegram requires ${waitSeconds}s wait. Try again later.`,
          );
        }
        logEvent({
          event: "flood_wait",
          context,
          seconds: waitSeconds,
          attempt: attempt + 1,
          maxRetries: this.maxRetries,
        });
        await sleep(waitSeconds * 1000);
        return this.executeWithRetry(fn, context, attempt + 1, options);
      }

      // Network/timeout errors — exponential backoff
      if (isNetworkError(errorMessage)) {
        if (attempt >= this.maxRetries) {
          throw new Error(`Network error after ${this.maxRetries} retries: ${errorMessage}. Check your connection.`);
        }
        const delay = Math.min(this.initialRetryDelay * 2 ** attempt, this.maxRetryDelay);
        logEvent({
          event: "network_retry",
          context,
          delayMs: delay,
          attempt: attempt + 1,
          maxRetries: this.maxRetries,
          error: errorMessage,
        });
        await sleep(delay);
        return this.executeWithRetry(fn, context, attempt + 1, options);
      }

      // Temporary server errors (5xx) — exponential backoff
      if (isTemporaryError(errorMessage)) {
        if (attempt >= this.maxRetries) {
          throw new Error(`Temporary error after ${this.maxRetries} retries: ${errorMessage}`);
        }
        const delay = Math.min(this.initialRetryDelay * 2 ** attempt, this.maxRetryDelay);
        logEvent({
          event: "temporary_retry",
          context,
          delayMs: delay,
          attempt: attempt + 1,
          maxRetries: this.maxRetries,
          error: errorMessage,
        });
        await sleep(delay);
        return this.executeWithRetry(fn, context, attempt + 1, options);
      }

      // Non-retryable — throw immediately
      throw error;
    }
  }

  private waitForSlot(): Promise<void> {
    // Chain onto the previous slot so concurrent callers queue up sequentially.
    // Each turn: wait minInterval from when the previous turn started, then resolve.
    const nextSlot = this.slotQueue.then(() => sleep(this.minInterval));
    this.slotQueue = nextSlot;
    return nextSlot;
  }
}

/**
 * Extract the required wait from a Telegram flood error, in seconds.
 *
 * Two shapes reach us and BOTH must be handled:
 *  - a raw string like `FLOOD_WAIT_358` (how Telegram names the error on the wire, and what
 *    our own wrappers/tests re-throw);
 *  - a teleproto `FloodWaitError` object, whose `message` is `"Please wait 358 seconds before
 *    repeating the action. (caused by folders.EditPeerFolders)"` (GramJS phrased it `"A wait of
 *    358 seconds is required"`), whose `errorMessage` is just `"FLOOD"` (set by the FloodError
 *    base class) and which carries the number in a `seconds` property.
 *
 * Matching only `/FLOOD_WAIT_(\d+)/` missed the second shape entirely, so the retry/backoff
 * below never ran for real GramJS errors: production logged zero `flood_wait` events over 30
 * days while raw "A wait of N seconds is required" errors leaked to users (e.g. archive-chat).
 *
 * Returns null when the error is not a flood error.
 */
/** Flood wait in a message: teleproto's wording, then the GramJS one it replaced. */
const FLOOD_PHRASE = /(?:Please wait (\d+) seconds before repeating|A wait of (\d+) seconds is required)/i;

export function extractFloodWaitSeconds(error: unknown, errorMessage: string): number | null {
  // FLOOD_WAIT_N, FLOOD_PREMIUM_WAIT_N and SLOWMODE_WAIT_N: teleproto keeps the raw code in
  // errorMessage, and its SlowModeWaitError matches neither "FLOOD" nor the GramJS wording.
  const named = errorMessage.match(/(?:FLOOD_(?:PREMIUM_)?WAIT|SLOWMODE_WAIT)_?(\d+)/i);
  if (named) return Number.parseInt(named[1], 10);

  const seconds = (error as { seconds?: unknown }).seconds;
  if (typeof seconds === "number" && Number.isFinite(seconds) && seconds >= 0) {
    // Guard on the message too: `seconds` alone is too generic a property name to treat any
    // error carrying it as a flood error.
    if (FLOOD_PHRASE.test((error as Error)?.message ?? "") || /FLOOD/i.test(errorMessage)) {
      return seconds;
    }
  }

  const phrased = ((error as Error)?.message ?? errorMessage).match(FLOOD_PHRASE);
  if (phrased) return Number.parseInt(phrased[1] ?? phrased[2], 10);

  return null;
}

function isNetworkError(msg: string): boolean {
  // A bot that did not answer a button press in time is not a network fault, and retrying
  // would press the button again.
  if (/BOT_RESPONSE_TIMEOUT/.test(msg)) return false;
  return /TIMEOUT|ETIMEDOUT|ECONNREFUSED|ENETUNREACH|ENOTFOUND|EHOSTUNREACH|network|timed out/i.test(msg);
}

function isTemporaryError(msg: string): boolean {
  return /INTERNAL|^50[023]$|Internal Server Error|Service Unavailable|Bad Gateway/i.test(msg);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function logEvent(payload: Record<string, string | number>): void {
  console.error(`[rate-limiter] event ${JSON.stringify(payload)}`);
}
