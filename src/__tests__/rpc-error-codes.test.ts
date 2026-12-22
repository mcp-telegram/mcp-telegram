import assert from "node:assert";
import { describe, it } from "node:test";
import bigInt from "big-integer";
import { RPCMessageToError } from "teleproto/errors/index.js";
import { Api } from "teleproto/tl/index.js";
import { mapMediaError } from "../media-transfer.js";
import { TelegramService, withRpcCode, withRpcCodes } from "../telegram-client.js";
import { fail } from "../tools/shared.js";

/**
 * teleproto turns a known RPC error into a class whose message is only a description, with the
 * code left in `errorMessage`; GramJS put the code in the message. These tests use the real
 * conversion (RPCMessageToError), not `new Error("CODE")`, which hid the difference.
 */
function rpcError(code: number, message: string, request: Api.AnyRequest = new Api.help.GetConfig()) {
  return RPCMessageToError(new Api.RpcError({ errorCode: code, errorMessage: message }), request);
}

describe("withRpcCode", () => {
  it("puts the code back in front of teleproto's description", () => {
    const e = withRpcCode(
      rpcError(400, "CHAT_ADMIN_REQUIRED", new Api.stats.GetBroadcastStats({ channel: new Api.InputChannelEmpty() })),
    );
    assert.match(e.message, /^400: CHAT_ADMIN_REQUIRED \(caused by stats\.GetBroadcastStats\) - .*admin/);
    assert.strictEqual(e.errorMessage, "CHAT_ADMIN_REQUIRED");
  });

  it("leaves a message that already carries the code, and non-RPC errors, unchanged", () => {
    const generic = rpcError(400, "SOME_UNKNOWN_CODE_XYZ");
    const before = generic.message;
    assert.strictEqual(withRpcCode(generic).message, before);
    const plain = new Error("boom");
    assert.strictEqual(withRpcCode(plain).message, "boom");
  });

  it("wraps every invoke of a client, keeping the error class", async () => {
    const client = withRpcCodes({
      invoke: async () => {
        throw rpcError(420, "FLOOD_WAIT_7");
      },
    });
    await assert.rejects(client.invoke(), (e: Error & { seconds?: number }) => {
      assert.strictEqual(e.message, "A wait of 7 seconds is required (caused by help.GetConfig) (FLOOD_WAIT_7)");
      assert.strictEqual(e.seconds, 7);
      return true;
    });
  });

  it("is applied to the clients the service builds", () => {
    const service = new TelegramService(1, "hash");
    const create = (
      service as unknown as { createClient: (s: unknown) => { invoke: unknown; destroy(): Promise<void> } }
    ).createClient;
    return import("teleproto/sessions/index.js").then(async ({ StringSession }) => {
      const client = create.call(service, new StringSession(""));
      const { TelegramClient } = await import("teleproto");
      assert.notStrictEqual(client.invoke, TelegramClient.prototype.invoke);
      await client.destroy();
    });
  });
});

describe("waits keep GramJS's wording and are retried", () => {
  it("SLOWMODE_WAIT is waited out and retried, like a flood wait", async () => {
    const { RateLimiter } = await import("../rate-limiter.js");
    const limiter = new RateLimiter({ maxRetries: 2, maxRequestsPerSecond: 100 });
    let calls = 0;
    const result = await limiter.execute(async () => {
      calls++;
      // Raw teleproto error, no withRpcCode: only the code identifies the wait.
      const send = new Api.messages.SendMessage({ peer: new Api.InputPeerSelf(), message: "x", randomId: bigInt(1) });
      if (calls === 1) throw rpcError(420, "SLOWMODE_WAIT_0", send);
      return 42;
    }, "sendMessage");
    assert.strictEqual(result, 42);
    assert.strictEqual(calls, 2);
  });

  it("a slow mode wait keeps GramJS's wording", () => {
    const send = new Api.messages.SendMedia({
      peer: new Api.InputPeerSelf(),
      media: new Api.InputMediaEmpty(),
      message: "",
      randomId: bigInt(1),
    });
    const e = withRpcCode(rpcError(420, "SLOWMODE_WAIT_65", send));
    assert.strictEqual(
      e.message,
      "A wait of 65 seconds is required before sending another message in this chat (caused by messages.SendMedia) (SLOWMODE_WAIT_65)",
    );
  });

  it("a flood wait reads as before, with the code appended", () => {
    const e = withRpcCode(rpcError(420, "FLOOD_WAIT_65", new Api.messages.ImportChatInvite({ hash: "x" })));
    assert.strictEqual(
      e.message,
      "A wait of 65 seconds is required (caused by messages.ImportChatInvite) (FLOOD_WAIT_65)",
    );
  });
});

describe("tool paths that read RPC codes", () => {
  it("file transfer errors, which bypass invoke, keep the code too", () => {
    const req = new Api.upload.SaveFilePart({ fileId: bigInt(1), filePart: 0, bytes: Buffer.alloc(0) });
    const tool = fail(rpcError(400, "FILE_PART_SIZE_INVALID", req));
    assert.match(tool.content[0].text, /^Error: 400: FILE_PART_SIZE_INVALID \(caused by upload\.SaveFilePart\) - /);
    const download = mapMediaError(
      rpcError(
        401,
        "SESSION_REVOKED",
        new Api.upload.GetFile({
          location: new Api.InputPhotoFileLocation({
            id: bigInt(1),
            accessHash: bigInt(1),
            fileReference: Buffer.alloc(0),
            thumbSize: "m",
          }),
          offset: bigInt(0),
          limit: 1024,
        }),
      ),
    );
    assert.match(download.message, /SESSION_REVOKED/);
    assert.strictEqual((download.cause as { errorMessage?: string }).errorMessage, "SESSION_REVOKED");
  });

  it("tool errors show the code to the user", () => {
    const res = fail(withRpcCode(rpcError(403, "USER_PRIVACY_RESTRICTED")));
    assert.match(res.content[0].text, /USER_PRIVACY_RESTRICTED/);
  });

  it("an unread outgoing message is not an error, with the real teleproto error", async () => {
    const service = new TelegramService(1, "hash");
    const internals = service as unknown as {
      client: unknown;
      connected: boolean;
      resolvePeer: (id: string) => Promise<unknown>;
    };
    internals.client = {
      invoke: async (req: Api.AnyRequest) => {
        throw rpcError(400, "MESSAGE_NOT_READ_YET", req);
      },
    };
    internals.connected = true;
    internals.resolvePeer = async () => new Api.InputPeerUser({ userId: bigInt(1), accessHash: bigInt(2) });
    assert.deepStrictEqual(await service.getOutboxReadDate("1", 5), { readAt: null });
  });
});
