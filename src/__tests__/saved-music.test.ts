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

  it("advances past DocumentEmpty entries so the cursor never repeats a page", () => {
    const page = new Api.users.SavedMusic({
      count: 3,
      documents: [new Api.DocumentEmpty({ id: bigInt(1) }), makeDocument(2, [])],
    });
    const out = summarizeSavedMusic(page, 0);
    assert.strictEqual(out.tracks.length, 1);
    assert.strictEqual(out.nextOffset, 2);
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

describe("users.getSavedMusic request", () => {
  it("serializes InputUser, offset, limit and a zero hash with the generated class", () => {
    const req = new Api.users.GetSavedMusic({ id: new Api.InputUserSelf(), offset: 10, limit: 50, hash: bigInt(0) });
    const bytes = req.getBytes();
    assert.strictEqual(bytes.readUInt32LE(0), 0x788d7fe3);
    assert.strictEqual(bytes.readUInt32LE(4), 0xf7c1b13f); // inputUserSelf
    assert.strictEqual(bytes.readInt32LE(8), 10);
    assert.strictEqual(bytes.readInt32LE(12), 50);
    assert.strictEqual(bytes.readBigInt64LE(16), 0n);
  });
});

describe("summarizeSavedMusic keeps its earlier input shape", () => {
  it("accepts { count, documents, notModified }", () => {
    // The shape callers of the ./service export passed before teleproto.
    const legacy = { count: 1, documents: [makeDocument(9, [])] };
    const out = summarizeSavedMusic(legacy, 0);
    assert.strictEqual(out.tracks.length, 1);
    assert.strictEqual(out.tracks[0].id, "9");
    assert.strictEqual(out.nextOffset, undefined);
    assert.strictEqual(summarizeSavedMusic({ count: 6, documents: [], notModified: true }, 0).notModified, true);
    // A Document object of another TL library (GramJS): same shape, not a teleproto instance.
    const foreign = {
      className: "Document",
      id: bigInt(11),
      mimeType: "audio/mpeg",
      size: bigInt(55),
      attributes: [{ className: "DocumentAttributeAudio", duration: 3, title: "T" }],
    };
    const fromForeign = summarizeSavedMusic({ count: 1, documents: [foreign] }, 0);
    assert.deepStrictEqual(fromForeign.tracks, [
      { id: "11", mimeType: "audio/mpeg", size: "55", title: "T", duration: 3 },
    ]);
  });
});
