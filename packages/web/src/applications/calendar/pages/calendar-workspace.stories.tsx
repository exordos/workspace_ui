import { useMemo, useRef, useState } from "react";
import { expect, userEvent, waitFor, within } from "storybook/test";
import { t, useTranslation } from "~/i18n/i18n";
import { brand } from "~/shared/lib/brand";
import { Avatar } from "~/shared/ui/avatar";
import { Badge } from "~/shared/ui/badge";
import { Icon } from "~/shared/ui/icon";
import {
  moveCalendarDay,
  moveCalendarMonth,
  startOfCalendarWeek,
} from "../model/calendar-dates.lib";
import {
  editPreviewMeeting,
  newPreviewMeeting,
  previewDay,
  previewEvents,
  previewGroups,
  previewMeetingId,
  previewMonth,
} from "./calendar-workspace.fixtures";
import { CalendarWorkspace } from "./calendar-workspace.ui";
import type { CalendarEventDraft } from "../features/meeting";
import type { CalendarAgendaMode } from "../model/calendar-ranges.lib";
import type { CalendarEvent, CalendarView } from "../model/calendar.types";
import type { Meta, StoryObj } from "@storybook/react-vite";

type InitialScreen = CalendarView | "create" | "edit" | "week-swipe";
interface PreviewEditor {
  key: string;
  mode: "create" | "edit";
  draft: CalendarEventDraft;
  resumeRequest?: number;
}

const previewAccounts = [
  { id: "primary", count: 1 },
  { id: "selected", count: 23 },
  { id: "research" },
  { id: "personal" },
] as const;

// Shows the desktop application chrome around the Calendar fixture.
function CalendarPreviewHeader() {
  const { t, locale } = useTranslation();
  return (
    <header
      className="relative mb-1 h-[121px] shrink-0 rounded-b-xl bg-bg-elevated pt-1 text-center"
      aria-hidden="true"
    >
      <div className="absolute left-[15px] top-3 flex gap-2">
        <span className="size-[19px] rounded-full bg-indicator-red" />
        <span className="size-[19px] rounded-full bg-indicator-yellow" />
        <span className="size-[19px] rounded-full bg-indicator-green" />
      </div>
      <span className="text-lg font-semibold text-text-primary">{t("nav.calendar")}</span>
      <div className="absolute inset-x-[15px] top-[49px] flex h-16 items-center justify-between gap-4">
        <div className="hidden items-center gap-4 min-[900px]:flex">
          {previewAccounts.map((account) => (
            <span key={account.id} className="relative size-10 shrink-0">
              <img
                src={brand.logoUrl}
                alt=""
                className={`size-full rounded-lg ${account.id === "selected" ? "ring-1 ring-accent" : ""}`}
              />
              {"count" in account ? (
                <Badge count={account.count} size="sm" className="absolute -right-2 top-0" />
              ) : null}
            </span>
          ))}
          <Icon name="add" size={36} className="text-icon-base" />
        </div>
        <div className="flex items-center gap-3 text-icon-base min-[1250px]:ml-auto">
          <Icon name="chatBubble" size={40} />
          <span className="grid size-16 place-items-center rounded-xl bg-card-bg text-text-primary">
            <Icon name="calendar" size={40} />
          </span>
          <Icon name="mail" size={40} />
          <Icon name="group" size={40} />
          <Icon name="phone" size={40} />
        </div>
        <div className="hidden h-10 w-[20vw] max-w-96 items-center rounded-lg bg-card-bg px-3 text-sm text-text-muted min-[1250px]:ml-14 min-[1250px]:flex">
          {t("search.search")}
          <Icon name="search" size={20} className="ml-auto" />
        </div>
        <div className="hidden items-center gap-4 text-left min-[900px]:ml-auto min-[900px]:flex">
          <Icon name="bell" size={36} className="text-icon-base" />
          <Avatar size="md">{locale === "ru" ? "ЕМ" : "EM"}</Avatar>
          <span>
            <span className="block text-sm">
              {locale === "ru" ? "Елена Морозова" : "Elena Morris"}
            </span>
            <span className="block text-sm text-text-secondary">{t("roles.admin")}</span>
          </span>
        </div>
      </div>
    </header>
  );
}

