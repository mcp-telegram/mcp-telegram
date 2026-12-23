import assert from "node:assert/strict";
import { it } from "node:test";
import bigInt from "big-integer";
import { Api } from "teleproto/tl/index.js";
import { formatJsonlRecord, formatMarkdownMessage } from "../export-format.js";
import { mediaTypeName } from "../message-media.js";
import { TelegramService } from "../telegram-client.js";
import { formatMedia } from "../tools/shared.js";

const plain = (text: string) => new Api.TextWithEntities({ text, entities: [] });

function poll(question: string, answers: string[]) {
  return new Api.MessageMediaPoll({
    poll: new Api.Poll({
      id: bigInt(1),
      hash: bigInt(0),
      question: plain(question),
      answers: answers.map((text, i) => new Api.PollAnswer({ text: plain(text), option: Buffer.from([i]) })),
    }),
    results: new Api.PollResults({}),
  });
}

async function describe(media?: Api.TypeMessageMedia) {
  const service = new TelegramService(1, "hash");
  const message = new Api.Message({
    id: 1,
    date: 1,
    peerId: new Api.PeerUser({ userId: bigInt(7) }),
    message: "",
    media,
  });
  Object.assign(service, { client: { getMessages: async () => [message] }, connected: true });
  const [read] = await service.getMessages("@alice", 1);
  return read.media;
}

it("shows a poll with its question and options", async () => {
  const media = await describe(poll("Lunch?", ["Soup", "Salad"]));
  assert.deepEqual(media, { type: "poll", title: "Lunch?", options: ["Soup", "Salad"] });
  assert.equal(formatMedia(media), ' [poll: "Lunch?" | options: "Soup", "Salad"]');
});

it("keeps the borders of options that contain separators or quotes", () => {
  const show = (options: string[]) => formatMedia({ type: "poll", title: "Q", options });
  assert.equal(show(['Tea", "Coffee', "Water"]), ' [poll: "Q" | options: "Tea\\", \\"Coffee", "Water"]');
  assert.notEqual(show(['Tea", "Coffee', "Water"]), show(["Tea", "Coffee", "Water"]));
});

it("survives an incomplete poll", async () => {
  const empty = Object.assign(poll("", []), { poll: undefined });
  assert.deepEqual(await describe(empty), { type: "poll", title: "", options: [] });
  assert.deepEqual(await describe(poll("Q", [])), { type: "poll", title: "Q", options: [] });
  assert.equal(formatMedia({ type: "poll", title: "Q", options: [] }), ' [poll: "Q"]');
});

it("exports a poll in both formats, with text that cannot leave its label", () => {
  const record = {
    id: 1,
    date: "2026-12-22T00:00:00.000Z",
    sender: "Alice",
    text: "",
    media: { type: "poll", title: "Q]\n\n### [#99]", options: ["<b>a</b>", "b]\n---\uD800"] },
  };
  assert.deepEqual(JSON.parse(formatJsonlRecord(record)).media, {
    ...record.media,
    options: ["<b>a</b>", "b]\n---\uFFFD"],
  });
  assert.equal(
    formatMarkdownMessage(record),
    "### [#1] 2026-12-22T00:00:00.000Z — Alice\n\n" +
      'Media: [poll: "Q) ### (#99)" | options: "\\<b\\>a\\</b\\>", "b) ---\uFFFD"]' +
      "\n\n---\n\n",
  );
});

it("names every kind of media Telegram has, so no message with media looks empty", async () => {
  const classes = Object.keys(Api).filter((name) => /^MessageMedia[A-Z]/.test(name) && name !== "MessageMediaEmpty");
  assert.ok(classes.length >= 18, `found only ${classes.join()}`);
  for (const name of classes) {
    const Media = Api[name as "MessageMediaGiveaway"];
    const media = name === "MessageMediaPoll" ? poll("Q", ["A"]) : Object.create(Media.prototype, {});
    media.className ??= name;
    const type = (await describe(media))?.type;
    assert.ok(type && type !== "media", `${name}: ${type}`);
  }
  assert.equal((await describe(new Api.MessageMediaDocument({})))?.type, "document");
});

it("uses readable names for types whose class name is not one", () => {
  for (const [name, label] of [
    ["GeoLive", "live location"],
    ["GiveawayResults", "giveaway results"],
    ["PaidMedia", "paid media"],
    ["ToDo", "checklist"],
    ["VideoStream", "live stream"],
  ]) {
    assert.equal(mediaTypeName({ className: `MessageMedia${name}` }), label);
  }
});

it("names a location and a contact, and leaves messages without media alone", async () => {
  const at = new Api.GeoPoint({ long: 1, lat: 2, accessHash: bigInt(0) });
  assert.deepEqual(await describe(new Api.MessageMediaGeo({ geo: at })), {
    type: "location",
    title: "2.00000, 1.00000",
  });
  assert.deepEqual(
    await describe(
      new Api.MessageMediaContact({ phoneNumber: "1", firstName: "A", lastName: "", vcard: "", userId: bigInt(0) }),
    ),
    { type: "contact", title: "A" },
  );
  assert.equal(await describe(new Api.MessageMediaEmpty()), undefined);
  assert.equal(await describe(undefined), undefined);
});
