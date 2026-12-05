import { nativeImage } from "electron";
import type { NativeImage } from "electron";

/** Build both menu-bar representations from the original, never from a 32px mask. */
export function createMacTrayIcon(logo: NativeImage, unread: boolean): NativeImage {
  const icon = nativeImage.createEmpty();
  for (const scaleFactor of [1, 2]) {
    const size = 22 * scaleFactor;
    const logoSize = 20 * scaleFactor;
    const source = logo.resize({ width: logoSize, height: logoSize, quality: "best" }).toBitmap();
    const bitmap = createMacTrayBitmap(source, scaleFactor, unread);
    const representation = nativeImage.createFromBitmap(bitmap, { width: size, height: size });
    icon.addRepresentation({ scaleFactor, buffer: representation.toPNG() });
  }
  icon.setTemplateImage(true);
  return icon;
}

/** Black with coverage alpha lets AppKit choose the foreground in either menu-bar theme. */
export function createMacTrayBitmap(source: Buffer, scale: number, unread: boolean): Buffer {
  const size = 22 * scale;
  const logoSize = 20 * scale;
  const bitmap = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const lx = x - scale;
      const ly = y - scale;
      let alpha =
        lx >= 0 && ly >= 0 && lx < logoSize && ly < logoSize
          ? (source[(ly * logoSize + lx) * 4 + 3] ?? 0)
          : 0;
      if (unread) {
        // A transparent halo keeps the monochrome unread dot distinct from the logo.
        const distance = Math.hypot(x + 0.5 - 18 * scale, y + 0.5 - 4 * scale);
        const dot = Math.max(0, Math.min(1, 2 * scale + 0.5 - distance));
        const halo = Math.max(0, Math.min(1, 3 * scale + 0.5 - distance));
        alpha = Math.round(255 * dot + alpha * (1 - halo));
      }
      bitmap[(y * size + x) * 4 + 3] = alpha;
    }
  }
  return bitmap;
}
