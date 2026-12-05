import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  app,
  autoUpdater as nativeAutoUpdater,
  BrowserWindow,
  clipboard,
  dialog,
  Menu,
  Tray,
  nativeImage,
  nativeTheme,
  Notification,
  session,
  shell,
  ipcMain,
  powerMonitor,
} from "electron";
import { setupScreenSharingMain } from "@jitsi/electron-sdk/main";
import { autoUpdater, DebUpdater, RpmUpdater } from "electron-updater";
import {
  APP_DISPLAY_NAME,
  APP_ID,
  APP_SLUG,
  getUserDataDirName,
  pickLegacyUserDataDirName,
} from "./app-identity.lib";
import { createAppUpdateDialogFlow, getAppUpdateLabels } from "./app-update-dialog.lib";
import type { AppUpdateNotice } from "./app-update-dialog.lib";
import {
  createDeepLinkDelivery,
  parseExternalDeepLink,
  isSafeDeeplinkRoute,
  resolveNotificationClickRoute,
} from "./deeplink-route.lib";
import { registerJitsiCallWindow } from "./jitsi-call-window";
import { relaunchAfterLinuxPackageUpdate } from "./linux-package-update-relaunch.lib";
import { getShellContentSecurityPolicy } from "./security-policy.lib";
import { createUnreadDotOverlaySvg } from "./unread-indicator.lib";
import { createMacTrayIcon } from "./mac-tray-icon";
import {
  getTrayMenuLabels,
  resolveDockIconFileName,
  resolveTrayIconFileName,
  TRAY_NAV_ROUTES,
} from "./tray.lib";
import { registerWorkspaceDownloadCoordinator } from "./workspace-downloads";

/** Set at compile time via `ELECTRON_DISABLE_AUTO_UPDATE` in esbuild (`get-main-esbuild-define.mjs`). */
declare const __ELECTRON_DISABLE_AUTO_UPDATE__: boolean;

const IS_DEV = !app.isPackaged;
const APP_UPDATES_ENABLED = !IS_DEV && !__ELECTRON_DISABLE_AUTO_UPDATE__;
const DEV_SERVER_URL = "http://localhost:5173";
const PRELOAD_PATH = path.join(__dirname, "preload.js");
const RESOURCES_PATH = path.join(__dirname, "..", "resources");
const MAX_CLIPBOARD_IMAGE_BYTES = 64 * 1024 * 1024;

// ---------------------------------------------------------------------------
// Application identity
//
// Runs at import time, before anything reads `userData` and before the app is
// ready: both the profile path and the window class are frozen at first use.
// ---------------------------------------------------------------------------

app.setName(APP_DISPLAY_NAME);

if (process.platform === "win32") {
  // Groups taskbar windows and notifications under the installed app, not "electron.exe".
  app.setAppUserModelId(APP_ID);
}

if (process.platform === "linux") {
  // X11 WM_CLASS / Wayland app_id. Matches `linux.desktop.StartupWMClass` in
  // electron-builder.yml so the taskbar maps the window onto our .desktop entry.
  app.commandLine.appendSwitch("class", APP_SLUG);
}

applyUserDataDirectory();

/** Points `userData` at a branded directory, carrying an older profile over once. */
function applyUserDataDirectory(): void {
  const appDataPath = app.getPath("appData");
  const userDataPath = path.join(appDataPath, getUserDataDirName(app.isPackaged));

  try {
    const fs = require("node:fs") as typeof import("node:fs");
    if (app.isPackaged && !fs.existsSync(userDataPath)) {
      const legacyDirName = pickLegacyUserDataDirName((dirName) =>
        fs.existsSync(path.join(appDataPath, dirName)),
      );
      if (legacyDirName) {
        fs.renameSync(path.join(appDataPath, legacyDirName), userDataPath);
      }
    }
  } catch {
    // Best-effort migration: a failed rename costs the user a re-login, nothing more.
  }

  app.setPath("userData", userDataPath);
}

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
/** True while `app.quit()` is in progress — allows the window to close instead of hiding to tray. */
let isQuitting = false;
let updateInstallPending = false; // Can be cleared if installation fails before the app quits.
/** Set when the user hides to tray; cleared on the next `show` event. */
let hadTrayHideSinceLastShow = false;
/** Linux: run GTK frame resync on the next `show` after tray hide (fixes native drag offset). */
let pendingLinuxTrayFrameResync = false;
let currentBadgeCount = 0;
let trayIconNormal: Electron.NativeImage | null = null;
let trayIconUnread: Electron.NativeImage | null = null;
let dockIconNormal: Electron.NativeImage | null = null;
let dockIconUnread: Electron.NativeImage | null = null;
let callPowerSaveBlockerId: number | null = null;
let activeCallRoom: string | null = null;
let activeCallSource: Electron.WebContents | null = null;
let jitsiCallWindow: ReturnType<typeof registerJitsiCallWindow> | null = null;

const LOG_DIR_NAME = "workspace_logs";
const LOG_FILE_NAME = "workspace.log";
const LOG_ROTATED_FILE_NAME = "workspace.log.1";
const MAX_LOG_FILE_BYTES = 1024 * 1024;
const MAX_LOG_LINE_LENGTH = 32768;
const NOTIFICATION_SHOW_RESULT_TIMEOUT_MS = 3000;

/**
 * Fallback timeout for {@link focusMainWindow} when no `focus`/`closed` event
 * arrives (e.g. WM refuses to give focus). After this window we still deliver
 * the queued callback so tray/deeplink navigation never gets stuck.
 */
const FOCUS_DELIVERY_FALLBACK_MS = 400;

function getLogsDirectoryPath(): string {
  return path.join(app.getPath("userData"), LOG_DIR_NAME);
}

function getLogsFilePath(): string {
  return path.join(getLogsDirectoryPath(), LOG_FILE_NAME);
}

function getRotatedLogsFilePath(): string {
  return path.join(getLogsDirectoryPath(), LOG_ROTATED_FILE_NAME);
}

function ensureLogsDirectory(): void {
  try {
    require("node:fs").mkdirSync(getLogsDirectoryPath(), { recursive: true });
  } catch {
    // best-effort directory creation for diagnostics logs
  }
}

