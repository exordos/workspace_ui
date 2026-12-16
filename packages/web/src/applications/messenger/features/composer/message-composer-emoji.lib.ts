import {
  resolveShortcodeToUnicode,
  searchEmojiShortcodes,
} from "~/shared/lib/emoji-shortcodes.lib";
import type { EmojiShortcodeMatch } from "~/shared/lib/emoji-shortcodes.lib";

const STARTER_SHORTCODES = ["smile", "joy", "heart", "thumbs_up", "fire", "tada", "clap", "eyes"];

export type ComposerEmojiSuggestion = EmojiShortcodeMatch & { kind: "emoji" };

export function getComposerEmojiSuggestions(query: string): ComposerEmojiSuggestion[] {
  if (query.length > 0) {
    return searchEmojiShortcodes(query, STARTER_SHORTCODES.length).map((match) => ({
      kind: "emoji",
      ...match,
    }));
  }

  return STARTER_SHORTCODES.flatMap((shortcode) => {
    const unicode = resolveShortcodeToUnicode(shortcode);
    return unicode == null ? [] : [{ kind: "emoji", shortcode, unicode }];
  });
}

export function getComposerEmojiTrigger(text: string, cursor: number) {
  const match = /(?:^|\s):([a-z0-9_+-]*)$/i.exec(text.slice(0, cursor));
  if (match == null || match.index + match[0].length !== cursor) return null;

  const query = match[1] ?? "";
  const suffix = /^[a-z0-9_+-]*/i.exec(text.slice(cursor))?.[0] ?? "";
  const end = cursor + suffix.length;
  if (text[end] === ":") return null;

  return { query, start: cursor - query.length - 1, end };
}
