import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { MailCompose } from "./mail-compose.ui";
import type { MailComposeProps } from "./mail-compose.types";

function Launcher(props: Readonly<Omit<MailComposeProps, "open" | "onOpenChange">>) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Write
      </button>
      <MailCompose {...props} open={open} onOpenChange={setOpen} />
    </>
  );
}

describe("MailCompose", () => {
  it("wraps address suggestions and dismisses them before closing the composer", async () => {
    const user = userEvent.setup();
    render(
      <Launcher
        recipientSuggestions={[
          { name: "Alex Example", email: "alex@example.test" },
          { name: "Alex Test", email: "alex@test.example" },
        ]}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Write" }));
    const to = screen.getByRole("combobox", { name: "To" });
    await user.type(to, "Alex{ArrowDown}{ArrowUp}");
    const last = screen.getByRole("option", { name: "Alex Test" });
    expect(to).toHaveAttribute("aria-activedescendant", last.id);
    expect(last).toHaveAttribute("aria-selected", "true");
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("listbox", { name: "To" })).not.toBeInTheDocument();
    expect(to).toHaveFocus();
    await user.keyboard("{Backspace}{ArrowUp}{Enter}");
    expect(screen.getByRole("button", { name: "Remove Alex Test" })).toBeVisible();
  });

  it("commits suggestions with the keyboard and handles pasted addresses across recipient fields", async () => {
    const user = userEvent.setup();
    const onSend = vi.fn();
    render(
      <Launcher
        onSend={onSend}
        recipientSuggestions={[{ name: "Alex Example", email: "alex@example.test" }]}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Write" }));
    const to = screen.getByRole("combobox", { name: "To" });
    expect(to).toHaveFocus();
    await user.keyboard("Alex{ArrowDown}{Enter}");
    expect(screen.getByRole("button", { name: "Remove Alex Example" })).toBeVisible();
    await user.paste(
      "alex@example.test; Taylor Example <taylor@example.test>\njordan@example.test",
    );
    expect(screen.getAllByRole("button", { name: "Remove Alex Example" })).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Remove Taylor Example" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Remove jordan@example.test" })).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Bcc" }));
    await user.type(screen.getByRole("combobox", { name: "Bcc" }), "invalid{Enter}");
    expect(screen.getByRole("combobox", { name: "Bcc" })).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("button", { name: "Send to all" })).toBeDisabled();
    await user.clear(screen.getByRole("combobox", { name: "Bcc" }));
    await user.type(screen.getByRole("combobox", { name: "Bcc" }), "blind@example.test{Enter}");
    await user.type(screen.getByRole("textbox", { name: "Subject" }), "Meeting notes");
    await user.click(screen.getByRole("button", { name: "Send to all" }));

    expect(onSend).toHaveBeenCalledWith(
      expect.objectContaining({
        to: expect.arrayContaining([
          { name: "Alex Example", email: "alex@example.test" },
          { name: "Taylor Example", email: "taylor@example.test" },
          { email: "jordan@example.test" },
        ]),
        bcc: [{ email: "blind@example.test" }],
        subject: "Meeting notes",
      }),
    );
    await waitFor(() => expect(screen.getByRole("button", { name: "Write" })).toHaveFocus());
  });

  it("preserves local edits while minimized and clears them only after confirming discard", async () => {
    const user = userEvent.setup();
    const onDiscard = vi.fn();
    render(
      <Launcher
        onDiscard={onDiscard}
        initialDraft={{
          bodyHtml:
            "<strong>Draft</strong><img src='https://example.test/image.jpg' onerror='alert(1)'>",
        }}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Write" }));
    const body = screen.getByRole("textbox", { name: "Message" });
    expect(body.querySelector("strong")).toHaveTextContent("Draft");
    expect(body.querySelector("img")).toBeNull();
    body.textContent = "Edited text";
    fireEvent.input(body);

    await user.click(screen.getByRole("button", { name: "Minimize" }));
    const restore = screen.getByRole("button", { name: "Restore mail draft" });
    await waitFor(() => expect(restore).toHaveFocus());
    await user.click(restore);
    expect(screen.getByRole("textbox", { name: "Message" })).toHaveTextContent("Edited text");
    await user.click(screen.getByRole("button", { name: "Delete draft" }));
    const confirmation = screen.getByRole("dialog", { name: "Delete draft" });
    await user.click(within(confirmation).getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("textbox", { name: "Message" })).toHaveTextContent("Edited text");
    await user.click(screen.getByRole("button", { name: "Delete draft" }));
    await user.click(
      within(screen.getByRole("dialog", { name: "Delete draft" })).getByRole("button", {
        name: "Delete",
      }),
    );
    expect(onDiscard).toHaveBeenCalledOnce();

    await user.click(screen.getByRole("button", { name: "Write" }));
    expect(screen.getByRole("textbox", { name: "Message" })).toBeEmptyDOMElement();
  });

  it("restores native editor formatting without carrying other styling or remote images", async () => {
    const user = userEvent.setup();
    render(
      <Launcher
        initialDraft={{
          bodyHtml: [
            '<div style="text-align: center; position: fixed; background-image: url(https://example.test/bg.png)">',
            '<u><font size="5" color="#15803d">Release notes</font></u></div>',
            '<p align="right"><strike>Old title</strike></p>',
            '<span style="font-size: 24px; text-decoration: underline line-through">Other formatting</span>',
            '<img src="https://example.test/image.png">',
            '<table><tr><td background="https://example.test/bg.png">Table cell</td></tr></table>',
            '<a href="javascript:void(0)">Unsafe link</a>',
            '<a href="https://example.test/notes">Safe link</a>',
            '<p class="hidden" data-compose-format="0">Visible text</p>',
          ].join(""),
        }}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Write" }));
    const body = screen.getByRole("textbox", { name: "Message" });
    const title = body.querySelector("div");
    expect(title).toHaveStyle({ textAlign: "center" });
    expect(title?.style.position).toBe("");
    expect(title?.style.backgroundImage).toBe("");
    expect(body.querySelector("u > font")).toHaveAttribute("size", "5");
    expect(body.querySelector("u > font")).toHaveAttribute("color", "#15803d");
    expect(body.querySelector("p")).toHaveStyle({ textAlign: "right" });
    expect(body.querySelector("p > strike")).toHaveTextContent("Old title");
    expect(within(body).getByText("Other formatting")).toHaveStyle({
      fontSize: "24px",
      textDecorationLine: "underline line-through",
    });
    expect(body.querySelector("img")).toBeNull();
    expect(within(body).getByRole("cell", { name: "Table cell" })).not.toHaveAttribute(
      "background",
    );
    expect(within(body).getByText("Unsafe link")).not.toHaveAttribute("href");
    expect(within(body).getByRole("link", { name: "Safe link" })).toHaveAttribute(
      "href",
      "https://example.test/notes",
    );
    const visible = within(body).getByText("Visible text");
    expect(visible).not.toHaveAttribute("class");
    expect(visible).not.toHaveAttribute("style");
    expect(body.querySelector("[data-compose-format]")).toBeNull();
  });

  it("returns focus after cancelling scheduling from each trigger", async () => {
    const user = userEvent.setup();
    render(
      <Launcher initialDraft={{ to: [{ email: "alex@example.test" }] }} onSchedule={vi.fn()} />,
    );
    await user.click(screen.getByRole("button", { name: "Write" }));
    const composer = screen.getByRole("dialog", { name: "New message" });

    const toolbarTrigger = within(composer).getByRole("button", { name: "Schedule send" });
    await user.click(toolbarTrigger);
    await user.keyboard("{Escape}");
    await waitFor(() => expect(toolbarTrigger).toHaveFocus());

    const sendOptions = within(composer).getByRole("button", { name: "Send options" });
    await user.click(sendOptions);
    await user.click(screen.getByRole("menuitem", { name: "Schedule send" }));
    const schedule = screen.getByRole("dialog", { name: "Schedule send" });
    await user.click(within(schedule).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(sendOptions).toHaveFocus());
  });
});
