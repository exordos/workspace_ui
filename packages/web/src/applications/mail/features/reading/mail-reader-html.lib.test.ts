import { describe, expect, it } from "vitest";
import { prepareMailReaderHtml } from "./mail-reader-html.lib";

describe("prepareMailReaderHtml", () => {
  it("keeps stacking and visibility styles on message content", () => {
    const prepared = prepareMailReaderHtml(`
      <table><tr>
        <td class="stacked" style="display: block; box-sizing: border-box; width: 100%">First</td>
        <td class="hidden" style="display: none">Alternate column</td>
      </tr></table>
    `);
    if (prepared == null || !("document" in prepared)) throw new Error("Expected formatted body");
    const document = new DOMParser().parseFromString(prepared.document, "text/html");
    const stacked = document.querySelector<HTMLTableCellElement>(".stacked");
    const hidden = document.querySelector<HTMLTableCellElement>(".hidden");
    expect(stacked?.style.display).toBe("block");
    expect(stacked?.style.boxSizing).toBe("border-box");
    expect(stacked?.style.width).toBe("100%");
    expect(hidden?.style.display).toBe("none");
    expect(hidden?.textContent).toBe("Alternate column");
  });

  it("keeps styles and safe destinations without mounting author resource URLs", () => {
    const prepared = prepareMailReaderHtml(`
      <html><head><style>p {font-size: 30px}</style><base href="https://example.test/"></head>
      <body style="width: 800px; height: 50px; display: none; color: white; background-color: navy">
        <style>.copy {font-size: 15px}</style>
        <p class="copy" style="font-weight: bold; position: fixed; padding-top: 20vh; background-image: url(test.png)">
          <a href="https://example.test/">Website</a>
          <a href="/relative">Relative</a>
          <span data-mail-href="https://example.test/">Plain span</span>
          <img alt="Company logo" src="https://example.test/logo.png" srcset="https://example.test/large.webp 2x" />
          <iframe src="https://example.test/frame"></iframe>
        </p>
        <form><input name="field"></form><script>void 0</script>
      </body></html>
    `);
    if (prepared == null || !("document" in prepared)) throw new Error("Expected formatted body");
    const document = new DOMParser().parseFromString(prepared.document, "text/html");
    const canvas = document.querySelector("main");
    const paragraph = document.querySelector("p");
    expect(canvas?.style.color).toBe("white");
    expect(canvas?.style.backgroundColor).toBe("navy");
    expect(canvas?.style.width).toBe("");
    expect(canvas?.style.height).toBe("");
    expect(canvas?.style.display).toBe("");
    expect(paragraph?.className).toBe("copy");
    expect(paragraph?.style.cssText).toBe("font-weight: bold;");
    expect(canvas?.textContent).not.toContain("font-size: 15px");
    expect(canvas?.outerHTML).not.toContain("logo.png");
    expect(canvas?.outerHTML).not.toContain("large.webp");
    expect(canvas?.querySelector("img[data-mail-image]")?.getAttribute("alt")).toBe("Company logo");
    expect(canvas?.querySelector("[data-mail-image-fallback]")?.textContent).toBe("Company logo");
    expect(document.querySelector("a[role=link][data-mail-href]")?.textContent).toBe("Website");
    expect(document.querySelectorAll("[data-mail-href]")).toHaveLength(1);
    expect(
      document.querySelector("a[href], img[src], img[srcset], iframe, form, input, script, base"),
    ).toBeNull();
    expect(document.querySelectorAll("style")).toHaveLength(1);
  });

  it("keeps useful dimensions for the inert HTTPS image in an image-only letter", () => {
    const prepared = prepareMailReaderHtml(`
      <img src="https://assets.example.test/cover.png" alt="Newsletter cover" width="180" height="100">
      <img src="http://assets.example.test/cover.png" alt="HTTP image">
      <img src="https://localhost/cover.png" alt="Local image">
      <img src="https://192.168.1.1/cover.png" alt="Private image">
    `);
    if (prepared == null || !("document" in prepared)) throw new Error("Expected formatted body");
    const document = new DOMParser().parseFromString(prepared.document, "text/html");
    const images = document.querySelectorAll("img");
    expect(images).toHaveLength(1);
    const image = images[0];
    expect(image?.getAttribute("src")).toBeNull();
    expect(image?.getAttribute("alt")).toBe("Newsletter cover");
    expect(image?.getAttribute("width")).toBe("180");
    expect(image?.getAttribute("height")).toBe("100");
    expect(document.body.textContent).toContain("HTTP image");
    expect(document.body.textContent).toContain("Local image");
    expect(document.body.textContent).toContain("Private image");
  });
});