function rotateLogsIfNeeded(filePath: string): void {
  try {
    const fs = require("node:fs") as typeof import("node:fs");
    if (!fs.existsSync(filePath)) return;

    const stat = fs.statSync(filePath);
    if (stat.size < MAX_LOG_FILE_BYTES) return;

    const rotatedPath = getRotatedLogsFilePath();
    if (fs.existsSync(rotatedPath)) {
      fs.unlinkSync(rotatedPath);
    }
    fs.renameSync(filePath, rotatedPath);
  } catch {
    // rotation is best-effort; append can still proceed
  }
}

function appendLogsLine(rawLine: string): boolean {
  const sanitizedLine = rawLine
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .slice(0, MAX_LOG_LINE_LENGTH)
    .trim();
  if (!sanitizedLine) return false;

  const filePath = getLogsFilePath();

  try {
    const fs = require("node:fs") as typeof import("node:fs");
    ensureLogsDirectory();
    rotateLogsIfNeeded(filePath);
    fs.appendFileSync(filePath, `${new Date().toISOString()} ${sanitizedLine}\n`, "utf-8");
    return true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Deep links (custom protocol: ew://)
// ---------------------------------------------------------------------------

const PROTOCOL = "ew";
const deepLinkDelivery = createDeepLinkDelivery();

if (!IS_DEV) {
  app.setAsDefaultProtocolClient(PROTOCOL);
}

function handleDeepLink(url: string): void {
  const route = parseExternalDeepLink(url);
  if (route != null) dispatchInternalNavigation(route);
}

// Queue the original Windows/Linux launch before later OS events can replace it.
const startupUrl = [...process.argv].reverse().find((arg) => parseExternalDeepLink(arg) != null);
if (startupUrl) handleDeepLink(startupUrl);

// macOS: open-url event (app already running or launched via URL)
app.on("open-url", (event, url) => {
  event.preventDefault();
  handleDeepLink(url);
});

// ---------------------------------------------------------------------------
// Single instance lock
// ---------------------------------------------------------------------------

const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
} else {
  app.on("second-instance", (_event, argv) => {
    if (isQuitting) return;

    // Windows/Linux: deep link URL is in argv
    const url = [...argv].reverse().find((arg) => parseExternalDeepLink(arg) != null);
    if (url) handleDeepLink(url);

    if (mainWindow) {
      showMainWindow();
    }
  });
}

// ---------------------------------------------------------------------------
// Window state persistence
// ---------------------------------------------------------------------------

interface WindowState {
  x?: number;
  y?: number;
  width: number;
  height: number;
  isMaximized: boolean;
}

function loadWindowState(): WindowState {
  try {
    const data = require("node:fs").readFileSync(
      path.join(app.getPath("userData"), "window-state.json"),
      "utf-8",
    );
    return JSON.parse(data) as WindowState;
  } catch {
    return { width: 1440, height: 900, isMaximized: false };
  }
}

function saveWindowState(): void {
  if (!mainWindow) return;

  const isMaximized = mainWindow.isMaximized();
  const bounds = isMaximized ? mainWindow.getNormalBounds() : mainWindow.getBounds();
  const state: WindowState = {
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    isMaximized,
  };

  try {
    require("node:fs").writeFileSync(
      path.join(app.getPath("userData"), "window-state.json"),
      JSON.stringify(state),
    );
  } catch {
    /* non-critical */
  }
}

/**
 * Linux/GTK: after `hide()` + `show()` the native title-bar drag origin desyncs
 * (~title-bar height, cursor appears above-left of the grab point). Pulse window
 * geometry so the WM recalculates the frame before the user drags.
 */
function resyncLinuxNativeFrameAfterTrayShow(): void {
  if (process.platform !== "linux" || !mainWindow) return;

  setImmediate(() => {
    if (!mainWindow || !mainWindow.isVisible() || mainWindow.isMaximized()) return;

    const [width, height] = mainWindow.getSize();
    const [contentWidth, contentHeight] = mainWindow.getContentSize();
    if (height <= contentHeight) return;

    const [x, y] = mainWindow.getPosition();
    mainWindow.setContentSize(contentWidth, contentHeight);
    mainWindow.setPosition(x, y);
    mainWindow.setSize(width, height + 1);
    setTimeout(() => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.setSize(width, height);
      }
    }, 10);
  });
}

function isSafeExternalUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return (
      parsed.protocol === "https:" || parsed.protocol === "http:" || parsed.protocol === "mailto:"
    );
  } catch {
    return false;
  }
}

function getWebRoot(): string {
  return path.join(__dirname, "..", "renderer");
}

function getIconPath(name: string): string {
  if (app.isPackaged) {
    const fs = require("node:fs") as typeof import("node:fs");
    const unpacked = path.join(process.resourcesPath, "app.asar.unpacked", "resources", name);
    if (fs.existsSync(unpacked)) {
      return unpacked;
    }
  }
  return path.join(RESOURCES_PATH, name);
}

// ---------------------------------------------------------------------------
// Window
// ---------------------------------------------------------------------------

