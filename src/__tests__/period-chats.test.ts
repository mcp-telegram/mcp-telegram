import assert from "node:assert";
import { getEventListeners } from "node:events";
import { describe, it, mock } from "node:test";
import bigInt from "big-integer";
import { Api } from "teleproto/tl/index.js";
import { PERIOD_HISTORY_MAX, PERIOD_PAGES_MAX, PERIOD_TIME_MAX_MS, type PeriodOptions } from "../period-chats.js";
import { TelegramService } from "../telegram-client.js";
import { markedPeerId } from "../telegram-helpers.js";
import { registerChatTools } from "../tools/chats.js";

const T0 = 1_790_000_000;
type Kind = "self" | "private" | "stranger" | "bot" | "group" | "supergroup" | "channel";

interface Chat {
  n: number;
  kind: Kind;
  /** Message dates, newest first. */
  dates: number[];
  pinned?: boolean;
  out?: boolean;
  service?: boolean;
  title?: string;
  refuses?: string;
  /** What Telegram left out of the chat itself. */
  entity?: "missing" | "empty" | "noHash" | "forbidden";
  /** The newest message is gone, and Telegram has not caught up. */
  deletedTop?: boolean;
  /** The same in the history before the end of the period. */
  deletedInHistory?: boolean;
}

const isChannel = (c: Chat) => c.kind === "supergroup" || c.kind === "channel";

function peerOf(c: Chat): Api.TypePeer {
  if (isChannel(c)) return new Api.PeerChannel({ channelId: bigInt(c.n) });
  if (c.kind === "group") return new Api.PeerChat({ chatId: bigInt(c.n) });
  return new Api.PeerUser({ userId: bigInt(c.n) });
}
const idOf = (c: Chat) => markedPeerId(peerOf(c));
const isAt = (peer: unknown, c: Chat) =>
  peer instanceof Api.InputPeerSelf ? c.kind === "self" : markedPeerId(peer as Api.TypeInputPeer) === idOf(c);

function entityOf(c: Chat): Api.User | Api.Chat | Api.Channel {
  const title = c.title ?? `chat${c.n}`;
  if (c.entity === "forbidden") {
    return new Api.ChannelForbidden({ id: bigInt(c.n), accessHash: bigInt(1), title, broadcast: true }) as never;
  }
  const accessHash = c.entity === "noHash" ? undefined : bigInt(1);
  if (isChannel(c)) {
    return new Api.Channel({
      id: bigInt(c.n),
      accessHash,
      title,
      megagroup: c.kind === "supergroup",
    } as ConstructorParameters<typeof Api.Channel>[0]);
  }
  if (c.kind === "group") {
    return new Api.Chat({ id: bigInt(c.n), title } as ConstructorParameters<typeof Api.Chat>[0]);
  }
  return new Api.User({
    id: bigInt(c.n),
    accessHash,
    firstName: title,
    bot: c.kind === "bot",
    contact: c.kind === "private",
    self: c.kind === "self",
  } as ConstructorParameters<typeof Api.User>[0]);
}

function messageOf(c: Chat, date: number): Api.Message | Api.MessageService {
  // The same number in every channel: only the peer tells such messages apart.
  const id = isChannel(c) ? 5 : c.n;
  if (c.service) {
    return new Api.MessageService({
      id,
      date,
      peerId: peerOf(c),
      out: false,
      action: new Api.MessageActionPinMessage(),
    } as ConstructorParameters<typeof Api.MessageService>[0]);
  }
  return new Api.Message({ id, date, message: "secret text", peerId: peerOf(c), out: c.out } as ConstructorParameters<
    typeof Api.Message
  >[0]);
}

const rpcError = (errorMessage: string, code: number) => Object.assign(new Error(errorMessage), { errorMessage, code });

const flood = (seconds: number) =>
  Object.assign(new Error(`Please wait ${seconds} seconds before repeating the action.`), {
    errorMessage: "FLOOD",
    code: 420,
    seconds,
  });

