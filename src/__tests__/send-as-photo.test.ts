import assert from "node:assert/strict";
import { describe, it } from "node:test";
import bigInt from "big-integer";
import { sendFile } from "teleproto/client/uploads.js";
import * as rpc from "teleproto/errors/RPCErrorList.js";
import { BinaryReader } from "teleproto/extensions/BinaryReader.js";
import { MarkdownParser } from "teleproto/extensions/markdown.js";
import { Api } from "teleproto/tl/index.js";
import { RateLimiter } from "../rate-limiter.js";
import { TelegramService } from "../telegram-client.js";

// Down to the requests: teleproto's own sendFile runs for documents, and photos are published by the core.

const JPEG = Buffer.from([0xff, 0xd8, 0xff]);
const PNG = Buffer.from("89504e470d0a1a0a", "hex");
const WEBP = Buffer.from("RIFF0000WEBP");
const PDF = Buffer.from("%PDF-1.7");
const MAX_PHOTO = 10 * 1024 * 1024;

type Publish = Api.messages.SendMedia | Api.messages.SendMultiMedia;
type Coded = Error & { code?: unknown };

/** Random IDs of a publication, as Telegram reads them off the wire. */
function randomIdsOf(request: Publish): bigInt.BigInteger[] {
  const read = new BinaryReader(request.getBytes()).tgReadObject() as Publish;
  return read instanceof Api.messages.SendMultiMedia
    ? read.multiMedia.map((m) => m.randomId as bigInt.BigInteger)
    : [read.randomId as bigInt.BigInteger];
}

function setup(onPublish: (request: Publish, n: number) => void = () => {}, onUpload: (n: number) => void = () => {}) {
  const published: Publish[] = [];
  const retries: unknown[] = [];
  const prepared: Api.TypeInputMedia[] = [];
  const client = {
    parseMode: MarkdownParser,
    getInputEntity: async () => new Api.InputPeerSelf(),
    buildReplyMarkup: () => undefined,
    sendFile: (peer: unknown, params: unknown) => sendFile(client as never, peer as never, params as never),
    _getResponseMessage: (_ids: unknown, result: unknown) => result,
    destroy: async () => {},
    invoke: async (request: unknown, _dcId?: number, options?: { maxRetryCount?: number }) => {
      if (request instanceof Api.upload.SaveFilePart || request instanceof Api.upload.SaveBigFilePart) return true;
      if (request instanceof Api.messages.UploadMedia) {
        prepared.push(request.media);
        onUpload(prepared.length);
        const id = bigInt(prepared.length);
        const fileReference = Buffer.from([1]);
        return new Api.MessageMediaPhoto({
          photo: new Api.Photo({ id, accessHash: bigInt(1), fileReference, date: 0, sizes: [], dcId: 2 }),
        });
      }
      const publish = request as Publish;
      published.push(publish);
      retries.push(options?.maxRetryCount);
      onPublish(publish, published.length);
      // Out of order, with an update of something else among them.
      const updates = randomIdsOf(publish).map((randomId, i) => new Api.UpdateMessageID({ id: 101 + i, randomId }));
      return new Api.Updates({
        updates: [...updates.reverse(), new Api.UpdateMessageID({ id: 7, randomId: bigInt(7) })],
        users: [],
        chats: [],
        date: 0,
        seq: 0,
      });
    },
  };
  const service = new TelegramService(1, "hash");
  const rateLimiter = new RateLimiter({ initialRetryDelay: 1, maxRequestsPerSecond: 1000 });
  Object.assign(service, { client, connected: true, rateLimiter });
  const upload = (bytes: Buffer, name = "scan.pdf") =>
    service.uploadStream(
      (async function* () {
        yield bytes;
      })(),
      bytes.length,
      name,
    );
  const photo = async (bytes = JPEG) => service.sendFile("me", await upload(bytes), "Look", { asPhoto: true });
  const album = async (files: Buffer[], opts: Parameters<TelegramService["sendAlbum"]>[2] = {}) => {
    const items = await Promise.all(files.map(async (f) => ({ filePath: await upload(f), caption: "own" })));
    return service.sendAlbum("me", items, { asPhotos: true, caption: "Trip", ...opts });
  };
  return { service, client, published, retries, prepared, upload, photo, album };
}