function createWindow(): void {
  const saved = loadWindowState();

  mainWindow = new BrowserWindow({
    width: saved.width,
    height: saved.height,
    ...(saved.x != null && saved.y != null && { x: saved.x, y: saved.y }),
    minWidth: 700,
    minHeight: 600,
    title: app.getName(),
    backgroundColor: "#1B1B1D",
    show: false,
    webPreferences: {
      preload: PRELOAD_PATH,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true,
    },
    ...(process.platform === "darwin" && {
      titleBarStyle: "hiddenInset",
      trafficLightPosition: { x: 12, y: 12 },
      vibrancy: "sidebar",
    }),
    ...(process.platform === "linux" && {
      icon: getIconPath("icon.png"),
    }),
  });

  // The SDK owns the desktop source picker and the getDisplayMedia response.
  // Install it before loading the renderer so Jitsi can use the bridge from its
  // first iframe API session.
  setupScreenSharingMain(mainWindow, APP_DISPLAY_NAME, APP_ID);

  if (process.platform !== "darwin") {
    // The menu bar only repeats the tray menu and the window controls, so keep it
    // out of the frame. The menu itself stays registered — that is what binds the
    // editing, reload, zoom and quit accelerators (see buildNativeMenu).
    mainWindow.setMenuBarVisibility(false);
  }

  if (saved.isMaximized) {
    mainWindow.maximize();
  }

  const contents = mainWindow.webContents;
  const endRendererCall = () => {
    jitsiCallWindow?.close();
    endCallOsState(contents);
  };
  deepLinkDelivery.setReady(false);
  contents.on("did-start-navigation", (_event, _url, isInPlace, isMainFrame) => {
    if (!isMainFrame || isInPlace) return;
    deepLinkDelivery.setReady(false);
    endRendererCall();
  });
  contents.on("render-process-gone", endRendererCall);

  mainWindow.once("ready-to-show", () => {
    mainWindow?.show();
  });

  mainWindow.on("show", () => {
    if (pendingLinuxTrayFrameResync) {
      pendingLinuxTrayFrameResync = false;
      resyncLinuxNativeFrameAfterTrayShow();
    }
    hadTrayHideSinceLastShow = false;
  });

  mainWindow.on("close", (event) => {
    if (isQuitting) {
      saveWindowState();
    } else {
      event.preventDefault();
      saveWindowState();
      hadTrayHideSinceLastShow = true;
      mainWindow?.hide();
    }
  });
  mainWindow.on("resize", () => saveWindowState());
  mainWindow.on("move", () => saveWindowState());

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isSafeExternalUrl(url)) {
      shell.openExternal(url);
    }
    return { action: "deny" };
  });

  mainWindow.webContents.on("will-navigate", (event, url) => {
    const appOrigin = IS_DEV ? DEV_SERVER_URL : "file://";
    if (!url.startsWith(appOrigin)) {
      event.preventDefault();
      if (isSafeExternalUrl(url)) {
        shell.openExternal(url);
      }
    }
  });

  /**
   * The renderer's own focus events depend on the window manager cooperating,
   * which is not guaranteed on every desktop. The main process always knows, so
   * it is the authority for whether anyone is looking at the window.
   */
  const sendWindowActivity = (focused: boolean) => {
    mainWindow?.webContents.send("window:activity", { focused });
  };

  mainWindow.on("focus", () => {
    mainWindow?.flashFrame(false);
    sendWindowActivity(true);
    appUpdateDialogFlow.showPendingDialog();
  });
  mainWindow.on("blur", () => sendWindowActivity(false));
  mainWindow.on("minimize", () => sendWindowActivity(false));
  const resumeWindowActivity = () => {
    sendWindowActivity(mainWindow?.isFocused() ?? false);
    appUpdateDialogFlow.showPendingDialog();
  };
  mainWindow.on("show", resumeWindowActivity);
  mainWindow.on("restore", resumeWindowActivity);
  mainWindow.webContents.on("did-finish-load", () => {
    sendWindowActivity(mainWindow?.isFocused() ?? false);
  });

  if (IS_DEV) {
    mainWindow.loadURL(DEV_SERVER_URL);
    mainWindow.webContents.openDevTools({ mode: "detach" });
  } else {
    mainWindow.loadFile(path.join(getWebRoot(), "index.html"));
  }

  mainWindow.on("closed", () => {
    endRendererCall();
    mainWindow = null;
  });
}

// ---------------------------------------------------------------------------
// Tray
// ---------------------------------------------------------------------------

function loadTrayIconFromFile(fileName: string): Electron.NativeImage | null {
  const iconPath = getIconPath(fileName);
  const icon = nativeImage.createFromPath(iconPath);
  if (icon.isEmpty()) return null;

  // macOS menu bar + Linux StatusNotifier: use baked PNG size (32×32).
  if (process.platform === "darwin" || process.platform === "linux") {
    return icon;
  }

  // Windows taskbar tray: 32×32 asset shown at 16×16.
  return icon.resize({ width: 16, height: 16 });
}

function loadDockIconFromFile(fileName: string): Electron.NativeImage | null {
  const icon = nativeImage.createFromPath(getIconPath(fileName));
  return icon.isEmpty() ? null : icon;
}

function loadTrayBaseIcon(): Electron.NativeImage | null {
  const primaryName = resolveTrayIconFileName(process.platform, false);
  if (primaryName != null) {
    const primary = loadTrayIconFromFile(primaryName);
    if (primary != null) return primary;
  }

  const fallbackCandidates = ["icons/16x16.png", "icon.png"];
  for (const fileName of fallbackCandidates) {
    const icon = loadTrayIconFromFile(fileName);
    if (icon != null) return icon;
  }

  return null;
}

function resolveTrayIcon(unread: boolean): Electron.NativeImage | null {
  if (process.platform === "darwin") {
    const logo = nativeImage.createFromPath(getIconPath("icons/512x512.png"));
    if (!logo.isEmpty()) return createMacTrayIcon(logo, unread);
  }
  const fileName = resolveTrayIconFileName(process.platform, unread);
  if (fileName != null) {
    const icon = loadTrayIconFromFile(fileName);
    if (icon != null) return icon;
  }

  if (unread) {
    const normalName = resolveTrayIconFileName(process.platform, false);
    if (normalName != null) {
      return loadTrayIconFromFile(normalName);
    }
  }

  return loadTrayBaseIcon();
}

function focusMainWindow(runAfterFocus?: () => void): void {
  if (!mainWindow) {
    createWindow();
    return;
  }

  let delivered = false;
  const deliverOnce = () => {
    if (delivered) return;
    delivered = true;
    runAfterFocus?.();
  };

  if (mainWindow.isMinimized()) {
    mainWindow.restore();
  }
  if (!mainWindow.isVisible()) {
    if (process.platform === "linux" && hadTrayHideSinceLastShow) {
      pendingLinuxTrayFrameResync = true;
    }
    mainWindow.show();
  }

  if (mainWindow.isFocused()) {
    deliverOnce();
    return;
  }

  const win = mainWindow;
  let cleanedUp = false;
  const fallbackTimer = setTimeout(() => {
    cleanup();
    deliverOnce();
  }, FOCUS_DELIVERY_FALLBACK_MS);

  const focusListener = () => {
    cleanup();
    deliverOnce();
  };
  const closedListener = () => {
    cleanup();
  };

  function cleanup() {
    if (cleanedUp) return;
    cleanedUp = true;
    clearTimeout(fallbackTimer);
    win.off("focus", focusListener);
    win.off("closed", closedListener);
  }

  win.once("focus", focusListener);
  win.once("closed", closedListener);

  win.focus();
  app.focus({ steal: true });
}

