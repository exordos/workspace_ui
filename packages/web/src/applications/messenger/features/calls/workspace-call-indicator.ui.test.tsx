import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CallParticipant } from "~/applications/messenger/model/calls/workspace-call-room.lib";
import type { WorkspaceCallView } from "~/applications/messenger/model/calls/workspace-call.model";
import { t } from "~/i18n/i18n";
import { useUserById } from "~/modules/users/users";
import { WorkspaceCallIndicator } from "./workspace-call-indicator.ui";

vi.mock("~/modules/users/users", { spy: true });

const title = "Planning";
const restore = t("workspaceCall.restore", { title });
const local = { ...participant("me", "Sam"), local: true };
const video = { attach: vi.fn(), detach: vi.fn() };

function participant(userUuid: string | null, name: string): CallParticipant {
  return { identity: name, userUuid, name, local: false, speaking: false, microphone: true };
}

function call(...participants: CallParticipant[]): WorkspaceCallView {
  return {
    topicUuid: "topic",
    ownerKey: "active-owner",
    connectedAt: Date.now() - 59000,
    room: { participants, audioBlocked: false, reconnecting: false, pending: [], unavailable: [] },
  };
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("WorkspaceCallIndicator", () => {
  it("keeps the restore action focusable when no participant is available", async () => {
    const user = userEvent.setup();
    const onRestore = vi.fn();
    render(
      <WorkspaceCallIndicator
        call={call()}
        title={title}
        mobile={false}
        onHold={vi.fn()}
        onLeave={vi.fn()}
        onRestore={onRestore}
        onToggle={vi.fn()}
      />,
    );
    const button = screen.getByRole("button", { name: restore });
    expect(screen.getByRole("button", { name: t("workspaceCall.unmute") })).toBeDisabled();
    expect(screen.getByRole("button", { name: t("workspaceCall.enableCamera") })).toBeDisabled();
    expect(useUserById).not.toHaveBeenCalled();
    await user.tab();
    expect(button).toHaveFocus();
    await user.keyboard("{Enter}");
    await user.click(screen.getByText(title));
    expect(onRestore).toHaveBeenCalledTimes(2);
  });

  it.each([false, true])("separates restore and media actions (mobile=%s)", async (mobile) => {
    const user = userEvent.setup();
    const onToggle = vi.fn();
    const onRestore = vi.fn();
    const onHold = vi.fn();
    const onLeave = vi.fn();
    const props = { title, mobile, onRestore, onToggle, onHold, onLeave };
    const remote = { ...participant("b", "Ben"), video };
    const view = render(<WorkspaceCallIndicator {...props} call={call(remote, local)} />);
    const card = within(screen.getByRole("group", { name: title }));
    expect(card.getAllByRole("button")).toHaveLength(5);
    const restoreButton = card.getByRole("button", { name: restore });
    expect(restoreButton.querySelector("button")).toBeNull();
    const mic = card.getByRole("button", { name: t("workspaceCall.mute"), pressed: true });
    const camera = card.getByRole("button", {
      name: t("workspaceCall.enableCamera"),
      pressed: false,
    });
    expect(onToggle).not.toHaveBeenCalled();
    await user.click(mic);
    await user.tab();
    expect(camera).toHaveFocus();
    await user.keyboard(" ");
    const hold = card.getByRole("button", { name: t("workspaceCall.hold"), pressed: false });
    expect(onHold).not.toHaveBeenCalled();
    await user.tab();
    expect(hold).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(onHold).toHaveBeenCalledOnce();
    await user.tab();
    const leave = card.getByRole("button", { name: t("workspaceCall.leaveNamed", { title }) });
    expect(leave).toHaveFocus();
    expect(leave.querySelector("svg")).toHaveAttribute("width", "10");
    await user.keyboard("{Enter}");
    expect(onLeave).toHaveBeenCalledOnce();
    expect(onToggle.mock.calls).toEqual([
      ["microphone", false],
      ["camera", false],
    ]);
    expect(onRestore).not.toHaveBeenCalled();
    view.rerender(
      <WorkspaceCallIndicator {...props} call={call({ ...local, microphone: false, video })} />,
    );
    expect(
      card.getByRole("button", { name: t("workspaceCall.unmute"), pressed: false }),
    ).toBeEnabled();
    expect(
      card.getByRole("button", { name: t("workspaceCall.disableCamera"), pressed: true }),
    ).toBeEnabled();
    await user.click(restoreButton);
    expect(onRestore).toHaveBeenCalledOnce();
    expect(onToggle).toHaveBeenCalledTimes(2);
    expect(video.attach).not.toHaveBeenCalled();
  });

  it.each([false, true])(
    "disables both devices on hold and keeps restore separate from resume (mobile=%s)",
    async (mobile) => {
      const user = userEvent.setup();
      const onToggle = vi.fn();
      const onRestore = vi.fn();
      const onHold = vi.fn();
      const props = {
        onLeave: vi.fn(),
        call: call({ ...local, video }),
        title,
        mobile,
        onRestore,
        onToggle,
        onHold,
      };
      const view = render(<WorkspaceCallIndicator {...props} held />);
      expect(screen.getByRole("group", { name: title })).toHaveAccessibleDescription(
        t("workspaceCall.onHold"),
      );
      expect(screen.getByText(t("workspaceCall.onHold"))).toHaveClass("sr-only");
      expect(screen.getByText(title)).toBeVisible();
      const mic = screen.getByRole("button", { name: t("workspaceCall.unmute"), pressed: false });
      const camera = screen.getByRole("button", {
        name: t("workspaceCall.enableCamera"),
        pressed: false,
      });
      expect(mic).toBeDisabled();
      expect(camera).toBeDisabled();
      await user.click(mic);
      await user.click(camera);
      expect(onToggle).not.toHaveBeenCalled();
      expect(onRestore).not.toHaveBeenCalled();
      await user.click(screen.getByRole("button", { name: restore }));
      expect(onRestore).toHaveBeenCalledOnce();
      expect(onHold).not.toHaveBeenCalled();
      await user.click(
        screen.getByRole("button", { name: t("workspaceCall.resume"), pressed: true }),
      );
      expect(onHold).toHaveBeenCalledOnce();
      expect(onRestore).toHaveBeenCalledOnce();
      view.rerender(
        <WorkspaceCallIndicator {...props} call={call({ ...local, microphone: false })} />,
      );
      expect(screen.queryByText(t("workspaceCall.onHold"))).not.toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: t("workspaceCall.unmute"), pressed: false }),
      ).toBeEnabled();
      expect(
        screen.getByRole("button", { name: t("workspaceCall.enableCamera"), pressed: false }),
      ).toBeEnabled();
      expect(onToggle).not.toHaveBeenCalled();
    },
  );

  it("only resumes the selected call in a stack", async () => {
    const user = userEvent.setup();
    const onHold = vi.fn();
    const otherHold = vi.fn();
    const props = {
      onLeave: vi.fn(),
      call: call(local),
      mobile: true,
      onRestore: vi.fn(),
      onToggle: vi.fn(),
    };
    render(
      <>
        <WorkspaceCallIndicator {...props} title={title} onHold={onHold} />
        <WorkspaceCallIndicator {...props} title="Design" onHold={otherHold} held />
      </>,
    );
    const held = within(screen.getByRole("group", { name: "Design" }));
    await user.click(held.getByRole("button", { name: t("workspaceCall.resume") }));
    expect(otherHold).toHaveBeenCalledOnce();
    expect(onHold).not.toHaveBeenCalled();
    expect(props.onRestore).not.toHaveBeenCalled();
    expect(props.onToggle).not.toHaveBeenCalled();
  });

  it("keeps the compact sidebar buttons separate and describes Ctrl+click", () => {
    render(
      <WorkspaceCallIndicator
        title={title}
        mobile={false}
        onHold={vi.fn()}
        onLeave={vi.fn()}
        onRestore={vi.fn()}
        onToggle={vi.fn()}
        call={call(local)}
      />,
    );
    const card = screen.getByRole("group", { name: title });
    expect(card).toHaveClass("h-16");
    expect(within(card).getByRole("button", { name: t("workspaceCall.mute") })).toHaveAttribute(
      "title",
      expect.stringContaining("Ctrl"),
    );
  });

  it("blocks only pending controls and lets the user retry unavailable media", async () => {
    const user = userEvent.setup();
    const onToggle = vi.fn();
    const current = call({ ...local, microphone: false });
    if (!current.room) throw new Error("Missing test room");
    current.room.pending = ["microphone"];
    current.room.unavailable = ["camera"];
    render(
      <WorkspaceCallIndicator
        call={current}
        title={title}
        mobile={false}
        onHold={vi.fn()}
        onLeave={vi.fn()}
        onRestore={vi.fn()}
        onToggle={onToggle}
      />,
    );
    const mic = screen.getByRole("button", { name: t("workspaceCall.unmute") });
    expect(mic).toBeDisabled();
    expect(mic).toHaveAttribute("aria-busy", "true");
    const camera = screen.getByRole("button", { name: t("workspaceCall.enableCamera") });
    expect(camera).toHaveAccessibleDescription(t("workspaceCall.cameraUnavailable"));
    await user.click(camera);
    expect(onToggle.mock.calls).toEqual([["camera", false]]);
  });

  it("shows up to three distinct connected users from the call owner's directory", () => {
    const room = call(
      participant("a", "Alex"),
      participant("a", "Other device"),
      participant(null, "Unknown"),
      participant("b", "Ben"),
      participant("c", "Chen"),
      participant("d", "Dan"),
    );
    render(
      <WorkspaceCallIndicator
        call={room}
        title={title}
        mobile={false}
        onHold={vi.fn()}
        onLeave={vi.fn()}
        onRestore={vi.fn()}
        onToggle={vi.fn()}
      />,
    );
    for (const initial of ["A", "B", "C"]) {
      expect(screen.getByText(initial)).toBeInTheDocument();
      expect(useUserById).toHaveBeenCalledWith(initial.toLowerCase(), room.ownerKey);
    }
    expect(screen.queryByText(/^[OUD]$/)).not.toBeInTheDocument();
    expect(screen.queryByRole("list")).not.toBeInTheDocument();
  });

  it("keeps the original call duration and drops desktop details when switching to mobile", () => {
    vi.useFakeTimers();
    const props = {
      call: call(participant("a", "Alex")),
      title,
      onHold: vi.fn(),
      onLeave: vi.fn(),
      onRestore: vi.fn(),
      onToggle: vi.fn(),
    };
    const view = render(<WorkspaceCallIndicator {...props} mobile={false} />);
    expect(screen.getByRole("button", { name: restore })).toHaveAccessibleDescription("00:59");
    view.rerender(<WorkspaceCallIndicator {...props} mobile />);
    const button = screen.getByRole("button", { name: restore });
    expect(button).toHaveAccessibleDescription("00:59");
    expect(screen.getByText(title)).toBeInTheDocument();
    expect(screen.queryByText("A")).not.toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(button).toHaveAccessibleDescription("01:00");
    view.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("continues timing a paused call across the hour", () => {
    vi.useFakeTimers();
    const current = { ...call(local), connectedAt: Date.now() - 3599000 };
    render(
      <WorkspaceCallIndicator
        call={current}
        title={title}
        mobile={false}
        held
        onHold={vi.fn()}
        onLeave={vi.fn()}
        onRestore={vi.fn()}
        onToggle={vi.fn()}
      />,
    );
    const button = screen.getByRole("button", { name: restore });
    expect(button).toHaveAccessibleDescription("59:59");
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(button).toHaveAccessibleDescription("60:00");
  });
});
