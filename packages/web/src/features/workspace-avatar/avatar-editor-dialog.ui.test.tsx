import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { t } from "~/i18n/i18n";
import { AvatarEditorDialog } from "./avatar-editor-dialog.ui";

const preview = { name: "Design", fallback: "D" };

describe("AvatarEditorDialog", () => {
  it("renders Figma actions and cancel", () => {
    render(
      <AvatarEditorDialog
        preview={preview}
        open
        onOpenChange={vi.fn()}
        hasAvatar
        onErrorChange={vi.fn()}
        onApply={vi.fn()}
      />,
    );

    const body = screen.getByTestId("right-panel-edit-avatar-dialog");
    expect(body).toBeInTheDocument();
    // Pad 12/20 + gap 20 между actions и Cancel (Figma Frame 2087327592).
    expect(body).toHaveClass("gap-5", "px-3", "py-5");

    // Shell: 323px, radius 12 (2xl), без shadow — только border-subtle.
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveClass(
      "w-[323px]",
      "rounded-2xl",
      "border-border-subtle",
      "bg-bg-elevated",
    );
    expect(dialog).not.toHaveClass("shadow-xl");

    // Keep "Take photo" hidden until camera support is implemented.
    expect(screen.queryByTestId("right-panel-edit-avatar-take-photo")).not.toBeInTheDocument();

    const chooseGallery = screen.getByTestId("right-panel-edit-avatar-choose-gallery");
    expect(chooseGallery).toHaveTextContent(t("settings.chooseFromGallery"));
    // Match the 32px action row and 12px icon gap from the design.
    expect(chooseGallery).toHaveClass("h-8", "gap-3", "text-sm", "font-normal", "leading-5");

    const remove = screen.getByTestId("right-panel-edit-avatar-remove");
    expect(remove).toHaveTextContent(t("settings.removeCurrentPhoto"));
    // Destructive в макете #f04c4c → call-red.
    expect(remove.querySelector("span.text-call-red")).toBeTruthy();

    const cancel = screen.getByTestId("right-panel-edit-avatar-cancel");
    expect(cancel).toHaveTextContent(t("common.cancel"));
    expect(cancel).toHaveClass(
      "h-10",
      "rounded-lg",
      "bg-card-bg-active",
      "text-sm",
      "font-medium",
      "leading-5",
      "text-accent",
    );
  });

  it("disables remove when there is no avatar", () => {
    render(
      <AvatarEditorDialog
        preview={preview}
        open
        onOpenChange={vi.fn()}
        hasAvatar={false}
        onErrorChange={vi.fn()}
        onApply={vi.fn()}
      />,
    );

    expect(screen.getByTestId("right-panel-edit-avatar-remove")).toBeDisabled();
  });

  it("waits for confirmation after choosing or removing a photo", () => {
    const onApply = vi.fn();
    const url = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:photo");
    const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);

    render(
      <AvatarEditorDialog
        preview={preview}
        open
        onOpenChange={vi.fn()}
        hasAvatar
        onErrorChange={vi.fn()}
        onApply={onApply}
      />,
    );

    fireEvent.click(screen.getByTestId("right-panel-edit-avatar-choose-gallery"));
    const file = new File(["image"], "photo.png", { type: "image/png" });
    fireEvent.change(screen.getByTestId("right-panel-edit-avatar-gallery-input"), {
      target: { files: [file] },
    });
    expect(onApply).not.toHaveBeenCalled();
    const save = screen.getByRole("button", { name: t("common.save") });
    expect(save).toBeDisabled();
    fireEvent.load(screen.getByRole("dialog").querySelector('img[src="blob:photo"]')!);
    fireEvent.click(save);
    expect(onApply).toHaveBeenCalledWith(file);
    fireEvent.click(screen.getByTestId("right-panel-edit-avatar-remove"));
    expect(onApply).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: t("common.delete") }));
    expect(onApply).toHaveBeenLastCalledWith(null);
    url.mockRestore();
    revoke.mockRestore();
  });

  it("shows only the warnings supplied by the caller", () => {
    const props = {
      preview,
      open: true,
      hasAvatar: false,
      onOpenChange: vi.fn(),
      onApply: vi.fn(),
      onErrorChange: vi.fn(),
    };
    const { rerender } = render(
      <AvatarEditorDialog {...props} warnings={["First notice", "Second notice"]} />,
    );
    expect(screen.getByText("First notice")).toBeVisible();
    expect(screen.getByText("Second notice")).toBeVisible();
    rerender(<AvatarEditorDialog {...props} />);
    expect(screen.queryByText("First notice")).not.toBeInTheDocument();
    expect(screen.queryByText("Second notice")).not.toBeInTheDocument();
  });

  it("shows error message when provided", () => {
    render(
      <AvatarEditorDialog
        preview={preview}
        open
        onOpenChange={vi.fn()}
        hasAvatar
        error={t("settings.avatarUnsupported")}
        onErrorChange={vi.fn()}
        onApply={vi.fn()}
      />,
    );

    expect(screen.getByTestId("right-panel-edit-avatar-error")).toHaveTextContent(
      t("settings.avatarUnsupported"),
    );
  });
});