function showMainWindow(): void {
  focusMainWindow();
}

/**
 * Sends an internal route to the renderer, restoring + focusing the window first.
 * Used by tray menu items, custom protocol (`workspace://...`), and `second-instance`.
 */
function dispatchInternalNavigation(route: string): void {
  if (!isSafeDeeplinkRoute(route)) return;

  deepLinkDelivery.enqueue(route);
  if (!app.isReady()) return;
  if (!mainWindow) createWindow();
  focusMainWindow(flushPendingDeepLink);
}

function flushPendingDeepLink(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const route = deepLinkDelivery.take();
  if (route != null) mainWindow.webContents.send("deeplink:navigate", route);
}

function createTray(): void {
  try {
    trayIconNormal = resolveTrayIcon(false);
    trayIconUnread = resolveTrayIcon(true);
    const icon = trayIconNormal;
    if (!icon) return;

    tray = new Tray(icon);
    tray.setToolTip(app.getName());
    updateTrayMenu();

    tray.on("click", () => {
      showMainWindow();
    });
  } catch {
    // tray icon file missing — non-critical
  }
}

function updateTrayMenu(): void {
  if (!tray) return;

  const labels = getTrayMenuLabels(app.getLocale());
  const header = currentBadgeCount > 0 ? `${app.getName()} (${currentBadgeCount})` : app.getName();

  const contextMenu = Menu.buildFromTemplate([
    { label: header, enabled: false },
    { type: "separator" },
    {
      label: labels.messenger,
      click: () => dispatchInternalNavigation(TRAY_NAV_ROUTES.messenger),
    },
    {
      label: labels.calendar,
      click: () => dispatchInternalNavigation(TRAY_NAV_ROUTES.calendar),
    },
    {
      label: labels.mail,
      click: () => dispatchInternalNavigation(TRAY_NAV_ROUTES.mail),
    },
    ...(process.platform === "darwin" ? [] : getAppUpdateMenuItems()),
    { type: "separator" },
    {
      label: labels.quit,
      click: () => quitApplication(),
    },
  ]);
  tray.setContextMenu(contextMenu);
}

// ---------------------------------------------------------------------------
// Badge Count (unread messages)
// ---------------------------------------------------------------------------

function ensureDarwinDockIcons(): void {
  if (process.platform !== "darwin" || dockIconNormal != null) return;

  dockIconNormal = loadDockIconFromFile(resolveDockIconFileName(false));
  dockIconUnread = loadDockIconFromFile(resolveDockIconFileName(true));
}

/** macOS Dock: small dot on app icon; no text in the system badge (except during calls). */
function updateDarwinDockUnread(hasUnread: boolean): void {
  if (process.platform !== "darwin" || activeCallRoom != null) return;

  ensureDarwinDockIcons();
  app.dock?.setBadge("");

  if (hasUnread && dockIconUnread != null) {
    app.dock?.setIcon(dockIconUnread);
  } else if (dockIconNormal != null) {
    app.dock?.setIcon(dockIconNormal);
  }
}

function setBadgeCount(count: number): void {
  currentBadgeCount = count;
  const hasUnread = count > 0;

  if (tray != null && trayIconNormal != null) {
    tray.setImage(hasUnread && trayIconUnread != null ? trayIconUnread : trayIconNormal);
  }

  if (process.platform === "darwin") {
    updateDarwinDockUnread(hasUnread);
  }

  if (process.platform === "linux") {
    app.setBadgeCount(hasUnread ? 1 : 0);
  }

  if (process.platform === "win32" && mainWindow) {
    if (hasUnread) {
      const badge = createUnreadDotOverlay();
      const labels = getTrayMenuLabels(app.getLocale());
      mainWindow.setOverlayIcon(badge, labels.unreadTaskbarOverlay);
    } else {
      mainWindow.setOverlayIcon(null, "");
    }
  }

  updateTrayMenu();
}

function createUnreadDotOverlay(): Electron.NativeImage {
  const size = 16;
  return nativeImage.createFromBuffer(Buffer.from(createUnreadDotOverlaySvg(size)), {
    width: size,
    height: size,
  });
}

// ---------------------------------------------------------------------------
// Progress Bar (taskbar/dock)
// ---------------------------------------------------------------------------

function setProgressBar(progress: number): void {
  if (!mainWindow) return;
  if (progress < 0) {
    mainWindow.setProgressBar(-1);
  } else {
    mainWindow.setProgressBar(Math.min(1, Math.max(0, progress)));
  }
}

function waitForNotificationShowResult(
  notification: InstanceType<typeof Notification>,
  tag: string | undefined,
): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;
    let cleanup = (): void => {};
    const finish = (shown: boolean): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutId);
      cleanup();
      resolve(shown);
    };

    const timeoutId = setTimeout(() => {
      appendLogsLine(`[notifications] show timeout tag=${tag ?? "none"}`);
      finish(false);
    }, NOTIFICATION_SHOW_RESULT_TIMEOUT_MS);

    const onShow = (): void => {
      appendLogsLine(`[notifications] shown tag=${tag ?? "none"}`);
      finish(true);
    };
    const onFailed = (_event: Electron.Event, error: string): void => {
      appendLogsLine(`[notifications] failed tag=${tag ?? "none"} error=${String(error)}`);
      finish(false);
    };
    const onClose = (): void => {
      appendLogsLine(`[notifications] closed tag=${tag ?? "none"}`);
      finish(false);
    };
    cleanup = () => {
      notification.off("show", onShow);
      notification.off("failed", onFailed);
      notification.off("close", onClose);
    };

    notification.once("show", onShow);
    notification.once("failed", onFailed);
    notification.once("close", onClose);
  });
}

// ---------------------------------------------------------------------------
// Flash Frame (attention request)
// ---------------------------------------------------------------------------

