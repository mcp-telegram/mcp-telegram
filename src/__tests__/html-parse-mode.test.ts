import assert from "node:assert";
import { describe, it } from "node:test";
import { Api } from "teleproto/tl/index.js";
import { safeMarkdownParser } from "../markdown.js";
import { TelegramService } from "../telegram-client.js";
import { safeHtmlParser, toParseMode } from "../telegram-helpers.js";

/**
 * teleproto 1.237's HTMLParser reads "< 3 and 5 >" as a tag with an empty name and drops it,
 * silently losing text that GramJS kept. Every html path goes through safeHtmlParser instead.
 */
describe("safeHtmlParser keeps comparison signs as text", () => {
  const cases: Array<[string, string]> = [
    ["<b>Check</b>: 2 < 3 and 5 > 4", "Check: 2 < 3 and 5 > 4"],
    ["<pre>1 < 2 && 2 > 1</pre>", "1 < 2 && 2 > 1"],
    ["<i>i</i> <3 you >_<", "i <3 you >_<"],
    ["&lt;tag&gt; ok", "<tag> ok"],
  ];
  for (const [html, text] of cases) {
    it(JSON.stringify(html), () => {
      assert.strictEqual(safeHtmlParser.parse(html)[0], text);
    });
  }

  it("still parses real tags and their ranges", () => {
    // Same result as GramJS: tags, ranges and entity-escaped text inside code.
    const [text, entities] = safeHtmlParser.parse("<b>Check</b>: 2 < 3 <code>a &lt; b</code>");
    assert.strictEqual(text, "Check: 2 < 3 a < b");
    assert.ok(entities[0] instanceof Api.MessageEntityBold);
    assert.deepStrictEqual([entities[0].offset, entities[0].length], [0, 5]);
    assert.ok(entities[1] instanceof Api.MessageEntityCode);
    assert.deepStrictEqual([entities[1].offset, entities[1].length], [13, 5]);
  });

  it("drops comments and declarations, as GramJS did", () => {
    assert.strictEqual(safeHtmlParser.parse("<b>Report</b><!-- internal draft -->")[0], "Report");
    assert.strictEqual(safeHtmlParser.parse("<!DOCTYPE html>2 < 3")[0], "2 < 3");
  });

  it("never lets a comment's content reach the message", () => {
    const cases: Array<[string, string]> = [
      ["<b>Report</b><!-- don't publish -->", "Report"],
      ["<b>Report</b><!-- <b>internal draft</b> -->", "Report"],
      ["A<!-- <br><3 draft -->B 2 < 3", "AB 2 < 3"],
      ["A<!-- <br><3 draft --!>B", "AB"],
      ["A<!-- unclosed <br><3 draft", "A"],
      ["a<!-->b-->c", "ab-->c"],
    ];
    for (const [html, text] of cases) assert.strictEqual(safeHtmlParser.parse(html)[0], text, html);
  });

  it("keeps comment-like text inside a quoted attribute value", () => {
    const [text, entities] = safeHtmlParser.parse('<a href="https://x.test/?q=<!--y-->">l</a>');
    assert.strictEqual(text, "l");
    assert.strictEqual((entities[0] as Api.MessageEntityTextUrl).url, "https://x.test/?q=<!--y-->");
  });

  it("finds the mailto address among other attributes and without quotes", () => {
    for (const html of [
      '<a href="mailto:one@example.org" title="Team">Support</a>',
      '<a class="x" href="mailto:one@example.org">Support</a>',
      "<a href=mailto:one@example.org>Support</a>",
    ]) {
      assert.strictEqual(safeHtmlParser.parse(html)[0], "one@example.org", html);
    }
  });

  it("reads href from the tag's own attributes, decoded", () => {
    const wrong = '<a title="Contact href=mailto:wrong@example.org" href="mailto:right@example.org">Support</a>';
    assert.strictEqual(safeHtmlParser.parse(wrong)[0], "right@example.org");
    const web = '<a title="href=mailto:wrong@example.org" href="https://example.org">Support</a>';
    const [text, entities] = safeHtmlParser.parse(web);
    assert.strictEqual(text, "Support");
    assert.strictEqual((entities[0] as Api.MessageEntityTextUrl).url, "https://example.org");
    assert.strictEqual(safeHtmlParser.parse('<a href="mailto&#58;one@example.org">Support</a>')[0], "one@example.org");
  });

  it("keeps an unquoted URL whole", () => {
    for (const url of ["https://example.com/help", "https://example.com/help/"]) {
      const [text, entities] = safeHtmlParser.parse(`<a href=${url}>Help</a>`);
      assert.strictEqual(text, "Help");
      assert.strictEqual((entities[0] as Api.MessageEntityTextUrl).url, url);
    }
  });

  it("drops <?…?> and <!…> declarations even with quotes in them", () => {
    assert.strictEqual(safeHtmlParser.parse("A<?pi it's ok?><!-- don't <br><3 draft -->B <b>C</b>")[0], "AB C");
    assert.strictEqual(safeHtmlParser.parse("A<!note it's ok><!-- don't <br><3 draft -->B")[0], "AB");
  });

  it("keeps query parameters that look like character references", () => {
    for (const url of ["https://example.com/?a=1&copy=2&reg=3", "https://example.com/?a=1&not=true"]) {
      const [, entities] = safeHtmlParser.parse(`<a href="${url}">view</a>`);
      assert.strictEqual((entities[0] as Api.MessageEntityTextUrl).url, url);
    }
    const [, escaped] = safeHtmlParser.parse('<a href="https://example.com/?a=1&amp;copy=2">view</a>');
    assert.strictEqual((escaped[0] as Api.MessageEntityTextUrl).url, "https://example.com/?a=1&copy=2");
  });

  it("treats quotes as quotes only around attribute values", () => {
    const html = "A<?pi test='x>0 and y<z'?><!-- don't <br>draft isn't ready -->B <b>C</b>";
    assert.ok(!safeHtmlParser.parse(html)[0].includes("draft"));
  });

  it("reads links tag by tag, with full attribute names and tolerant unquoted values", () => {
    const url = (html: string) => (safeHtmlParser.parse(html)[1][0] as Api.MessageEntityTextUrl).url;
    assert.strictEqual(
      url("<a href=https://en.wikipedia.org/wiki/O'Brien>Biography</a>"),
      "https://en.wikipedia.org/wiki/O'Brien",
    );
    assert.strictEqual(
      safeHtmlParser.parse("<a href=mailto:o'brien@example.org>Support</a>")[0],
      "o'brien@example.org",
    );
    assert.strictEqual(
      url('<a data.href="https://first.example" href="https://second.example">Open</a>'),
      "https://second.example",
    );
    const [text] = safeHtmlParser.parse('<b title="Link <a>">Help</b> <a href="mailto:sales@example.com">Talk</a>');
    assert.strictEqual(text, "Help sales@example.com");
  });

  it("does not turn another attribute into a link when href is missing", () => {
    for (const html of ['<a data.href="https://first.example">Open</a>', '<a :href="https://first.example">Open</a>']) {
      const [text, entities] = safeHtmlParser.parse(html);
      assert.strictEqual(text, "Open");
      assert.deepStrictEqual(entities, [], html);
    }
  });

  it("keeps text inside nested tags of a mailto link, as GramJS did", () => {
    const [text, entities] = safeHtmlParser.parse(
      'Notice <a href="mailto:help@example.com">Contact <b>Monday only</b></a>',
    );
    assert.strictEqual(text, "Notice help@example.comMonday only");
    const bold = entities.find((e) => e instanceof Api.MessageEntityBold);
    assert.deepStrictEqual([bold?.offset, bold?.length], [23, 11]);
    assert.ok(entities.some((e) => e instanceof Api.MessageEntityEmail && e.offset === 7 && e.length === 16));
  });

  it("does not duplicate an address whose text is all inside a nested tag", () => {
    for (const [html, cls] of [
      ['<a href="mailto:qa@example.org"><spoiler>qa@example.org</spoiler></a>', Api.MessageEntitySpoiler],
      ['<a href="mailto:qa@example.org"><b>qa@example.org</b></a>', Api.MessageEntityBold],
    ] as const) {
      const [text, entities] = safeHtmlParser.parse(html);
      assert.strictEqual(text, "qa@example.org", html);
      for (const e of entities) assert.deepStrictEqual([e.offset, e.length], [0, 14], html);
      assert.ok(entities.some((e) => e instanceof cls));
      assert.ok(
        entities.some((e) => e instanceof Api.MessageEntityEmail),
        html,
      );
    }
  });

  it("does not count void elements such as <img> or <wbr> as nesting", () => {
    for (const html of [
      '<a href="mailto:help@example.com"><img src="x">Contact us</a>',
      '<a href="mailto:help@example.com">Con<wbr>tact us</a>',
    ]) {
      const [text, entities] = safeHtmlParser.parse(html);
      assert.strictEqual(text, "help@example.com", html);
      assert.ok(
        entities.some((e) => e instanceof Api.MessageEntityEmail && e.length === 16),
        html,
      );
    }
  });

  it("shows the address when a mailto link has no visible text", () => {
    const [text, entities] = safeHtmlParser.parse(
      'Contact <a href="mailto:support@example.org"> <img src="email.png" alt="Email"></a>',
    );
    assert.strictEqual(text, "Contact support@example.org");
    assert.ok(entities.some((e) => e instanceof Api.MessageEntityEmail && e.offset === 8 && e.length === 19));
    assert.strictEqual(
      safeHtmlParser.parse('<a href="mailto:support@example.org"><img src="e.png"></a>')[0],
      "support@example.org",
    );
  });

  it("puts the address at the link's first direct text node, whitespace included, as GramJS did", () => {
    const [text, entities] = safeHtmlParser.parse(
      'Contact: <a href="mailto:support@example.org"><img src="email.png"> <strong>Support</strong></a>',
    );
    assert.strictEqual(text, "Contact: support@example.orgSupport");
    assert.ok(entities.some((e) => e instanceof Api.MessageEntityEmail && e.offset === 9 && e.length === 19));
    const bold = entities.find((e) => e instanceof Api.MessageEntityBold);
    assert.deepStrictEqual([bold?.offset, bold?.length], [28, 7]);
  });

  it("checks for visible link text with comparisons kept", () => {
    const [text, entities] = safeHtmlParser.parse('Response time: <a href="mailto:help@example.org"><b>< 24 h</b></a>');
    assert.strictEqual(text, "Response time: < 24 h");
    const bold = entities.find((e) => e instanceof Api.MessageEntityBold);
    assert.deepStrictEqual([bold?.offset, bold?.length], [15, 6]);
  });

  it("keeps the label of a mailto link with an empty address", () => {
    assert.strictEqual(
      safeHtmlParser.parse('Write to <a href="mailto:"><i>Sales</i> Monday only</a>')[0],
      "Write to Sales Monday only",
    );
    assert.strictEqual(safeHtmlParser.parse('<a href="mailto:">Send by email</a>')[0], "Send by email");
  });

  it("treats only lowercase mailto: as an address, as GramJS did", () => {
    const [text, entities] = safeHtmlParser.parse('<a href="MAILTO:help@example.org?subject=Order">Support</a>');
    assert.strictEqual(text, "Support");
    assert.ok(entities[0] instanceof Api.MessageEntityTextUrl);
  });

  it("finds the closing </a> in the token stream, not inside an attribute", () => {
    const html = '<a href="mailto:one@example.org">Support <span title="</a>">Monday</span> till Friday</a> done';
    assert.strictEqual(safeHtmlParser.parse(html)[0], "one@example.orgMonday done");
  });

  it("hides a comment after a comparison with an apostrophe", () => {
    assert.strictEqual(
      safeHtmlParser.parse("If x<y, don't retry. <!-- <br><3 draft -->Done")[0],
      "If x<y, don't retry. Done",
    );
  });

  it("leaves an unclosed mailto link and the text after it alone", () => {
    assert.match(safeHtmlParser.parse('<a href="mailto:a@b.c">Talk to us today')[0], /Talk to us today$/);
  });

  it("sends the mailto address, not a label marked as an email", () => {
    for (const label of ["two@example.org", "Support"]) {
      const [text, entities] = safeHtmlParser.parse(`<a href="mailto:one@example.org">${label}</a>`);
      assert.strictEqual(text, "one@example.org");
      assert.ok(entities[0] instanceof Api.MessageEntityEmail);
      assert.deepStrictEqual([entities[0].offset, entities[0].length], [0, 15]);
    }
  });

  it("maps our parse modes", () => {
    assert.strictEqual(toParseMode("html"), safeHtmlParser);
    assert.strictEqual(toParseMode("md"), safeMarkdownParser);
    assert.strictEqual(toParseMode(undefined), undefined);
  });
});

