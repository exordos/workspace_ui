import { app, desktopCapturer, Menu } from "electron";
import { isTrustedMainFrameUrl } from "./security-policy.lib";
import type { BrowserWindow, DesktopCapturerSource } from "electron";

function chooseSource(window: BrowserWindow, sources: DesktopCapturerSource[]) {
  const russian = app.getLocale().toLowerCase().startsWith("ru");
  return new Promise<DesktopCapturerSource | undefined>((resolve) => {
    const menu = Menu.buildFromTemplate([
      { label: russian ? "Выберите экран или окно" : "Choose a screen or window", enabled: false },
      { type: "separator" },
      ...sources.map((source) => ({
        label:
          source.name.trim().replaceAll("&", "&&") ||
          (russian ? "Показать выбранный экран или окно" : "Share selected screen or window"),
        click: () => resolve(source),
      })),
      { type: "separator" },
      { label: russian ? "Отмена" : "Cancel", click: () => resolve(undefined) },
    ]);
    menu.popup({ window, callback: () => resolve(undefined) });
  });
}

export function registerDisplayCapture(window: BrowserWindow, mainPageUrl: string) {
  const contents = window.webContents;
  let picking = false;
  contents.session.setDisplayMediaRequestHandler(async (request, callback) => {
    const { frame } = request;
    function valid() {
      if (!frame || frame.detached || contents.isDestroyed()) return false;
      return (
        frame === contents.mainFrame &&
        request.userGesture &&
        !request.audioRequested &&
        isTrustedMainFrameUrl(frame.url, mainPageUrl)
      );
    }

    let video: DesktopCapturerSource | undefined;
    if (!picking && request.videoRequested && valid()) {
      picking = true;
      try {
        // A single call opens one PipeWire portal for both windows and displays.
        const sources = await desktopCapturer.getSources({
          types: ["screen", "window"],
          thumbnailSize: { width: 0, height: 0 },
        });
        if (valid() && sources.length > 0) {
          // XWayland inherits the Wayland session type but can enumerate windows.
          // Only a native Wayland portal selection can skip the application menu.
          const wayland =
            process.platform === "linux" &&
            process.env.XDG_SESSION_TYPE === "wayland" &&
            app.commandLine.getSwitchValue("ozone-platform") === "wayland";
          video =
            wayland && sources.length === 1 && sources[0].id.startsWith("window:")
              ? sources[0]
              : await chooseSource(window, sources);
        }
      } catch {
        // Dismissing the portal rejects getSources on Linux.
      } finally {
        picking = false;
      }
    }
    if (video && valid()) callback({ video });
    // @ts-expect-error Electron 43 requires null to deny a video request but omits it from Streams.
    else callback(null);
  });
}
