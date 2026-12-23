import assert from "node:assert";
import { beforeEach, describe, it } from "node:test";
import bigInt from "big-integer";
import { Api } from "teleproto/tl/index.js";
import { z } from "zod";
import { TelegramService } from "../telegram-client.js";
import { registerMessageTools } from "../tools/messages.js";

/**
 * Telegram returns at most 100 messages per request, whatever the limit (checked live 2026-12-22
 * and 23). replies, topics and global search used to make one request and drop the rest silently.
 */
const PAGE = 100;
const CHANNEL = 777;
const T0 = 1_790_000_000;

type Requests = Array<Api.messages.GetReplies | Api.messages.SearchGlobal>;

function message(id: number, date: number, channelId = CHANNEL): Api.Message {
  return new Api.Message({
    id,
    date,
    message: `m${id}`,
    peerId: new Api.PeerChannel({ channelId: bigInt(channelId) }),
  } as ConstructorParameters<typeof Api.Message>[0]);
}

const service = (id: number) =>
  new Api.MessageService({
    id,
    date: T0,
    peerId: new Api.PeerChannel({ channelId: bigInt(CHANNEL) }),
    action: new Api.MessageActionPinMessage(),
  } as ConstructorParameters<typeof Api.MessageService>[0]);

const rpcError = (code: string) => Object.assign(new Error(`400: ${code}`), { errorMessage: code, code: 400 });

/** Runs on every request; reset before each test. */
let onRequest: () => void = () => {};
beforeEach(() => {
  onRequest = () => {};
});

const reply = (messages: Api.TypeMessage[], users: Api.User[]) =>
  new Api.messages.Messages({ messages, chats: [], users, topics: [] } as unknown as ConstructorParameters<
    typeof Api.messages.Messages
  >[0]);

function serve(respond: (req: Requests[number]) => Api.TypeMessage[], users: Api.User[] = []) {
  const failures = new Map<number, Error>();
  const requests: Requests = [];
  const telegram = new TelegramService(1, "hash");
  Object.assign(telegram as unknown as Record<string, unknown>, {
    connected: true,
    client: {
      getInputEntity: async () => new Api.InputPeerChannel({ channelId: bigInt(CHANNEL), accessHash: bigInt(1) }),
      invoke: async (req: Requests[number]) => {
        requests.push(req);
        onRequest();
        const failure = failures.get(requests.length);
        if (failure) throw failure;
        return reply(respond(req), users);
      },
    },
  });
  return { telegram, requests, fail: (n: number, e: Error) => failures.set(n, e) };
}

/** A thread of `ids` (newest first) as Telegram serves it: strictly older than offsetId, 100 at most. */
function thread(all: Api.TypeMessage[], pageMax = PAGE) {
  return serve((req) => {
    assert.ok(req instanceof Api.messages.GetReplies);
    const offsetId = req.offsetId ?? 0;
    return all.filter((m) => !offsetId || m.id < offsetId).slice(0, Math.min(req.limit, pageMax));
  });
}

const ids = (list: Array<{ id: number }>) => list.map(({ id }) => id);
const down = (from: number, count: number) => Array.from({ length: count }, (_, i) => from - i);