function requestAttention(): void {
  if (!mainWindow) return;

  if (mainWindow.isFocused()) return;

  if (process.platform === "darwin") {
    app.dock?.bounce("informational");
  } else {
    mainWindow.flashFrame(true);
  }
}

// ---------------------------------------------------------------------------
// App lifecycle
// ---------------------------------------------------------------------------

function quitApplication(): void {
  isQuitting = true;
  app.quit();
}

app.on("before-quit", () => {
  isQuitting = true;
  updateInstallPending = false;
  jitsiCallWindow?.close();
});

app.on("activate", () => {
  if (!mainWindow) {
    createWindow();
    return;
  }
  showMainWindow();
});

/**
 * Forward OS power transitions to the renderer.
 *
 * The renderer cannot see any of these. Without `resume` it waits out its own idle
 * watchdog after the machine wakes, and without the battery state it keeps its
 * mains-power cadence on a laptop running off the battery.
 */
function forwardPowerEvents(): void {
  const send = (kind: "suspend" | "resume" | "on-battery" | "on-ac") => {
    mainWindow?.webContents.send("power:change", { kind });
  };

  powerMonitor.on("suspend", () => send("suspend"));
  powerMonitor.on("resume", () => send("resume"));
  powerMonitor.on("on-battery", () => send("on-battery"));
  powerMonitor.on("on-ac", () => send("on-ac"));
}

app.whenReady().then(() => {
  configureSecurityPolicy();
  buildNativeMenu();
  registerIpcHandlers();
  forwardPowerEvents();
  registerWorkspaceDownloadCoordinator({
    ipcMain,
    session: session.defaultSession,
    shell,
    downloadsPath: app.getPath("downloads"),
    isDev: IS_DEV,
    devServerUrl: DEV_SERVER_URL,
    getMainWebContents: () => mainWindow?.webContents ?? null,
  });
  if (APP_UPDATES_ENABLED) {
    configureAutoUpdater();
  }
  if (!mainWindow) createWindow();
  createTray();
  ensureDarwinDockIcons();
});

// ---------------------------------------------------------------------------
// Native application menu
// ---------------------------------------------------------------------------

/**
 * Builds the application menu.
 *
 * macOS draws it in the system menu bar, where it is mandatory (About, Hide,
 * Quit live nowhere else). Windows and Linux hide the bar in `createWindow` and
 * keep this menu only for its accelerators.
 */
function buildNativeMenu(): void {
  const isMac = process.platform === "darwin";

  const template: Electron.MenuItemConstructorOptions[] = [
    ...(isMac
      ? [
          {
            label: app.name,
            submenu: [
              { role: "about" as const },
              ...getAppUpdateMenuItems(),
              { type: "separator" as const },
              { role: "services" as const },
              { type: "separator" as const },
              { role: "hide" as const },
              { role: "hideOthers" as const },
              { role: "unhide" as const },
              { type: "separator" as const },
              { role: "quit" as const },
            ],
          },
        ]
      : []),
    {
      label: "File",
      submenu: [isMac ? { role: "close" as const } : { role: "quit" as const }],
    },
    {
      label: "Edit",
      submenu: [
        { role: "undo" as const },
        { role: "redo" as const },
        { type: "separator" as const },
        { role: "cut" as const },
        { role: "copy" as const },
        { role: "paste" as const },
        { role: "selectAll" as const },
      ],
    },
    {
      label: "View",
      submenu: [
        { role: "reload" as const },
        { role: "forceReload" as const },
        { role: "toggleDevTools" as const },
        { type: "separator" as const },
        { role: "resetZoom" as const },
        { role: "zoomIn" as const },
        { role: "zoomOut" as const },
        { type: "separator" as const },
        { role: "togglefullscreen" as const },
      ],
    },
    {
      label: "Window",
      submenu: [
        { role: "minimize" as const },
        { role: "zoom" as const },
        ...(isMac
          ? [{ type: "separator" as const }, { role: "front" as const }]
          : [{ role: "close" as const }]),
      ],
    },
  ];

  const menu = Menu.buildFromTemplate(template);
  Menu.setApplicationMenu(menu);
}

// ---------------------------------------------------------------------------
// Security
// ---------------------------------------------------------------------------

/**
 * Shell CSP must apply only to our SPA (Vite dev server or packaged `file:` assets).
 * If we set it on every response, cross-origin documents (e.g. Jitsi Meet in an iframe)
 * inherit `script-src 'self'` where `'self'` is the app origin — inline scripts on the
 * Meet page break. Third-party pages keep their own CSP from the network response.
 */
function shouldApplyShellContentSecurityPolicy(requestUrl: string): boolean {
  if (IS_DEV) {
    try {
      const u = new URL(requestUrl);
      const port = u.port || (u.protocol === "https:" ? "443" : "80");
      const local = u.hostname === "localhost" || u.hostname === "127.0.0.1";
      const http = u.protocol === "http:" || u.protocol === "https:";
      return http && local && port === "5173";
    } catch {
      return false;
    }
  }
  try {
    return new URL(requestUrl).protocol === "file:";
  } catch {
    return false;
  }
}

function configureSecurityPolicy(): void {
  const allowedPermissions = new Set([
    "media",
    "notifications",
    "fullscreen",
    "clipboard-read",
    "clipboard-sanitized-write",
  ]);

  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    if (!shouldApplyShellContentSecurityPolicy(details.url)) {
      callback({ responseHeaders: details.responseHeaders });
      return;
    }

    const csp = getShellContentSecurityPolicy(IS_DEV, { allowWasm: true });

    callback({
      responseHeaders: {
        ...details.responseHeaders,
        "Content-Security-Policy": [csp.join("; ")],
      },
    });
  });

  session.defaultSession.setPermissionRequestHandler(
    (webContents, permission, callback, details) => {
      if (permission === "display-capture") {
        callback(isAllowedJitsiDisplayCaptureRequest(webContents, details));
        return;
      }

      callback(allowedPermissions.has(permission));
    },
  );

  session.defaultSession.setPermissionCheckHandler((_webContents, permission) =>
    allowedPermissions.has(permission),
  );
}

