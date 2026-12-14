import type { MailDraftResponseMode } from "../../model/drafts/mail-draft-response.lib";
import type { MailMessageLink } from "../../model/messages/mail-message-text.lib";
import type { ReactNode } from "react";

// Address information rendered in the message header and supplied to reply handlers.
export interface MailReaderAddress {
  name: string;
  email: string;
}

// Metadata needed to display a file and pass it to the caller's open action.
export interface MailReaderAttachment {
  id: string;
  fileName: string;
  contentType?: string;
  sizeBytes?: number;
  unavailable?: boolean;
}

export type MailReaderRsvp = "accepted" | "declined";

// Calendar card display and response state supplied by the caller.
export interface MailReaderInvitation {
  id: string;
  title: string;
  dateLabel: string; // Localized time range and time zone for display.
  location?: string;
  response?: MailReaderRsvp;
  pendingResponse?: MailReaderRsvp; // Response being submitted, if any.
}

// One displayed message and the context carried by its actions.
export interface MailReaderMessage {
  id: string;
  sender: MailReaderAddress & { avatarUrl?: string };
  recipients: readonly MailReaderAddress[];
  sentAt?: string; // ISO timestamp with an explicit time zone.
  createdAt?: string; // Workspace record time when the original send time is unknown.
  body: string; // Plain text with preserved line breaks.
  bodyLinks?: readonly MailMessageLink[]; // Ordered ranges in body with validated destinations.
  bodyHtml?: string; // Untrusted HTML from the message payload.
  loadInlineImage?: (contentId: string, signal: AbortSignal) => Promise<Blob | undefined>;
  invitation?: MailReaderInvitation;
  attachments?: readonly MailReaderAttachment[];
  canReplyAll?: boolean; // Override when the caller has more complete recipient information.
}

// Messages are shown in the supplied order.
export interface MailReaderThread {
  id: string;
  subject: string;
  messages: readonly MailReaderMessage[];
  collapsedMessageCount?: number; // Initially hide this many after the first message, keeping the last one visible.
}

export type MailReaderResponseMode = MailDraftResponseMode;

// The reader handles display and disclosure, and delegates actions to the host.
export interface MailReaderProps {
  thread: MailReaderThread;
  actions?: ReactNode; // Mailbox-level toolbar slot.
  onRespond?: (mode: MailReaderResponseMode, message: MailReaderMessage, quote?: string) => void;
  onOpenAttachment?: (attachment: MailReaderAttachment, message: MailReaderMessage) => void;
  onOpenCalendar?: (invitation: MailReaderInvitation, message: MailReaderMessage) => void;
  onRsvp?: (
    response: MailReaderRsvp,
    invitation: MailReaderInvitation,
    message: MailReaderMessage,
  ) => void;
  className?: string;
}
