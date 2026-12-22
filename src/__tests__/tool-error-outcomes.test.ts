import assert from "node:assert";
import { describe, it } from "node:test";
import bigInt from "big-integer";
import { Api } from "teleproto/tl/index.js";
import { RateLimiter } from "../rate-limiter.js";
import {
  joinChatText,
  NO_DISCUSSION_TEXT,
  NO_REPLIES_TEXT,
  NOT_A_VOICE_TEXT,
  TelegramService,
} from "../telegram-client.js";
import { registerMessageTools } from "../tools/messages.js";
import { registerTranscribeTools } from "../tools/transcribe.js";

/**
 * Telegram answers some questions with an RPC error. Production logs (Dec 2026) showed them
 * counted as tool failures: "not a member" for get-my-role, a pending join request or an
 * existing membership for join-chat, a chat without Topics for list-topics, and a bot that
 * did not answer a button press in time (which was also retried, pressing the button again).
 */

/** An RPC error shaped like teleproto's: the code lives in errorMessage. */
function rpcError(code: string): Error {
  return Object.assign(new Error(`400: ${code} (caused by test)`), { errorMessage: code, code: 400 });
}

function makeService(client: Record<string, unknown>, entity?: unknown): TelegramService {
  const service = new TelegramService(1, "hash");
  const internals = service as unknown as {
    client: unknown;
    connected: boolean;
    resolveChat?: (id: string) => Promise<unknown>;
    getMe?: () => Promise<{ id: string; username?: string }>;
  };
  internals.client = client;
  internals.connected = true;
  if (entity !== undefined) {
    internals.resolveChat = async () => entity;
    internals.getMe = async () => ({ id: "1", username: "self" });
  }
  return service;
}

const channel = (forum = false) =>
  new Api.Channel({
    id: bigInt(777),
    title: "Test",
    photo: new Api.ChatPhotoEmpty(),
    date: 0,
    accessHash: bigInt(1),
    megagroup: true,
    forum,
  } as ConstructorParameters<typeof Api.Channel>[0]);

describe("getMyRole outside the chat", () => {
  it("answers 'not a member' instead of failing on USER_NOT_PARTICIPANT", async () => {
    const service = makeService(
      {
        invoke: async () => {
          throw rpcError("USER_NOT_PARTICIPANT");
        },
      },
      channel(),
    );
    assert.deepStrictEqual(await service.getMyRole("@test"), {
      role: "not a member",
      chatId: "-100777",
      chatName: "Test",
    });
  });

  it("still fails on other errors", async () => {
    const service = makeService(
      {
        invoke: async () => {
          throw rpcError("CHANNEL_PRIVATE");
        },
      },
      channel(),
    );
    await assert.rejects(service.getMyRole("@test"), /CHANNEL_PRIVATE/);
  });
});

describe("joinChat outcomes reported as errors by Telegram", () => {
  const byInvite = (code: string) =>
    makeService({
      invoke: async () => {
        throw rpcError(code);
      },
    });
  const byName = (code: string) =>
    makeService({
      invoke: async () => {
        throw rpcError(code);
      },
      getEntity: async () => channel(),
    });

  it("a join request awaiting approval is 'requested' (invite link and username)", async () => {
    assert.deepStrictEqual(await byInvite("INVITE_REQUEST_SENT").joinChat("https://t.me/+AbCdEf123"), {
      status: "requested",
    });
    assert.deepStrictEqual(await byName("INVITE_REQUEST_SENT").joinChat("@channel"), { status: "requested" });
  });

  it("an existing membership is 'already_member'", async () => {
    assert.deepStrictEqual(await byInvite("USER_ALREADY_PARTICIPANT").joinChat("https://t.me/+AbCdEf123"), {
      status: "already_member",
    });
  });

  it("other errors still fail", async () => {
    await assert.rejects(byName("CHANNELS_TOO_MUCH").joinChat("@channel"), /CHANNELS_TOO_MUCH/);
  });

  it("tool text names each outcome", () => {
    assert.match(joinChatText({ status: "requested" }, "@c"), /^Join request sent for @c\./);
    assert.strictEqual(joinChatText({ status: "already_member" }, "@c"), "Already a member of @c.");
    assert.strictEqual(
      joinChatText({ status: "joined", id: "7", title: "T", type: "channel" }, "@c"),
      "Joined channel: T (ID: 7)",
    );
  });
});

