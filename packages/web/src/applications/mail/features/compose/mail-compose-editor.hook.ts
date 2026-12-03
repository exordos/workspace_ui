import { useCallback, useRef, useState } from "react";
import { sanitizeComposeSeed } from "./mail-compose-html.lib";
import type { ClipboardEvent, KeyboardEvent } from "react";

const TOGGLE_COMMANDS = ["bold", "italic", "underline", "strikeThrough"] as const;
export type ToggleCommand = (typeof TOGGLE_COMMANDS)[number];

export type EditorCommand =
  | ToggleCommand
  | "formatBlock"
  | "fontSize"
  | "foreColor"
  | "justifyLeft"
  | "justifyCenter"
  | "justifyRight"
  | "justifyFull"
  | "outdent"
  | "indent"
  | "insertOrderedList"
  | "insertUnorderedList"
  | "insertText"
  | "createLink";

function isWithinEditor(editor: HTMLElement, range: Range): boolean {
  return editor.contains(range.startContainer) && editor.contains(range.endContainer);
}

/** Own the DOM selection and preserve the browser's editing/undo stack across React renders. */
export function useMailComposeEditor(
  initialHtml: string,
  onBodyChange?: (bodyHtml: string) => void,
) {
  // Each working copy mounts with its own key. In-place edits must preserve DOM selection.
  const [seed] = useState(initialHtml);
  const editorRef = useRef<HTMLDivElement | null>(null);
  const body = useRef<string | null>(null);
  const selectionRange = useRef<Range | null>(null);
  const [activeCommands, setActiveCommands] = useState<readonly ToggleCommand[]>([]);

  const attachEditor = useCallback(
    (editor: HTMLDivElement | null) => {
      editorRef.current = editor;
      if (!editor) return;
      body.current ??= sanitizeComposeSeed(seed);
      editor.innerHTML = body.current;
      selectionRange.current = null;
    },
    [seed],
  );

  const rememberSelection = useCallback(() => {
    const editor = editorRef.current;
    const selection = editor?.ownerDocument.getSelection();
    if (!editor || !selection?.rangeCount) return;
    const currentRange = selection.getRangeAt(0);
    if (!isWithinEditor(editor, currentRange)) return;
    selectionRange.current = currentRange.cloneRange();
    const next = TOGGLE_COMMANDS.filter((command) =>
      // Native toggle state includes marks on collapsed selections.
      // eslint-disable-next-line sonarjs/deprecation
      editor.ownerDocument.queryCommandState?.(command),
    );
    setActiveCommands((previous) =>
      previous.length === next.length && previous.every((item, index) => item === next[index])
        ? previous
        : next,
    );
  }, []);

  const syncContent = useCallback(() => {
    const html = editorRef.current?.innerHTML;
    if (html !== undefined && body.current !== html) {
      body.current = html;
      onBodyChange?.(html);
    }
    rememberSelection();
  }, [onBodyChange, rememberSelection]);

  const restoreSelection = useCallback((editor: HTMLDivElement) => {
    const activeRange = selectionRange.current;
    const selection = editor.ownerDocument.getSelection();
    editor.focus();
    if (!selection) return;
    if (activeRange && isWithinEditor(editor, activeRange)) {
      selection.removeAllRanges();
      selection.addRange(activeRange);
    } else {
      selection.selectAllChildren(editor);
      selection.collapseToEnd();
    }
  }, []);

  const runCommand = useCallback(
    (command: EditorCommand, value?: string) => {
      const editor = editorRef.current;
      if (!editor) return;
      restoreSelection(editor);
      const document = editor.ownerDocument;
      // Native commands keep insertion and formatting in the same undo history as typing.
      // eslint-disable-next-line sonarjs/deprecation
      document.execCommand?.(
        command,
        false,
        value === "inherit" ? getComputedStyle(editor).color : value,
      );
      syncContent();
    },
    [restoreSelection, syncContent],
  );

  const insertLink = useCallback(
    (url: string) => {
      const editor = editorRef.current;
      if (!editor) return;
      restoreSelection(editor);
      const selection = editor.ownerDocument.getSelection();
      if (!selection || selection.isCollapsed) {
        const link = editor.ownerDocument.createElement("a");
        link.href = url;
        link.textContent = url;
        // The DOM-created anchor uses a validated URL and keeps undo history.
        // eslint-disable-next-line sonarjs/deprecation
        editor.ownerDocument.execCommand?.("insertHTML", false, link.outerHTML);
        syncContent();
        return;
      }
      runCommand("createLink", url);
    },
    [restoreSelection, runCommand, syncContent],
  );

  const onPaste = useCallback(
    (event: ClipboardEvent<HTMLDivElement>) => {
      event.preventDefault();
      const text = event.clipboardData.getData("text/plain");
      if (!text) return;
      rememberSelection();
      runCommand("insertText", text);
    },
    [rememberSelection, runCommand],
  );

  const onKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      if (event.nativeEvent.isComposing || event.altKey || !(event.ctrlKey || event.metaKey))
        return;
      const keyboardCommands = { b: "bold", i: "italic", u: "underline" } as const;
      const key = event.key.toLowerCase();
      if (!(key === "b" || key === "i" || key === "u")) return;
      event.preventDefault();
      rememberSelection();
      runCommand(keyboardCommands[key]);
    },
    [rememberSelection, runCommand],
  );

  const getHtml = useCallback(() => body.current ?? sanitizeComposeSeed(seed), [seed]);
  const focus = useCallback(() => editorRef.current?.focus(), []);
  const clear = useCallback(() => {
    body.current = "";
    selectionRange.current = null;
    if (editorRef.current) editorRef.current.textContent = "";
    setActiveCommands([]);
  }, []);

  return {
    activeCommands,
    attachEditor,
    getHtml,
    focus,
    clear,
    insertLink,
    onPaste,
    onKeyDown,
    rememberSelection,
    runCommand,
    syncContent,
  };
}
