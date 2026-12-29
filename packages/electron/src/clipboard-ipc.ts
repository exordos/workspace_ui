import { clipboard, ClipboardItem, ipcMain, nativeImage } from "electron";

const MAX_CLIPBOARD_IMAGE_BYTES = 64 * 1024 * 1024;

export function registerClipboardHandlers(): void {
  ipcMain.handle("clipboard:writeText", async (_event, text: unknown) => {
    if (typeof text !== "string") return false;
    try {
      await clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  });
  ipcMain.handle("clipboard:writeImage", async (_event, bytes: unknown) => {
    if (!(bytes instanceof Uint8Array) || bytes.byteLength > MAX_CLIPBOARD_IMAGE_BYTES) {
      return false;
    }
    try {
      const image = nativeImage.createFromBuffer(Buffer.from(bytes));
      if (image.isEmpty()) {
        return false;
      }
      const png = new Blob([new Uint8Array(image.toPNG())], { type: "image/png" });
      await clipboard.write([new ClipboardItem({ "image/png": png })]);
      return true;
    } catch {
      return false;
    }
  });
  ipcMain.handle("clipboard:readText", async () => {
    try {
      const text = await clipboard.readText();
      return typeof text === "string" ? text : null;
    } catch {
      return null;
    }
  });
}