describe("getReplies and getTopicMessages above one page", () => {
  const read = {
    getReplies: (t: TelegramService, limit: number, offsetId?: number) => t.getReplies("@test", 1, limit, offsetId),
    getTopicMessages: (t: TelegramService, limit: number, offsetId?: number) =>
      t.getTopicMessages("@test", 1, limit, offsetId),
  };
  for (const [name, call] of Object.entries(read)) {
    it(`${name}: 250 of 1000 come in three requests, none lost or repeated`, async () => {
      const { telegram, requests } = thread(down(1000, 1000).map((id) => message(id, T0 + id)));
      assert.deepStrictEqual(ids(await call(telegram, 250)), down(1000, 250));
      assert.deepStrictEqual(
        requests.map((r) => [r.limit, r.offsetId]),
        [
          [100, 0],
          [100, 901],
          [100, 801],
        ],
      );
    });

    it(`${name}: up to 100 is one request, even when the thread is shorter`, async () => {
      for (const limit of [20, 100]) {
        const { telegram, requests } = thread(down(5, 5).map((id) => message(id, T0)));
        assert.strictEqual((await call(telegram, limit)).length, 5);
        assert.deepStrictEqual(
          requests.map((r) => r.limit),
          [limit],
        );
      }
    });

    it(`${name}: a short page is not the end, an empty one is`, async () => {
      const { telegram } = thread(
        down(150, 150).map((id) => message(id, T0)),
        60,
      );
      assert.deepStrictEqual(ids(await call(telegram, 200)), down(150, 150));
    });

    it(`${name}: service messages do not use up the limit`, async () => {
      const all = [...down(1000, 100).map(service), ...down(900, 500).map((id) => message(id, T0))];
      assert.deepStrictEqual(ids(await call(thread(all).telegram, 150)), down(900, 150));
    });

    it(`${name}: a small limit is filled past service messages`, async () => {
      const all = [...down(1000, 60).map(service), ...down(900, 500).map((id) => message(id, T0))];
      const { telegram, requests } = thread(all);
      assert.deepStrictEqual(ids(await call(telegram, 50)), down(900, 50));
      assert.strictEqual(requests.length, 2);
      // A topic starts with a service message: a short page with it is still the end.
      const short = thread([...down(5, 4).map((id) => message(id, T0)), service(1)]);
      assert.deepStrictEqual(ids(await call(short.telegram, 20)), down(5, 4));
      assert.strictEqual(short.requests.length, 1);
    });

    it(`${name}: a small limit goes on through short pages once it had to`, async () => {
      let calls = 0;
      const all = [...down(1000, 50).map(service), ...down(900, 100).map((id) => message(id, T0))];
      const { telegram } = serve((req) => {
        const { offsetId = 0, limit } = req as Api.messages.GetReplies;
        return all.filter((m) => !offsetId || m.id < offsetId).slice(0, ++calls === 1 ? limit : 20);
      });
      assert.deepStrictEqual(ids(await call(telegram, 50)), down(900, 50));
    });

    it(`${name}: starts below offsetId`, async () => {
      const { telegram } = thread(down(1000, 1000).map((id) => message(id, T0)));
      assert.deepStrictEqual(ids(await call(telegram, 150, 500)), down(499, 150));
    });

    it(`${name}: stops when Telegram repeats a page`, async () => {
      const same = down(100, 100).map((id) => message(id, T0));
      const { telegram, requests } = serve(() => same);
      assert.strictEqual((await call(telegram, 1000)).length, 100);
      assert.strictEqual(requests.length, 2);
    });
  }

  for (const [name, call] of Object.entries(read)) {
    it(`${name}: a page that ends in no real id ends the reading`, async () => {
      const { telegram, requests } = serve(() => {
        assert.ok(requests.length <= 10, "endless reading");
        return [new Api.MessageEmpty({ id: -1 })];
      });
      assert.deepStrictEqual(await call(telegram, 150), []);
    });

    it(`${name}: a fraction above 100 sends whole limits only`, async () => {
      const { telegram, requests } = thread(down(1000, 1000).map((id) => message(id, T0)));
      assert.strictEqual((await call(telegram, 150.5)).length, 150);
      assert.strictEqual((await call(telegram, 100.5)).length, 100);
      assert.deepStrictEqual(
        requests.map((r) => r.limit),
        [100, 100, 100],
      );
    });

    it(`${name}: a fractional offsetId below 1 is no offset, as on the wire`, async () => {
      const { telegram } = thread(down(50, 50).map((id) => message(id, T0)));
      assert.strictEqual((await call(telegram, 20, 0.5)).length, 20);
    });

    it(`${name}: MessagesNotModified gives nothing, or what was read before it`, async () => {
      for (const [at, expected] of [
        [1, 0],
        [2, 100],
      ]) {
        const { telegram, requests } = thread(down(1000, 1000).map((id) => message(id, T0)));
        const { client } = telegram as unknown as { client: { invoke: (r: unknown) => Promise<unknown> } };
        const invoke = client.invoke;
        client.invoke = async (r) => {
          const result = await invoke(r);
          return requests.length === at ? new Api.messages.MessagesNotModified({ count: 0 }) : result;
        };
        assert.strictEqual((await call(telegram, 250)).length, expected);
      }
    });

    it(`${name}: a thread cut off midway is an error, not "no replies"`, async () => {
      for (const code of ["MSG_ID_INVALID", "TOPIC_ID_INVALID"]) {
        const { telegram, fail } = thread(down(1000, 1000).map((id) => message(id, T0)));
        fail(2, rpcError(code));
        await assert.rejects(call(telegram, 250), new RegExp(code));
      }
    });

    it(`${name}: another account connected midway stops the reading`, async () => {
      const { telegram, requests } = thread(down(1000, 1000).map((id) => message(id, T0)));
      const internals = telegram as unknown as { client: unknown };
      const first = internals.client;
      onRequest = () => {
        if (requests.length === 2) internals.client = { ...(first as object) };
      };
      await assert.rejects(call(telegram, 250), /connection changed during the call/);
      assert.strictEqual(requests.length, 2);
    });
  }

  it('getReplies: an error of a replaced client is not "no replies"', async () => {
    const { telegram, fail } = thread([]);
    fail(1, rpcError("MSG_ID_INVALID"));
    onRequest = () => {
      (telegram as unknown as { client: unknown }).client = {};
    };
    await assert.rejects(telegram.getReplies("@test", 1), /connection changed during the call/);
  });

  it("getReplies: a network error repeats one page, not the whole reading", async () => {
    const { telegram, requests, fail } = thread(down(1000, 1000).map((id) => message(id, T0)));
    fail(3, new Error("ETIMEDOUT"));
    assert.deepStrictEqual(ids(await telegram.getReplies("@test", 1, 250)), down(1000, 250));
    assert.deepStrictEqual(
      requests.map((r) => r.offsetId),
      [0, 901, 801, 801],
    );
  });
});

