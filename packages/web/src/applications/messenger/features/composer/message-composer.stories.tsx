import { expect, fn, userEvent, within } from "storybook/test";
import { t } from "~/i18n/i18n";
import { MessageComposer } from "./message-composer.ui";
import type { Meta, StoryObj } from "@storybook/react-vite";

const meta = {
  title: "Widgets/MessageComposer/EncryptedSpoiler",
  component: MessageComposer,
  parameters: { layout: "padded" },
  args: {
    secretFragments: { canRotate: true },
    onSend: fn(),
    capabilities: {
      upload: { mode: "unsupported" },
      savedSnippets: { mode: "unsupported" },
      scheduledSend: { mode: "unsupported" },
    },
  },
  render: (args) => (
    <div className="bg-bg-primary mx-auto max-w-3xl p-4">
      {/* The composer measures its parent for the resize limit. Keep padding outside that box. */}
      <div className="flex h-80 max-h-[calc(100dvh-4rem)] flex-col justify-end">
        <MessageComposer
          {...args}
          initialValue={args.initialValue ?? `${t("composer.linkText")} :::example-secret:::`}
        />
      </div>
    </div>
  ),
} satisfies Meta<typeof MessageComposer>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Owner: Story = {};
export const Member: Story = { args: { secretFragments: { canRotate: false } } };
export const Sending: Story = { args: { disabled: true } };
export const Multiline: Story = {
  args: { initialValue: ":::first private line\nsecond private line:::" },
};

export const ResizeMultiline: Story = {
  ...Multiline,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const form = canvas.getByRole("form");
    const handle = await canvas.findByRole("button", { name: t("composer.resizeEditor") });
    const initialHeight = form.offsetHeight;
    const drag = 40;
    const startY = handle.getBoundingClientRect().top + handle.offsetHeight / 2;
    await userEvent.pointer([
      { target: handle, keys: "[MouseLeft>]", coords: { clientY: startY } },
      { target: handle, coords: { clientY: startY - drag } },
      { keys: "[/MouseLeft]" },
    ]);

    // Let ResizeObserver run across multiple layouts after the pointer is released.
    const resizedHeight = form.offsetHeight;
    for (let frame = 0; frame < 8; frame++) {
      await new Promise(requestAnimationFrame);
      await expect(form.offsetHeight).toBe(resizedHeight);
    }
    // A short viewport can reach full height before the drag ends.
    await expect(resizedHeight).toBeLessThanOrEqual(initialHeight + drag);
    if (resizedHeight < initialHeight + drag) {
      await expect(
        canvas.getByRole("button", { name: t("composer.collapseEditor") }),
      ).toBeVisible();
    }

    const emoji = canvas.getByRole("button", { name: t("a11y.emojiAndStickers") });
    const { left, top, width, height } = emoji.getBoundingClientRect();
    const hit = canvasElement.ownerDocument.elementFromPoint(left + width / 2, top + height / 2);
    await expect(emoji.contains(hit)).toBe(true);
  },
};

export const StartBeforeTyping: Story = {
  args: { initialValue: "" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const expand = canvas.queryByRole("button", { name: t("composer.expandToolbar") });
    if (expand) await userEvent.click(expand);
    const spoiler = canvas.getByRole("button", { name: t("composer.secretSpoiler") });
    await userEvent.hover(spoiler);
    const page = within(canvasElement.ownerDocument.body);
    await expect(page.getByRole("tooltip")).toHaveTextContent(t("composer.secretSpoilerHint"));
  },
};