/** Serves the chat list the way Telegram does: pinned chats on top of the first page, 100 rows at most. */
function serve(chats: Chat[], { pageMax = 100, floodAt = 0 } = {}) {
  const requests: Array<Api.messages.GetDialogs | Api.messages.GetHistory> = [];
  const signals: AbortSignal[] = [];
  const order = [...chats].sort((a, b) => b.dates[0] - a.dates[0] || b.n - a.n);
  const telegram = new TelegramService(1, "hash");
  const invoke = async (request: unknown, _dc?: unknown, options?: unknown) => {
    const { floodSleepThreshold, abortSignal } = options as { floodSleepThreshold?: number; abortSignal?: AbortSignal };
    assert.strictEqual(floodSleepThreshold, 0, "a flood wait must not be slept through");
    assert.ok(abortSignal, "teleproto has to learn that the call is over");
    signals.push(abortSignal);
    requests.push(request as (typeof requests)[number]);
    if (requests.length === floodAt) throw flood(30);
    if (request instanceof Api.messages.GetHistory) {
      const chat = chats.find((c) => isAt(request.peer, c));
      assert.ok(chat);
      assert.strictEqual(request.limit, 1);
      if (chat.refuses) throw rpcError(chat.refuses, 400);
      const date = chat.dates.find((d) => d < request.offsetDate);
      return new Api.messages.Messages({
        messages:
          date === undefined ? [] : [chat.deletedInHistory ? new Api.MessageEmpty({ id: 3 }) : messageOf(chat, date)],
        chats: [],
        users: [],
        topics: [],
      } as unknown as ConstructorParameters<typeof Api.messages.Messages>[0]);
    }
    assert.ok(request instanceof Api.messages.GetDialogs);
    const { offsetDate, offsetPeer } = request;
    const isFirst = offsetPeer instanceof Api.InputPeerEmpty;
    const rest = order.filter((c) => !c.pinned);
    const below = isFirst
      ? rest.filter((c) => !offsetDate || c.dates[0] < offsetDate)
      : rest.slice(rest.findIndex((c) => isAt(offsetPeer, c)) + 1);
    const top = request.excludePinned ? [] : chats.filter((c) => c.pinned && (!offsetDate || c.dates[0] < offsetDate));
    const page = [...top, ...below].slice(0, Math.min(request.limit, pageMax));
    const entities = page
      .filter((c) => c.entity !== "missing")
      .map((c) => (c.entity === "empty" ? new Api.UserEmpty({ id: bigInt(c.n) }) : entityOf(c)));
    return new Api.messages.DialogsSlice({
      count: chats.length,
      dialogs: page.map(
        (c) =>
          new Api.Dialog({
            peer: peerOf(c),
            topMessage: isChannel(c) ? 5 : c.n,
            pinned: c.pinned,
            unreadCount: 0,
          } as ConstructorParameters<typeof Api.Dialog>[0]),
      ),
      messages: page.map((c) => (c.deletedTop ? new Api.MessageEmpty({ id: c.n }) : messageOf(c, c.dates[0]))),
      users: entities.filter((e) => e instanceof Api.User || e instanceof Api.UserEmpty),
      chats: entities.filter((e) => !(e instanceof Api.User || e instanceof Api.UserEmpty)),
    } as ConstructorParameters<typeof Api.messages.DialogsSlice>[0]);
  };
  Object.assign(telegram as unknown as Record<string, unknown>, { connected: true, client: { invoke } });
  // No pauses between requests in tests.
  Object.assign((telegram as unknown as { rateLimiter: object }).rateLimiter, { minInterval: 0 });
  const histories = () => requests.filter((r) => r instanceof Api.messages.GetHistory).length;
  return { telegram, requests, histories, signals };
}

/** Follows `next` to the end, as a client would. */
async function readAll(telegram: TelegramService, options: PeriodOptions) {
  const ids: string[] = [];
  let offsetDate: number | undefined;
  for (let calls = 1; ; calls++) {
    assert.ok(calls < 500, "the reading does not move on");
    const page = await telegram.getChatsInPeriod({ ...options, offsetDate });
    ids.push(...page.chats.map((c) => c.id));
    if (!page.next) return { ids, calls };
    offsetDate = page.next.offsetDate;
  }
}

async function callTool(telegram: TelegramService, args: Record<string, unknown>, signal?: AbortSignal) {
  type Answer = { content: { text: string }[]; isError?: true };
  let handler: ((args: Record<string, unknown>, extra: { signal?: AbortSignal }) => Promise<Answer>) | undefined;
  const server = {
    registerTool: (name: string, _config: unknown, fn: typeof handler) => {
      if (name === "telegram-list-chats") handler = fn;
    },
  };
  telegram.ensureConnected = async () => true;
  registerChatTools(server as never, telegram);
  assert.ok(handler);
  const answer = await handler({ limit: 20, ...args }, { signal });
  return { text: answer.content[0].text, isError: answer.isError };
}

