import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setLocale } from "~/i18n/i18n";
import { MailActions } from "../actions/mail-actions.ui";
import { MailReader } from "./mail-reader.ui";
import type { MailReaderMessage, MailReaderThread } from "./mail-reader.types";

const attachment = { id: "agenda", fileName: "agenda.pdf", contentType: "application/pdf" };
const invitation = { id: "event", title: "Design review", dateLabel: "Tuesday, 11:00" };
const first: MailReaderMessage = {
  id: "first",
  sender: { name: "Avery Bell", email: "avery@example.test" },
  recipients: [
    { name: "Miles Owens", email: "miles@example.test" },
    { name: "Jo Lane", email: "jo@example.test" },
  ],
  body: "Meeting agenda",
  sentAt: "2026-08-13T10:24:00Z",
  invitation,
  attachments: [attachment],
};
const hidden = { ...first, id: "hidden", body: "Earlier reply" };
const last = { ...first, id: "last", body: "Last reply", invitation: undefined };
const thread: MailReaderThread = {
  id: "review",
  subject: "The next review",
  messages: [first, hidden, last],
  collapsedMessageCount: 1,
};

describe("MailReader", () => {
  beforeEach(() => setLocale("en"));

  it("shows the subject without a back button", () => {
    render(<MailReader thread={thread} />);
    expect(screen.getByRole("heading", { name: thread.subject })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Back to messages" })).not.toBeInTheDocument();
  });

  it("returns to the list from the first button in the action toolbar", async () => {
    const user = userEvent.setup();
    const onBack = vi.fn();
    const { container } = render(
      <MailReader thread={thread} actions={<MailActions onBack={onBack} />} />,
    );
    const toolbar = container.querySelector(".mail-reader__actions");
    if (!(toolbar instanceof HTMLElement)) throw new Error("Expected reader actions");
    const back = within(toolbar).getByRole("button", { name: "Back to messages" });
    expect(within(toolbar).getAllByRole("button")[0]).toBe(back);
    await user.click(back);
    expect(onBack).toHaveBeenCalledOnce();
    expect(
      screen.getByRole("heading", { name: thread.subject }).parentElement,
    ).not.toContainElement(back);
  });

  it("reveals the hidden section with the keyboard and resets it when switching threads", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<MailReader thread={thread} />);
    const show = screen.getByRole("button", { name: "Show hidden messages (1)" });
    expect(screen.getByText("Last reply")).toBeVisible();
    expect(screen.queryByText("Earlier reply")).not.toBeInTheDocument();

    show.focus();
    await user.keyboard("[Enter]");
    expect(screen.getByText("Earlier reply")).toBeVisible();
    expect(show).toHaveFocus();
    expect(show).toHaveAttribute("aria-expanded", "true");

    rerender(<MailReader thread={{ ...thread, id: "another" }} />);
    expect(screen.queryByText("Earlier reply")).not.toBeInTheDocument();
  });

  it("passes the active message, attachment, and invitation to action callbacks", async () => {
    const user = userEvent.setup();
    const onRespond = vi.fn();
    const onRsvp = vi.fn();
    const onOpenCalendar = vi.fn();
    const onOpenAttachment = vi.fn();
    render(
      <MailReader
        thread={thread}
        onRespond={onRespond}
        onRsvp={onRsvp}
        onOpenCalendar={onOpenCalendar}
        onOpenAttachment={onOpenAttachment}
      />,
    );
    const message = screen.getAllByRole("article")[0];
    if (!message) throw new Error("Expected the first message");
    const shown = within(message);
    fireEvent.click(shown.getByRole("button", { name: "Reply to all" }));
    fireEvent.click(shown.getByRole("button", { name: "Forward" }));
    expect(onRespond.mock.calls).toEqual([
      ["replyAll", first],
      ["forward", first],
    ]);
    fireEvent.click(shown.getByRole("button", { name: "Open in Calendar" }));
    fireEvent.click(shown.getByRole("button", { name: "Accept" }));
    expect(onOpenCalendar).toHaveBeenCalledWith(invitation, first);
    expect(onRsvp).toHaveBeenCalledWith("accepted", invitation, first);

    const disclosure = shown.getByText("1 attachment", { selector: "summary" });
    expect(disclosure.parentElement).not.toHaveAttribute("open");
    await user.click(disclosure);
    expect(disclosure.parentElement).toHaveAttribute("open");
    fireEvent.click(shown.getByRole("button", { name: "Open agenda.pdf" }));
    expect(onOpenAttachment).toHaveBeenCalledWith(attachment, first);
  });

  it("passes the selected text in the message body to the Forward action", () => {
    const onRespond = vi.fn();
    render(<MailReader thread={{ ...thread, messages: [first] }} onRespond={onRespond} />);
    const text = screen.getByText("Meeting agenda").firstChild!;
    const range = document.createRange();
    range.setStart(text, "Meeting ".length);
    range.setEnd(text, "Meeting agenda".length);
    const selection = document.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);

    fireEvent.click(screen.getByRole("button", { name: "Forward" }));
    selection.removeAllRanges();
    expect(onRespond).toHaveBeenCalledWith("forward", first, "agenda");
  });

  it("prevents a second RSVP while a response is pending and presents the confirmed selection", () => {
    const onRsvp = vi.fn();
    const pendingMessage: MailReaderMessage = {
      ...first,
      invitation: { ...invitation, pendingResponse: "declined" },
    };
    const { rerender } = render(
      <MailReader thread={{ ...thread, messages: [pendingMessage] }} onRsvp={onRsvp} />,
    );
    expect(screen.getByRole("button", { name: "Decline" })).toHaveAttribute("aria-busy", "true");
    expect(screen.getByRole("button", { name: "Accept" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Accept" }));
    expect(onRsvp).not.toHaveBeenCalled();

    rerender(
      <MailReader
        thread={{
          ...thread,
          messages: [{ ...first, invitation: { ...invitation, response: "declined" } }],
        }}
        onRsvp={onRsvp}
      />,
    );
    expect(screen.getByRole("button", { name: "Decline" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("status")).toHaveTextContent("Declined");
  });
});