describe("sender names of a listing", () => {
  const user = (id: number, extra: object = {}) =>
    new Api.User({ id: bigInt(id), firstName: `U${id}`, ...extra } as ConstructorParameters<typeof Api.User>[0]);

  /** 250 messages of users 1, 2 and 3; the pages carry `users`. */
  function chat(users: Api.User[]) {
    const all = down(250, 250).map((id) => {
      const m = message(id, T0 + id);
      Object.defineProperty(m, "senderId", { value: bigInt(1 + (id % 3)) });
      return m;
    });
    const served = serve((req) => all.filter((m) => !req.offsetId || m.id < req.offsetId).slice(0, PAGE), users);
    const asked: string[] = [];
    Object.assign((served.telegram as unknown as { client: object }).client, {
      getEntity: async (id: bigInt.BigInteger) => {
        asked.push(id.toString());
        return user(Number(id), { username: "asked" });
      },
    });
    return { ...served, asked };
  }

  it("come from the pages, without a request per message", async () => {
    const { telegram, asked } = chat([user(1), user(2, { username: "two" }), user(3)]);
    const replies = await telegram.getReplies("@test", 1, 250);
    const expected = ["U1", "U2 (@two)", "U3"];
    assert.ok(replies.every((r) => r.sender === expected[r.id % 3]));
    assert.deepStrictEqual(asked, []);
  });

  it("are asked once per sender when the page has none or only a cut-down one", async () => {
    const { telegram, asked } = chat([user(1), user(2, { min: true })]);
    const replies = await telegram.getReplies("@test", 1, 250);
    assert.deepStrictEqual(asked.sort(), ["2", "3"]);
    const expected = ["U1", "U2 (@asked)", "U3 (@asked)"];
    assert.ok(replies.every((r) => r.sender === expected[r.id % 3]));
  });

  it("missing ones are asked for 20 at a time, each for its own message", async () => {
    const all = down(250, 250).map((id) => {
      const m = message(id, T0 - (250 - id));
      Object.defineProperty(m, "senderId", { value: bigInt(id + 5000) });
      return m;
    });
    let now = 0;
    let most = 0;
    const getEntity = async (id: bigInt.BigInteger) => {
      most = Math.max(most, ++now);
      await new Promise((resolve) => setImmediate(resolve));
      now--;
      return user(Number(id));
    };
    const replies = serve((req) => all.filter((m) => !req.offsetId || m.id < req.offsetId).slice(0, PAGE));
    const search = serve((req) =>
      all.filter((m) => !("maxDate" in req && req.maxDate) || m.date < req.maxDate).slice(0, PAGE),
    );
    for (const { telegram } of [replies, search]) {
      Object.assign((telegram as unknown as { client: object }).client, { getEntity });
    }
    for (const list of [
      await replies.telegram.getReplies("@test", 1, 250),
      await replies.telegram.getTopicMessages("@test", 1, 250),
      await search.telegram.searchGlobal("q", 250),
    ]) {
      assert.strictEqual(list.length, 250);
      assert.ok(list.every((m) => m.sender === `U${m.id + 5000}`));
    }
    assert.strictEqual(most, 20);
  });
});