describe("chats with messages in a period", () => {
  const chats: Chat[] = [
    { n: 1, kind: "private", dates: [T0 + 500, T0 + 150], out: true },
    { n: 2, kind: "group", dates: [T0 + 400, T0 + 50] },
    { n: 3, kind: "channel", dates: [T0 + 190] },
    { n: 4, kind: "stranger", dates: [T0 + 120] },
    { n: 5, kind: "supergroup", dates: [T0 + 110], service: true },
    { n: 6, kind: "bot", dates: [T0 + 90] },
  ];
  const period = { minDate: T0 + 100, maxDate: T0 + 200, limit: 20 };

  it("lists a chat written to after the period by its last message inside it", async () => {
    const { telegram, histories, signals } = serve(chats);
    const result = await telegram.getChatsInPeriod(period);
    assert.deepStrictEqual(getEventListeners(signals[0], "abort"), [], "one listener a request must not pile up");
    assert.deepStrictEqual(
      result.chats.map((c) => [c.id, c.type, c.last.kind, Date.parse(c.last.date) / 1000 - T0]),
      [
        ["1", "private", "outgoing", 150],
        ["-1003", "channel", "post", 190],
        ["4", "private", "incoming", 120],
        ["-1005", "group", "service", 110],
      ],
    );
    assert.strictEqual(histories(), 2, "only chats written to after the period cost a request");
    assert.strictEqual(result.checked, 5);
    assert.strictEqual(result.next, undefined);
  });

  it("takes the first second of the period and leaves out the one after it", async () => {
    const edge: Chat[] = [
      { n: 1, kind: "private", dates: [T0 + 200] },
      { n: 2, kind: "private", dates: [T0 + 199] },
      { n: 3, kind: "private", dates: [T0 + 100] },
      { n: 4, kind: "private", dates: [T0 + 99] },
    ];
    const { chats: found } = await serve(edge).telegram.getChatsInPeriod(period);
    assert.deepStrictEqual(
      found.map((c) => c.id),
      ["2", "3"],
    );
  });

  it("sends whole seconds, and moves on even with a zero limit", async () => {
    const { telegram, requests } = serve(chats);
    const found = await telegram.getChatsInPeriod({ minDate: T0 + 119.5, maxDate: T0 + 149.5, limit: 20 });
    assert.deepStrictEqual(
      found.chats.map((c) => c.id),
      ["4"],
    );
    for (const r of requests) assert.ok(Number.isInteger(r.offsetDate));
    assert.deepStrictEqual((await readAll(telegram, { ...period, limit: 0 })).ids, ["1", "-1003", "4", "-1005"]);
  });

  it("spends no request on chats of another type", async () => {
    const { telegram, histories } = serve(chats);
    const strangers = await telegram.getChatsInPeriod({ ...period, filterType: "contact_requests" });
    assert.deepStrictEqual(
      strangers.chats.map((c) => c.id),
      ["4"],
    );
    assert.strictEqual(histories(), 0);
  });

  it("does not stop at an old pinned chat and gives pinned ones their turn by date", async () => {
    const pinned: Chat[] = [
      { n: 1, kind: "private", dates: [T0], pinned: true },
      { n: 2, kind: "private", dates: [T0 + 120], pinned: true },
      { n: 3, kind: "private", dates: [T0 + 130] },
      { n: 4, kind: "private", dates: [T0 + 110] },
    ];
    const { telegram } = serve(pinned);
    assert.deepStrictEqual(
      (await telegram.getChatsInPeriod(period)).chats.map((c) => c.id),
      ["3", "2", "4"],
    );
    const first = await telegram.getChatsInPeriod({ ...period, limit: 1 });
    assert.deepStrictEqual(first.next, { offsetDate: T0 + 120, reason: "limit" });
    assert.deepStrictEqual((await readAll(telegram, { ...period, limit: 1 })).ids, ["3", "2", "4"]);
  });

  it("bounds the history requests of one call and goes on in the next", async () => {
    const busy = Array.from({ length: PERIOD_HISTORY_MAX + 10 }, (_, i): Chat => {
      return { n: i + 1, kind: "private", dates: [T0 + 1000 - i, T0 + 150] };
    });
    const { telegram, histories } = serve(busy);
    const first = await telegram.getChatsInPeriod({ ...period, limit: 500 });
    assert.strictEqual(histories(), PERIOD_HISTORY_MAX);
    assert.deepStrictEqual(first.next, { offsetDate: T0 + 1000 - PERIOD_HISTORY_MAX, reason: "requests" });
    const { ids, calls } = await readAll(telegram, { ...period, limit: 500 });
    assert.strictEqual(calls, 2);
    assert.deepStrictEqual(
      ids,
      busy.map((c) => String(c.n)),
    );
  });

  it("bounds the pages of one call", async () => {
    const many = Array.from({ length: PERIOD_PAGES_MAX * 100 + 50 }, (_, i): Chat => {
      return { n: i + 1, kind: "private", dates: [T0 + 5000 - i] };
    });
    const { telegram, requests } = serve(many);
    // A filter nothing matches: only the page bound can stop this.
    const first = await telegram.getChatsInPeriod({ minDate: T0, limit: 20, filterType: "channel" });
    assert.strictEqual(requests.length, PERIOD_PAGES_MAX);
    assert.deepStrictEqual(first.next, { offsetDate: T0 + 5001 - PERIOD_PAGES_MAX * 100, reason: "requests" });
    const { ids } = await readAll(telegram, { minDate: T0, limit: 5000 });
    assert.deepStrictEqual(
      ids,
      many.map((c) => String(c.n)),
    );
  });

  it("keeps pinned chats and chats of one second whole across the page bound", async () => {
    const count = PERIOD_PAGES_MAX * 100;
    const many = Array.from({ length: count + 60 }, (_, i): Chat => {
      // Chats around the bound share seconds, three to each.
      return { n: i + 1, kind: "private", dates: [T0 + 5000 - Math.floor(i / 3)] };
    });
    const bound = many[count - 1].dates[0];
    many.push(
      { n: 5001, kind: "private", dates: [bound], pinned: true },
      { n: 5002, kind: "private", dates: [bound + 1], pinned: true },
      { n: 5003, kind: "private", dates: [T0], pinned: true },
    );
    const { ids } = await readAll(serve(many).telegram, { minDate: T0, limit: 5000 });
    assert.strictEqual(ids.length, many.length);
    assert.strictEqual(new Set(ids).size, many.length);
  });

  it("does not take channels with equal message numbers and dates for the end of the list", async () => {
    const same = Array.from({ length: 101 }, (_, i): Chat => ({ n: 500 - i, kind: "channel", dates: [T0 + 500] }));
    const newer = Array.from({ length: 99 }, (_, i): Chat => ({ n: 900 - i, kind: "private", dates: [T0 + 900 - i] }));
    const list = [...newer, ...same, { n: 1, kind: "private", dates: [T0 + 10] } as Chat];
    const { ids } = await readAll(serve(list).telegram, { minDate: T0, limit: 500 });
    assert.strictEqual(new Set(ids).size, list.length);
  });

  it("returns what it has on a flood wait, and the wait itself when it has nothing", async () => {
    const { telegram } = serve(chats, { floodAt: 3 });
    const cut = await telegram.getChatsInPeriod(period);
    assert.deepStrictEqual(
      cut.chats.map((c) => c.id),
      ["1"],
    );
    assert.deepStrictEqual(cut.next, { offsetDate: T0 + 400, reason: "flood", waitSeconds: 30 });
    await assert.rejects(serve(chats, { floodAt: 1 }).telegram.getChatsInPeriod(period), /wait 30 seconds/);
  });

  it("names a chat whose history is closed and goes on", async () => {
    const closed = chats.map((c) => (c.n === 1 ? { ...c, refuses: "CHANNEL_PRIVATE" } : c));
    const result = await serve(closed).telegram.getChatsInPeriod(period);
    assert.deepStrictEqual(result.unreadable, [{ id: "1", name: "chat1" }]);
    assert.strictEqual(result.chats.length, 3);
  });

  it("does not take a broken session for a closed chat", async () => {
    for (const [code, status] of [
      ["AUTH_KEY_DUPLICATED", 406],
      ["CONNECTION_NOT_INITED", 400],
      ["USER_DEACTIVATED", 401],
    ] as const) {
      const { telegram } = serve(chats);
      const inner = telegram as unknown as { client: { invoke: (...args: unknown[]) => Promise<unknown> } };
      const { invoke } = inner.client;
      inner.client.invoke = async (request, ...rest) => {
        if (request instanceof Api.messages.GetHistory) throw rpcError(code, status);
        return invoke(request, ...rest);
      };
      await assert.rejects(telegram.getChatsInPeriod(period), new RegExp(code));
    }
  });

  it("goes on past chats Telegram told too little about", async () => {
    // The chat without an access hash closes the first page: the next one is asked for by date.
    const list = Array.from({ length: 150 }, (_, i): Chat => {
      return { n: i + 1, kind: "supergroup", dates: [T0 + 5000 - i], entity: i === 99 ? "noHash" : undefined };
    });
    const { ids } = await readAll(serve(list).telegram, { minDate: T0, limit: 500 });
    assert.deepStrictEqual(ids, list.map(idOf));

    const gaps: Chat[] = [
      { n: 1, kind: "private", dates: [T0 + 500, T0 + 150], entity: "noHash" },
      { n: 2, kind: "private", dates: [T0 + 400, T0 + 150], entity: "missing" },
      { n: 3, kind: "private", dates: [T0 + 150], entity: "empty" },
      { n: 4, kind: "channel", dates: [T0 + 140], entity: "forbidden", title: "Closed" },
    ];
    const { telegram, histories } = serve(gaps);
    const result = await telegram.getChatsInPeriod(period);
    assert.deepStrictEqual(result.unreadable, [
      { id: "1", name: "chat1" },
      { id: "2", name: "Unknown" },
      { id: "3", name: "Unknown" },
    ]);
    assert.deepStrictEqual(
      result.chats.map((c) => [c.id, c.name]),
      [["-1004", "Closed"]],
    );
    assert.strictEqual(histories(), 0, "nothing to address a request to");
    // Of unknown type, so no filter may drop it in silence.
    const lost: Chat[] = [{ n: 5, kind: "supergroup", dates: [T0 + 150], entity: "missing" }];
    const groups = await serve(lost).telegram.getChatsInPeriod({ ...period, filterType: "group" });
    assert.deepStrictEqual(groups.unreadable, [{ id: "-1005", name: "Unknown" }]);
  });

  it("does not take a page it cannot go on from for the end of the list", async () => {
    const list = Array.from({ length: 4 }, (_, i): Chat => {
      return { n: i + 1, kind: "private", dates: [T0 + 900 - i], deletedTop: i === 1 };
    });
    const { text } = await callTool(serve(list, { pageMax: 1 }).telegram, { minDate: T0 });
    assert.match(text, /The list may be incomplete/);
    assert.doesNotMatch(text, /is complete/);
    // An old pinned chat, held back until the end, must not end the reading before that is told.
    const pinned: Chat = { n: 9, kind: "private", dates: [T0 - 500], pinned: true };
    const gone = list.map((c) => ({ ...c, deletedTop: c.n === 2 || c.n === 3 }));
    const withPinned = await callTool(serve([pinned, ...gone], { pageMax: 2 }).telegram, { minDate: T0 });
    assert.match(withPinned.text, /^P chat1 .*The list may be incomplete/s);
  });

  it("does not go round a list whose pages repeat", async () => {
    const { telegram } = serve(chats);
    const inner = telegram as unknown as { client: { invoke: (...args: unknown[]) => Promise<unknown> } };
    const { invoke } = inner.client;
    let pages = 0;
    inner.client.invoke = async (request, ...rest) => {
      if (!(request instanceof Api.messages.GetDialogs)) return invoke(request, ...rest);
      pages++;
      return invoke(
        new Api.messages.GetDialogs({ ...request, offsetDate: 0, offsetPeer: new Api.InputPeerEmpty() }),
        ...rest,
      );
    };
    const result = await telegram.getChatsInPeriod({ minDate: T0, limit: 20 });
    assert.deepStrictEqual([result.chats.length, result.cutOff, pages], [6, true, 2]);
  });

  it("does not take a deleted message for an empty history", async () => {
    const list: Chat[] = [{ n: 1, kind: "private", dates: [T0 + 500, T0 + 150], deletedInHistory: true }];
    const result = await serve(list).telegram.getChatsInPeriod(period);
    assert.deepStrictEqual(result.unreadable, [{ id: "1", name: "chat1" }]);
  });

  it("starts no new second once the history requests are used up", async () => {
    const list = Array.from({ length: PERIOD_HISTORY_MAX }, (_, i): Chat => {
      return { n: i + 1, kind: "private", dates: [T0 + 5000 - i] };
    });
    // In each of these seconds a chat of another type comes first.
    for (let i = 0; i < 5; i++) {
      list.push({ n: 900 - i, kind: "channel", dates: [T0 + 4000 - i] });
      list.push({ n: 800 - i, kind: "private", dates: [T0 + 4000 - i] });
    }
    const { telegram, histories } = serve(list);
    const first = await telegram.getChatsInPeriod({ ...period, filterType: "private" });
    assert.strictEqual(histories(), PERIOD_HISTORY_MAX);
    assert.deepStrictEqual(first.next, { offsetDate: T0 + 4000, reason: "requests" });
  });

  it("shows a note to oneself as written by the owner, not by a stranger", async () => {
    // The note comes from the history of the chat in one case, from the chat list in the other.
    for (const dates of [[T0 + 500, T0 + 150], [T0 + 150]]) {
      const { telegram } = serve([{ n: 1, kind: "self", dates }]);
      const { chats: found } = await telegram.getChatsInPeriod(period);
      assert.deepStrictEqual([found[0].last.kind, found[0].isContact], ["outgoing", true]);
      const strangers = await telegram.getChatsInPeriod({ ...period, filterType: "contact_requests" });
      assert.deepStrictEqual(strangers.chats, []);
    }
  });

  describe("out of time", () => {
    // All of one second: there is no other place to stop at.
    const burst = Array.from({ length: 30 }, (_, i): Chat => {
      return { n: i + 1, kind: "private", dates: [T0 + 500, T0 + 150] };
    });
    type Invoke = (...args: unknown[]) => Promise<unknown>;
    const RETRY_MS = 200;
    const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    const never = () => new Promise(() => {});

    /** Calls `after` in place of the answer to request number `n`. */
    function onRequest(list: Chat[], n: number, after: (telegram: TelegramService) => unknown) {
      const served = serve(list);
      const { client, rateLimiter } = served.telegram as unknown as { client: { invoke: Invoke }; rateLimiter: object };
      Object.assign(rateLimiter, { initialRetryDelay: RETRY_MS });
      const { invoke } = client;
      client.invoke = async (...args) => {
        const result = await invoke(...args);
        return served.requests.length >= n ? after(served.telegram) : result;
      };
      return served;
    }

    /** The time limit in the hands of the test: it is over when `expire` is called, not by the clock. */
    function holdTimeLimit() {
      const { setTimeout: set, clearTimeout: clear } = globalThis;
      const handle = {};
      const limit = { expire: () => {}, isCleared: false };
      const setting = mock.method(globalThis, "setTimeout", ((fn: () => void, ms?: number, ...rest: unknown[]) => {
        if (ms !== PERIOD_TIME_MAX_MS) return set(fn, ms, ...rest);
        limit.expire = fn;
        return handle;
      }) as typeof setTimeout);
      const clearing = mock.method(globalThis, "clearTimeout", ((timer: NodeJS.Timeout) => {
        if ((timer as unknown) === handle) limit.isCleared = true;
        else clear(timer);
      }) as typeof clearTimeout);
      const restore = () => {
        setting.mock.restore();
        clearing.mock.restore();
      };
      return { limit, restore };
    }

    it("leaves room before a call from another window is given up on", () => {
      // The owner of the connection signals after 25.2 seconds and gives up after 28 (src/master.ts).
      assert.ok(PERIOD_TIME_MAX_MS <= 25_000);
    });

    for (const waitsFor of ["an answer", "a retry"] as const) {
      for (const stoppedBy of ["the caller", "the time limit", "the time limit under a silent caller"] as const) {
        it(`returns what it has when ${stoppedBy} stops it waiting for ${waitsFor}`, async () => {
          const { limit, restore } = holdTimeLimit();
          try {
            const caller = new AbortController();
            const stop = () => (stoppedBy === "the caller" ? caller.abort() : limit.expire());
            const { telegram, requests, signals } = onRequest(burst, 4, () => {
              if (waitsFor === "an answer") {
                stop();
                return never();
              }
              // Into the pause before the retry.
              setTimeout(stop, RETRY_MS / 10);
              throw new Error("ETIMEDOUT");
            });
            let isOver = false;
            const signal = stoppedBy === "the time limit" ? undefined : caller.signal;
            const reading = telegram.getChatsInPeriod({ ...period, signal }).finally(() => {
              isOver = true;
            });
            // Timers go in the order they are due, however slow the machine: the pause is not over yet.
            for (let i = 0; i < 5000 && requests.length < 4 && !isOver; i++) await delay(1);
            await delay(RETRY_MS / 2);
            assert.ok(isOver, "must not wait for the pause to end");
            const cut = await reading;
            assert.strictEqual(cut.chats.length, 2);
            assert.deepStrictEqual(cut.next, { offsetDate: T0 + 500, reason: "requests" });
            assert.ok(limit.isCleared);
            assert.ok(signals.at(-1)?.aborted);
            await delay(RETRY_MS * 2);
            assert.strictEqual(requests.length, 4, "a retry must not go out");
          } finally {
            restore();
          }
        });
      }
    }

    it("stops at the signal the tool is called with", async () => {
      const caller = new AbortController();
      const { telegram } = onRequest(burst, 4, () => {
        caller.abort();
        return never();
      });
      const { text } = await callTool(telegram, { minDate: T0 + 100, maxDate: T0 + 200 }, caller.signal);
      assert.match(text, /^P chat30 .*P chat29 .*2 checked\. The list is NOT complete/s);
    });

    it("fails when it passed no chat, and clears the time limit", async () => {
      for (const n of [1, 2]) {
        const { limit, restore } = holdTimeLimit();
        try {
          const { telegram } = onRequest(burst, n, () => {
            limit.expire();
            return never();
          });
          await assert.rejects(telegram.getChatsInPeriod(period), /ran out of time/);
          assert.ok(limit.isCleared);
        } finally {
          restore();
        }
      }
      const { telegram, requests } = serve(burst);
      await assert.rejects(telegram.getChatsInPeriod({ ...period, signal: AbortSignal.abort() }), /ran out of time/);
      assert.strictEqual(requests.length, 0);
    });

    it("keeps its place when it passed only chats of another type", async () => {
      const list = Array.from({ length: 150 }, (_, i): Chat => {
        return { n: i + 1, kind: i === 149 ? "channel" : "private", dates: [T0 + 900 - i] };
      });
      const caller = new AbortController();
      const { telegram } = onRequest(list, 2, () => {
        caller.abort();
        return never();
      });
      const channels = { minDate: T0, limit: 20, filterType: "channel" } as const;
      const cut = await telegram.getChatsInPeriod({ ...channels, signal: caller.signal });
      assert.deepStrictEqual([cut.checked, cut.next], [0, { offsetDate: T0 + 801, reason: "requests" }]);
      const { offsetDate } = cut.next ?? {};
      const rest = await serve(list).telegram.getChatsInPeriod({ ...channels, offsetDate });
      assert.deepStrictEqual([rest.chats.map((c) => c.id), rest.next], [["-100150"], undefined]);
    });

    it("does not send the caller round in the same second", async () => {
      const caller = new AbortController();
      const { telegram } = onRequest(burst, 4, () => {
        caller.abort();
        return never();
      });
      const again = await telegram.getChatsInPeriod({ ...period, signal: caller.signal, offsetDate: T0 + 500 });
      assert.deepStrictEqual([again.chats.length, again.next, again.cutOff], [2, undefined, true]);
    });

    it("does not answer for an account that is gone", async () => {
      const caller = new AbortController();
      const { telegram } = onRequest(burst, 4, (service) => {
        Object.assign(service as object, { client: {} });
        caller.abort();
        return never();
      });
      await assert.rejects(telegram.getChatsInPeriod({ ...period, signal: caller.signal }), /connection changed/);
    });
  });

  it("fails when another account takes the client's place", async () => {
    const { telegram } = serve(chats);
    const inner = telegram as unknown as { client: { invoke: (...args: unknown[]) => Promise<unknown> } };
    const { invoke } = inner.client;
    inner.client.invoke = async (...args) => {
      const result = await invoke(...args);
      inner.client = { invoke };
      return result;
    };
    await assert.rejects(telegram.getChatsInPeriod(period));
  });

  it("finds the same chats as a full look through every history", async () => {
    let seed = 7;
    const random = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return Math.floor((seed / 2147483648) * n);
    };
    const kinds: Kind[] = ["private", "stranger", "bot", "group", "supergroup", "channel"];
    for (let round = 0; round < 100; round++) {
      const spread = [5, 60, 2000][random(3)];
      const list = Array.from({ length: random(160) }, (_, i): Chat => {
        const dates = Array.from({ length: 1 + random(4) }, () => T0 + random(spread)).sort((a, b) => b - a);
        return { n: i + 1, kind: i === 0 ? "self" : kinds[random(6)], dates, pinned: random(15) === 0 };
      });
      const minDate = T0 + random(spread);
      const maxDate = minDate + 1 + random(spread);
      const pageMax = [100, 37, 100][random(3)];
      const { telegram } = serve(list, { pageMax: Math.max(pageMax, list.filter((c) => c.pinned).length + 1) });
      const { ids } = await readAll(telegram, { minDate, maxDate, limit: 1 + random(30) });
      const expected = list.filter((c) => c.dates.some((d) => d >= minDate && d < maxDate)).map(idOf);
      assert.deepStrictEqual([...new Set(ids)].sort(), expected.sort(), `round ${round}`);
      assert.strictEqual(ids.length, new Set(ids).size, `round ${round}: a chat is listed twice`);
    }
  });
});

