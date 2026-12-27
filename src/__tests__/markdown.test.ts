import assert from "node:assert";
import { describe, it } from "node:test";
import bigInt from "big-integer";
import { _parseMessageText } from "teleproto/client/messageParse.js";
import { Api } from "teleproto/tl/index.js";
import { safeMarkdownParser } from "../markdown.js";
import { TelegramService } from "../telegram-client.js";
import { toParseMode } from "../telegram-helpers.js";

/** The text and what each entity covers: [name, covered text, URL or language]. */
function parse(source: string): [string, ...string[][]] {
  const [text, entities] = safeMarkdownParser.parse(source);
  return [
    text,
    ...entities.map((e) => {
      assert.ok(e.offset >= 0 && e.length > 0 && e.offset + e.length <= text.length, source);
      const extra = e instanceof Api.MessageEntityTextUrl ? e.url : e instanceof Api.MessageEntityPre ? e.language : "";
      const name = e.className.replace("MessageEntity", "");
      return [name, text.slice(e.offset, e.offset + e.length), ...(extra ? [extra] : [])];
    }),
  ];
}

type Case = [string, ReturnType<typeof parse>];

describe("Markdown messages", () => {
  const cases: Record<string, Case[]> = {
    styles: [
      ["**bold** __it__ ~~s~~", ["bold it s", ["Bold", "bold"], ["Italic", "it"], ["Strike", "s"]]],
      ["__see https://a.org__.", ["see https://a.org.", ["Italic", "see https://a.org"]]],
      ["**bold with __it__ in**", ["bold with it in", ["Bold", "bold with it in"], ["Italic", "it"]]],
      ["a**b**c 🌍 **😀x**", ["abc 🌍 😀x", ["Bold", "b"], ["Bold", "😀x"]]],
      ["***both***", ["*both*", ["Bold", "*both*"]]],
      ["**a****b**", ["ab", ["Bold", "a"], ["Bold", "b"]]],
      [
        "**https://a.org/x__y__** __see https://a.org__",
        ["https://a.org/x__y__ see https://a.org", ["Bold", "https://a.org/x__y__"], ["Italic", "see https://a.org"]],
      ],
      ["**a ~~b** c~~", ["a ~~b c~~", ["Bold", "a ~~b"]]],
    ],
    code: [
      [
        "Escape it: \\`.\nLike `[A](tg://user?id=1)`",
        ["Escape it: \\`.\nLike [A](tg://user?id=1)", ["Code", "[A](tg://user?id=1)"]],
      ],
      ["`C:\\dir\\` and `x`", ["C:\\dir\\ and x", ["Code", "C:\\dir\\"], ["Code", "x"]]],
      [
        "``` md\n[A](tg://user?id=1)\n```\n**E**",
        ["[A](tg://user?id=1)\nE", ["Pre", "[A](tg://user?id=1)", "md"], ["Bold", "E"]],
      ],
      ["In `a.md`: ```md\n**b**\n```", ["In a.md: **b**", ["Code", "a.md"], ["Pre", "**b**", "md"]]],
      ...["c++", "c#", "objective-c", "1c"].map((l): Case => [`\`\`\`${l}\nx\n\`\`\``, ["x", ["Pre", "x", l]]]),
      ["a \\\\`[x](https://a.org)`", ["a \\\\[x](https://a.org)", ["Code", "[x](https://a.org)"]]],
      ["````markdown\n```md\n**x**\n```\n````", ["```md\n**x**\n```", ["Pre", "```md\n**x**\n```", "markdown"]]],
      [
        "**Run**: ```sh\nls\n```\n\n``a`b`` **c**",
        ["Run: ls\n\na`b c", ["Bold", "Run"], ["Pre", "ls", "sh"], ["Code", "a`b"], ["Bold", "c"]],
      ],
      ["```sh\r\nls\r\n```\r\n**x**", ["ls\nx", ["Pre", "ls", "sh"], ["Bold", "x"]]],
      ["`a_b` and `x ** y`", ["a_b and x ** y", ["Code", "a_b"], ["Code", "x ** y"]]],
      ["```ts\nconst a = 1;\n\tb();\n```", ["const a = 1;\n\tb();", ["Pre", "const a = 1;\n\tb();", "ts"]]],
      [
        "```\n**as is** [x](https://a.org)\n```",
        ["**as is** [x](https://a.org)", ["Pre", "**as is** [x](https://a.org)"]],
      ],
      [
        "```js\nconst m = '```';\nconst t = '[D](https://x.org)';\n```\n**b**",
        [
          "const m = '```';\nconst t = '[D](https://x.org)';\nb",
          ["Pre", "const m = '```';\nconst t = '[D](https://x.org)';", "js"],
          ["Bold", "b"],
        ],
      ],
      ["```js\n```\nthen\n```ts\nlet a;\n```", ["```js\n```\nthen\nlet a;", ["Pre", "let a;", "ts"]]],
      ["run ```ls -la``` now", ["run ls -la now", ["Pre", "ls -la"]]],
    ],
    links: [
      [
        "[code `\\[a\\]`](https://a.org)",
        ["code \\[a\\]", ["TextUrl", "code \\[a\\]", "https://a.org"], ["Code", "\\[a\\]"]],
      ],
      ["[site](https://example.org/a?b=1&lt=2)", ["site", ["TextUrl", "site", "https://example.org/a?b=1&lt=2"]]],
      [
        "[wiki](https://en.wikipedia.org/wiki/Java_(programming_language)).",
        ["wiki.", ["TextUrl", "wiki", "https://en.wikipedia.org/wiki/Java_(programming_language)"]],
      ],
      ["[a [b] c](example.org/x)", ["a [b] c", ["TextUrl", "a [b] c", "example.org/x"]]],
      ["[**b** c](https://x.org)", ["b c", ["TextUrl", "b c", "https://x.org"], ["Bold", "b"]]],
      ["**see [x](https://a.org/b__c__)**", ["see x", ["Bold", "see x"], ["TextUrl", "x", "https://a.org/b__c__"]]],
      ["[a\\]b](https://a.org)", ["a]b", ["TextUrl", "a]b", "https://a.org"]]],
      [
        "[[x](https://a.org)](https://b.org)",
        ["[x](https://a.org)", ["TextUrl", "[x](https://a.org)", "https://b.org"]],
      ],
      [
        "[x](https://a.org/a\\(b\\)) [y](https://a.org/a\\)b)",
        ["x y", ["TextUrl", "x", "https://a.org/a(b)"], ["TextUrl", "y", "https://a.org/a)b"]],
      ],
      [
        "[file](https://a.org/user\\_guide.pdf) [q](https://a.org/i?f\\[s\\]=1\\&g=\\*\\~\\-\\#x)",
        [
          "file q",
          ["TextUrl", "file", "https://a.org/user_guide.pdf"],
          ["TextUrl", "q", "https://a.org/i?f[s]=1&g=*~-#x"],
        ],
      ],
      ["[a ` b](https://a.org)", ["a ` b", ["TextUrl", "a ` b", "https://a.org"]]],
      ["[a`]`](https://a.org)", ["a]", ["TextUrl", "a]", "https://a.org"], ["Code", "]"]]],
      ["in [0, 1) `[x](https://a.org)`", ["in [0, 1) [x](https://a.org)", ["Code", "[x](https://a.org)"]]],
      // A backtick in an address does not open code: the example after it stays one.
      [
        "[x](https://a.org/?q=`) as `[Ann](tg://user?id=1)`",
        ["x as [Ann](tg://user?id=1)", ["TextUrl", "x", "https://a.org/?q=`"], ["Code", "[Ann](tg://user?id=1)"]],
      ],
      [
        "[x](https://a.org/?q=`) [`y]`](https://b.org)",
        ["x y]", ["TextUrl", "x", "https://a.org/?q=`"], ["Code", "y]"], ["TextUrl", "y]", "https://b.org"]],
      ],
      ["[x](https://a.org/`a(b`)c)", ["x", ["TextUrl", "x", "https://a.org/`a(b`)c"]]],
      [
        "https://a.org/\\`. `[Ann](tg://user?id=1)`",
        ["https://a.org/\\`. [Ann](tg://user?id=1)", ["Code", "[Ann](tg://user?id=1)"]],
      ],
      [
        "`a\n\u00a0\nb` as `[Ann](tg://user?id=1)`",
        ["a\n\u00a0\nb as [Ann](tg://user?id=1)", ["Code", "a\n\u00a0\nb"], ["Code", "[Ann](tg://user?id=1)"]],
      ],
      [
        "**1** [\n\n**2** `](https://a.org)`",
        ["1 [\n\n2 ](https://a.org)", ["Bold", "1"], ["Bold", "2"], ["Code", "](https://a.org)"]],
      ],
      ["[x](https://a.org (see\n\n**c** and) more)", ["[x](https://a.org (see\n\nc and) more)", ["Bold", "c"]]],
      // Of a link that is not sure nothing is taken for markup.
      ...[
        "[x](a.org\\path?c=[Ann](tg://user\\?id\\=1))",
        "[x](https://a.org/a\\b?c=[Ann Lee](tg://user\\?id\\=1))",
        "[x](https://a.org/a\\b?c=[Write to me](mailto:a@b.co))",
        "[x](https://a.org/a b?c=[Ann](tg://user?id=1))",
        `[x](https://a.org/${"a".repeat(4096)}?c=[Ann](tg://user?id=1))`,
        "[x](mailto:a b?c=__d__)",
        '[x](a.org "By [Ann](tg://user?id=1)")',
        '[x]( https://a.org "By [Ann](tg://user?id=1)")',
        '![](https://a.org/b.svg "By [Ann](tg://user?id=1)")',
        "![](https://a.org/b?text=[Ann](tg://user?id=1))",
        "[Ann](tg://user\\?id\\=1)",
        "[docs](docs\\.a\\.org)",
        "[x](https://a.org\\@b.org/c)",
        "[x](https://a.org\\:80@b.org/c)",
        "[x](a.org:x\\@b.org/c)",
        "[x](https://a.org\\&b.org/c)",
        "[x](https:///a.org\\@b.org/c)",
        "[x](https://\\/a.org\\@b.org/c)",
        '[x](https://a.org "Step 1) [docs](docs\\.a\\.org)")',
        '[x](<https://a.org> "See [docs](b\\.org)")',
      ].map((unsure): Case => [`${unsure} [y](https://b.org)`, [`${unsure} y`, ["TextUrl", "y", "https://b.org"]]]),
      [
        "[See [x](https://a.org/a\\b~__init__.py)](https://b.org) `c`",
        [
          "See [x](https://a.org/a\\b~__init__.py) c",
          ["TextUrl", "See [x](https://a.org/a\\b~__init__.py)", "https://b.org"],
          ["Code", "c"],
        ],
      ],
      [
        "**1** [\n`a\n\u00a0\nb` **2** `](https://a.org)`",
        [
          "1 [\na\n\u00a0\nb 2 ](https://a.org)",
          ["Bold", "1"],
          ["Code", "a\n\u00a0\nb"],
          ["Bold", "2"],
          ["Code", "](https://a.org)"],
        ],
      ],
      [
        "**1** [`a\n\u00a0\n](https://a.org)`",
        ["1 [a\n\u00a0\n](https://a.org)", ["Bold", "1"], ["Code", "a\n\u00a0\n](https://a.org)"]],
      ],
      ["[See `a\n\u00a0\nb`](tg://user?id=1)", ["[See a\n\u00a0\nb](tg://user?id=1)", ["Code", "a\n\u00a0\nb"]]],
      [
        "[**x**](https://a.org/a\\b?c=[Ann](tg://user?id=1)&d=__e__) [y](https://b.org)",
        ["[**x**](https://a.org/a\\b?c=[Ann](tg://user?id=1)&d=__e__) y", ["TextUrl", "y", "https://b.org"]],
      ],
      [
        "[x](https://my\\-a\\.org\\:80/\\@b) [y](https://a.org\\/\\@b)",
        ["x y", ["TextUrl", "x", "https://my-a.org:80/@b"], ["TextUrl", "y", "https://a.org/@b"]],
      ],
      ["[x](https://me@a.org/b\\(c\\))", ["x", ["TextUrl", "x", "https://me@a.org/b(c)"]]],
      ["[x](https://me@a.org/b)", ["x", ["TextUrl", "x", "https://me@a.org/b"]]],
      ["[x](https://उदाहरण.भारत/a\\_b)", ["x", ["TextUrl", "x", "https://उदाहरण.भारत/a_b"]]],
      ["[bob](tg://resolve?domain=bob)", ["bob", ["TextUrl", "bob", "tg://resolve?domain=bob"]]],
      ["[Ann](tg://user?id=123)", ["Ann", ["TextUrl", "Ann", "tg://user?id=123"]]],
    ],
    "mail links send the address": [
      ["[us](mailto:a@b.co?subject=Order%20(3)&body=x) now", ["a@b.co now"]],
      ["[a@b.co.uk](mailto:a@b.co)", ["a@b.co"]],
      ["[us](mailto:a\\_b@c.co)", ["a_b@c.co"]],
      ["[us](mailto:a%2Bb@c.co) [bad](mailto:%zz@c.co)", ["a+b@c.co %zz@c.co"]],
      ["[us](mailto:hello) [us](mailto:%20)", ["[us](mailto:hello) [us](mailto:%20)"]],
      ["[**Mail** us](mailto:a@b.co)", ["Mail us (a@b.co)", ["Bold", "Mail"]]],
      ["**[a@b.co](mailto:a@b.co)**", ["a@b.co", ["Bold", "a@b.co"]]],
    ],
  };
  for (const [what, list] of Object.entries(cases)) {
    for (const [source, expected] of list) {
      it(`${what}: ${JSON.stringify(source)}`, () => assert.deepStrictEqual(parse(source), expected));
    }
  }

  it("leaves everything that is not complete markup in the text", () => {
    for (const source of [
      "**un closed",
      "a || b || c",
      "2 ** 3 ** 4",
      "snake__case__name",
      "[brackets] (no) [y](/rel) [n](1) [ ](https://a.org)",
      "[x](https://a.org and more",
      "[x](https://a.org b)",
      "**a\n\nb**",
      "**a ** b",
      "2** and 3**",
      "[a\n\nb](https://a.org)",
      "[a\n\u00a0\nb](https://a.org)",
      "[a\\\n\nb](https://a.org)",
      "```no end",
      "`no end",
      `[x](${"https://a.org/".padEnd(4097, "a")})`,
      // Is the backtick a part of the label, or does it open code?
      "[a ` b](https://a.org) **as** `[Ann](tg://user?id=1)`",
      "[how `](https://a.org)` **works**](https://b.org)",
      "[how `](https://a.org)` **works**",
      "[how `](https://a.org)` **works**\n```js\nlet a;\n```",
      // Does the code end the link, or the link the code?
      '[x](https://a.org "Got `)`") **as** `[Ann](tg://user?id=1)`',
      "[x](https://a.org add `)`. **As** `[Ann](tg://user?id=1)`",
      "In [x](https://a.org not \\` but `)`. **As** `[Ann](tg://user?id=1)`",
      '[x](https://a.org "Not \\` but `)`") **as** `[Ann](tg://user?id=1)`',
      "[x](https://a.org/a\\b \\\\`)`. **As** `c`",
      '[x](https://a.org "Use `a`") **as** `c`',
      "[x](https://a.org [y](https://a.org/?q=`) or `)`. **As** `[Ann](tg://user?id=1)`",
      "[See [x](https://a.org/a\\b?q=`) and `c`](https://b.org)",
      "[a [x](https://a.org/\n\u00a0\nb)](mailto:a@b.co)",
      // Browsers read a backslash as a slash: the link would lead elsewhere, and only its label is seen.
      "[x](https://a.org/a\\b) [x](https://a.org/a\\\\b) [x](https://a.org/a\\\\_b)",
      "****",
      "C:\\dir\\x C:\\logs\\*.csv C:\\logs\\_old\\a.csv \\[a+b\\] \\*x\\*",
      "|Name|Email|Role|\n|---|---|---|\n|Ann||Dev|\n|Bob||QA|",
      "|Name|Email|Role|\n|---|:-:|---|\n||a@b.co|Dev|\n|Bob|b@c.co||",
      "| a | b |\n| - | - |\n||a@b.co||",
      "```md\n[us](mailto:a@b.co) **x**\n",
      "```md\n\n\n```",
      "Code\n```md\n```\nend",
      "**x** ```ts\nlet a;``` [us](mailto:a@b.co)",
      "```ts\nlet a;```\n\n```\n[Ann](tg://user?id=1)\n```",
      "```sql\nSELECT * FROM `users````",
      "```diff\n-```\n-[A](tg://user?id=1)\n+```md\n+x\n```\n__y__",
      "```ts\nlet a;```\n\n```\n[Ann](tg://user?id=1)\n```\n\n```md\n**x**\n```",
      '```{\n  "ok": true\n}\n```',
      "```[Ann](tg://user?id=1)\n[Bob](tg://user?id=2)\n```",
      "```- name: api\n  port: 8080\n```",
      "```./configure\nmake\n```",
      "```#!/bin/bash\nset -e\n```",
      "```npm install\nnpm test\n```",
      "```docker run -e a=1 img\ndocker ps\n```",
      "```export A=1\nenv\n```",
      "```ts:src/a.ts\nlet a;\n```",
      "```.env\nA=1\n```",
      "```try { await save(); }\ncatch (e) { log(e); }\n```",
      "```body { margin: 0; }\na { color: red; }\n```",
      '```const url="https://a.org"\nawait fetch(url);\n```',
      '```js {1,3} title="a.js"\nx\n```',
      "```...\nlet a;\n```",
      "|A|B|C|\n|---|---|---|\n||x|y|\nif (a||b||!c) ||d||",
      "> |A|B|\n> |---|---|\n> ||x||",
      "||note\n|a|b|\n|-|-|\n|c||",
      "a ` b\n\nc ` d",
      "if (foo||bar||baz) return 1; f()||g()||h()",
      "foo||bar|| baz",
      "(||bar||baz)",
      "[Ann](tg://user?id=123_456)",
      "https://example.com/__init__.py",
      "```\n```",
      "  spaces\tand\ttabs  ",
      "*one* _two_ # three",
    ]) {
      assert.deepStrictEqual(parse(source), [source]);
    }
  });

  it("reads a long message with nothing but openings quickly", () => {
    const n = 20_000;
    const sources = [
      "[",
      "**a ",
      "`",
      "||a ",
      "[a](",
      "```a\n",
      "```a\nb```\n",
      "`a``b ",
      "[`](a)` ",
      "`\n\n``\n\n",
      "|a|\n|-|\n",
      "https://a.org/_ ",
    ].map((s) => s.repeat(n));
    sources.push(
      `${"[".repeat(n)}x${"](a)".repeat(n)}`,
      `${"[a](".repeat(n)}${")".repeat(n)}`,
      `${"[a](https://a.org/".repeat(n)} ${")".repeat(n)}`,
      `${"[a](mailto:".repeat(n)} ${")".repeat(n)}`,
      `${"[".repeat(n)}\n\n${"](https://a.org)".repeat(n)}`,
    );
    const nested = `${"[a](".repeat(400)}${"\\_".repeat(1000)}${")".repeat(400)}`;
    sources.push(
      ...[nested, nested.replaceAll("(", "(https://a.org/"), nested.replaceAll("a", " ")].map((s) => s.repeat(25)),
    );
    // Runs of all lengths: each one is looked for up to the end.
    const runs = Array.from({ length: 400 }, (_, i) => "`".repeat(i + 3)).join(" ");
    sources.push(
      ["\\`", runs, "\\`", "`a".repeat(n * 10)].join(" "),
      ["```", `${"`".repeat(n * 5)}x`, "```"].join("\n"),
    );
    sources.push(`${"[](a.co)".repeat(n * 5)}я`);
    sources.push("[".repeat(n * 10) + "](\\.".repeat(n * 10) + ")".repeat(n * 10));
    const fence = "`".repeat(n);
    sources.push(`${fence}\n${"x\n".repeat(n * 4)}${fence}`);
    for (const source of sources) {
      const started = performance.now();
      safeMarkdownParser.parse(source);
      assert.ok(performance.now() - started < 1500, source.slice(0, 9));
    }
  });

  it("takes an address as long as a message", () => {
    const url = "https://a.org/".padEnd(4096, "a");
    assert.deepStrictEqual(parse(`[x](${url})`), ["x", ["TextUrl", "x", url]]);
  });

  it("counts in UTF-16 units, and tells equal words apart", () => {
    const [text, entities] = safeMarkdownParser.parse("ab 🌏 **ab** [ab](https://a.org) ab");
    assert.strictEqual(text, "ab 🌏 ab ab ab");
    assert.deepStrictEqual(
      entities.map((e) => [e.offset, e.length]),
      [
        [6, 2],
        [9, 2],
      ],
    );
  });

  it("makes a mention of a link to a user", async () => {
    const client = {
      getInputEntity: async (id: number) => new Api.InputPeerUser({ userId: bigInt(id), accessHash: bigInt(1) }),
    };
    const [text, entities] = await _parseMessageText(client as never, "hi [Ann](tg://user?id=123)", safeMarkdownParser);
    const [mention] = entities as unknown as Api.InputMessageEntityMentionName[];
    assert.strictEqual(text, "hi Ann");
    assert.ok(mention instanceof Api.InputMessageEntityMentionName && mention.userId instanceof Api.InputUser);
    assert.deepStrictEqual([mention.userId.userId.toString(), mention.offset, mention.length], ["123", 3, 3]);
  });

  it("is what the md mode uses", async () => {
    assert.strictEqual(toParseMode("md"), safeMarkdownParser);
    const calls: { parseMode?: unknown }[] = [];
    const service = new TelegramService(1, "hash");
    Object.assign(service, {
      client: {
        sendMessage: async (_peer: unknown, options: { parseMode?: unknown }) => calls.push(options) && { id: 1 },
      },
      connected: true,
      resolvePeer: async () => new Api.InputPeerSelf(),
    });
    await service.sendMessage("me", "[x](https://a.org)", undefined, "md");
    await service.sendMessage("me", "plain");
    assert.deepStrictEqual(
      calls.map((c) => c.parseMode),
      [safeMarkdownParser, undefined],
    );
  });
});
