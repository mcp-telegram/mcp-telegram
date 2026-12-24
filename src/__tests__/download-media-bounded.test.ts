import assert from "node:assert/strict";
import { describe, it } from "node:test";
import bigInt from "big-integer";
import type { Api } from "teleproto/tl/index.js";
import { TelegramService } from "../telegram-client.js";

function makeService({
  size = 5,
  full = Buffer.from("OggS!"),
  thumb,
  thumbs = thumb ? [{ className: "PhotoSize", size: 3 }] : [],
  inWebPage = false,
  progress = 0,
  onDownload,
}: {
  size?: number;
  full?: Buffer;
  thumb?: Buffer;
  thumbs?: { className: string; size?: number; sizes?: number[] }[];
  inWebPage?: boolean;
  progress?: number;
  onDownload?: () => void;
} = {}) {
  let calls = 0;
  const svc = new TelegramService(1, "hash");
  const document = {
    size: { toString: () => String(size) },
    mimeType: "audio/ogg",
    attributes: [{ fileName: "voice.ogg" }],
    thumbs,
  };
  const fake = {
    getMessages: async () => [{ media: inWebPage ? { webpage: { document } } : { document } }],
    downloadMedia: async (
      _m: unknown,
      opts?: { thumb?: number; progressCallback?: (n: { toString(): string }) => void },
    ) => {
      calls++;
      onDownload?.();
      if (opts?.thumb !== undefined) return thumb;
      opts?.progressCallback?.({ toString: () => String(progress) });
      return full;
    },
  };
  // SAFETY: fake has exactly the methods exercised by this media path; no
  // network is connected and the service's private state is only set in tests.
  const internals = svc as unknown as { client: unknown; connected: boolean };
  internals.client = fake;
  internals.connected = true;
  return { svc, calls: () => calls };
}