/**
 * Display capture is requested by the Jitsi child frame, never by our shell.
 * Keep this scoped to the current window and an active secure child frame so
 * arbitrary web content cannot inherit desktop capture access.
 */
function isAllowedJitsiDisplayCaptureRequest(
  webContents: Electron.WebContents | null,
  details: {
    isMainFrame: boolean;
    requestingUrl: string;
  },
): boolean {
  if (mainWindow == null || webContents !== mainWindow.webContents || details.isMainFrame) {
    return false;
  }

  try {
    const requestingUrl = new URL(details.requestingUrl);
    if (requestingUrl.protocol !== "https:") return false;

    return webContents.mainFrame.framesInSubtree.some(
      (frame) =>
        frame !== webContents.mainFrame &&
        !frame.detached &&
        getUrlOrigin(frame.url) === requestingUrl.origin,
    );
  } catch {
    return false;
  }
}

function getUrlOrigin(value: string): string | null {
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// IPC Handlers
// ---------------------------------------------------------------------------

function registerIpcHandlers(): void {
  jitsiCallWindow = registerJitsiCallWindow({
    getMainWebContents: () => (isQuitting ? null : (mainWindow?.webContents ?? null)),
    pageUrl: IS_DEV
      ? new URL("/jitsi-call.html", DEV_SERVER_URL).href
      : pathToFileURL(path.join(getWebRoot(), "jitsi-call.html")).href,
    mainPageUrl: IS_DEV
      ? new URL(DEV_SERVER_URL).href
      : pathToFileURL(path.join(getWebRoot(), "index.html")).href,
    preloadPath: path.join(__dirname, "jitsi-call-window-preload.js"),
    appName: APP_DISPLAY_NAME,
    isDev: IS_DEV,
    icon: process.platform === "linux" ? getIconPath("icon.png") : undefined,
    isSafeExternalUrl,
    onWindowDestroyed: endCallOsState,
  });

  ipcMain.on("deeplink:ready", (event, ready: unknown) => {
    if (event.sender !== mainWindow?.webContents) return;
    deepLinkDelivery.setReady(ready === true);
    flushPendingDeepLink();
  });
  // App info
  ipcMain.handle("app:getVersion", () => app.getVersion());
  ipcMain.handle("app:getPlatform", () => process.platform);

  // Clipboard
  ipcMain.handle("clipboard:writeText", (_event, text: unknown) => {
    if (typeof text !== "string") return false;
    try {
      clipboard.writeText(text, "clipboard");
      return true;
    } catch {
      return false;
    }
  });
  ipcMain.handle("clipboard:writeImage", (_event, bytes: unknown) => {
    if (!(bytes instanceof Uint8Array) || bytes.byteLength > MAX_CLIPBOARD_IMAGE_BYTES) {
      return false;
    }
    try {
      const image = nativeImage.createFromBuffer(Buffer.from(bytes));
      if (image.isEmpty()) {
        return false;
      }
      clipboard.writeImage(image, "clipboard");
      return true;
    } catch {
      return false;
    }
  });
  ipcMain.handle("clipboard:readText", () => {
    try {
      const text = clipboard.readText("clipboard");
      return typeof text === "string" ? text : null;
    } catch {
      return null;
    }
  });
  ipcMain.on("textEditing:execute", (event, command: unknown) => {
    switch (command) {
      case "cut":
        event.sender.cut();
        break;
      case "copy":
        event.sender.copy();
        break;
      case "paste":
        event.sender.paste();
        break;
      case "selectAll":
        event.sender.selectAll();
        break;
    }
  });

  // Theme
  ipcMain.handle("theme:shouldUseDarkColors", () => nativeTheme.shouldUseDarkColors);
  ipcMain.on("theme:set", (_event, mode: unknown) => {
    if (mode === "light" || mode === "dark" || mode === "system") {
      nativeTheme.themeSource = mode;
    }
  });

  // Power
  ipcMain.handle("power:getState", () => ({ onBattery: powerMonitor.isOnBatteryPower() }));

  // Window controls
  ipcMain.handle("window:isMaximized", () => mainWindow?.isMaximized() ?? false);
  ipcMain.handle("window:isFocused", () => mainWindow?.isFocused() ?? false);
  ipcMain.on("window:minimize", () => mainWindow?.minimize());
  ipcMain.on("window:maximize", () => {
    if (mainWindow?.isMaximized()) {
      mainWindow.unmaximize();
    } else {
      mainWindow?.maximize();
    }
  });
  ipcMain.on("window:close", () => mainWindow?.close());

  // Notifications
  const MAX_NOTIFICATION_LENGTH = 200;
  const activeNotificationsByTag = new Map<string, { close: () => void }>();

  ipcMain.handle("notifications:diagnostics", () => ({
    platform: process.platform,
    isPackaged: app.isPackaged,
    appName: app.getName(),
    appVersion: app.getVersion(),
    appPath: app.getAppPath(),
    exePath: app.getPath("exe"),
    userDataPath: app.getPath("userData"),
    notificationSupported: Notification.isSupported(),
  }));

  ipcMain.handle(
    "notifications:show",
    async (_event, title: unknown, body: unknown, options: unknown) => {
      const t = typeof title === "string" ? title.slice(0, MAX_NOTIFICATION_LENGTH) : "";
      const b = typeof body === "string" ? body.slice(0, MAX_NOTIFICATION_LENGTH) : "";
      if (!t.trim()) return false;
      const opts =
        options != null && typeof options === "object" && !Array.isArray(options)
          ? (options as { tag?: unknown; silent?: unknown })
          : {};
      const tag = typeof opts.tag === "string" && opts.tag.length > 0 ? opts.tag : undefined;
      const silent = opts.silent === true;
      const clickRoute = resolveNotificationClickRoute(options);
      try {
        const supported = Notification.isSupported();
        appendLogsLine(
          `[notifications] show requested supported=${String(supported)} packaged=${String(
            app.isPackaged,
          )} tag=${tag ?? "none"} titleLength=${String(t.length)} bodyLength=${String(
            b.length,
          )} silent=${String(silent)}`,
        );
        if (!supported) return false;

        if (tag != null) {
          activeNotificationsByTag.get(tag)?.close();
        }
        const notification = new Notification({ title: t, body: b, silent });
        const showResult = waitForNotificationShowResult(notification, tag);
        if (tag != null) {
          activeNotificationsByTag.set(tag, notification);
          notification.on("close", () => {
            if (activeNotificationsByTag.get(tag) === notification) {
              activeNotificationsByTag.delete(tag);
            }
          });
        }
        notification.on("click", () => {
          if (tag != null) {
            mainWindow?.webContents.send("notifications:click", tag);
          }
          if (clickRoute != null) {
            dispatchInternalNavigation(clickRoute);
            return;
          }
          showMainWindow();
        });
        notification.show();
        return await showResult;
      } catch (err) {
        appendLogsLine(
          `[notifications] show error tag=${tag ?? "none"} error=${
            err instanceof Error ? err.message : String(err)
          }`,
        );
        console.error("[electron] Notification failed:", err);
        return false;
      }
    },
  );

  ipcMain.handle("notifications:closeByTag", async (_event, tag: unknown) => {
    if (typeof tag !== "string" || tag.length === 0) return;
    const notification = activeNotificationsByTag.get(tag);
    if (notification == null) return;
    activeNotificationsByTag.delete(tag);
    notification.close();
  });

  // OS integration
  ipcMain.on("os:setBadgeCount", (_event, count: number) => {
    const n = Math.max(0, Math.floor(Number(count) || 0));
    setBadgeCount(n);
  });

  ipcMain.on("os:setProgressBar", (_event, progress: number) => {
    const p = Number(progress);
    setProgressBar(Number.isFinite(p) ? p : -1);
  });

  ipcMain.on("os:requestAttention", () => {
    requestAttention();
  });

  ipcMain.on("os:setLoginItemSettings", (_event, openAtLogin: unknown) => {
    if (typeof openAtLogin === "boolean") {
      app.setLoginItemSettings({ openAtLogin });
    }
  });

  ipcMain.handle("os:getLoginItemSettings", () => {
    return app.getLoginItemSettings();
  });

  // Logs
  ipcMain.handle("logs:getFilePath", () => {
    try {
      ensureLogsDirectory();
      return getLogsFilePath();
    } catch {
      return null;
    }
  });

  ipcMain.handle("logs:append", (_event, line: unknown) => {
    if (typeof line !== "string") return false;
    return appendLogsLine(line);
  });

  ipcMain.handle("diagnostics:getMemorySnapshot", () => {
    const metrics = app.getAppMetrics();
    const processes = metrics.map((metric) => ({
      pid: metric.pid,
      type: metric.type,
      memory: {
        workingSetSize: metric.memory.workingSetSize,
        peakWorkingSetSize: metric.memory.peakWorkingSetSize,
      },
      cpu: metric.cpu != null ? { percentCPUUsage: metric.cpu.percentCPUUsage } : undefined,
    }));
    const totalWorkingSetKb = processes.reduce(
      (sum, processMetric) => sum + processMetric.memory.workingSetSize,
      0,
    );

    return {
      collectedAt: new Date().toISOString(),
      main: process.memoryUsage(),
      system: process.getSystemMemoryInfo(),
      processes,
      totalWorkingSetKb,
    };
  });

  registerCallOsStateHandlers();

  // Updater (skipped when built with ELECTRON_DISABLE_AUTO_UPDATE=1)
  ipcMain.on("updater:check", () => {
    if (!APP_UPDATES_ENABLED || isQuitting) return;
    if (appUpdateStatus) sendAppUpdateStatus(appUpdateStatus);
    void appUpdateDialogFlow.checkForUpdate("renderer");
  });
  ipcMain.on("updater:install", () => {
    if (!APP_UPDATES_ENABLED || isQuitting) return;
    appUpdateDialogFlow.installFromRenderer();
  });
}

// ---------------------------------------------------------------------------
// Call state — OS awareness
// ---------------------------------------------------------------------------

function registerCallOsStateHandlers(): void {
  ipcMain.on("call:start", (event, data?: { room?: string; participants?: number }) => {
    if (isQuitting || !jitsiCallWindow) return;
    if (!jitsiCallWindow.isMainSender(event) && !jitsiCallWindow.isCallSender(event)) return;

    const room =
      typeof data?.room === "string"
        ? data.room.replace(/[\x00-\x1f\x7f]/g, "").slice(0, 128) || "Call"
        : "Call";
    activeCallRoom = room;
    activeCallSource = event.sender;

    if (callPowerSaveBlockerId == null) {
      const { powerSaveBlocker } = require("electron") as typeof import("electron");
      callPowerSaveBlockerId = powerSaveBlocker.start("prevent-display-sleep");
    }

    tray?.setToolTip(`${app.getName()} — In call: ${activeCallRoom}`);

    if (process.platform === "darwin") {
      if (dockIconNormal != null) {
        app.dock?.setIcon(dockIconNormal);
      }
      app.dock?.setBadge("📞");
    }
  });

  ipcMain.on("call:end", (event) => {
    if (event.senderFrame === event.sender.mainFrame) endCallOsState(event.sender);
  });

  ipcMain.on("call:update", (event, data?: { participants?: number }) => {
    if (
      event.sender !== activeCallSource ||
      event.senderFrame !== event.sender.mainFrame ||
      activeCallRoom == null
    ) {
      return;
    }
    const participants =
      typeof data?.participants === "number" && Number.isFinite(data.participants)
        ? Math.max(0, Math.floor(data.participants))
        : 0;
    tray?.setToolTip(
      `${app.getName()} — In call: ${activeCallRoom} (${participants} participants)`,
    );
  });
}

function endCallOsState(source: Electron.WebContents): void {
  if (source !== activeCallSource) return;
  activeCallSource = null;
  activeCallRoom = null;

  if (callPowerSaveBlockerId != null) {
    const { powerSaveBlocker } = require("electron") as typeof import("electron");
    powerSaveBlocker.stop(callPowerSaveBlockerId);
    callPowerSaveBlockerId = null;
  }

  tray?.setToolTip(app.getName());

  if (process.platform === "darwin") {
    updateDarwinDockUnread(currentBadgeCount > 0);
  }
}

// ---------------------------------------------------------------------------
// Auto-updater
// ---------------------------------------------------------------------------

let appUpdateStatus: { status: string; [key: string]: unknown } | null = null;

const appUpdateDialogFlow = createAppUpdateDialogFlow({
  check: checkForAppUpdate,
  install: installAppUpdate,
  show: showAppUpdateDialog,
});

/** Exposes the command only in builds that have an updater. */
function getAppUpdateMenuItems(): Electron.MenuItemConstructorOptions[] {
  if (!APP_UPDATES_ENABLED) return [];
  return [
    {
      id: "check-for-updates",
      label: getAppUpdateLabels(app.getLocale()).check,
      click: () => {
        if (isQuitting) return;
        void appUpdateDialogFlow.checkForUpdate("menu");
        focusMainWindow();
      },
    },
  ];
}

/** A scheduled recheck only downloads again if the staged version has changed. */
async function checkForAppUpdate(readyVersion: string | undefined) {
  if (!readyVersion) return autoUpdater.checkForUpdates();

  autoUpdater.autoDownload = false;
  try {
    const result = await autoUpdater.checkForUpdates();
    if (!result?.isUpdateAvailable || result.updateInfo.version === readyVersion) return result;
    const downloadPromise = autoUpdater.downloadUpdate(result.cancellationToken);
    return { ...result, downloadPromise };
  } finally {
    autoUpdater.autoDownload = true;
  }
}

/** Attaches to an active main window, so a background check never steals focus. */
function showAppUpdateDialog(notice: AppUpdateNotice, signal: AbortSignal) {
  const window = mainWindow;
  if (isQuitting || !window?.isVisible() || window.isMinimized() || !window.isFocused()) return;

  const labels = getAppUpdateLabels(app.getLocale());
  if (notice.kind === "offer") {
    return dialog
      .showMessageBox(window, {
        type: "info",
        title: labels.title,
        message: labels.available(notice.version),
        detail: notice.ready ? undefined : labels.downloading,
        buttons: [notice.ready ? labels.install : labels.update, labels.later],
        defaultId: 0,
        cancelId: 1,
        noLink: true,
        signal,
      })
      .then(({ response }) => response === 0);
  }

  return dialog
    .showMessageBox(window, {
      type: notice.kind === "error" ? "warning" : "info",
      title: labels.title,
      message: notice.kind === "error" ? labels.error : labels.upToDate,
      buttons: [labels.ok],
      defaultId: 0,
      cancelId: 0,
      signal,
    })
    .then(() => false);
}

/** Bypasses the hide-to-tray guard for both installation entry points. */
function installAppUpdate(): void {
  if (isQuitting) return;
  updateInstallPending = true;
  isQuitting = true;
  try {
    autoUpdater.quitAndInstall(false, true);
  } catch (error) {
    handleAppUpdateError(error);
  }
}

/** Reports updater state to the existing About panel and update indicator. */
function sendAppUpdateStatus(data: NonNullable<typeof appUpdateStatus>): void {
  appUpdateStatus = data;
  mainWindow?.webContents.send("updater:status", data);
}

/** Marks the update installable on both the native dialog and the About panel. */
function reportAppUpdateReady(version: string): void {
  sendAppUpdateStatus({ status: "ready", version });
  appUpdateDialogFlow.ready(version);
}

/** Restores regular close behavior after an installer error if the app is still running. */
function handleAppUpdateError(error: unknown): void {
  if (updateInstallPending) {
    updateInstallPending = false;
    isQuitting = false;
  }
  setProgressBar(-1);
  if (!appUpdateDialogFlow.failed()) {
    sendAppUpdateStatus({
      status: "error",
      message: error instanceof Error ? error.message : String(error),
    });
  }
}

/** Connects the update feed and installer events to the desktop UI. */
function configureAutoUpdater(): void {
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  const isLinuxPackageUpdate =
    autoUpdater instanceof DebUpdater || autoUpdater instanceof RpmUpdater;
  autoUpdater.autoRunAppAfterInstall = !isLinuxPackageUpdate;

  if (isLinuxPackageUpdate) {
    nativeAutoUpdater.once("before-quit-for-update", () => {
      app.once("quit", () =>
        relaunchAfterLinuxPackageUpdate(process.execPath, process.argv.slice(1)),
      );
    });
  }

  let macStagingVersion: string | null = null;
  if (process.platform === "darwin") {
    // electron-updater serves the downloaded zip to Squirrel.Mac before it can be installed.
    nativeAutoUpdater.on("update-downloaded", () => {
      if (!macStagingVersion) return;
      const version = macStagingVersion;
      macStagingVersion = null;
      reportAppUpdateReady(version);
    });
  }

  autoUpdater.on("checking-for-update", () => {
    if (appUpdateStatus?.status !== "ready") sendAppUpdateStatus({ status: "checking" });
  });

  autoUpdater.on("update-available", (info) => {
    if (appUpdateStatus?.status !== "ready" || appUpdateStatus.version !== info.version) {
      sendAppUpdateStatus({ status: "available", version: info.version });
    }
    appUpdateDialogFlow.available(info.version);
  });

  autoUpdater.on("update-not-available", () => {
    sendAppUpdateStatus({ status: "up-to-date" });
  });

  autoUpdater.on("download-progress", (progress) => {
    setProgressBar(progress.percent / 100);
    sendAppUpdateStatus({
      status: "downloading",
      percent: Math.round(progress.percent),
      transferred: progress.transferred,
      total: progress.total,
    });
  });

  autoUpdater.on("update-downloaded", (info) => {
    setProgressBar(-1);
    if (process.platform === "darwin") {
      macStagingVersion = info.version;
    } else {
      reportAppUpdateReady(info.version);
    }
  });

  autoUpdater.on("error", (err) => {
    macStagingVersion = null;
    handleAppUpdateError(err);
  });

  const CHECK_INTERVAL_MS = 60 * 60 * 1000;
  void appUpdateDialogFlow.checkForUpdate();
  setInterval(() => {
    if (!isQuitting) void appUpdateDialogFlow.checkForUpdate();
  }, CHECK_INTERVAL_MS);
}
