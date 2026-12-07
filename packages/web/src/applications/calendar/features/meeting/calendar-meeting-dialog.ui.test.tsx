import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRef, useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { t } from "~/i18n/i18n";
import { CalendarMeetingDialog } from "./calendar-meeting-dialog.ui";
import type { CalendarMeetingDialogProps, CalendarMeetingDraft } from "./calendar-meeting.types";

const defaultDraft: CalendarMeetingDraft = {
  title: "Release discussion",
  participants: [],
  calendarId: "work",
  categoryId: "release",
  startsAt: new Date(2026, 9, 12, 10, 30),
  endsAt: new Date(2026, 9, 12, 11),
  allDay: false,
  repeat: "weekly",
  notification: "email",
  reminder: "15",
  location: "",
};

function Harness({
  initialDraft = defaultDraft,
  onSubmit = () => {},
  removeOpenerOnSubmit = false,
}: Readonly<{
  initialDraft?: CalendarMeetingDraft;
  onSubmit?: CalendarMeetingDialogProps["onSubmit"];
  removeOpenerOnSubmit?: boolean;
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
        mode="edit"
        calendarOptions={[{ value: "work", label: "Work" }]}
        categories={[{ id: "release", name: "Release", color: "blue" }]}
        contacts={[{ id: "jamie", name: "Jamie Doe", username: "@jdoe" }]}
        draft={draft}
        onDraftChange={setDraft}
        onOpenChange={setOpen}
        resumeRequest={resumeRequest}
        getFallbackFocus={() => fallbackRef.current}
        onSubmit={(scope) => {
          onSubmit(scope);
          setSubmitted(true);
          setOpen(false);
        }}
      />
    </>
  );
}

describe("CalendarMeetingDialog", () => {
  it("searches by username and adds or removes a selected participant", async () => {
    const user = userEvent.setup();
    render(<Harness />);

    await user.click(screen.getByRole("button", { name: "Open meeting editor" }));
    const search = screen.getByRole("combobox", { name: t("calendarUi.meeting.participants") });
    await user.type(search, "@jdoe");
    expect(screen.getByRole("option", { name: "Jamie Doe" })).toBeVisible();
    await user.keyboard("{ArrowDown}{Enter}");

    expect(search).toHaveValue("");
    const remove = screen.getByRole("button", {
      name: t("calendarUi.meeting.removeParticipant", { name: "Jamie Doe" }),
    });
    remove.focus();
    await user.keyboard("{Enter}");
    expect(remove).not.toBeInTheDocument();
    expect(search).toHaveFocus();
  });

  it("shows a no-results state and keeps an unmatched search inside the editor", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<Harness onSubmit={onSubmit} />);

    await user.click(screen.getByRole("button", { name: "Open meeting editor" }));
    const search = screen.getByRole("combobox", { name: t("calendarUi.meeting.participants") });
    await user.type(search, "Missing participant");
    const noResults = screen.getByRole("status");
    expect(noResults).toHaveTextContent(t("search.noResults"));

    await user.keyboard("{Enter}");
    expect(onSubmit).not.toHaveBeenCalled();
    expect(noResults).toBeVisible();
    await user.keyboard("{Escape}");
    expect(noResults).not.toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeVisible();
    expect(search).toHaveValue("Missing participant");
    expect(search).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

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

  it("maintains the participant query and selected date endpoint when minimized and resumed", async () => {
    const user = userEvent.setup();
    render(<Harness />);

    const opener = screen.getByRole("button", { name: "Open meeting editor" });
    await user.click(opener);
    const searchName = t("calendarUi.meeting.participants");
    await user.type(screen.getByRole("combobox", { name: searchName }), "Jamie");
    const timeLabel = t("calendarUi.meeting.time");
    await user.click(screen.getByRole("button", { name: new RegExp(`^${timeLabel}:`) }));
    const endName = t("calendarUi.meeting.endsAt");
    await user.click(screen.getByRole("button", { name: endName }));
    await user.click(screen.getByRole("button", { name: t("calendarUi.meeting.minimize") }));
    const resume = screen.getByRole("button", { name: defaultDraft.title });
    await waitFor(() => expect(resume).toHaveFocus());
    await user.click(opener);

    expect(screen.getByRole("combobox", { name: searchName })).toHaveValue("Jamie");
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

  it("submits the selected recurring scope and returns focus to the opener", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<Harness onSubmit={onSubmit} />);
    const trigger = screen.getByRole("button", { name: "Open meeting editor" });
    await user.click(trigger);

    expect(screen.getByRole("textbox", { name: t("calendarUi.meeting.title") })).toHaveFocus();
    await user.click(screen.getByRole("button", { name: t("calendarUi.meeting.allMeetings") }));
    await user.click(screen.getByRole("button", { name: t("calendarUi.meeting.saveChanges") }));

    expect(onSubmit).toHaveBeenCalledWith("series");
    await waitFor(() => expect(trigger).toHaveFocus());
    await user.click(trigger);
    await user.keyboard("{Escape}");
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it("requires a positive time range for timed meetings while allowing a single all-day date", async () => {
    const user = userEvent.setup();
    render(<Harness initialDraft={{ ...defaultDraft, endsAt: defaultDraft.startsAt }} />);

    await user.click(screen.getByRole("button", { name: "Open meeting editor" }));
    const save = screen.getByRole("button", { name: t("calendarUi.meeting.saveChanges") });
    expect(screen.getByRole("alert")).toHaveTextContent(t("calendarUi.meeting.invalidRange"));
    expect(save).toBeDisabled();
    await user.click(screen.getByRole("checkbox", { name: t("calendarUi.meeting.allDay") }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(save).toBeEnabled();
  });
});