describe("sendMessage with html keeps the text on both send paths", () => {
  function makeService(calls: unknown[]): TelegramService {
    const service = new TelegramService(1, "hash");
    const internals = service as unknown as {
      client: unknown;
      connected: boolean;
      resolvePeer: (id: string) => Promise<unknown>;
    };
    internals.client = {
      invoke: async (req: unknown) => {
        calls.push(req);
        return new Api.UpdateShortSentMessage({ id: 5, pts: 0, ptsCount: 0, date: 0 });
      },
      sendMessage: async (_peer: unknown, opts: unknown) => {
        calls.push(opts);
        return { id: 6 };
      },
    };
    internals.connected = true;
    internals.resolvePeer = async () => new Api.InputPeerSelf();
    return service;
  }

  it("quote path parses through safeHtmlParser", async () => {
    const calls: unknown[] = [];
    await makeService(calls).sendMessage("me", "<b>Check</b>: 2 < 3 and 5 > 4", 7, "html", undefined, {
      quoteText: "abc",
    });
    const req = calls[0] as { message: string };
    assert.strictEqual(req.message, "Check: 2 < 3 and 5 > 4");
  });

  it("plain path hands safeHtmlParser to the client", async () => {
    const calls: unknown[] = [];
    await makeService(calls).sendMessage("me", "2 < 3", undefined, "html");
    assert.strictEqual((calls[0] as { parseMode: unknown }).parseMode, safeHtmlParser);
  });
});