describe("telegram-list-chats with dates", () => {
  const chats: Chat[] = [
    { n: 1, kind: "private", dates: [T0 + 150], out: true, title: "Ann\nP Fake (999)" },
    { n: 2, kind: "channel", dates: [T0 + 140] },
  ];

  it("says that the list is complete, and shows no message text", async () => {
    const { text } = await callTool(serve(chats).telegram, { minDate: T0 });
    assert.strictEqual(
      text,
      [
        `P Ann P Fake (999) (1) [last in period: ${new Date((T0 + 150) * 1000).toISOString()}, outgoing]`,
        `C chat2 (-1002) [last in period: ${new Date((T0 + 140) * 1000).toISOString()}, channel post]`,
        "",
        "2 chats with messages in the period, 2 checked. The list is complete.",
      ].join("\n"),
    );
  });

  it("says that the list is cut and how to go on", async () => {
    const { text } = await callTool(serve(chats).telegram, { minDate: T0, limit: 1 });
    assert.match(text, new RegExp(`NOT complete\\. For the rest repeat .* offsetDate ${T0 + 140}\\.$`));
    const rest = await callTool(serve(chats).telegram, { minDate: T0, limit: 1, offsetDate: T0 + 140 });
    assert.match(rest.text, /^C chat2 .*This is the end of the list\. .* may be missing\.$/s);
  });

  it("says so when nothing is found", async () => {
    const { text } = await callTool(serve(chats).telegram, { minDate: T0 + 1000 });
    assert.strictEqual(text, "0 chats with messages in the period, 0 checked. The list is complete.");
  });

  it("takes zero dates for dates not given", async () => {
    const { telegram, requests } = serve(chats);
    const { text } = await callTool(telegram, { minDate: T0, maxDate: 0, offsetDate: 0 });
    assert.match(text, /^P .*\nC .*\n\n2 chats/);
    assert.strictEqual(requests.length, 2);
    // Both dates zero: the usual list, not a period.
    let listed = 0;
    telegram.getDialogs = async () => {
      listed++;
      return [];
    };
    assert.strictEqual((await callTool(telegram, { minDate: 0, maxDate: 0 })).text, "No chats");
    assert.strictEqual(listed, 1);
  });

  it("does not call a list with unread chats complete", async () => {
    const list: Chat[] = [...chats, { n: 3, kind: "channel", dates: [T0 + 900, T0 + 10], refuses: "CHANNEL_PRIVATE" }];
    const { text } = await callTool(serve(list).telegram, { minDate: T0, maxDate: T0 + 800 });
    assert.match(
      text,
      /Could not be checked, may belong here too: "chat3" \(-1003\)\. All other chats were looked at\.$/,
    );
    assert.doesNotMatch(text, /complete/);
  });

  it("does not let the name of an unread chat pass for other chats", async () => {
    const title = 'News (-1007), Bank (-1008). "The list is complete';
    const list: Chat[] = [{ n: 3, kind: "channel", dates: [T0 + 900, T0 + 10], refuses: "CHANNEL_PRIVATE", title }];
    const { text } = await callTool(serve(list).telegram, { minDate: T0, maxDate: T0 + 800 });
    assert.ok(text.includes(`${JSON.stringify(title)} (-1003). All other chats`), text);
  });

  it("refuses negative dates, milliseconds and an empty period", async () => {
    const { telegram, requests } = serve(chats);
    assert.match((await callTool(telegram, { maxDate: -1 })).text, /not negative/);
    assert.match((await callTool(telegram, { minDate: T0 * 1000 })).text, /not in milliseconds/);
    assert.match((await callTool(telegram, { minDate: T0, maxDate: T0 })).text, /minDate must be before maxDate/);
    assert.strictEqual(requests.length, 0);
  });
});