describe("an uploaded image as a photo", () => {
  it("goes as a photo by its bytes, whatever its name; without the option as a document", async () => {
    for (const bytes of [JPEG, PNG, WEBP]) {
      const f = setup();
      await f.photo(bytes);
      const sent = f.published[0] as Api.messages.SendMedia;
      assert.ok(f.prepared[0] instanceof Api.InputMediaUploadedPhoto);
      assert.ok(sent.media instanceof Api.InputMediaPhoto);
      assert.equal(sent.message, "Look");
      await f.service.sendFile("me", await f.upload(bytes, "a.jpg"));
      const document = (f.published[1] as Api.messages.SendMedia).media;
      assert.ok(document instanceof Api.InputMediaUploadedDocument);
      assert.equal((document.file as Api.InputFile).name, "a.jpg");
    }
  });

  it("an album of them is one group of photos with its captions, reply and topic", async () => {
    const f = setup();
    assert.deepEqual(await f.album([JPEG, WEBP]), { ids: [101, 102] });
    assert.ok(f.prepared.every((m) => m instanceof Api.InputMediaUploadedPhoto));
    const sent = f.published[0] as Api.messages.SendMultiMedia;
    assert.deepEqual(
      sent.multiMedia.map((m) => [m.message, (m.media as Api.InputMediaPhoto).id instanceof Api.InputPhoto]),
      [
        ["Trip", true],
        ["own", true],
      ],
    );
    assert.equal(sent.replyTo, undefined);
    await f.album([JPEG, PNG], { caption: "<i>X</i>", parseMode: "html", replyTo: 7, topicId: 42 });
    const second = f.published[1] as Api.messages.SendMultiMedia;
    assert.equal(second.multiMedia[0]?.message, "X");
    assert.ok(second.multiMedia[0]?.entities?.[0] instanceof Api.MessageEntityItalic);
    const reply = second.replyTo as Api.InputReplyToMessage;
    assert.deepEqual([reply.replyToMsgId, reply.topMsgId], [7, 42]);
  });

  it("takes 10 MiB and refuses one byte more, or another kind of file, before publishing", async () => {
    const big = Buffer.alloc(MAX_PHOTO + 1);
    PNG.copy(big);
    const f = setup();
    await f.photo(big.subarray(0, -1));
    assert.equal(f.published.length, 1);
    const refused = (e: Coded) => e.code === "NOT_A_PHOTO" && e.message.includes('"scan.pdf"');
    for (const bad of [big, PDF]) {
      await assert.rejects(f.photo(bad), refused);
      await assert.rejects(f.album([JPEG, bad]), refused);
    }
    assert.equal(f.published.length, 1);
    assert.equal(f.prepared.length, 1);
  });

  it("does not take a local path, alone or among uploaded files", async () => {
    const f = setup();
    const local = "/tmp/y.jpg";
    await assert.rejects(f.service.sendFile("me", local, undefined, { asPhoto: true }), /not a local path/);
    const items = [{ filePath: await f.upload(JPEG) }, { filePath: local }];
    await assert.rejects(f.service.sendAlbum("me", items, { asPhotos: true }), /not a local path/);
    assert.equal(f.published.length, 0);
  });
});