describe("getForumTopics on a chat without Topics", () => {
  it("returns no topics on CHANNEL_FORUM_MISSING", async () => {
    const service = makeService(
      {
        invoke: async () => {
          throw rpcError("CHANNEL_FORUM_MISSING");
        },
      },
      channel(),
    );
    assert.deepStrictEqual(await service.getForumTopics("@test"), []);
  });

  it("returns no topics for a basic group without asking Telegram", async () => {
    const group = new Api.Chat({
      id: bigInt(5),
      title: "G",
      photo: new Api.ChatPhotoEmpty(),
      participantsCount: 1,
      date: 0,
      version: 1,
    });
    const service = makeService(
      {
        invoke: async () => {
          throw new Error("unexpected call");
        },
      },
      group,
    );
    assert.deepStrictEqual(await service.getForumTopics("-5"), []);
  });

  it("still fails on other errors", async () => {
    const service = makeService(
      {
        invoke: async () => {
          throw rpcError("CHANNEL_INVALID");
        },
      },
      channel(),
    );
    await assert.rejects(service.getForumTopics("@test"), /CHANNEL_INVALID/);
  });

  it("still refuses a private chat", async () => {
    const user = new Api.User({ id: bigInt(9), accessHash: bigInt(1), firstName: "Bot", bot: true });
    const service = makeService(
      {
        invoke: async () => {
          throw new Error("unexpected call");
        },
      },
      user,
    );
    await assert.rejects(service.getForumTopics("9"), /only available in supergroups/);
  });
});

describe("pressButton when the bot does not answer in time", () => {
  it("reports timedOut after a single press, without retrying", async () => {
    let presses = 0;
    const service = makeService(
      {
        invoke: async (req: unknown) => {
          if (req instanceof Api.messages.GetBotCallbackAnswer) presses++;
          throw rpcError("BOT_RESPONSE_TIMEOUT");
        },
      },
      channel(),
    );
    const out = await service.pressButton("777", 1, { data: Buffer.from("x").toString("base64") });
    assert.strictEqual(out.timedOut, true);
    assert.strictEqual(presses, 1, "the button must be pressed exactly once");
  });
});

describe("RateLimiter and BOT_RESPONSE_TIMEOUT", () => {
  it("does not treat it as a network error to retry", async () => {
    const limiter = new RateLimiter({ maxRetries: 3, initialRetryDelay: 1, maxRequestsPerSecond: 100 });
    let calls = 0;
    await assert.rejects(
      limiter.execute(async () => {
        calls++;
        throw rpcError("BOT_RESPONSE_TIMEOUT");
      }),
      /BOT_RESPONSE_TIMEOUT/,
    );
    assert.strictEqual(calls, 1);
  });

  it("still retries a real timeout", async () => {
    const limiter = new RateLimiter({ maxRetries: 1, initialRetryDelay: 1, maxRequestsPerSecond: 100 });
    let calls = 0;
    await assert.rejects(
      limiter.execute(async () => {
        calls++;
        throw new Error("ETIMEDOUT");
      }),
    );
    assert.strictEqual(calls, 2);
  });
});

const inputChannel = new Api.InputPeerChannel({ channelId: bigInt(777), accessHash: bigInt(1) });
const inputUser = new Api.InputPeerUser({ userId: bigInt(9), accessHash: bigInt(1) });
const inputChat = new Api.InputPeerChat({ chatId: bigInt(5) });

/** A service whose chat is `peer` and whose requests all fail with `code`. */
function failingService(code: string, peer: Api.TypeInputPeer = inputChannel) {
  const requests: unknown[] = [];
  const service = makeService({
    getInputEntity: async () => peer,
    invoke: async (req: unknown) => {
      requests.push(req);
      throw rpcError(code);
    },
  });
  return { service, requests };
}