describe("searchGlobal above one page", () => {
  /** Newest first; maxDate is exclusive, as Telegram treats it. */
  const search = (all: Api.Message[]) =>
    serve((req) => {
      assert.ok(req instanceof Api.messages.SearchGlobal);
      return all.filter((m) => !req.maxDate || m.date < req.maxDate).slice(0, Math.min(req.limit, PAGE));
    });

  it("250 matches come whole and once, though pages meet within one second", async () => {
    // Three matches per second: page borders fall inside a second.
    const all = down(1000, 1000).map((id, i) => message(id, T0 - Math.floor(i / 3)));
    const { telegram, requests } = search(all);
    assert.deepStrictEqual(ids(await telegram.searchGlobal("q", 250)), down(1000, 250));
    assert.strictEqual(requests.length, 3);
    assert.ok(requests.every((r) => r.limit === PAGE));
  });

  it("keeps the same message number from different chats", async () => {
    const all = down(300, 300).map((_, i) => message(1 + (i % 2), T0 - i, CHANNEL + Math.floor(i / 2)));
    assert.strictEqual((await search(all).telegram.searchGlobal("q", 300)).length, 300);
  });

  it("up to 100 is one request with the caller's dates", async () => {
    const { telegram, requests } = search(down(5, 5).map((id, i) => message(id, T0 - i)));
    assert.strictEqual((await telegram.searchGlobal("q", 100, 7, T0 + 1)).length, 5);
    assert.strictEqual(requests.length, 1);
    const [req] = requests;
    assert.ok(req instanceof Api.messages.SearchGlobal);
    assert.deepStrictEqual([req.limit, req.minDate, req.maxDate], [100, 7, T0 + 1]);
  });

  it("ends when matches run out", async () => {
    const few = search(down(130, 130).map((id, i) => message(id, T0 - i)));
    assert.strictEqual((await few.telegram.searchGlobal("q", 1000)).length, 130);
    assert.strictEqual(few.requests.length, 4);
  });
});

