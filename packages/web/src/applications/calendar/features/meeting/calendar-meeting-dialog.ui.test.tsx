import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRef, useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { t } from "~/i18n/i18n";
import { CalendarMeetingDialog } from "./calendar-meeting-dialog.ui";
import type { CalendarEventDialogProps, CalendarEventDraft } from "./calendar-meeting.types";

const defaultDraft: CalendarEventDraft = {
  title: "Sprint planning",
  calendarId: "work",
  startsAt: new Date(2026, 9, 12, 10),
  endsAt: new Date(2026, 9, 12, 11),
  location: "",
  description: "",
};

function Harness({
  initialDraft = defaultDraft,
  mode = "edit",
  onSubmit,
  onDelete,
  removeOpenerOnSubmit = false,
  accessDenied = false,
}: Readonly<{
  initialDraft?: CalendarEventDraft;
  mode?: CalendarEventDialogProps["mode"];
  onSubmit?: (draft: CalendarEventDraft) => void;
  onDelete?: () => void;
  removeOpenerOnSubmit?: boolean;
  accessDenied?: boolean;
}>) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(initialDraft);
  const [submitted, setSubmitted] = useState(false);
  const [resumeRequest, setResumeRequest] = useState(0);
  const fallbackRef = useRef<HTMLButtonElement>(null);
  return (
    <>
      {submitted && removeOpenerOnSubmit ? (
        <button key="fallback" ref={fallbackRef} type="button">
          Return to calendar
        </button>
      ) : (
        <button
          key="opener"
          type="button"
          onClick={() => {
            if (open) setResumeRequest((request) => request + 1);
            else setOpen(true);
          }}
        >
          Open meeting editor
        </button>
      )}
      <CalendarMeetingDialog
        open={open}
        mode={mode}
        calendarOptions={[{ value: "work", label: "Work" }]}
        calendarName="Work"
        draft={draft}
        accessDenied={accessDenied}
        onDraftChange={setDraft}
        onOpenChange={setOpen}
        resumeRequest={resumeRequest}
        getFallbackFocus={() => fallbackRef.current}
        onDelete={onDelete}
        onSubmit={() => {
          onSubmit?.(draft);
          setSubmitted(true);
          setOpen(false);
        }}
      />
    </>
  );
}

