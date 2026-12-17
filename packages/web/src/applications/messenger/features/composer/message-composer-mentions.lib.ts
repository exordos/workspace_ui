import { Lexer } from "marked";
import { parse, postprocess, preprocess } from "micromark";
import { gfmAutolinkLiteral } from "micromark-extension-gfm-autolink-literal";
import { gfmTable } from "micromark-extension-gfm-table";
import { parseWorkspaceReferenceUrn } from "~/shared/lib/workspace-reference-urn.lib";
import {
  hasWorkspaceSecretDraft,
  parseWorkspaceSecretDraft,
  replaceWorkspaceSecretDraft,
  WORKSPACE_SECRET_DRAFT_OPEN,
} from "~/shared/lib/workspace-secret-draft.lib";

export interface WorkspaceComposerMention {
  userUuid: string;
  displayName: string;
  visibleText: string;
}

interface SourceRange {
  start: number;
  end: number;
}

export type WorkspaceComposerMentionMatch = SourceRange & {
  userUuid: string;
  displayName: string;
  kind: "text" | "reference";
  quoted?: true;
};

export type WorkspaceComposerMentionParser = (
  markdown: string,
) => readonly WorkspaceComposerMentionMatch[];

const MESSAGE_MARKDOWN_OPTIONS = { extensions: [gfmAutolinkLiteral(), gfmTable()] };
const POSSIBLE_MARKDOWN_LITERAL = /[\\[<`~:.\t]| {4}/u;
const USER_URN = /urn:user:/i;
const FTP_URL = /\bftp:\/\//i;
const WORD_BEFORE_MENTION = /[\p{L}\p{M}\p{N}_.-]$/u;
const WORD_AFTER_MENTION = /^(?:[\p{L}\p{M}\p{N}_]|[.-][\p{L}\p{M}\p{N}_])/u;
const OPAQUE_TOKENS = new Set([
  "autolink",
  "characterEscape",
  "codeFenced",
  "codeIndented",
  "codeText",
  "definition",
  "htmlFlow",
  "htmlText",
  "image",
  "link",
  "literalAutolink",
]);

type MarkdownEvent = ReturnType<typeof postprocess>[number];
type MarkdownToken = MarkdownEvent[1];

export function isWorkspaceComposerMentionAttachedToWord(text: string, start: number): boolean {
  return WORD_BEFORE_MENTION.test(text.slice(Math.max(start - 2, 0), start));
}

function readTypedMentions(
  markdown: string,
  byVisibleText: ReadonlyMap<string, WorkspaceComposerMention>,
  nameLengths: readonly number[],
): WorkspaceComposerMentionMatch[] {
  const matches: WorkspaceComposerMentionMatch[] = [];
  if (nameLengths.length === 0) return matches;
  let offset = 0;
  while (offset < markdown.length) {
    const start = markdown.indexOf("@", offset);
    if (start < 0) break;
    offset = start + 1;
    if (isWorkspaceComposerMentionAttachedToWord(markdown, start)) continue;
    for (const length of nameLengths) {
      const end = offset + length;
      if (end > markdown.length) continue;
      const mention = byVisibleText.get(markdown.slice(offset, end));
      if (mention != null && !WORD_AFTER_MENTION.test(markdown.slice(end, end + 3))) {
        matches.push({
          kind: "text",
          start,
          end,
          userUuid: mention.userUuid,
          displayName: mention.displayName,
        });
        offset = end;
        break;
      }
    }
  }
  return matches;
}

function tokenText(markdown: string, token: MarkdownToken): string {
  return markdown.slice(token.start.offset, token.end.offset);
}

function readFtpRanges(markdown: string, token: MarkdownToken): SourceRange[] {
  const text = tokenText(markdown, token);
  if (!FTP_URL.test(text)) return [];

  // The message renderer also autolinks FTP, which GFM does not cover.
  const ranges: SourceRange[] = [];
  let start = token.start.offset;
  for (const inline of Lexer.lexInline(text)) {
    const end = start + inline.raw.length;
    if (inline.type === "link" && /^ftp:\/\//i.test(inline.href)) ranges.push({ start, end });
    start = end;
  }
  return ranges;
}

function childTokenText(
  markdown: string,
  events: readonly MarkdownEvent[],
  type: MarkdownToken["type"],
): string | undefined {
  const token = events.find(([phase, token]) => phase === "enter" && token.type === type)?.[1];
  return token == null ? undefined : tokenText(markdown, token);
}

function findTokenEnd(
  events: readonly MarkdownEvent[],
  start: number,
  token: MarkdownToken,
): number {
  let end = start + 1;
  while (end < events.length && events[end]?.[1] !== token) end += 1;
  return end;
}

function readUserLink(
  markdown: string,
  token: MarkdownToken,
  label: MarkdownToken | undefined,
): WorkspaceComposerMentionMatch | null {
  if (label?.type !== "label") return null;
  // Match the exact inline user link form that Workspace uses for mentions.
  const target = markdown.slice(label.end.offset, token.end.offset);
  if (!target.startsWith("(") || !target.endsWith(")")) return null;
  const destination = target.slice(1, -1);
  if (destination.trim() !== destination) return null;
  const reference = parseWorkspaceReferenceUrn(destination);
  return reference?.kind === "user"
    ? {
        kind: "reference",
        start: token.start.offset,
        end: token.end.offset,
        userUuid: reference.userUuid,
        displayName: markdown.slice(label.start.offset + 1, label.end.offset - 1).trim(),
      }
    : null;
}

function readNestedFenceMentions(
  markdown: string,
  children: readonly MarkdownEvent[],
  parseMentions: WorkspaceComposerMentionParser,
): readonly WorkspaceComposerMentionMatch[] {
  const fenceEnd = children.findIndex(
    ([phase, token]) => phase === "exit" && token.type === "codeFencedFence",
  );
  const openingFence = children.slice(0, fenceEnd);
  const info = childTokenText(markdown, openingFence, "codeFencedFenceInfo")?.toLowerCase();
  if (
    info !== "spoiler" &&
    (info !== "quote" || childTokenText(markdown, openingFence, "codeFencedFenceMeta"))
  ) {
    return [];
  }

  // Workspace interprets legacy quote/spoiler fences as Markdown. The lexer has
  // already separated body text from container prefixes and fence indentation.
  const body: string[] = [];
  const sourceOffsets: number[] = [];
  for (const [phase, token] of children.slice(fenceEnd + 1)) {
    if (phase !== "enter") continue;
    if (token.type === "codeFencedFence") break;
    const start = token.start.offset;
    let text: string;
    if (token.type === "codeFlowValue") {
      text = tokenText(markdown, token);
    } else if (token.type === "lineEnding") {
      text = /^(?:\r\n|\r|\n)/.exec(markdown.slice(start, start + 2))?.[0] ?? "";
    } else {
      continue;
    }
    body.push(text);
    for (let index = 0; index < text.length; index += 1) sourceOffsets.push(start + index);
  }
  return parseMentions(body.join("")).flatMap((match) => {
    const start = sourceOffsets[match.start];
    const last = sourceOffsets[match.end - 1];
    return start == null || last == null
      ? []
      : [
          {
            ...match,
            start,
            end: last + 1,
            ...(info === "quote" ? { quoted: true as const } : {}),
          },
        ];
  });
}

function readMarkdownMentionRanges(
  source: string,
  hasUserUrn: boolean,
  parseNested: WorkspaceComposerMentionParser,
): { excluded: readonly SourceRange[]; resolved: WorkspaceComposerMentionMatch[] } {
  const hasBom = source.startsWith("\ufeff");
  // The lexer discards one initial byte order mark before counting offsets.
  const markdown = hasBom ? source.slice(1) : source;
  const events = postprocess(
    parse(MESSAGE_MARKDOWN_OPTIONS)
      .document()
      .write(preprocess()(source, undefined, true)),
  );
  const excluded: SourceRange[] = [];
  const resolved: WorkspaceComposerMentionMatch[] = [];
  const hasFtp = FTP_URL.test(markdown);

  let index = 0;
  while (index < events.length) {
    const event = events[index];
    index += 1;
    if (event?.[0] !== "enter") continue;
    const token = event[1];
    if (hasFtp && token.type === "data") excluded.push(...readFtpRanges(markdown, token));
    if (!OPAQUE_TOKENS.has(token.type)) continue;
    const start = token.start.offset;
    const end = token.end.offset;
    const last = findTokenEnd(events, index - 1, token);
    if (token.type === "codeFenced") {
      resolved.push(...readNestedFenceMentions(markdown, events.slice(index, last), parseNested));
    } else if (hasUserUrn && token.type === "link") {
      const mention = readUserLink(markdown, token, events[index]?.[1]);
      if (mention != null) resolved.push(mention);
    }
    excluded.push({ start, end });
    index = last + 1;
  }
  if (hasBom) {
    for (const range of [...excluded, ...resolved]) {
      range.start += 1;
      range.end += 1;
    }
  }
  return { excluded, resolved };
}

/** Prepare name matching once for the current Workspace user list. */
export function createWorkspaceComposerMentionParser(
  mentions: readonly WorkspaceComposerMention[],
  { secretFragments = true }: { secretFragments?: boolean } = {},
): WorkspaceComposerMentionParser {
  const byVisibleText = new Map(
    mentions
      .filter((mention) => mention.visibleText.trim().length > 0)
      .map((mention) => [mention.visibleText, mention]),
  );
  const nameLengths = [...new Set([...byVisibleText.keys()].map((name) => name.length))].sort(
    (left, right) => right - left,
  );

  function parseMarkdownMentions(markdown: string): readonly WorkspaceComposerMentionMatch[] {
    const typed = readTypedMentions(markdown, byVisibleText, nameLengths);
    const hasUserUrn = USER_URN.test(markdown);
    if (!hasUserUrn && (typed.length === 0 || !POSSIBLE_MARKDOWN_LITERAL.test(markdown))) {
      return typed;
    }

    const { excluded, resolved } = readMarkdownMentionRanges(
      markdown,
      hasUserUrn,
      parseMarkdownMentions,
    );
    let excludedIndex = 0;
    for (const match of typed) {
      while ((excluded[excludedIndex]?.end ?? Infinity) <= match.start) excludedIndex += 1;
      let range = excluded[excludedIndex];
      // A picker label can itself contain Markdown tokens, such as an email address.
      while (range != null && range.start > match.start && range.end <= match.end) {
        excludedIndex += 1;
        range = excluded[excludedIndex];
      }
      if (range == null || range.start >= match.end) resolved.push(match);
    }
    // A matched picker label replaces any references within the label.
    resolved.sort((left, right) => left.start - right.start);
    let previousEnd = 0;
    return resolved.filter((match) => {
      if (match.start < previousEnd) return false;
      previousEnd = match.end;
      return true;
    });
  }

  return (markdown) => {
    if (!secretFragments || !hasWorkspaceSecretDraft(markdown)) {
      return parseMarkdownMentions(markdown);
    }
    let fragments: ReturnType<typeof parseWorkspaceSecretDraft>;
    try {
      fragments = parseWorkspaceSecretDraft(markdown);
    } catch {
      // The composer can contain unfinished secret delimiters while typing.
      return parseMarkdownMentions(markdown);
    }
    // Transport replaces each secret body with a link. Use a same-width link
    // here so the outer Markdown is parsed independently without shifting ranges.
    const outside = replaceWorkspaceSecretDraft(
      markdown,
      fragments,
      fragments.map(({ start, end }) => `[](${"x".repeat(end - start - 4)})`),
    );
    const inside = fragments.flatMap(({ start, text }) => {
      const offset = start + WORKSPACE_SECRET_DRAFT_OPEN.length;
      return parseMarkdownMentions(text).map((match) => ({
        ...match,
        start: match.start + offset,
        end: match.end + offset,
      }));
    });
    return [...parseMarkdownMentions(outside), ...inside].sort(
      (left, right) => left.start - right.start,
    );
  };
}
