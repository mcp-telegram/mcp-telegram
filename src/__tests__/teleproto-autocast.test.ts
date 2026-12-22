import assert from "node:assert";
import { after, describe, it } from "node:test";
import bigInt from "big-integer";
import { TelegramClient } from "teleproto";
import { StringSession } from "teleproto/sessions/index.js";
import { Api } from "teleproto/tl/index.js";
import * as Utils from "teleproto/Utils.js";

/**
 * Several tools pass a bare InputPeer or a Channel entity where the TL schema wants
 * InputNotifyPeer, InputDialogPeer or InputPeer, and rely on teleproto's `resolve()` step to
 * cast it before serialization. Unit tests stub `invoke`, so they never reach that step; this
 * runs the same `resolve()` + `getBytes()` a real invoke does, without a network connection.
 */
const client = new TelegramClient(new StringSession(""), 1, "hash", { connectionRetries: 0 });
after(() => client.destroy());

const channel = new Api.Channel({
  id: bigInt(777),
  title: "Forum",
  photo: new Api.ChatPhotoEmpty(),
  date: 0,
  accessHash: bigInt(42),
  forum: true,
} as ConstructorParameters<typeof Api.Channel>[0]);
const inputPeer = new Api.InputPeerChannel({ channelId: bigInt(777), accessHash: bigInt(42) });

async function resolved<T extends { resolve: (...args: never[]) => Promise<unknown>; getBytes: () => Buffer }>(
  request: T,
): Promise<T> {
  await (request.resolve as unknown as (c: unknown, u: unknown) => Promise<void>)(client, Utils);
  assert.ok(request.getBytes().length > 0);
  return request;
}

describe("teleproto casts peers before serialization", () => {
  it("wraps an InputPeer into InputNotifyPeer for account.updateNotifySettings", async () => {
    const req = await resolved(
      new Api.account.UpdateNotifySettings({ peer: inputPeer, settings: new Api.InputPeerNotifySettings({}) }),
    );
    assert.ok(req.peer instanceof Api.InputNotifyPeer);
  });

  it("wraps an InputPeer into InputDialogPeer for pin and mark-unread", async () => {
    const pin = await resolved(new Api.messages.ToggleDialogPin({ peer: inputPeer, pinned: true }));
    const unread = await resolved(new Api.messages.MarkDialogUnread({ peer: inputPeer, unread: true }));
    assert.ok(pin.peer instanceof Api.InputDialogPeer);
    assert.ok(unread.peer instanceof Api.InputDialogPeer);
  });

  it("turns a Channel entity into InputPeerChannel for the messages.* forum requests", async () => {
    const requests = [
      new Api.messages.GetForumTopics({ peer: channel, limit: 1, offsetDate: 0, offsetId: 0, offsetTopic: 0 }),
      new Api.messages.CreateForumTopic({ peer: channel, title: "t", randomId: bigInt(1) }),
      new Api.messages.EditForumTopic({ peer: channel, topicId: 2, title: "t" }),
      new Api.messages.DeleteTopicHistory({ peer: channel, topMsgId: 2 }),
    ];
    for (const req of requests) {
      await resolved(req);
      assert.ok(req.peer instanceof Api.InputPeerChannel, req.className);
    }
  });
});
