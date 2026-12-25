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
/** Underscores and the like in a bare address are its own. */
const BARE_URL = /https?:\/\/[^\s*~|`<>()[\]]+/iy;
const STYLE = /\*\*|__|~~/y;
const WORD = /[\p{L}\p{N}_]/u;
/** A code block's language is one word. Options after it look just like code: "```try { save(); }". */
const LANGUAGE = /^(?:\d*[A-Za-z][\w+#.-]*)?$/;
/** As long as a whole message. Without a limit, targets nested in each other are read again and again. */
const MAX_URL = 4096;
/** What Telegram opens; anything else in "[…](…)" is not a link and stays text. */
const WEB =
  /^(?:https?|ton):\/\/\S|^tg:\/\/(?!user\b)\S|^tg:\/\/user\?id=\d+$|^(?:[\p{L}\p{N}-]+\.)+\p{L}{2,}(?=[/?#:]|$)/iu;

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

/** Where each "[" and "(" of the source is closed. */
function bracketPairs(source: string): Map<number, number> {
  const pairs = new Map<number, number>();
  const open: Record<string, number[]> = { "]": [], ")": [] };
  for (let i = 0; i < source.length; i++) {
    const char = source[i];
    if (char === "\\") i++;
    else if (char === "[") open["]"].push(i);
    else if (char === "(") open[")"].push(i);
    else if (char === "]" || char === ")") {
      const from = open[char].pop();
      if (from !== undefined) pairs.set(from, i);
    }
  }
  return pairs;
}

function matchAt(pattern: RegExp, source: string, at: number): RegExpExecArray | null {
  pattern.lastIndex = at;
  return pattern.exec(source);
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

/** "[label](url)" at `at`: its end, or undefined if this is not a link. */
function link(source: string, at: number, pairs: Map<number, number>, out: Output): number | undefined {
  const labelEnd = pairs.get(at);
  const end = labelEnd && pairs.get(labelEnd + 1);
  if (!labelEnd || !end || source[labelEnd + 1] !== "(" || end - labelEnd > MAX_URL) return undefined;
  const url = source.slice(labelEnd + 2, end).replace(/\\([()])/g, "$1");
  const address = mailAddress(url);
  if (/\s/.test(url) || !(address || WEB.test(url))) return undefined;
  const label = source.slice(at + 1, labelEnd);
  if (!label.trim() || /\n\s*\n/.test(label)) return undefined;

  const from = out.pieces.length;
  const styled = out.entities.length;
  inline(label, out, false);
  if (!address) out.mark(from, (range) => new Api.MessageEntityTextUrl({ ...range, url }));
  // Telegram has no mail links, but makes one of an address in the text.
  else if (out.pieces.slice(from).join("") !== address) {
    if (out.entities.length > styled) out.add(` (${address})`);
    else out.pieces.splice(from, Number.POSITIVE_INFINITY, address);
  }
  return end + 1;
}

/** Where code that starts with these ticks ends: at the next run of just as many. */
function codeEnd(source: string, from: number, ticks: number): number {
  TICKS.lastIndex = from;
  for (let run = TICKS.exec(source); run; run = TICKS.exec(source)) if (run[0].length === ticks) return run.index;
  return -1;
}

/** Text without code blocks. In a label (`links` is off) an escaped bracket is just a bracket. */
function inline(source: string, out: Output, links = true): void {
  const pairs = links ? bracketPairs(source) : new Map<number, number>();
  const endless = new Set<number>();
  let open: { style: string; piece: number }[] = [];
  let at = 0;
  while (at < source.length) {
    const char = source[at];
    if (char === "`") {
      TICKS.lastIndex = at;
      const ticks = (TICKS.exec(source) as RegExpExecArray)[0].length;
      const end = endless.has(ticks) ? -1 : codeEnd(source, at + ticks, ticks);
      if (end < 0) endless.add(ticks);
      const code = source.slice(at + ticks, end);
      if (end < 0 || !code.trim() || /\n[ \t\r]*\n/.test(code)) {
        out.add(source.slice(at, at + ticks));
        at += ticks;
        continue;
      }
      const make = (range: Range) =>
        ticks >= 3 ? new Api.MessageEntityPre({ ...range, language: "" }) : new Api.MessageEntityCode(range);
      out.mark(out.add(code), make);
      at = end + ticks;
      continue;
    }
    if (char === "\\" && /[\\`]/.test(source[at + 1] ?? "")) {
      out.add(source.slice(at, at + 2));
      at += 2;
      continue;
    }
    if (!links && char === "\\" && /[[\]]/.test(source[at + 1] ?? "")) {
      out.add(source[at + 1]);
      at += 2;
      continue;
    }
    const url =
      char === "h" || char === "H" ? matchAt(BARE_URL, source, at)?.[0].replace(/__[.,;:!?]*$/, "") : undefined;
    if (url) {
      out.add(url);
      at += url.length;
      continue;
    }
    if (links && char === "[") {
      const end = link(source, at, pairs, out);
      if (end !== undefined) {
        at = end;
        continue;
      }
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
    if (char === "\n" && /^\n[ \t\r]*\n/.test(source.slice(at, at + 80))) open = [];
    out.add(char);
    at++;
  }
}

/** A code block that starts in this line, also after some text: "Run: ```sh". */
function blockStart(line: string): { before: string; ticks: number; language?: string } | undefined {
  for (let at = line.indexOf("`"); at >= 0; at = line.indexOf("`", at)) {
    TICKS.lastIndex = at;
    const ticks = (TICKS.exec(line) as RegExpExecArray)[0].length;
    const end = codeEnd(line, at + ticks, ticks);
    if (end < 0 && ticks >= 3) {
      const info = line.slice(at + ticks).trim();
      return { before: line.slice(0, at), ticks, language: LANGUAGE.test(info) ? info : undefined };
    }
    at = end < 0 ? at + ticks : end + ticks;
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
    let end = i + 1;
    while (end < lines.length && (/`+(?=\s*$)/.exec(lines[end])?.[0].length ?? 0) < ticks) end++;
    if (end === lines.length || !/^\s*`+\s*$/.test(lines[end]) || language === undefined) return false;
    inline([...text, before].join("\n"), out);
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
  inline(text.join("\n"), out);
  return true;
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
