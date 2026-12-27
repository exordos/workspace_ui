import type {
  WorkspaceMessageBodyMetadata,
  WorkspaceMessageFileReference,
  WorkspaceMessageBodyQuoteSegment,
  WorkspaceMessageBodySegment,
} from "~/shared/lib/workspace-message-render/workspace-message-document.types";
import type { WorkspaceSecretUrnReference } from "~/shared/lib/workspace-reference-urn.lib";
import type { LoadWorkspaceFilePreview } from "./messenger-workspace-message-file-preview.hook";
import type React from "react";

export interface WorkspaceMessageBodyProps {
  html: string;
  fileReferences?: readonly WorkspaceMessageFileReference[];
  segments?: readonly WorkspaceMessageBodySegment[];
  renderQuote?: (segment: WorkspaceMessageBodyQuoteSegment, index: number) => React.ReactNode;
  renderSecret?: (reference: WorkspaceSecretUrnReference) => React.ReactNode;
  downloadOwnerKey?: string | null;
  audioMessageUuid?: string;
  audioKeyUuid?: string;
  loadAudio?: LoadWorkspaceFilePreview;
  metadata: WorkspaceMessageBodyMetadata;
  useInlineMeta: boolean;
  bodyRef?: React.Ref<HTMLDivElement>;
  onBodyClick?: React.MouseEventHandler<HTMLDivElement>;
}