function CalendarPreview({ initialScreen = "week" }: Readonly<{ initialScreen?: InitialScreen }>) {
  const { locale } = useTranslation();
  const russian = locale === "ru";
  const layout =
    initialScreen === "month" || initialScreen === "week-swipe" ? initialScreen : "week";
  const [localToday] = useState(() => new Date());
  const today = { month: previewMonth, week: previewDay, "week-swipe": localToday }[layout];
  const groups = useMemo(() => previewGroups(russian), [russian]);
  const availableCalendars = useMemo(() => groups.flatMap((group) => group.calendars), [groups]);
  const calendars = useMemo(
    () =>
      groups.flatMap((group) =>
        group.calendars.map((calendar) => ({
          value: calendar.id,
          label: calendar.name,
          group: { id: group.id, label: group.name },
        })),
      ),
    [groups],
  );
  const seeds = useMemo(() => {
    // Keep the swipe fixtures on the same weekdays whenever the story is opened.
    const eventDate =
      layout === "week-swipe" ? moveCalendarDay(startOfCalendarWeek(today), 1) : today;
    return previewEvents(russian, availableCalendars, eventDate, layout);
  }, [russian, availableCalendars, today, layout]);
  const [date, setDate] = useState(today);
  const [view, setView] = useState<CalendarView>(() =>
    initialScreen === "month" || initialScreen === "day" ? initialScreen : "week",
  );
  const [showAgenda, setShowAgenda] = useState(true);
  const [agendaMode, setAgendaMode] = useState<CalendarAgendaMode>("upcoming");
  const [selectedId, setSelectedId] = useState(() =>
    initialScreen === "day" ? previewMeetingId : undefined,
  );
  const [enabledCalendars, setEnabledCalendars] = useState<ReadonlySet<string>>(
    () => new Set(availableCalendars.filter(({ id }) => id !== "exploration").map(({ id }) => id)),
  );
  const [entries, setEntries] = useState<readonly CalendarEvent[]>(seeds);
  const [descriptions, setDescriptions] = useState<Record<string, string>>({});
  const [editor, setEditor] = useState<PreviewEditor | undefined>(() => {
    if (initialScreen === "create") {
      return {
        key: "new",
        mode: "create",
        draft: {
          ...newPreviewMeeting(today),
          title: russian ? "Обсуждение релиза" : "Release discussion",
        },
      };
    }
    const seed = seeds.find(({ id }) => id === previewMeetingId);
    if (initialScreen === "edit" && seed)
      return { key: seed.id, mode: "edit", draft: editPreviewMeeting(seed) };
    return undefined;
  });
  const sequence = useRef(100);
  const events = entries.filter(({ calendarId }) => enabledCalendars.has(calendarId));
  const event = events.find((item) => item.id === selectedId);

  const showDate = (next: Date) => {
    setDate(next);
    setSelectedId(undefined);
  };
  const activateView = (next: CalendarView) => {
    setSelectedId(undefined);
    setView(next);
  };
  const openEditor = (getEditor: () => PreviewEditor) => {
    setEditor((current) =>
      current ? { ...current, resumeRequest: (current.resumeRequest ?? 0) + 1 } : getEditor(),
    );
  };
  const openNew = () =>
    openEditor(() => ({ key: "new", mode: "create", draft: newPreviewMeeting(date) }));
  const openEdit = (selected: CalendarEvent) =>
    openEditor(() => ({
      key: selected.id,
      mode: "edit",
      draft: editPreviewMeeting(selected, descriptions[selected.id]),
    }));

  function saveMeeting() {
    if (!editor) return;
    const { draft, key, mode } = editor;
    const calendar = availableCalendars.find(({ id }) => id === draft.calendarId);
    if (!calendar) return;
    const id =
      mode === "create"
        ? `00000000-0000-4000-8000-${String(sequence.current++).padStart(12, "0")}`
        : key;
    const saved: CalendarEvent = {
      id,
      calendarId: calendar.id,
      calendarName: calendar.name,
      color: calendar.color,
      title: draft.title.trim(),
      startsAt: draft.startsAt,
      endsAt: draft.endsAt,
      location: draft.location.trim() || undefined,
    };
    setEntries((previous) =>
      mode === "create"
        ? [...previous, saved]
        : previous.map((entry) => (entry.id === key ? saved : entry)),
    );
    setDescriptions((previous) => ({ ...previous, [id]: draft.description }));
    if (mode === "create") {
      setEnabledCalendars((previous) => new Set([...previous, calendar.id]));
      showDate(draft.startsAt);
      setSelectedId(id);
    }
    setEditor(undefined);
  }

  function deleteMeeting() {
    if (!editor) return;
    setEntries((previous) => previous.filter(({ id }) => id !== editor.key));
    setSelectedId(undefined);
    setEditor(undefined);
  }

  return (
    <div className="flex h-dvh min-h-[650px] flex-col overflow-hidden bg-bg text-text-primary">
      <CalendarPreviewHeader />
      <CalendarWorkspace
        date={date}
        today={today}
        view={view}
        groups={groups}
        enabledCalendarIds={enabledCalendars}
        events={events}
        agenda={{ events, mode: agendaMode, onModeChange: setAgendaMode }}
        showAgenda={showAgenda}
        onToggleAgenda={() => setShowAgenda((previous) => !previous)}
        onDateChange={showDate}
        onViewChange={activateView}
        onNavigate={(direction) => {
          const dayOffset = view === "week" ? 7 * direction : direction;
          showDate(
            view === "month"
              ? moveCalendarMonth(date, direction)
              : moveCalendarDay(date, dayOffset),
          );
        }}
        onToday={() => showDate(today)}
        onToggleCalendar={(id) =>
          setEnabledCalendars((previous) => {
            const next = new Set(previous);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            return next;
          })
        }
        onCreate={openNew}
        onSelectEvent={(selected) => setSelectedId(selected.id)}
        onSelectGridDate={(selected) => {
          showDate(selected);
          activateView("day");
        }}
        details={
          event
            ? {
                event,
                onClose: () => setSelectedId(undefined),
                onEdit: openEdit,
                description: descriptions[event.id],
              }
            : undefined
        }
        meeting={
          editor
            ? {
                draftKey: editor.key,
                dialog: {
                  open: true,
                  mode: editor.mode,
                  draft: editor.draft,
                  resumeRequest: editor.resumeRequest,
                  calendarOptions: calendars,
                  calendarName: availableCalendars.find(({ id }) => id === editor.draft.calendarId)
                    ?.name,
                  onDraftChange: (draft) =>
                    setEditor((current) =>
                      current?.key === editor.key ? { ...current, draft } : current,
                    ),
                  onOpenChange: (open) => {
                    if (!open) setEditor(undefined);
                  },
                  onSubmit: saveMeeting,
                  onDelete: editor.mode === "edit" ? deleteMeeting : undefined,
                },
              }
            : undefined
        }
      />
    </div>
  );
}

