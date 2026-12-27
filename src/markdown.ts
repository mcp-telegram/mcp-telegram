import { MarkdownParser } from "teleproto/extensions/markdown.js";
import { Api } from "teleproto/tl/index.js";

type Entity = Api.TypeMessageEntity;
type Range = { offset: number; length: number };

const STYLES: Record<string, (range: Range) => Entity> = {
  "**": (range) => new Api.MessageEntityBold(range),
  __: (range) => new Api.MessageEntityItalic(range),
  "~~": (range) => new Api.MessageEntityStrike(range),
};
const TICKS = /`+/g;
const TICKS_HERE = /`+/y;
/** A backslash before punctuation only says that it is not markup, also in an address. */
const ESCAPED = /\\([!-/:-@[-`{-~])/g;
/** Underscores and the like in a bare address are its own; an escaped backtick after it is not. */
const BARE_URL = /https?:\/\/(?:\\?[^\s*~|`<>()[\]\\]|\\\\)+/iy;
/** Of spaces of any kind; code and styles go over a line with a no-break space. */
const BLANK_LINE = /\n[^\S\n]*\n/;
const BLANK_LINE_HERE = /\n[^\S\n]*\n/y;
const STYLE = /\*\*|__|~~/y;
const WORD = /[\p{L}\p{N}_]/u;
/** A code block's language is one word. Options after it look just like code: "```try { save(); }". */
const LANGUAGE = /^(?:\d*[A-Za-z][\w+#.-]*)?$/;
/** An address as long as a whole message. */
const MAX_URL = 4096;
/** What Telegram opens; anything else in "[…](…)" is not a link and stays text. */
const WEB =
  /^(?:https?|ton):\/\/\S|^tg:\/\/(?!user\b)\S|^tg:\/\/user\?id=\d+$|^(?:[\p{L}\p{N}-]+\.)+\p{L}{2,}(?=[/?#:]|$)/iu;

/** How such an address begins. The beginning is enough to tell: a name of a site has up to 253 characters. */
const WEB_START = /^\s*(?:(?:https?|tg|ton):\/\/|mailto:|(?:[\p{L}\p{N}-]+\.)+\p{L}{2,}(?:[\s\\/?#:]|$))/iu;
/** Enough of a text to tell: up to a space or a bracket, so that no part of nested links is read twice. */
const START = /\s*[^\s()[\]]{0,600}[\s\S]?/y;

/** An address with a plain name of a site: nothing around it can be taken for the name. */
const SITE = /^(?:[a-z]+:\/\/)?[\p{L}\p{M}\p{N}._-]+(?::\d+)?(?:[/?#]|$)/iu;

/** The text of a message in pieces, so that a marker can be taken out once its pair is found. */
class Output {
  readonly pieces: string[] = [];
  readonly entities: { from: number; to: number; make: (range: Range) => Entity }[] = [];

  add(text: string): number {
    return this.pieces.push(text) - 1;
  }

  mark(from: number, make: (range: Range) => Entity): void {
    this.entities.push({ from, to: this.pieces.length, make });
  }

  finish(): [string, Entity[]] {
    const starts = [0];
    for (const piece of this.pieces) starts.push(starts[starts.length - 1] + piece.length);
    const entities = this.entities
      .map(({ from, to, make }) => make({ offset: starts[from], length: starts[to] - starts[from] }))
      .filter((e) => e.length > 0)
      .sort((a, b) => a.offset - b.offset || b.length - a.length);
    return [this.pieces.join(""), entities];
  }
}

/** The place of the first of the sorted numbers that is not less than `value`. */
function firstFrom(sorted: number[], value: number): number {
  let [low, high] = [0, sorted.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (sorted[middle] < value) low = middle + 1;
    else high = middle;
  }
  return low;
}

/** Where code and empty lines are in a text. Looked up, as searching anew from every backtick takes seconds. */
class Layout {
  /** Runs of backticks by their length. */
  private readonly runs = new Map<number, number[]>();
  private readonly emptyFrom: number[] = [];
  private readonly emptyTo: number[] = [];

  constructor(readonly source: string) {
    for (const { 0: run, index } of source.matchAll(TICKS)) {
      const same = this.runs.get(run.length);
      if (same) same.push(index);
      else this.runs.set(run.length, [index]);
    }
    for (const { 1: spaces, index } of source.matchAll(/\n(?=([ \t\r]*)\n)/g)) {
      this.emptyFrom.push(index);
      this.emptyTo.push(index + spaces.length + 1);
    }
  }

  isEmptyLine(at: number): boolean {
    return this.emptyFrom[firstFrom(this.emptyFrom, at)] === at;
  }

  hasEmptyLine(from: number, to: number): boolean {
    return this.emptyTo[firstFrom(this.emptyFrom, from)] < to;
  }

  /** How many backticks are at `at`, and where the next run of just as many is. */
  ticksAt(at: number): { ticks: number; end?: number } {
    const ticks = (matchAt(TICKS_HERE, this.source, at) as RegExpExecArray)[0].length;
    const same = this.runs.get(ticks) ?? [];
    return { ticks, end: same[firstFrom(same, at + ticks)] };
  }

  /** The code that the backticks at `at` open, unless they are just text. */
  codeAt(at: number): { ticks: number; code?: string } {
    const { ticks, end } = this.ticksAt(at);
    if (end === undefined || this.hasEmptyLine(at + ticks, end)) return { ticks };
    const code = this.source.slice(at + ticks, end);
    return code.trim() ? { ticks, code } : { ticks };
  }
}

/** Where each "(" is closed. Backticks do not matter: in an address they are its own. */
function closings(source: string): Map<number, number> {
  const pairs = new Map<number, number>();
  const open: number[] = [];
  for (let i = 0; i < source.length; i++) {
    if (source[i] === "\\") i++;
    else if (source[i] === "(") open.push(i);
    else if (source[i] === ")") {
      const from = open.pop();
      if (from !== undefined) pairs.set(from, i);
    }
  }
  return pairs;
}

function matchAt(pattern: RegExp, source: string, at: number): RegExpExecArray | null {
  pattern.lastIndex = at;
  return pattern.exec(source);
}

function bareUrl(source: string, at: number): string | undefined {
  if (source[at] !== "h" && source[at] !== "H") return undefined;
  return matchAt(BARE_URL, source, at)?.[0].replace(/__[.,;:!?]*$/, "");
}

function mailAddress(url: string): string | undefined {
  let address = /^mailto:([^?]+)/i.exec(url)?.[1] ?? "";
  try {
    address = decodeURIComponent(address);
  } catch {
    // As written.
  }
  return /^[^\s@]+@[^\s@]+$/.test(address) ? address : undefined;
}

interface Address {
  url: string;
  /** Of a mail link. */
  address?: string;
}

interface Link {
  labelEnd: number;
  end: number;
  /** Left out if the address is not a sure one: only the label would be seen, so all of it stays as written. */
  to?: Address;
}

/** What "](url)" at `labelEnd` leads to, or undefined if that does not look like an address at all. */
function target(layout: Layout, labelEnd: number, closing: Map<number, number>): Link | undefined {
  const { source } = layout;
  const [from, end] = [labelEnd + 2, closing.get(labelEnd + 1)];
  if (end === undefined) return undefined;
  const start = (matchAt(START, source, from)?.[0] ?? "").slice(0, end - from).replace(ESCAPED, "$1");
  if (!WEB_START.test(start) || layout.hasEmptyLine(from, end)) return undefined;
  if (end - from > MAX_URL) return { labelEnd, end };
  const written = source.slice(from, end);
  const url = written.replace(ESCAPED, "$1");
  const isLink = (address: string) => Boolean(mailAddress(address)) || WEB.test(address);
  // A backslash that is left would be read as a slash, and lead to another page. Those taken out only
  // set an address right: what is no link as written, as a mention in an example, must not become one.
  const isSure = !/[\s\\]/.test(url) && isLink(written) && isLink(url);
  const address = mailAddress(url);
  // "https://a.org\@b.org" may be a page of the first site, and is the second one without the backslash.
  const isOtherSite = /\\[^()]/.test(written) && !address && !SITE.test(url);
  return isSure && !isOtherSite ? { labelEnd, end, to: { url, address } } : { labelEnd, end };
}

/**
 * The links of a text by where they start. It is read just as `inline` does it, so that both agree
 * on what is code. Undefined if that is not known: in "[a ` b](https://a.org) `x`" the first
 * backtick may belong to the label or open code, and an example of a link would become a link.
 */
function findLinks(layout: Layout): Map<number, Link> | undefined {
  const { source } = layout;
  const links = new Map<number, Link>();
  if (!source.includes("](")) return links;
  const closing = closings(source);
  const open: number[] = [];
  const blankLine = (from: number, to: number) => {
    const at = source.slice(from, to).search(BLANK_LINE);
    return at < 0 ? undefined : from + at;
  };
  for (let at = 0; at < source.length; ) {
    const char = source[at];
    if (char === "`") {
      const { ticks, code } = layout.codeAt(at);
      const end = at + ticks + (code === undefined ? 0 : code.length + ticks);
      const blank = blankLine(at, end);
      // Would the label that is open here end inside of the code?
      let depth = open.length;
      for (let i = at + ticks; depth > 0 && i < (blank ?? end); i++) {
        if (source[i] === "\\") i++;
        else if (source[i] === "[") depth++;
        else if (source[i] === "]" && depth-- <= open.length && target(layout, i, closing)) return undefined;
      }
      if (blank !== undefined) open.length = 0;
      at = end;
      continue;
    }
    if (char === "\\") {
      at += source[at + 1] === "\n" ? 1 : 2;
      continue;
    }
    const url = bareUrl(source, at);
    if (url) {
      at += url.length;
      continue;
    }
    // A label does not go over an empty line.
    if (char === "\n" && matchAt(BLANK_LINE_HERE, source, at)) open.length = 0;
    if (char === "[") open.push(at);
    const from = char === "]" ? open.pop() : undefined;
    const link = from === undefined ? undefined : target(layout, at, closing);
    if (from !== undefined && link) {
      // Without a label there is nothing to press.
      if (!source.slice(from + 1, at).trim()) link.to = undefined;
      // Does the code in what is not an address end it, or does it end the code? A wrong guess turns
      // the next example into a link or a mention.
      if (!link.to && source.slice(at, link.end).includes("`")) return undefined;
      links.set(from, link);
      if (blankLine(at, link.end) !== undefined) open.length = 0;
      at = link.end;
    }
    at++;
  }
  return links;
}

function addLink(text: Text, at: number, labelEnd: number, { url, address }: Address, out: Output): void {
  const from = out.pieces.length;
  const styled = out.entities.length;
  inline(text, out, at + 1, labelEnd);
  if (!address) out.mark(from, (range) => new Api.MessageEntityTextUrl({ ...range, url }));
  // Telegram has no mail links, but makes one of an address in the text.
  else if (out.pieces.slice(from).join("") !== address) {
    if (out.entities.length > styled) out.add(` (${address})`);
    else out.pieces.splice(from, Number.POSITIVE_INFINITY, address);
  }
}

interface Text {
  layout: Layout;
  links: Map<number, Link>;
}

/** A text without code blocks. False if it is not known what is code in it. */
function paragraphs(source: string, out: Output): boolean {
  const layout = new Layout(source);
  const links = findLinks(layout);
  if (links) inline({ layout, links }, out);
  return Boolean(links);
}

/** All of the text, or a label in it: there a link stays as written, and an escaped bracket is just a bracket. */
function inline({ layout, links }: Text, out: Output, from = 0, to = layout.source.length): void {
  const { source } = layout;
  const isLabel = from > 0;
  let open: { style: string; piece: number }[] = [];
  let at = from;
  while (at < to) {
    const char = source[at];
    if (char === "`") {
      const { ticks, code } = layout.codeAt(at);
      if (code === undefined) {
        out.add(source.slice(at, at + ticks));
        at += ticks;
        continue;
      }
      const make = (range: Range) =>
        ticks >= 3 ? new Api.MessageEntityPre({ ...range, language: "" }) : new Api.MessageEntityCode(range);
      out.mark(out.add(code), make);
      at += code.length + 2 * ticks;
      continue;
    }
    if (char === "\\" && /[\\`]/.test(source[at + 1] ?? "")) {
      out.add(source.slice(at, at + 2));
      at += 2;
      continue;
    }
    if (isLabel && char === "\\" && /[[\]]/.test(source[at + 1] ?? "")) {
      out.add(source[at + 1]);
      at += 2;
      continue;
    }
    const url = bareUrl(source, at);
    if (url) {
      out.add(url);
      at += url.length;
      continue;
    }
    const link = links.get(at);
    if (link) {
      if (isLabel || !link.to) out.add(source.slice(at, link.end + 1));
      else addLink({ layout, links }, at, link.labelEnd, link.to, out);
      at = link.end + 1;
      continue;
    }
    const style = matchAt(STYLE, source, at)?.[0];
    if (style) {
      const [before, after] = [source[at - 1] ?? " ", source[at + style.length] ?? " "];
      const pair = open.map((o) => o.style).lastIndexOf(style);
      // "2 ** 3" and snake__case__name are not markup.
      // In "***x***" the third asterisk belongs to the text on both sides.
      if (style === "**" && pair >= 0 && source[at + 2] === "*" && source[at + 3] !== "*" && before !== "*") {
        out.add("*");
        at++;
        continue;
      }
      const inWord = (char: string) => style === "__" && WORD.test(char);
      if (pair >= 0 && /\S/.test(before) && !inWord(after) && out.pieces.length > open[pair].piece + 1) {
        const { piece } = open[pair];
        out.pieces[piece] = "";
        out.mark(piece, STYLES[style]);
        open = open.slice(0, pair);
      } else {
        const piece = out.add(style);
        // A style inside of itself changes nothing: the nearest opening is enough.
        if (/\S/.test(after) && !inWord(before)) open = [...open.filter((o) => o.style !== style), { style, piece }];
      }
      at += style.length;
      continue;
    }
    // Styles do not go over an empty line.
    if (char === "\n" && layout.isEmptyLine(at)) open = [];
    out.add(char);
    at++;
  }
}

/** A code block that starts in this line, also after some text: "Run: ```sh". */
function blockStart(line: string): { before: string; ticks: number; language?: string } | undefined {
  let at = line.indexOf("`");
  if (at < 0) return undefined;
  const layout = new Layout(line);
  for (; at >= 0; at = line.indexOf("`", at)) {
    const { ticks, end } = layout.ticksAt(at);
    if (end === undefined && ticks >= 3) {
      const info = line.slice(at + ticks).trim();
      return { before: line.slice(0, at), ticks, language: LANGUAGE.test(info) ? info : undefined };
    }
    at = (end ?? at) + ticks;
  }
  return undefined;
}

/**
 * Code blocks first: what is inside of them is not markup. A block ends with a line of as many
 * ticks or more. False if one has no end, or has ticks at the end of another line, as in
 * "let a;```": then it is not known what is code and what is not.
 */
function blocks(source: string, out: Output): boolean {
  const lines = source.split("\n");
  let text: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const start = blockStart(lines[i]);
    if (!start) {
      text.push(lines[i]);
      continue;
    }
    const { before, ticks, language } = start;
    const fence = "`".repeat(ticks);
    let end = i + 1;
    while (end < lines.length && !lines[end].trimEnd().endsWith(fence)) end++;
    if (end === lines.length || !/^`+$/.test(lines[end].trim()) || language === undefined) return false;
    if (!paragraphs([...text, before].join("\n"), out)) return false;
    text = [];
    const code = lines
      .slice(i + 1, end)
      .join("\n")
      .replace(/\r$/, "");
    if (code.trim()) out.mark(out.add(code), (range) => new Api.MessageEntityPre({ ...range, language }));
    else
      out.add(
        lines
          .slice(i, end + 1)
          .join("\n")
          .slice(before.length),
      );
    if (end < lines.length - 1) out.add("\n");
    i = end;
  }
  return paragraphs(text.join("\n"), out);
}

/**
 * Markdown as assistants write it for Telegram: **bold**, __italic__, ~~strike~~, `code`, fenced
 * code with a language and [links](https://example.org). teleproto 1.237.0 knows no links, breaks
 * fenced code and drops markers without a pair. Here whatever is not a complete piece of markup
 * stays in the text as it is, and so does the whole message if a code block in it has no end.
 */
export const safeMarkdownParser = {
  parse(source: string): [string, Entity[]] {
    const out = new Output();
    return blocks(source, out) ? out.finish() : [source, []];
  },
  unparse: (text: string, entities: Entity[]): string => MarkdownParser.unparse(text, entities),
};
