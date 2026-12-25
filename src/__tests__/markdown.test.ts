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
      ["[bob](tg://resolve?domain=bob)", ["bob", ["TextUrl", "bob", "tg://resolve?domain=bob"]]],
      ["[Ann](tg://user?id=123)", ["Ann", ["TextUrl", "Ann", "tg://user?id=123"]]],
    ],
    "mail links send the address": [
      ["[us](mailto:a@b.co?subject=Order%20(3)&body=x) now", ["a@b.co now"]],
      ["[a@b.co.uk](mailto:a@b.co)", ["a@b.co"]],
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
      "```no end",
      "`no end",
      `[x](https://a.org/${"a".repeat(4096)})`,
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
    for (const source of sources) {
      const started = performance.now();
      safeMarkdownParser.parse(source);
      assert.ok(performance.now() - started < 1500, source.slice(0, 9));
    }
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