const meta = {
  title: "Applications/Calendar/Workspace",
  component: CalendarPreview,
  parameters: { layout: "fullscreen" },
  render: ({ initialScreen }, { globals }) => (
    <CalendarPreview key={`${initialScreen}-${globals.locale}`} initialScreen={initialScreen} />
  ),
} satisfies Meta<typeof CalendarPreview>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Week: Story = { args: { initialScreen: "week" } };
export const WeekSwipe: Story = { args: { initialScreen: "week-swipe" } };
export const Day: Story = { args: { initialScreen: "day" } };
export const Month: Story = { args: { initialScreen: "month" } };
export const Create: Story = { args: { initialScreen: "create" } };
export const Edit: Story = { args: { initialScreen: "edit" } };

export const Navigate: Story = {
  args: { initialScreen: "week" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const agenda = within(canvas.getByRole("region", { name: t("calendarUi.schedule.events") }));
    const past = agenda.getByRole("button", { name: t("calendarUi.schedule.past") });
    await userEvent.click(past);
    const [pastMeeting] = agenda
      .getAllByRole("list")
      .flatMap((list) => within(list).getAllByRole("button"));
    if (!pastMeeting) throw new Error("The preview needs a past meeting");
    pastMeeting.focus();
    await userEvent.keyboard("{Enter}");
    const details = within(
      await canvas.findByRole("complementary", { name: /Sync|Синхронизация/ }),
    );
    await expect(details.getByRole("heading")).toHaveFocus();
    await userEvent.click(details.getByRole("button", { name: t("common.close") }));
    await expect(past).toHaveAttribute("aria-pressed", "true");
    await expect(pastMeeting).toHaveFocus();
    await userEvent.click(
      agenda.getByRole("button", { name: t("calendarUi.schedule.closeEvents") }),
    );
    await expect(
      canvas.getByRole("button", { name: t("calendarUi.navigation.more") }),
    ).toHaveFocus();

    const views = within(canvas.getByRole("group", { name: t("calendarUi.navigation.view") }));
    const week = views.getByRole("button", { name: t("calendarUi.navigation.views.week") });
    const month = views.getByRole("button", { name: t("calendarUi.navigation.views.month") });
    await expect(week).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(month);
    await expect(month).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(canvas.getByRole("button", { name: t("calendarUi.navigation.next") }));
    await userEvent.click(canvas.getByRole("button", { name: t("datePicker.today") }));
    await userEvent.click(week);
    await expect(week).toHaveAttribute("aria-pressed", "true");
    const weekDay = canvasElement.querySelector<HTMLButtonElement>(
      ".calendar-week__day-heading button[aria-current='date']",
    );
    if (!weekDay) throw new Error("The preview needs today's date");
    weekDay.focus();
    await userEvent.keyboard("{Enter}");
    await expect(
      canvas.getByRole("heading", { name: t("calendarUi.schedule.events") }),
    ).toHaveFocus();
  },
};