describe("sender lookups after another account is connected", () => {
  it("do not reach the new account", async () => {
    const all = down(100, 100).map((id, i) => {
      const m = message(id, T0 - i);
      Object.defineProperty(m, "senderId", { value: bigInt(id + 5000) });
      return m;
    });
    const calls: Record<string, (t: TelegramService) => Promise<unknown>> = {
      getReplies: (t) => t.getReplies("@test", 1, 100),
      getTopicMessages: (t) => t.getTopicMessages("@test", 1, 100),
      searchGlobal: (t) => t.searchGlobal("q", 100),
    };
    for (const [name, call] of Object.entries(calls)) {
      const { telegram } = serve(() => all);
      const internals = telegram as unknown as { client: Record<string, unknown> };
      let release = () => {};
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const asked = { first: 0, second: 0 };
      internals.client.getEntity = async () => {
        asked.first++;
        await gate;
      };
      const reading = call(telegram);
      while (asked.first < 20) await new Promise((resolve) => setImmediate(resolve));
      internals.client = {
        getEntity: async () => {
          asked.second++;
        },
      };
      release();
      await assert.rejects(reading, /connection changed during the call/, name);
      for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve));
      assert.deepStrictEqual(asked, { first: 20, second: 0 }, name);
    }
  });
});

describe("searchGlobal goes on until an empty page", () => {
  const older = [message(2, T0 - 1), message(1, T0 - 2)];
  const inSecond = (count: number) => down(1000, count).map((id) => message(id, T0));

  async function find(all: Api.TypeMessage[], pageMax = PAGE, minDate?: number, limit = 150) {
    const { telegram, requests } = serve((req) => {
      assert.ok(req instanceof Api.messages.SearchGlobal);
      assert.ok(requests.length <= 10, "endless reading");
      const dated = all as Api.Message[];
      return dated
        .filter((m) => (!req.maxDate || m.date < req.maxDate) && m.date >= req.minDate)
        .slice(0, Math.min(req.limit, pageMax));
    });
    return { found: ids(await telegram.searchGlobal("q", limit, minDate)), requests };
  }

  it("past a second with a page of matches or more", async () => {
    for (const count of [100, 500]) {
      assert.deepStrictEqual((await find([...inSecond(count), ...older])).found, [...down(1000, 100), 2, 1]);
    }
  });

  it("past a short page of one second", async () => {
    assert.deepStrictEqual((await find([...inSecond(60), ...older], 60)).found, [...down(1000, 60), 2, 1]);
  });

  it("past service messages", async () => {
    assert.deepStrictEqual((await find([...inSecond(99), service(5), ...older])).found, [...down(1000, 99), 2, 1]);
    assert.deepStrictEqual((await find([...down(400, 100).map(service), ...older])).found, [2, 1]);
  });

  it("past service messages with a small limit too", async () => {
    const all = [...down(1000, 60).map(service), ...down(900, 100).map((id, i) => message(id, T0 - 1 - i))];
    const { telegram, requests } = serve((req) => {
      assert.ok(req instanceof Api.messages.SearchGlobal);
      assert.ok(requests.length <= 10, "endless reading");
      return (all as Api.Message[]).filter((m) => !req.maxDate || m.date < req.maxDate).slice(0, req.limit);
    });
    assert.deepStrictEqual(ids(await telegram.searchGlobal("q", 50)), down(900, 50));
  });

  it("within the second where a service message took a place", async () => {
    // 49 matches, a service entry and one more match, all in one second.
    const second = [...down(51, 49).map((id) => message(id, T0)), service(2), message(1, T0)];
    const newer = down(200, 49).map((id, i) => message(id, T0 + 49 - i));
    for (const [all, maxDate] of [
      [second, undefined],
      [[...newer, ...second], T0 + 1],
      [[...second, message(500, T0 - 1)], undefined],
    ] as const) {
      const { telegram, requests } = serve((req) => {
        assert.ok(req instanceof Api.messages.SearchGlobal);
        assert.ok(requests.length <= 10, "endless reading");
        return (all as unknown as Api.Message[])
          .filter((m) => !req.maxDate || m.date < req.maxDate)
          .slice(0, req.limit);
      });
      assert.deepStrictEqual(ids(await telegram.searchGlobal("q", 50, undefined, maxDate)), [...down(51, 49), 1]);
      assert.strictEqual(requests.length, 2);
    }
  });

  it("through short pages once a small limit had to go on", async () => {
    const all = [...down(1000, 60).map(service), ...down(900, 50).map((id, i) => message(id, T0 - 1 - i))];
    assert.deepStrictEqual((await find(all, 60, undefined, 50)).found, down(900, 50));
  });

  it("keeps a full second behind a deleted message", async () => {
    // Telegram knows the date of a deleted message, but does not send it.
    const all = [{ gone: true, id: 500, date: T0 + 1 }, ...down(400, 100).map((id) => ({ id, date: T0 }))];
    const tail = [{ id: 2, date: T0 - 1 }];
    const { telegram, requests } = serve((req) => {
      assert.ok(req instanceof Api.messages.SearchGlobal);
      assert.ok(requests.length <= 10, "endless reading");
      return [...all, ...tail]
        .filter((m) => !req.maxDate || m.date < req.maxDate)
        .slice(0, req.limit)
        .map((m) => ("gone" in m ? new Api.MessageEmpty({ id: m.id }) : message(m.id, m.date)));
    });
    assert.deepStrictEqual(ids(await telegram.searchGlobal("q", 150)), [...down(400, 100), 2]);
  });

  it("but not below minDate", async () => {
    const { requests } = await find(inSecond(60), 60, T0);
    assert.ok(requests.every((r) => r instanceof Api.messages.SearchGlobal && (!r.maxDate || r.maxDate > T0)));
  });

  it("and stops when the server ignores maxDate", async () => {
    const page = inSecond(100);
    const { telegram, requests } = serve(() => {
      assert.ok(requests.length <= 10, "endless reading");
      return page;
    });
    assert.strictEqual((await telegram.searchGlobal("q", 150)).length, 100);
    assert.ok(requests.length <= 3, `${requests.length} requests`);
  });

  it("with a maxDate that Telegram takes as no bound", async () => {
    for (const maxDate of [-1, 0.5, 0]) {
      const all = down(350, 350).map((id, i) => message(id, T0 - i));
      const { telegram } = serve((req) => {
        assert.ok(req instanceof Api.messages.SearchGlobal);
        return all.filter((m) => req.maxDate <= 0 || m.date < req.maxDate).slice(0, PAGE);
      });
      assert.strictEqual((await telegram.searchGlobal("q", 150, undefined, maxDate)).length, 150);
    }
  });

  it("asks for whole limits only", async () => {
    const { telegram, requests } = serve(() => inSecond(100));
    assert.strictEqual((await telegram.searchGlobal("q", 100.5)).length, 100);
    assert.strictEqual(requests.length, 1);
  });
});

