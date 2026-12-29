import { expect, test } from "vitest";

test("Storybook can load the localized docs page with its themed controls", async () => {
  const { LocalizedDocsPage } = await import("../../.storybook/docs-page");
  expect(LocalizedDocsPage).toBeTypeOf("function");
});
