import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useMailReaderInlineImages } from "./mail-reader-inline-images.hook";
import { readMailInlineImageContentId } from "./mail-reader-inline-images.lib";

const image = new Blob(["synthetic image"], { type: "image/png" });
const contentIds = ["logo@example.test", "logo@example.test"];

function stubObjectUrls() {
  const NativeURL = URL;
  const create = vi.fn(() => "blob:mail-inline-image");
  const revoke = vi.fn();
  vi.stubGlobal(
    "URL",
    class extends NativeURL {
      static readonly createObjectURL = create;
      static readonly revokeObjectURL = revoke;
    },
  );
  return { create, revoke };
}

describe("Mail reader inline images", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("decodes valid CID references and ignores invalid or external sources", () => {
    expect(readMailInlineImageContentId("CID:logo%40example.test")).toBe("logo@example.test");
    expect(readMailInlineImageContentId("cid:%3Clogo%40example.test%3E")).toBe("logo@example.test");
    expect(readMailInlineImageContentId("cid:%invalid")).toBeUndefined();
    expect(readMailInlineImageContentId("https://example.test/logo.png")).toBeUndefined();
  });

  it("loads repeated CIDs once and creates object URLs only for raster images", async () => {
    const { create, revoke } = stubObjectUrls();
    const mixedContentIds = [...contentIds, "document@example.test"];
    const load = vi.fn((id: string) =>
      Promise.resolve(id === contentIds[0] ? image : new Blob(["text"], { type: "text/html" })),
    );
    const { result, rerender } = renderHook(
      ({ active }) => useMailReaderInlineImages(mixedContentIds, load, active),
      { initialProps: { active: true } },
    );

    await waitFor(() =>
      expect(result.current.get("logo@example.test")).toBe("blob:mail-inline-image"),
    );
    expect(load).toHaveBeenCalledTimes(2);
    expect(result.current.get("document@example.test")).toBeNull();
    expect(create).toHaveBeenCalledExactlyOnceWith(image);

    rerender({ active: false });
    expect(result.current.size).toBe(0);
    expect(revoke).toHaveBeenCalledWith("blob:mail-inline-image");
  });

  it("cancels the old request and ignores its late result after changing letters", async () => {
    const { create } = stubObjectUrls();
    const pending = Promise.withResolvers<Blob>();
    const oldLoad = vi.fn((_id: string, _signal: AbortSignal) => pending.promise);
    const currentLoad = vi.fn().mockResolvedValue(undefined);
    const { result, rerender } = renderHook(
      ({ load }: { load: (id: string, signal: AbortSignal) => Promise<Blob | undefined> }) =>
        useMailReaderInlineImages(contentIds, load, true),
      { initialProps: { load: oldLoad } },
    );
    const signal = oldLoad.mock.calls[0]?.[1];

    rerender({ load: currentLoad });
    expect(signal?.aborted).toBe(true);
    await act(async () => {
      pending.resolve(image);
      await pending.promise;
    });
    expect(result.current.get("logo@example.test")).toBeNull();
    expect(create).not.toHaveBeenCalled();
  });
});
