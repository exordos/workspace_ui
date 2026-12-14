import { useRef, useState } from "react";
import { chatCommands } from "~/applications/messenger/model/chats/chat-commands";
import { canEditStreamAvatar } from "~/applications/messenger/model/chats/messenger-stream-settings.lib";
import type { MessengerStream } from "~/applications/messenger/model/messenger.types";
import { AvatarEditorDialog } from "~/features/workspace-avatar/avatar-editor-dialog.ui";
import { WorkspaceAvatar } from "~/features/workspace-avatar/workspace-avatar.ui";
import { t } from "~/i18n/i18n";
import { workspaceRuntimeOwnerKey } from "~/platform/sessions/workspace-runtime.lib";
import type { WorkspaceRuntimeContext } from "~/platform/sessions/workspace-runtime.types";
import { resolveAvatarBackgroundColor } from "~/shared/lib/avatar-color.lib";
import { Icon } from "~/shared/ui/icon";

export function ChannelInfoAvatar({
  stream,
  runtime,
  title,
  color,
  encrypted = false,
}: Readonly<{
  stream?: MessengerStream | null;
  runtime?: WorkspaceRuntimeContext | null;
  title: string;
  color?: number | null;
  encrypted?: boolean;
}>) {
  const editable = stream != null && runtime != null && canEditStreamAvatar(stream, runtime);
  const avatar = (
    <WorkspaceAvatar
      size={encrypted ? "xl" : "lg"}
      avatarUrn={stream?.avatarUrn}
      style={{ backgroundColor: resolveAvatarBackgroundColor(color) }}
      interactive={editable}
    >
      {encrypted ? (
        <span role="img" aria-label={t("e2ee.protectedChat")}>
          <Icon name="chatLock" size={40} className="text-text-primary" />
        </span>
      ) : (
        title.slice(0, 1)
      )}
    </WorkspaceAvatar>
  );
  if (!editable) return avatar;
  return (
    <ChannelAvatarEditor
      key={`${workspaceRuntimeOwnerKey(runtime)}:${runtime.runtimeGeneration}:${stream.uuid}`}
      stream={stream}
      runtime={runtime}
    >
      {avatar}
    </ChannelAvatarEditor>
  );
}

function ChannelAvatarEditor({
  stream,
  runtime,
  children,
}: Readonly<{
  stream: MessengerStream;
  runtime: WorkspaceRuntimeContext;
  children: React.ReactNode;
}>) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(file: File | null) {
    if (busy) return;
    setError(null);
    setBusy(true);
    try {
      const result = await chatCommands.updateAvatar({
        runtimeContext: runtime,
        streamUuid: stream.uuid,
        file,
      });
      if (result.status === "applied") setOpen(false);
    } catch {
      setError(t(file ? "settings.avatarUpdateError" : "settings.avatarRemoveError"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        ref={trigger}
        type="button"
        aria-label={t("channel.editAvatar")}
        aria-haspopup="dialog"
        className="group/avatar relative shrink-0 rounded-full focus-visible:outline-none"
        onClick={() => {
          setError(null);
          setOpen(true);
        }}
      >
        {children}
        <span
          aria-hidden
          className="pointer-events-none absolute bottom-0 right-0 flex h-5 w-5 items-center justify-center rounded-full bg-icon-base text-white"
        >
          <Icon name="stylus" size={12} className="text-current" />
        </span>
      </button>
      <AvatarEditorDialog
        open={open}
        title={t("channel.editAvatar")}
        onOpenChange={setOpen}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          trigger.current?.focus();
        }}
        hasAvatar={!!stream.avatarUrn}
        busy={busy}
        error={error}
        onErrorChange={setError}
        onApply={save}
        preview={{
          name: stream.name,
          avatarUrn: stream.avatarUrn,
          backgroundColor: resolveAvatarBackgroundColor(stream.color),
          fallback: stream.encryption ? (
            <Icon name="chatLock" size={40} />
          ) : (
            stream.name.slice(0, 1)
          ),
        }}
        warnings={stream.encryption ? [t("channel.avatarEncryptionNotice")] : undefined}
      />
    </>
  );
}