describe("getReplies on a message without a reply thread", () => {
  for (const code of ["MSG_ID_INVALID", "TOPIC_ID_INVALID"]) {
    it(`returns no replies on ${code}, asking once`, async () => {
      const { service, requests } = failingService(code);
      assert.deepStrictEqual(await service.getReplies("@test", 1), []);
      assert.strictEqual(requests.length, 1);
      assert.ok(requests[0] instanceof Api.messages.GetReplies);
    });
  }

  it("returns no replies on PEER_ID_INVALID in a private chat and Saved Messages", async () => {
    for (const peer of [inputUser, new Api.InputPeerSelf()]) {
      assert.deepStrictEqual(await failingService("PEER_ID_INVALID", peer).service.getReplies("@test", 1), []);
    }
  });

  it("still fails on PEER_ID_INVALID for a channel or a basic group and on other errors", async () => {
    for (const peer of [inputChannel, inputChat]) {
      await assert.rejects(failingService("PEER_ID_INVALID", peer).service.getReplies("@test", 1), /PEER_ID_INVALID/);
    }
    await assert.rejects(failingService("CHANNEL_PRIVATE").service.getReplies("@test", 1), /CHANNEL_PRIVATE/);
  });
});

describe("getDiscussionMessage on a post without a discussion thread", () => {
  it("returns null on MSG_ID_INVALID", async () => {
    assert.strictEqual(await failingService("MSG_ID_INVALID").service.getDiscussionMessage("@test", 1), null);
  });

  it("still fails on other errors", async () => {
    await assert.rejects(failingService("CHANNEL_PRIVATE").service.getDiscussionMessage("@test", 1), /CHANNEL_PRIVATE/);
  });
});

describe("transcribeAudio on a message without a voice", () => {
  it("returns null on MSG_VOICE_MISSING", async () => {
    assert.strictEqual(await failingService("MSG_VOICE_MISSING").service.transcribeAudio("@test", 1), null);
  });

  it("still fails on other errors", async () => {
    for (const code of ["TRANSCRIPTION_FAILED", "MSG_ID_INVALID", "PREMIUM_ACCOUNT_REQUIRED"]) {
      await assert.rejects(failingService(code).service.transcribeAudio("@test", 1), new RegExp(code));
    }
  });
});

describe("tools answer with a text instead of an error", () => {
  type Result = { isError?: boolean; content: { text: string }[] };
  type Handler = (args: Record<string, unknown>) => Promise<Result>;

  async function call(tool: string, code: string): Promise<Result> {
    const { service } = failingService(code);
    (service as unknown as { ensureConnected: () => Promise<boolean> }).ensureConnected = async () => true;
    const handlers = new Map<string, Handler>();
    const server = { registerTool: (name: string, _config: unknown, handler: Handler) => handlers.set(name, handler) };
    registerMessageTools(server as never, service);
    registerTranscribeTools(server as never, service);
    const handler = handlers.get(tool);
    assert.ok(handler, `${tool} is not registered`);
    return handler({ chatId: "@test", messageId: 1, limit: 20 });
  }

  const cases: [tool: string, code: string, text: string][] = [
    ["telegram-get-replies", "MSG_ID_INVALID", NO_REPLIES_TEXT],
    ["telegram-get-discussion-message", "MSG_ID_INVALID", NO_DISCUSSION_TEXT],
    ["telegram-transcribe-audio", "MSG_VOICE_MISSING", NOT_A_VOICE_TEXT],
    ["telegram-get-transcription", "MSG_VOICE_MISSING", NOT_A_VOICE_TEXT],
  ];
  for (const [tool, code, text] of cases) {
    it(`${tool} on ${code}`, async () => {
      const result = await call(tool, code);
      assert.ok(!result.isError);
      assert.strictEqual(result.content[0].text, text);
    });

    it(`${tool} still reports CHANNEL_PRIVATE as an error`, async () => {
      const result = await call(tool, "CHANNEL_PRIVATE");
      assert.strictEqual(result.isError, true);
      assert.match(result.content[0].text, /CHANNEL_PRIVATE/);
    });
  }
});
