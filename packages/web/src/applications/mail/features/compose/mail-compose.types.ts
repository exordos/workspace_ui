import type { MailDraftResponseMode } from "../../model/drafts/mail-draft-response.lib";
import type {
  MailDraftAttachment,
  MailDraftEdit,
  MailDraftFile,
  MailDraftFields,
  MailDraftRecipient,
  MailDraftWorkingCopy,
} from "../../model/drafts/mail-drafts.model";

/** Appearance and default title for a draft opened by a mailbox or reader. */
export type MailComposeMode = "new" | MailDraftResponseMode;

/** An address the composer can suggest, accept, or display as a chip. */
export interface MailComposeRecipient extends MailDraftRecipient {
  avatarColor?: "blue" | "purple" | "green"; // Presentation hint.
}

/** A mailbox identity offered in the sender menu. */
export interface MailComposeSender {
  id: string; // Stable identity returned with the draft.
  name?: string;
  email: string;
}

/** Attachment metadata, with the original File when the user chose it locally. */
export type MailComposeAttachment = MailDraftAttachment;

/** UI draft data delivered to a caller when it handles a send or schedule intent. */
export interface MailComposeDraft extends MailDraftFields {
  to: readonly MailComposeRecipient[];
  cc: readonly MailComposeRecipient[];
  bcc: readonly MailComposeRecipient[];
}

/** View-only composer contract. Remount with a new key to start a different draft. */
export interface MailComposeProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  minimized?: boolean; // A host can control whether the open draft is docked.
  onMinimizedChange?: (minimized: boolean) => void;
  container?: HTMLElement | null; // Positioned mail content pane for the dialog and backdrop.
  mode?: MailComposeMode;
  initialDraft?: Partial<MailComposeDraft>;
  workingCopy?: {
    getSnapshot: () => MailDraftWorkingCopy | undefined;
    subscribe: (listener: () => void) => () => void;
    edit: (edit: MailDraftEdit) => void;
    addAttachments: (files: readonly MailDraftFile[], replaceId?: string) => void;
    retryAttachment: (id: string) => void;
    resolveConflict: (choice: "local" | "server") => void;
  };
  recipientSuggestions?: readonly MailComposeRecipient[];
  senders?: readonly MailComposeSender[];
  sendPending?: boolean;
  sendRecovery?: { retry?: () => void };
  onSend?: (draft: MailComposeDraft) => void;
  onSchedule?: (draft: MailComposeDraft, scheduledAt: Date) => void;
  onSave?: () => void;
  onDiscard?: () => boolean | void | Promise<boolean>;
}
