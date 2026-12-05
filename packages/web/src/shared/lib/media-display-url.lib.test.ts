import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDisplayableBlobUrl } from "./media-display-url.lib";

describe("media preview URLs in the packaged app", () => {
  beforeEach(() => {
    vi.stubGlobal("window", { location: { protocol: "file:" } });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it.each(["video/quicktime", "application/octet-stream"])(
    "uses a revocable Blob URL for video served as %s",
    async (contentType) => {
      const video = new Blob(["video"], { type: contentType });
      const createObjectURL = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:video");
      const urls: string[] = [];

      expect(await createDisplayableBlobUrl(video, urls, "video")).toBe("blob:video");
      expect(createObjectURL).toHaveBeenCalledExactlyOnceWith(video);
      expect(urls).toEqual(["blob:video"]);
    },
  );

  it("uses a data URL for small image previews", async () => {
    const image = new Blob(["image"], { type: "image/png" });
    const urls: string[] = [];

    expect(await createDisplayableBlobUrl(image, urls, "image")).toBe(
      "data:image/png;base64,aW1hZ2U=",
    );
    expect(urls).toEqual([]);
  });
});