export const ManageMeeting: Story = {
  args: { initialScreen: "week" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const page = within(canvasElement.ownerDocument.body);
    const title = "Design review";
    const create = canvas.getByRole("button", { name: t("calendarUi.navigation.create") });
    await userEvent.click(create);
    const findEditor = () => page.findByRole("dialog", { name: t("calendarUi.meeting.create") });
    const dialog = within(await findEditor());
    const titleField = dialog.getByRole("textbox", { name: t("calendarUi.meeting.title") });
    const submit = dialog.getByRole("button", { name: t("calendarUi.meeting.createAction") });
    await expect(titleField).toHaveValue("");
    await expect(submit).toBeDisabled();
    await userEvent.type(titleField, title);
    const room = "Room 12";
    await userEvent.type(dialog.getByRole("textbox", { name: t("calendarUi.meeting.room") }), room);
    await userEvent.click(dialog.getByRole("button", { name: t("calendarUi.meeting.minimize") }));
    await userEvent.click(create);
    const restored = within(await findEditor());
    await expect(
      restored.getByRole("textbox", { name: t("calendarUi.meeting.title") }),
    ).toHaveValue(title);
    await userEvent.click(
      restored.getByRole("button", { name: t("calendarUi.meeting.createAction") }),
    );
    const details = within(await canvas.findByRole("complementary", { name: title }));
    await expect(details.getByText(room)).toBeInTheDocument();
    await userEvent.click(details.getByRole("button", { name: t("calendarUi.meeting.edit") }));
    const edit = within(await page.findByRole("dialog", { name: t("calendarUi.meeting.edit") }));
    await expect(edit.getByRole("textbox", { name: t("calendarUi.meeting.title") })).toHaveValue(
      title,
    );
    await userEvent.click(edit.getByRole("button", { name: t("common.delete") }));
    await userEvent.click(edit.getByRole("button", { name: t("calendarUi.meeting.deleteEvent") }));
    await waitFor(() =>
      expect(canvas.queryByRole("complementary", { name: title })).not.toBeInTheDocument(),
    );
  },
};