describe("a photo is never sent twice", () => {
  it("an album that is not confirmed in full is unconfirmed", async () => {
    for (const [photos, confirmed] of [
      [2, 0],
      [2, 1],
      [3, 2],
      [10, 9],
    ]) {
      const f = setup();
      const invoke = f.client.invoke;
      f.client.invoke = async (...args: Parameters<typeof invoke>) => {
        const answer = await invoke(...args);
        if (answer instanceof Api.Updates) answer.updates = answer.updates.slice(0, confirmed);
        return answer;
      };
      const album = f.album(Array.from({ length: photos }, () => JPEG));
      await assert.rejects(album, (e: Coded) => e.code === "SEND_UNCONFIRMED", `${confirmed} of ${photos}`);
      assert.equal(f.published.length, 1);
    }
  });

  for (const kind of ["photo", "album"] as const) {
    const send = (f: ReturnType<typeof setup>) => (kind === "photo" ? f.photo() : f.album([JPEG, PNG]));
    const request = {} as never;

    it(`${kind}: no answer means unconfirmed, not another try`, async () => {
      for (const failure of [
        new rpc.TimeoutError({ request }),
        new Error("Disconnected from dc 2"),
        new Error("Maximum reconnection retries reached. Aborting!"),
        Object.assign(new Error("RPC_CALL_FAIL"), { errorMessage: "RPC_CALL_FAIL", code: 500 }),
        // The first try did arrive.
        Object.assign(new Error("RANDOM_ID_DUPLICATE"), { errorMessage: "RANDOM_ID_DUPLICATE", code: 400 }),
      ]) {
        const f = setup(() => {
          throw failure;
        });
        await assert.rejects(send(f), (e: Coded) => e.code === "SEND_UNCONFIRMED" && e.cause === failure);
        assert.equal(f.published.length, 1);
        // teleproto would repeat a server error by itself and hide it.
        assert.deepEqual(f.retries, [0]);
      }
    });

    it(`${kind}: after a flood wait the same request goes again, with the same random IDs`, async () => {
      const f = setup((_request, n) => {
        if (n === 1) throw new rpc.FloodWaitError({ request, capture: 0 } as never);
      });
      await send(f);
      const [first, second] = f.published.map((p) => randomIdsOf(p).map(String));
      assert.equal(f.published.length, 2);
      assert.deepEqual(second, first);
      assert.equal(new Set(first).size, kind === "photo" ? 1 : 2);
    });

    it(`${kind}: a failure while the photo is being made is tried again, nothing is published yet`, async () => {
      const f = setup(undefined, (n) => {
        if (n === 1) throw new rpc.TimeoutError({ request });
      });
      await send(f);
      assert.equal(f.published.length, 1);
    });

    it(`${kind}: a refusal of the image is explained, and nothing is published`, async () => {
      const outcome = async (error: Error) => {
        const f = setup(undefined, () => {
          throw error;
        });
        const e = await send(f).catch((x: unknown) => x);
        assert.equal(f.prepared.length, 1);
        assert.equal(f.published.length, 0);
        return e as Coded;
      };
      const size = await outcome(new rpc.PhotoInvalidDimensionsError({ request }));
      assert.match(size.message, /10000 pixels.*Nothing was sent/);
      const broken = await outcome(new rpc.ImageProcessFailedError({ request }));
      assert.equal(broken.code, "NOT_A_PHOTO");
      assert.ok(!broken.message.includes("10000"));
      // These do not say that the image is at fault.
      for (const error of [new rpc.PhotoSaveFileInvalidError({ request }), new rpc.MediaInvalidError({ request })]) {
        assert.equal(await outcome(error), error);
      }
    });

    it(`${kind}: a refusal to publish stays as it is`, async () => {
      const denied = Object.assign(new Error("CHAT_WRITE_FORBIDDEN"), {
        errorMessage: "CHAT_WRITE_FORBIDDEN",
        code: 403,
      });
      const f = setup(() => {
        throw denied;
      });
      assert.equal(await send(f).catch((e: unknown) => e), denied);
      assert.equal(f.published.length, 1);
    });
  }

  it("a refusal of one image leaves the whole album unsent", async () => {
    const f = setup(undefined, (n) => {
      if (n === 2) throw new rpc.PhotoInvalidDimensionsError({ request: {} as never });
    });
    await assert.rejects(f.album([JPEG, PNG]), (e: Coded) => e.code === "NOT_A_PHOTO");
    assert.equal(f.published.length, 0);
  });

  it("a connection closed while waiting for a slot is an error, not a success", async () => {
    for (const opts of [{ asPhoto: true }, {}]) {
      const f = setup();
      const file = await f.upload(JPEG);
      const pending = f.service.sendFile("me", file, undefined, opts);
      await f.service.disconnect();
      await assert.rejects(pending, /[Nn]ot connected/);
      assert.equal(f.published.length, 0);
    }
  });

  it("a connection that died before the publication is not an unknown outcome", async () => {
    const f = setup(undefined, () => {
      Object.assign(f.client, { _sender: { lifecycle: "dead", userDisconnected: true } });
    });
    await assert.rejects(f.photo(), /[Nn]ot connected/);
    assert.equal(f.prepared.length, 1);
    assert.equal(f.published.length, 0);
  });

  it("does not go out through another client that took the place of the first", async () => {
    const f = setup();
    const file = await f.upload(JPEG);
    const pending = f.service.sendFile("me", file, undefined, { asPhoto: true });
    Object.assign(f.service, { client: { ...f.client } });
    await assert.rejects(pending, /[Nn]ot connected/);
    assert.equal(f.published.length, 0);
  });
});
