import { useCallback, useLayoutEffect, useRef, useState } from "react";
import type { MessageComposerProps } from "./message-composer.types";

interface UseComposerDraftParams {
  initialValue: MessageComposerProps["initialValue"];
  draftSessionKey: MessageComposerProps["draftSessionKey"];
  editSession: MessageComposerProps["editSession"];
  onValueChange: MessageComposerProps["onValueChange"];
  setAiMenuOpen: (open: boolean) => void;
  setScheduleMenuOpen: (open: boolean) => void;
  setSavedSnippetsMenuOpen: (open: boolean) => void;
  setMediaPickerOpen: (open: boolean) => void;
  setMode: (mode: "write" | "preview") => void;
}

export function useComposerDraft({
  initialValue,
  draftSessionKey,
  editSession,
  onValueChange,
  setAiMenuOpen,
  setScheduleMenuOpen,
  setSavedSnippetsMenuOpen,
  setMediaPickerOpen,
  setMode,
}: UseComposerDraftParams) {
  const [value, setRawValue] = useState(initialValue ?? "");
  const valueRef = useRef(value);
  useLayoutEffect(() => {
    valueRef.current = value;
  }, [value]);
  const isEditing = editSession != null;
  const editModeDraftSnapshotRef = useRef<string | null>(null);
  const activeEditSessionKeyRef = useRef<string | null>(null);
  const initialValueRef = useRef(initialValue);
  const draftSessionKeyRef = useRef(draftSessionKey);

  // Restore edit and draft sessions in order before new input can reach the editor.
  useLayoutEffect(() => {
    if (!isEditing || editSession == null) {
      if (activeEditSessionKeyRef.current == null) return;
      activeEditSessionKeyRef.current = null;
      if (editModeDraftSnapshotRef.current != null) {
        setRawValue(editModeDraftSnapshotRef.current);
      }
      editModeDraftSnapshotRef.current = null;
      return;
    }

    const editSessionKey = `${editSession.messageId}:${editSession.sessionKey ?? ""}`;
    if (activeEditSessionKeyRef.current === editSessionKey) return;
    if (activeEditSessionKeyRef.current == null) {
      editModeDraftSnapshotRef.current = value;
    }
    activeEditSessionKeyRef.current = editSessionKey;
    setRawValue(editSession.initialMarkdown);
    setAiMenuOpen(false);
    setScheduleMenuOpen(false);
    setSavedSnippetsMenuOpen(false);
    setMediaPickerOpen(false);
    setMode("write");
  }, [
    editSession,
    isEditing,
    value,
    setAiMenuOpen,
    setScheduleMenuOpen,
    setSavedSnippetsMenuOpen,
    setMediaPickerOpen,
    setMode,
  ]);

  useLayoutEffect(() => {
    if (isEditing) return;

    const previousDraftSessionKey = draftSessionKeyRef.current;
    const hasDraftSessionKey = draftSessionKey !== undefined;
    const draftSessionChanged = hasDraftSessionKey && draftSessionKey !== previousDraftSessionKey;
    const switchedToLegacyDraftMode = !hasDraftSessionKey && previousDraftSessionKey !== undefined;
    const legacyInitialValueChanged = initialValue !== initialValueRef.current;

    draftSessionKeyRef.current = draftSessionKey;
    initialValueRef.current = initialValue;

    if (
      draftSessionChanged ||
      switchedToLegacyDraftMode ||
      (!hasDraftSessionKey && legacyInitialValueChanged)
    ) {
      setRawValue(initialValue ?? "");
    }
  }, [draftSessionKey, initialValue, isEditing]);

  // Changes the editor without notifying its draft owner.
  const setDisplayedValue = useCallback((value: string) => {
    valueRef.current = value;
    setRawValue(value);
  }, []);

  const setValue = useCallback(
    (next: string | ((prev: string) => string)) => {
      const resolved = typeof next === "function" ? next(valueRef.current) : next;
      setDisplayedValue(resolved);
      // Controlled draft callbacks can update the parent or its stores. Keep
      // those effects outside React's state updater/render phase.
      if (!isEditing || editSession?.preserveWorkspaceReplyContext === true) {
        onValueChange?.(resolved);
      }
    },
    [editSession?.preserveWorkspaceReplyContext, isEditing, onValueChange, setDisplayedValue],
  );

  return {
    value,
    setValue,
    setDisplayedValue,
    isEditing,
  };
}