describe("downloadMediaBounded", () => {
  it("rejects document size before native download/allocation", async () => {
    const f = makeService({ size: 100 });
    await assert.rejects(() => f.svc.downloadMediaBounded("@chat", 1, { maxBytes: 10 }), /exceeds/);
    assert.equal(f.calls(), 0);
  });
  it("allows a cheap thumbnail of a large document, but bounds fallback to the original", async () => {
    const cheap = makeService({ size: 100, thumb: Buffer.from([0xff, 0xd8, 0xff]) });
    const result = await cheap.svc.downloadMediaBounded("@chat", 1, { maxBytes: 10, thumb: 0 });
    assert.equal(result.isThumb, true);
    assert.equal(result.mimeType, "image/jpeg");
    const missing = makeService({ size: 100 });
    await assert.rejects(() => missing.svc.downloadMediaBounded("@chat", 1, { maxBytes: 10, thumb: 0 }), /exceeds/);
    assert.equal(missing.calls(), 0, "no thumbnail to fetch, and the full download was denied up front");
  });
  it("never sends a thumb request for a document without a thumbnail at that index", async () => {
    // teleproto would download the ORIGINAL under such a request and allocate doc.size first.
    const outlineOnly = makeService({ size: 9_876_543, thumbs: [{ className: "PhotoPathSize" }] });
    await assert.rejects(() => outlineOnly.svc.downloadMediaBounded("@chat", 1, { maxBytes: 10, thumb: 0 }), /exceeds/);
    assert.equal(outlineOnly.calls(), 0);
    const small = makeService({ size: 5, thumbs: [] });
    const result = await small.svc.downloadMediaBounded("@chat", 1, { maxBytes: 10, thumb: 0 });
    assert.equal(result.isThumb, false, "the original was served, not a thumbnail");
  });
  it("treats an empty thumbnail as missing", async () => {
    // PhotoSizeEmpty makes teleproto fetch and reserve the original under a thumb request.
    for (const t of [{ className: "PhotoSizeEmpty" }]) {
      const f = makeService({ size: 9_876_543, thumbs: [t] });
      await assert.rejects(() => f.svc.downloadMediaBounded("@chat", 1, { maxBytes: 10, thumb: 0 }), /exceeds/);
      assert.equal(f.calls(), 0, t.className);
    }
  });
  it("fetches a progressive thumbnail itself, sized by its largest scan, not by the original", async () => {
    let calls = 0;
    const requests: { location: Api.InputDocumentFileLocation; fileSize?: { toString(): string } }[] = [];
    const svc = new TelegramService(1, "hash");
    const document = {
      id: bigInt(1),
      accessHash: bigInt(2),
      fileReference: Buffer.from([7]),
      dcId: 4,
      size: { toString: () => "9876543" },
      thumbs: [{ className: "PhotoSizeProgressive", type: "y", sizes: [101, 234] }],
    };
    const internals = svc as unknown as { client: unknown; connected: boolean };
    internals.client = {
      getMessages: async () => [{ media: { document } }],
      downloadMedia: async () => {
        calls++;
        return Buffer.alloc(9_876_543);
      },
      downloadFile: async (location: Api.InputDocumentFileLocation, params: { fileSize?: { toString(): string } }) => {
        requests.push({ location, fileSize: params.fileSize });
        return Buffer.from([0xff, 0xd8, 0xff]);
      },
    };
    internals.connected = true;
    const result = await svc.downloadMediaBounded("@chat", 1, { maxBytes: 950_000, thumb: 0 });
    assert.equal(result.isThumb, true);
    assert.equal(calls, 0, "the original was never requested");
    assert.equal(requests.length, 1);
    assert.equal(requests[0].location.thumbSize, "y");
    assert.equal(requests[0].fileSize?.toString(), "234");
  });
  it("bounds a regular thumbnail by its own size before fetching it", async () => {
    const f = makeService({ size: 5, thumbs: [{ className: "PhotoSize", size: 12_456 }] });
    await assert.rejects(() => f.svc.downloadMediaBounded("@chat", 1, { maxBytes: 10, thumb: 0 }), /exceeds/);
    assert.equal(f.calls(), 0);
  });
  it("picks by teleproto's size order, not list order", async () => {
    // Index 0 is the smallest after sorting: the 3-byte size, not the 12 KiB one listed first.
    const f = makeService({
      size: 9_876_543,
      thumb: Buffer.from([0xff, 0xd8, 0xff]),
      thumbs: [
        { className: "PhotoSize", size: 12_456 },
        { className: "PhotoSize", size: 3 },
      ],
    });
    const result = await f.svc.downloadMediaBounded("@chat", 1, { maxBytes: 10, thumb: 0 });
    assert.equal(result.isThumb, true);
  });
  it("bounds an inline (cached) thumbnail by its bytes too", async () => {
    const f = makeService({
      size: 5,
      thumbs: [{ className: "PhotoCachedSize", bytes: Buffer.alloc(12_456) } as never],
    });
    await assert.rejects(() => f.svc.downloadMediaBounded("@chat", 1, { maxBytes: 10, thumb: 0 }), /exceeds/);
    assert.equal(f.calls(), 0);
  });
  it("sizes a stripped thumbnail exactly as teleproto expands it", async () => {
    // 10 bytes starting with 0x01 become a 632-byte JPEG.
    const stripped = { className: "PhotoStrippedSize", bytes: Buffer.from([1, 18, 18, 0, 1, 2, 3, 4, 5, 6]) } as never;
    const fits = makeService({ size: 5, thumb: Buffer.from([0xff, 0xd8, 0xff]), thumbs: [stripped] });
    assert.equal((await fits.svc.downloadMediaBounded("@chat", 1, { maxBytes: 632, thumb: 0 })).isThumb, true);
    const tooBig = makeService({ size: 5, thumbs: [stripped] });
    await assert.rejects(() => tooBig.svc.downloadMediaBounded("@chat", 1, { maxBytes: 631, thumb: 0 }), /exceeds/);
  });
  it("never passes a non-index thumb value to teleproto", async () => {
    for (const thumb of [-1, 0.5]) {
      const f = makeService({ size: 9_876_543, thumbs: [{ className: "PhotoSize", size: 3 }] });
      await assert.rejects(() => f.svc.downloadMediaBounded("@chat", 1, { maxBytes: 10, thumb }), /exceeds/);
      assert.equal(f.calls(), 0, String(thumb));
    }
  });
  it("checks the size of a document inside a link preview before downloading", async () => {
    const f = makeService({ size: 9_876_543, inWebPage: true });
    await assert.rejects(() => f.svc.downloadMediaBounded("@chat", 1, { maxBytes: 10 }), /exceeds/);
    assert.equal(f.calls(), 0);
  });
  it("guards actual chunk progress even when metadata understates the size", async () => {
    const f = makeService({ size: 1, progress: 20 });
    await assert.rejects(() => f.svc.downloadMediaBounded("@chat", 1, { maxBytes: 10 }), /exceeds/);
  });
  it("checks final cached bytes when native download doesn't invoke progress", async () => {
    const f = makeService({ size: 1, full: Buffer.alloc(20) });
    await assert.rejects(() => f.svc.downloadMediaBounded("@chat", 1, { maxBytes: 10 }), /exceeds/);
  });
  it("returns filename and honors cancellation before and after IO", async () => {
    const f = makeService();
    const result = await f.svc.downloadMediaBounded("@chat", 1, { maxBytes: 10 });
    assert.equal(result.fileName, "voice.ogg");
    assert.equal(result.mimeType, "audio/ogg");
    const controller = new AbortController();
    controller.abort(new Error("cancelled"));
    const aborted = makeService();
    await assert.rejects(
      () => aborted.svc.downloadMediaBounded("@chat", 1, { maxBytes: 10, signal: controller.signal }),
      /cancelled/,
    );
    assert.equal(aborted.calls(), 0);
    const duringIo = new AbortController();
    const later = makeService({ onDownload: () => duringIo.abort(new Error("cancelled during IO")) });
    const inFlight = later.svc.downloadMediaBounded("@chat", 1, { maxBytes: 10, signal: duringIo.signal });
    await assert.rejects(() => inFlight, /cancelled during IO/);
    assert.equal(later.calls(), 1);
  });
  it("rejects nonsensical limits", async () => {
    for (const maxBytes of [0, -1, 1.5, NaN, Infinity]) {
      const f = makeService();
      await assert.rejects(() => f.svc.downloadMediaBounded("@chat", 1, { maxBytes }), /positive safe integer/);
      assert.equal(f.calls(), 0);
    }
  });
});

