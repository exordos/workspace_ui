/** Data for a native update dialog attached to the main window. */
export type AppUpdateNotice =
  | { kind: "offer"; version: string; ready: boolean }
  | { kind: "up-to-date" | "error" };

const EN = {
  check: "Check for updates",
  title: "App update",
  available: (version: string) => `Version ${version} is available`,
  downloading: "Choose Update to restart the app when the update is ready.",
  update: "Update",
  install: "Install and restart",
  later: "Later",
  upToDate: "You're up to date",
  error: "Could not complete the update. Please try again.",
  ok: "OK",
};

const RU = {
  check: "Проверить обновления",
  title: "Обновление приложения",
  available: (version: string) => `Доступна версия ${version}`,
  downloading: "Если нажать «Обновить», приложение перезапустится, когда обновление будет готово.",
  update: "Обновить",
  install: "Установить и перезапустить",
  later: "Позже",
  upToDate: "Установлена последняя версия",
  error: "Не удалось выполнить обновление. Попробуйте ещё раз.",
  ok: "ОК",
};

/** Uses the OS locale for menus and dialogs managed by Electron. */
export function getAppUpdateLabels(locale: string) {
  return locale.trim().toLowerCase().startsWith("ru") ? RU : EN;
}

/** Metadata lookup finishes before the updater's download and staging. */
interface UpdateCheck {
  isUpdateAvailable: boolean;
  updateInfo: { version: string };
  downloadPromise?: Promise<unknown> | null;
}

interface AppUpdateDialogOptions {
  check: (readyVersion: string | undefined) => Promise<UpdateCheck | null>;
  install: () => void;
  // Returns undefined when no active parent window can host the dialog yet.
  show: (notice: AppUpdateNotice, signal: AbortSignal) => Promise<boolean> | undefined;
}

type UpdateCheckSource = "background" | "menu" | "renderer";

/** A detected version stays pending while its installer downloads and stages. */
interface PendingUpdate {
  version: string;
  ready: boolean;
  offerAutomatically: boolean; // The About panel already reports the result of its own check.
  installRequest: "native" | "renderer" | null;
}

/** Coordinates manual and scheduled checks with one native dialog per active window. */
export function createAppUpdateDialogFlow({ check, install, show }: AppUpdateDialogOptions) {
  const handledVersions = new Set<string>();
  let update: PendingUpdate | null = null;
  let checkingFrom: UpdateCheckSource | null = null;
  let installing = false;
  let menuRequested = false;
  let feedback: "up-to-date" | "error" | null = null;
  let activeDialog: {
    update: PendingUpdate | null;
    fromMenu: boolean;
    abort: AbortController;
  } | null = null;

  // Apply consent only to the version that was offered, once staging completes.
  function installIfReady(candidate: PendingUpdate | null): void {
    if (
      checkingFrom ||
      installing ||
      candidate !== update ||
      !candidate?.ready ||
      !candidate.installRequest
    ) {
      return;
    }
    installing = true;
    install();
  }

  // The caller retries on window focus if there is no active parent yet.
  function showPendingDialog(): void {
    if (activeDialog || installing) return;

    const candidate = feedback ? null : update;
    let notice: AppUpdateNotice;
    if (feedback) {
      notice = { kind: feedback };
    } else if (
      candidate &&
      !candidate.installRequest &&
      (menuRequested || (candidate.offerAutomatically && !handledVersions.has(candidate.version)))
    ) {
      notice = { kind: "offer", version: candidate.version, ready: candidate.ready };
    } else {
      return;
    }

    const abort = new AbortController();
    activeDialog = { update: candidate, fromMenu: menuRequested, abort };
    const response = show(notice, abort.signal);
    if (!response) {
      activeDialog = null;
      return;
    }

    menuRequested = false;
    feedback = null;
    void response.then(
      (accepted) => {
        activeDialog = null;
        if (candidate && candidate === update) {
          handledVersions.add(candidate.version);
          if (accepted) {
            candidate.installRequest = "native";
            installIfReady(candidate);
          }
        }
        showPendingDialog();
      },
      () => {
        activeDialog = null;
        // Avoid repeating a failing native dialog. A menu check can retry it.
        if (candidate && !abort.signal.aborted) handledVersions.add(candidate.version);
        showPendingDialog();
      },
    );
  }

  // Background check failures remain silent. A menu check always gets feedback.
  function finishMenuCheck(result: "up-to-date" | "error"): void {
    if (!menuRequested) return;
    menuRequested = false;
    feedback = result;
    showPendingDialog();
  }

  // Invalidate consent and close any dialog attached to the old candidate.
  function discardUpdate(): void {
    const previous = update;
    update = null;
    if (previous && activeDialog?.update === previous) {
      if (activeDialog.fromMenu) menuRequested = true;
      activeDialog.abort.abort();
    }
  }

  // Returns whether an error left the previously staged installer usable.
  function failed(): boolean {
    if (!update) return false;
    if (checkingFrom && update.ready && !installing) return true;

    if (update.installRequest === "native") menuRequested = true;
    discardUpdate();
    installing = false;
    finishMenuCheck("error");
    return false;
  }

  // The download has a separate promise from the release metadata lookup.
  function watchDownload(result: UpdateCheck): void {
    const candidate = update?.version === result.updateInfo.version ? update : null;
    void result.downloadPromise?.catch(() => {
      if (candidate && candidate === update) failed();
    });
  }

  // Manual checks reuse the pending update. Periodic checks can refresh a staged version.
  async function checkForUpdate(source: UpdateCheckSource = "background"): Promise<void> {
    if (installing) return;
    if (source === "menu") {
      if (activeDialog || update?.installRequest) return;
      menuRequested = true;
      feedback = null;
    }
    if (update && (source !== "background" || !update.ready || update.installRequest)) {
      showPendingDialog();
      return;
    }
    if (checkingFrom) return;

    checkingFrom = source;
    try {
      const result = await check(update?.version);
      if (result?.isUpdateAvailable) {
        watchDownload(result);
      } else if (result) {
        discardUpdate();
        finishMenuCheck("up-to-date");
      } else {
        finishMenuCheck("error");
      }
    } catch {
      finishMenuCheck("error");
    } finally {
      checkingFrom = null;
      installIfReady(update);
    }
  }

  // Prompt when availability is detected. A newer version invalidates the earlier choice.
  function available(version: string): void {
    if (installing || update?.version === version) return;
    discardUpdate();
    if (feedback === "up-to-date") feedback = null;
    update = {
      version,
      ready: false,
      offerAutomatically: checkingFrom !== "renderer",
      installRequest: null,
    };
    showPendingDialog();
  }

  // Match the ready event to the current version so a stale download can't restart the app.
  function ready(version: string): void {
    if (update?.version !== version) return;
    update.ready = true;
    installIfReady(update);
    showPendingDialog();
  }

  // The existing About panel uses the same installation path as the native dialog.
  function installFromRenderer(): void {
    if (!update?.ready || update.installRequest) return;
    update.installRequest = "renderer";
    installIfReady(update);
  }

  return { available, checkForUpdate, failed, installFromRenderer, ready, showPendingDialog };
}
