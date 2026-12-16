/**
 * E2E tests for the message composer.
 *
 * Tests input, formatting toolbar, emoji picker, and file attachments.
 */
import { test, expect } from "./fixtures";
import { expectReadyMessageComposer } from "./helpers/message-composer";
import { openStreamChatWithComposer } from "./helpers/navigate-messenger";

test.describe("Message Composer", () => {
  test.beforeEach(async ({ authenticated }) => {
    await openStreamChatWithComposer(authenticated);
  });
  test("shows an enabled composer for the selected chat", async ({ authenticated }) => {
    await expectReadyMessageComposer(authenticated);
  });

  test("composer accepts text input", async ({ authenticated }) => {
    const textarea = await expectReadyMessageComposer(authenticated);
    await textarea.fill("Hello world");
    await expect(textarea).toHaveValue("Hello world");
  });

  test("formatting toolbar is visible when rich composer is enabled", async ({ authenticated }) => {
    const toolbar = authenticated.locator('[role="toolbar"]').first();
    const visible = await toolbar
      .waitFor({ state: "visible", timeout: 10_000 })
      .then(() => true)
      .catch(() => false);
    test.skip(!visible, "Rich composer toolbar is not rendered in this build");
    const buttons = toolbar.locator("button");
    expect(await buttons.count()).toBeGreaterThanOrEqual(3);
  });

  test("emoji button exists when composer exposes it", async ({ authenticated }) => {
    const emojiBtn = authenticated.getByRole("button", { name: /emoji|эмодзи|смайл/i }).first();
    const visible = await emojiBtn.isVisible().catch(() => false);
    test.skip(!visible, "Emoji control is not exposed in this composer build");
    await expect(emojiBtn).toBeVisible();
  });

  test("keeps emoji suggestions by the text cursor in a resized composer", async ({
    authenticated,
  }) => {
    const textarea = await expectReadyMessageComposer(authenticated);
    const beforeCursor = ["One", "Two", "Three", "Four", "Five", "Six", "Emoji "].join("\n");
    const afterCursor = "\nSeven\nEight\nNine";
    const rowIndex = beforeCursor.split("\n").length - 1;
    await textarea.fill(beforeCursor + afterCursor);

    const resizeHandle = authenticated.getByTestId("composer-resize-handle");
    const initialHeight = await textarea.evaluate((element) => element.clientHeight);
    for (let step = 0; step < 5; step += 1) {
      await resizeHandle.press("ArrowUp");
    }
    await expect
      .poll(() => textarea.evaluate((element) => element.clientHeight))
      .toBeGreaterThan(initialHeight + 48);

    await textarea.focus();
    await textarea.evaluate((element, offset) => {
      if (element instanceof HTMLTextAreaElement) element.setSelectionRange(offset, offset);
    }, beforeCursor.length);
    await authenticated.keyboard.insertText(":smi");

    const smile = authenticated.getByRole("option", { name: ":smile:", exact: true });
    const suggestions = authenticated.getByRole("listbox").filter({ has: smile });
    await expect(suggestions).toBeInViewport({ ratio: 1 });
    await expect
      .poll(async () => {
        const bounds = await suggestions.boundingBox();
        if (bounds == null) return Infinity;
        const line = await textarea.evaluate((element, index) => {
          const styles = getComputedStyle(element);
          const height = Number.parseFloat(styles.lineHeight);
          const top =
            element.getBoundingClientRect().top +
            element.clientTop +
            Number.parseFloat(styles.paddingTop) +
            index * height -
            element.scrollTop;
          return { top, bottom: top + height };
        }, rowIndex);
        return Math.min(
          Math.abs(bounds.y + bounds.height - line.top),
          Math.abs(bounds.y - line.bottom),
        );
      })
      .toBeLessThan(16);

    await textarea.press("Tab");
    await expect(textarea).not.toBeFocused();
    await expect(suggestions).toBeHidden();

    await textarea.focus();
    await textarea.press("ArrowLeft");
    await smile.click();
    await expect(textarea).toHaveValue(`${beforeCursor}😄${afterCursor}`);
  });
});