describe("downloadMediaBounded for photos", () => {
  function photoService(sizes: { className: string; size?: number; sizes?: number[] }[], inWebPage = false) {
    let calls = 0;
    const svc = new TelegramService(1, "hash");
    const photo = { sizes };
    const internals = svc as unknown as { client: unknown; connected: boolean };
    internals.client = {
      getMessages: async () => [{ media: inWebPage ? { webpage: { photo } } : { photo } }],
      downloadMedia: async () => {
        calls++;
        return Buffer.from([0xff, 0xd8, 0xff]);
      },
    };
    internals.connected = true;
    return { svc, calls: () => calls };
  }
  it("bounds the largest size (progressive included) before the full download", async () => {
    const f = photoService([{ className: "PhotoSizeProgressive", sizes: [100, 12_345] }]);
    await assert.rejects(() => f.svc.downloadMediaBounded("@chat", 1, { maxBytes: 10 }), /exceeds/);
    assert.equal(f.calls(), 0);
    const preview = photoService([{ className: "PhotoSize", size: 12_345 }], true);
    await assert.rejects(() => preview.svc.downloadMediaBounded("@chat", 1, { maxBytes: 10 }), /exceeds/);
    assert.equal(preview.calls(), 0);
  });
  it("fetches a small photo size within the limit", async () => {
    const f = photoService([
      { className: "PhotoSize", size: 3 },
      { className: "PhotoSize", size: 12_345 },
    ]);
    const result = await f.svc.downloadMediaBounded("@chat", 1, { maxBytes: 10, thumb: 0 });
    assert.equal(result.isThumb, true);
  });
});

