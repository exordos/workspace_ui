import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setLocale } from "~/i18n/i18n";
import { MailOutbox } from "./mail-outbox.ui";
import type { MailOutboxItem } from "../../model/messages/mail-outgoing.model";

const attempts = [
  { serverUuid: "failed", mailboxUuid: "work", status: "failed", subject: "Client update" },
  { serverUuid: "retry", mailboxUuid: "work", status: "retryable", subject: "Draft to retry" },
  { serverUuid: "queued", mailboxUuid: "work", status: "queued", subject: "Weekly report" },
] satisfies readonly MailOutboxItem[];

describe("MailOutbox", () => {
  beforeEach(() => setLocale("en"));

  it("filters by required attention and surfaces the correct action for each outcome", async () => {
    const user = userEvent.setup();
    const onRetry = vi.fn(async () => {});
    const onCopyFailed = vi.fn(async () => {});
    render(<MailOutbox attempts={attempts} onRetry={onRetry} onCopyFailed={onCopyFailed} />);

    expect(screen.getByRole("region", { name: "Outbox" })).toHaveAccessibleDescription(
      "Messages waiting to be sent, being checked, or needing attention.",
    );
    const list = within(screen.getByRole("list", { name: "Outbox" }));
    expect(list.getAllByRole("listitem")).toHaveLength(3);

    await user.click(screen.getByRole("button", { name: "Needs attention" }));
    expect(list.getAllByRole("listitem")).toHaveLength(2);
    expect(list.queryByText("Weekly report")).not.toBeInTheDocument();

    const copy = list.getByRole("button", { name: "Create draft copy" });
    expect(copy).toHaveAccessibleDescription(expect.stringContaining("create a duplicate"));
    await user.click(copy);
    expect(onCopyFailed).toHaveBeenCalledExactlyOnceWith("failed");
    expect(onRetry).not.toHaveBeenCalled();

    await user.click(list.getByRole("button", { name: "Retry original send" }));
    expect(onRetry).toHaveBeenCalledExactlyOnceWith("retry");
  });
});
