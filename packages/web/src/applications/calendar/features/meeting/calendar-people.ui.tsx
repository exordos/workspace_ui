import { useEffect, useId, useRef, useState } from "react";
import { buildWorkspaceRequestOptions } from "~/entities/workspace-auth/workspace-auth.lib";
import {
  selectCurrentWorkspaceRuntimeContext,
  useWorkspaceAuthStore,
} from "~/entities/workspace-auth/workspace-auth.model";
import { WorkspaceAvatar } from "~/features/workspace-avatar/workspace-avatar.ui";
import { useTranslation } from "~/i18n/i18n";
import { useUsersById, useUsersOwnerKey } from "~/modules/users/users";
import { isSelectableWorkspaceUser, selectUserDisplayName } from "~/modules/users/users-selectors";
import type { User } from "~/modules/users/users-types";
import { workspaceRuntimeOwnerKey } from "~/platform/sessions/workspace-runtime.lib";
import { listCalendarParticipants } from "~/shared/api/calendar-resources.api";
import { visitWorkspacePages } from "~/shared/api/workspace-pagination.lib";
import { matchesUserPickerQuery } from "~/shared/lib/user-picker";
import { Checkbox } from "~/shared/ui/checkbox";
import { CompactTextField, CompactTextFieldInput } from "~/shared/ui/compact-text-field";
import { Icon } from "~/shared/ui/icon";
import type { CalendarEventDialogProps } from "./calendar-meeting.types";

function useDirectory() {
  const runtime = useWorkspaceAuthStore(selectCurrentWorkspaceRuntimeContext);
  const users = useUsersById();
  const key = useUsersOwnerKey();
  return {
    runtime,
    users: runtime && key === workspaceRuntimeOwnerKey(runtime) ? users : undefined,
  };
}

function Person({ user, name }: Readonly<{ user?: User; name: string }>) {
  return (
    <>
      <WorkspaceAvatar avatarUrn={user?.avatarUrl} size="sm" className="size-6! shrink-0">
        {name.slice(0, 1).toUpperCase()}
      </WorkspaceAvatar>
      <span className="truncate">{name}</span>
    </>
  );
}

export function CalendarPeople({
  ids,
  onRemove,
  disabled,
}: Readonly<{ ids: readonly string[]; onRemove?: (id: string) => void; disabled?: boolean }>) {
  const { t } = useTranslation();
  const { users } = useDirectory();
  return (
    <div className="flex flex-wrap gap-2">
      {ids.map((id) => {
        const user = users?.[id];
        const name = selectUserDisplayName(user, user?.username ?? id);
        return (
          <span
            key={id}
            className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-compact-field-bg py-1 pl-1 pr-2.5 text-sm"
          >
            <Person user={user} name={name} />
            {onRemove && (
              <button
                type="button"
                className="flex size-5 shrink-0 items-center justify-center rounded-full text-text-secondary hover:text-text-primary"
                disabled={disabled}
                onClick={() => onRemove(id)}
                aria-label={t("calendarUi.meeting.removePerson", { name })}
              >
                <Icon name="close" size={16} />
              </button>
            )}
          </span>
        );
      })}
    </div>
  );
}

function useEligibleMembers(runtime: ReturnType<typeof useDirectory>["runtime"]) {
  const [roster, setRoster] = useState<{ runtime: typeof runtime; ids: Set<string> | null }>();
  useEffect(() => {
    if (!runtime) return;
    const controller = new AbortController();
    const options = buildWorkspaceRequestOptions(
      runtime,
      undefined,
      AbortSignal.any([controller.signal, AbortSignal.timeout(30000)]),
    );
    const ids = new Set<string>();
    void visitWorkspacePages(
      (pageMarker) => listCalendarParticipants(options, { pageLimit: 200, pageMarker }),
      () => controller.signal.aborted,
      (items) => items.forEach((item) => ids.add(item.uuid)),
    )
      .then((finished) => {
        if (finished) setRoster({ runtime, ids });
      })
      .catch(() => {
        if (!controller.signal.aborted) setRoster({ runtime, ids: null });
      });
    return () => controller.abort();
  }, [runtime]);
  return roster?.runtime === runtime ? roster.ids : undefined;
}