describe("telegram-get-replies", () => {
  it("passes offsetId on", async () => {
    let handler: ((args: Record<string, unknown>) => Promise<{ content: { text: string }[] }>) | undefined;
    const server = {
      registerTool: (name: string, config: { inputSchema: Record<string, z.ZodType> }, h: typeof handler) => {
        if (name !== "telegram-get-replies") return;
        const schema = z.strictObject(config.inputSchema);
        assert.ok(schema.safeParse({ chatId: "@test", messageId: 1 }).success);
        assert.ok(schema.safeParse({ chatId: "@test", messageId: 1, offsetId: 5 }).success);
        handler = h;
      },
    };
    const { telegram } = thread(down(10, 10).map((id) => message(id, T0)));
    Object.assign(telegram as unknown as Record<string, unknown>, { ensureConnected: async () => true });
    registerMessageTools(server as never, telegram);
    const result = await handler?.({ chatId: "@test", messageId: 1, limit: 2, offsetId: 5 });
    assert.deepStrictEqual(result?.content[0]?.text.match(/\[#\d+\]/g), ["[#4]", "[#3]"]);
    const end = await handler?.({ chatId: "@test", messageId: 1, limit: 2, offsetId: 1 });
    assert.strictEqual(end?.content[0]?.text, "No replies older than this offsetId.");
  });
});