describe('thumb: "preview"', () => {
  type Size = {
    className: string;
    type: string;
    size?: number;
    sizes?: number[];
    bytes?: Buffer;
    w?: number;
    h?: number;
  };
  // As Telegram sends them: the placeholder carries its bytes and no dimensions.
  const stripped: Size = { className: "PhotoStrippedSize", type: "i", bytes: Buffer.from([1, 40, 39, 0]) };
  const outline: Size = { className: "PhotoPathSize", type: "j", bytes: Buffer.alloc(9) };
  const size = (type: string, w: number, h: number, bytes: number): Size => ({
    className: "PhotoSize",
    type,
    w,
    h,
    size: bytes,
  });
  const s = size("s", 100, 97, 1_500);
  const m = size("m", 320, 312, 21_000);
  const x = size("x", 800, 779, 80_000);
  const y: Size = { className: "PhotoSizeProgressive", type: "y", w: 1280, h: 1247, sizes: [9_000, 160_000] };

  /** Which of the given sizes is asked for, by teleproto's own order. */
  async function picked(media: object): Promise<number | undefined> {
    let index: number | undefined;
    const svc = new TelegramService(1, "hash");
    const internals = svc as unknown as { client: unknown; connected: boolean };
    internals.client = {
      getMessages: async () => [{ media }],
      downloadMedia: async (_m: unknown, opts: { thumb?: number }) => {
        index = opts.thumb;
        return Buffer.from([0xff, 0xd8, 0xff]);
      },
    };
    internals.connected = true;
    await svc.downloadMediaBounded("@chat", 1, { maxBytes: 950_000, thumb: "preview" });
    return index;
  }

  it("skips the blurred placeholder and sizes too small to make anything out", async () => {
    assert.equal(await picked({ photo: { sizes: [stripped, m, x, y] } }), 1);
    assert.equal(await picked({ photo: { sizes: [y, x, m, s, stripped] } }), 2);
    assert.equal(await picked({ photo: { sizes: [stripped, x, y] } }), 1);
  });

  it("takes the frame of a video, not an animated version", async () => {
    const document = { size: { toString: () => "18000000" }, thumbs: [stripped, m] };
    assert.equal(await picked({ document }), 1);
    const videoSizes = [{ className: "VideoSize", type: "u", w: 800, h: 800, size: 30_000 }];
    assert.equal(await picked({ photo: { sizes: [stripped, s, x], videoSizes } }), 3);
  });

  it("takes the largest there is when all are small", async () => {
    // A sticker: an outline and one picture.
    const sticker = { size: { toString: () => "8000" }, thumbs: [outline, size("m", 128, 128, 3_000)] };
    assert.equal(await picked({ document: sticker }), 0);
    assert.equal(await picked({ photo: { sizes: [stripped, s] } }), 1);
    assert.equal(await picked({ photo: { sizes: [stripped] } }), 0);
    const empty: Size = { className: "PhotoSizeEmpty", type: "m" };
    assert.equal(await picked({ document: { size: { toString: () => "8000" }, thumbs: [empty, stripped] } }), 1);
    const videoSizes = [{ className: "VideoSizeEmojiMarkup" }];
    assert.equal(await picked({ photo: { sizes: [stripped], videoSizes } }), 1);
  });

  it("fetches the original when there is no picture at all", async () => {
    assert.equal(await picked({ document: { size: { toString: () => "100" }, thumbs: [] } }), undefined);
  });
});

describe("media teleproto refuses to download", () => {
  it("keeps the coded MEDIA_UNAVAILABLE error GramJS-era callers handle", async () => {
    const svc = new TelegramService(1, "hash");
    const internals = svc as unknown as { client: unknown; connected: boolean };
    internals.client = {
      getMessages: async () => [{ media: { className: "MessageMediaStory" } }],
      downloadMedia: async () => {
        throw new Error("Cannot download media of type MessageMediaStory");
      },
    };
    internals.connected = true;
    await assert.rejects(
      () => svc.downloadMediaBounded("@chat", 1, { maxBytes: 10 }),
      (e: Error & { code?: string }) => {
        assert.equal(e.name, "TelegramMediaError");
        assert.equal(e.code, "MEDIA_UNAVAILABLE");
        assert.match(e.message, /^Telegram returned no bytes for this media/);
        return true;
      },
    );
  });
});