function CalendarParticipantPicker({
  ids = [],
  disabled,
  onChange,
}: Readonly<{ ids?: readonly string[]; disabled: boolean; onChange: (ids: string[]) => void }>) {
  const { t } = useTranslation();
  const { runtime, users } = useDirectory();
  const members = useEligibleMembers(runtime);
  const id = useId();
  const list = id + "-results";
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [open, setOpen] = useState(false);
  const expanded = open && !disabled;
  const results = expanded
    ? Object.values(users ?? {})
        .filter(isSelectableWorkspaceUser)
        .filter(
          (user) =>
            user.uuid !== runtime?.userUuid &&
            members?.has(user.uuid) &&
            !ids.includes(user.uuid) &&
            matchesUserPickerQuery(
              {
                fullName: selectUserDisplayName(user, user.username),
                username: user.username,
                email: user.email ?? "",
              },
              query.replace(/^@/, ""),
            ),
        )
        .slice(0, 30)
    : [];
  const current = results[active];
  let emptyMessage = t("calendarUi.meeting.noPeople");
  if (members === null) emptyMessage = t("calendarUi.meeting.peopleError");
  else if (!members || !users) emptyMessage = t("common.loading");

  function close() {
    setOpen(false);
    setActive(0);
  }

  function add(uuid: string) {
    onChange([...ids, uuid]);
    setQuery("");
    input.current?.focus();
    close();
  }

  return (
    <div>
      <label htmlFor={id} className="calendar-meeting__label">
        {t("calendarUi.meeting.participants")}
      </label>
      <div className="relative">
        <CompactTextField className="calendar-meeting__text-field">
          <CompactTextFieldInput
            id={id}
            ref={input}
            role="combobox"
            aria-controls={list}
            aria-expanded={expanded}
            aria-autocomplete="list"
            aria-activedescendant={current ? list + active : undefined}
            className="calendar-meeting__input"
            autoComplete="off"
            disabled={disabled}
            placeholder={t("calendarUi.meeting.searchPeople")}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActive(0);
              setOpen(true);
            }}
            onFocus={() => setOpen(true)}
            onClick={() => setOpen(true)}
            onBlur={close}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === "Enter") {
                event.preventDefault();
                if (current) add(current.uuid);
              }
              if (event.key === "Escape" && expanded) {
                event.preventDefault();
                event.stopPropagation();
                close();
              }
              if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                setOpen(true);
                if (results.length) {
                  const next =
                    (active + (event.key === "ArrowDown" ? 1 : -1) + results.length) %
                    results.length;
                  setActive(next);
                  document.getElementById(list + next)?.scrollIntoView?.({ block: "nearest" });
                }
              }
            }}
          />
        </CompactTextField>
        {expanded && (
          <div
            role="listbox"
            aria-label={t("calendarUi.meeting.participants")}
            id={list}
            className="absolute inset-x-0 top-full z-dropdown mt-1 max-h-48 overflow-auto rounded-lg border border-border-subtle bg-bg-elevated p-1 shadow-xl"
          >
            {results.map((user, index) => (
              <button
                type="button"
                key={user.uuid}
                role="option"
                tabIndex={-1}
                aria-selected={active === index}
                id={list + index}
                className="flex w-full items-center gap-2 rounded-md p-2 text-sm hover:bg-compact-field-bg aria-selected:bg-compact-field-bg"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => add(user.uuid)}
              >
                <Person user={user} name={selectUserDisplayName(user, user.username)} />
                <span className="truncate text-text-secondary">@{user.username}</span>
              </button>
            ))}
            {!results.length && (
              <div className="p-2 text-sm text-text-secondary">{emptyMessage}</div>
            )}
          </div>
        )}
      </div>
      {ids.length > 0 && (
        <div className="mt-2">
          <CalendarPeople
            ids={ids}
            disabled={disabled}
            onRemove={(id) => onChange(ids.filter((selected) => selected !== id))}
          />
        </div>
      )}
    </div>
  );
}

export function CalendarMeetingParticipants({
  draft,
  participantEdit,
  onDraftChange,
  disabled,
}: Readonly<
  Pick<CalendarEventDialogProps, "draft" | "participantEdit" | "onDraftChange"> & {
    disabled: boolean;
  }
>) {
  const { t } = useTranslation();
  if (participantEdit)
    return (
      <div>
        <span className="calendar-meeting__label">{t("calendarUi.meeting.participants")}</span>
        <CalendarPeople ids={draft.participantIds ?? []} />
      </div>
    );
  return (
    <div className="grid gap-2">
      <CalendarParticipantPicker
        ids={draft.participantIds}
        disabled={disabled}
        onChange={(participantIds) =>
          onDraftChange({
            ...draft,
            participantIds,
            participantsCanEdit: participantIds.length ? draft.participantsCanEdit : false,
          })
        }
      />
      {!!draft.participantIds?.length && (
        <label className="flex items-center gap-2 text-sm text-text-primary">
          <Checkbox
            shape="square"
            checked={draft.participantsCanEdit ?? false}
            disabled={disabled}
            onChange={(event) =>
              onDraftChange({ ...draft, participantsCanEdit: event.target.checked })
            }
          />
          {t("calendarUi.meeting.allowEdits")}
        </label>
      )}
    </div>
  );
}
