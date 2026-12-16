import type { MentionSuggestion } from "~/features/mention-suggest/mention-suggest.types";
import type { ComposerEmojiSuggestion } from "./message-composer-emoji.lib";
import type { WorkspaceComposerReference } from "./message-composer-reference.lib";
import type { CSSProperties, RefObject } from "react";

export type ComposerSuggestion =
  MentionSuggestion | WorkspaceComposerReference | ComposerEmojiSuggestion;

export interface ComposerMentionDropdownProps {
  suggestions: ComposerSuggestion[];
  activeIndex: number;
  listboxId: string;
  panelRef: RefObject<HTMLDivElement | null>;
  positionStyle: CSSProperties | undefined;
  onSelect: (suggestion: ComposerSuggestion) => void;
  onHoverIndex: (index: number) => void;
}
