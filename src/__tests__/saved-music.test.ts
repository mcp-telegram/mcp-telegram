import assert from "node:assert";
import { describe, it } from "node:test";
import bigInt from "big-integer";
import { Api } from "teleproto/tl/index.js";
import { summarizeSavedMusic } from "../telegram-client.js";

function makeDocument(id: number, attributes: Api.TypeDocumentAttribute[]): Api.Document {
  return new Api.Document({
    id: bigInt(id),
    accessHash: bigInt(id * 7),
    fileReference: Buffer.from([1, 2, 3]),
    date: 1710000000,
    mimeType: "audio/mpeg",
    size: bigInt(4096 + id),
    dcId: 2,
    attributes,
  });
}

describe("summarizeSavedMusic", () => {
  it("maps audio attributes to title, performer and duration", () => {
    const doc = makeDocument(55, [
      new Api.DocumentAttributeAudio({ duration: 197, title: "Summertime", performer: "Mareux" }),
      new Api.DocumentAttributeFilename({ fileName: "mareux.mp3" }),
    ]);
    const out = summarizeSavedMusic(new Api.users.SavedMusic({ count: 1, documents: [doc] }), 0);

    assert.deepStrictEqual(out.tracks, [
      {
        id: "55",
        mimeType: "audio/mpeg",
        size: "4151",
        title: "Summertime",
        performer: "Mareux",
        duration: 197,
        fileName: "mareux.mp3",
      },
    ]);
  });

  it("falls back to fileName when no audio attribute is present", () => {
    const doc = makeDocument(3, [new Api.DocumentAttributeFilename({ fileName: "unknown.flac" })]);
    const [track] = summarizeSavedMusic(new Api.users.SavedMusic({ count: 1, documents: [doc] }), 0).tracks;

    assert.strictEqual(track.fileName, "unknown.flac");
    assert.strictEqual(track.title, undefined);
    assert.strictEqual(track.performer, undefined);
    assert.strictEqual(track.duration, undefined);
  });

  it("stringifies id and size so JSON.stringify does not emit empty objects", () => {
    const doc = makeDocument(9, []);
    const json = JSON.parse(
      JSON.stringify(summarizeSavedMusic(new Api.users.SavedMusic({ count: 1, documents: [doc] }), 0)),
    );

    assert.strictEqual(json.tracks[0].id, "9");
    assert.strictEqual(json.tracks[0].size, "4105");
  });

  it("emits nextOffset while the page ends before count", () => {
    const docs = [makeDocument(1, []), makeDocument(2, [])];
    const out = summarizeSavedMusic(new Api.users.SavedMusic({ count: 5, documents: docs }), 1);

    assert.strictEqual(out.nextOffset, 3);
  });

  it("omits nextOffset at the list boundary", () => {
    const docs = [makeDocument(1, []), makeDocument(2, [])];
    const out = summarizeSavedMusic(new Api.users.SavedMusic({ count: 4, documents: docs }), 2);

    assert.strictEqual(out.nextOffset, undefined);
    assert.strictEqual("nextOffset" in out, false);
  });

  it("maps a notModified response to the reported count and no tracks", () => {
    const out = summarizeSavedMusic(new Api.users.SavedMusicNotModified({ count: 6 }), 0);

    assert.strictEqual(out.count, 6);
    assert.deepStrictEqual(out.tracks, []);
    assert.strictEqual(out.notModified, true);
    // Nothing was consumed, so the cursor stays at the requested offset.
    assert.strictEqual(out.nextOffset, 0);
  });
});