describe("CalendarMeetingDialog", () => {
  it("closes the date picker independently and returns focus to its trigger", async () => {
    const user = userEvent.setup();
    render(<Harness />);

    await user.click(screen.getByRole("button", { name: "Open meeting editor" }));
    const timeLabel = t("calendarUi.meeting.time");
    const trigger = screen.getByRole("button", { name: new RegExp(`^${timeLabel}:`) });
    await user.click(trigger);
    const picker = screen.getByRole("dialog", { name: timeLabel });
    await user.click(within(picker).getByRole("button", { name: t("common.close") }));
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(trigger).toHaveFocus();

    await user.keyboard("{Enter}");
    await user.click(screen.getByRole("button", { name: t("calendarUi.meeting.endsAt") }));
    await user.keyboard("{Escape}");
    expect(screen.getByRole("dialog")).toBeVisible();
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(trigger).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("retains the edited room and date endpoint when minimized and resumed", async () => {
    const user = userEvent.setup();
    render(<Harness />);

    const opener = screen.getByRole("button", { name: "Open meeting editor" });
    await user.click(opener);
    const roomName = t("calendarUi.meeting.room");
    await user.type(screen.getByRole("textbox", { name: roomName }), "Room 12");
    const timeLabel = t("calendarUi.meeting.time");
    await user.click(screen.getByRole("button", { name: new RegExp(`^${timeLabel}:`) }));
    const endName = t("calendarUi.meeting.endsAt");
    await user.click(screen.getByRole("button", { name: endName }));
    await user.click(screen.getByRole("button", { name: t("calendarUi.meeting.minimize") }));
    const resume = screen.getByRole("button", { name: defaultDraft.title });
    await waitFor(() => expect(resume).toHaveFocus());
    await user.click(opener);

    expect(screen.getByRole("textbox", { name: roomName })).toHaveValue("Room 12");
    const picker = await screen.findByRole("dialog", { name: timeLabel });
    expect(within(picker).getByRole("button", { name: endName })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await user.click(
      within(screen.getByRole("dialog", { name: t("calendarUi.meeting.edit") })).getByRole(
        "button",
        { name: t("common.cancel") },
      ),
    );
    await waitFor(() => expect(opener).toHaveFocus());
  });

  it("restores fallback focus when saving removes the opener", async () => {
    const user = userEvent.setup();
    render(<Harness removeOpenerOnSubmit />);

    await user.click(screen.getByRole("button", { name: "Open meeting editor" }));
    await user.click(screen.getByRole("button", { name: t("calendarUi.meeting.saveChanges") }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Return to calendar" })).toHaveFocus(),
    );
  });

  it("hides a denied event draft and its minimized title until access is restored", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<Harness />);
    const room = t("calendarUi.meeting.room");
    const heading = t("calendarUi.meeting.edit");
    await user.click(screen.getByRole("button", { name: "Open meeting editor" }));
    await user.type(screen.getByRole("textbox", { name: room }), "Room 12");
    await user.click(screen.getByRole("button", { name: t("calendarUi.meeting.minimize") }));
    expect(screen.getByRole("button", { name: defaultDraft.title })).toBeVisible();

    rerender(<Harness accessDenied />);
    expect(screen.queryByRole("button", { name: defaultDraft.title })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: heading }));
    expect(screen.queryByDisplayValue(defaultDraft.title)).not.toBeInTheDocument();
    expect(screen.queryByDisplayValue("Room 12")).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(
      t("calendarUi.meeting.detailsStatus.missing"),
    );
    expect(
      screen.getByRole("button", { name: t("calendarUi.meeting.saveChanges") }),
    ).toBeDisabled();
    await waitFor(() => expect(screen.getByRole("heading", { name: heading })).toHaveFocus());

    rerender(<Harness />);
    expect(screen.getByRole("textbox", { name: room })).toHaveValue("Room 12");
  });

  it("submits edits and returns focus to the opener", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<Harness onSubmit={onSubmit} />);
    const trigger = screen.getByRole("button", { name: "Open meeting editor" });
    await user.click(trigger);

    expect(screen.getByRole("textbox", { name: t("calendarUi.meeting.title") })).toHaveFocus();
    await user.type(screen.getByRole("textbox", { name: t("calendarUi.meeting.room") }), "Room 12");
    await user.click(screen.getByRole("button", { name: t("calendarUi.meeting.saveChanges") }));

    expect(onSubmit).toHaveBeenCalledWith({ ...defaultDraft, location: "Room 12" });
    await waitFor(() => expect(trigger).toHaveFocus());
    await user.click(trigger);
    await user.keyboard("{Escape}");
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it("blocks an empty time range until the end time is corrected", async () => {
    const user = userEvent.setup();
    render(<Harness initialDraft={{ ...defaultDraft, endsAt: defaultDraft.startsAt }} />);

    await user.click(screen.getByRole("button", { name: "Open meeting editor" }));
    const save = screen.getByRole("button", { name: t("calendarUi.meeting.saveChanges") });
    expect(screen.getByRole("alert")).toHaveTextContent(t("calendarUi.meeting.invalidRange"));
    expect(save).toBeDisabled();
    const timeLabel = t("calendarUi.meeting.time");
    await user.click(screen.getByRole("button", { name: new RegExp(`^${timeLabel}:`) }));
    const picker = within(screen.getByRole("dialog", { name: timeLabel }));
    await user.click(picker.getByRole("button", { name: t("calendarUi.meeting.endsAt") }));
    await user.click(picker.getByRole("spinbutton", { name: t("timePicker.hours") }));
    await user.keyboard("{ArrowUp}{Escape}");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(save).toBeEnabled();
  });

  it("requires a calendar for creation and submits the selected calendar", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(
      <Harness
        mode="create"
        initialDraft={{ ...defaultDraft, calendarId: "" }}
        onSubmit={onSubmit}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Open meeting editor" }));
    const create = screen.getByRole("button", { name: t("calendarUi.meeting.createAction") });
    expect(create).toBeDisabled();
    await user.click(screen.getByRole("combobox", { name: t("nav.calendar") }));
    await user.click(screen.getByRole("option", { name: "Work" }));
    await user.click(create);
    expect(onSubmit).toHaveBeenCalledWith(defaultDraft);
  });

  it("requires a separate confirmation to delete an existing event", async () => {
    const user = userEvent.setup();
    const onDelete = vi.fn();
    render(<Harness onDelete={onDelete} />);

    await user.click(screen.getByRole("button", { name: "Open meeting editor" }));
    await user.click(screen.getByRole("button", { name: t("common.delete") }));
    expect(onDelete).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: t("calendarUi.meeting.deleteEvent") }));
    expect(onDelete).toHaveBeenCalledOnce();
  });
});
