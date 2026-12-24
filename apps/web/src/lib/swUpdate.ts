/** How often an open tab checks for a new service worker. */
export const UPDATE_CHECK_INTERVAL_MS = 60 * 1000;

const CLAIMED_KEY = "bb_sw_claimed";

export interface ServiceWorkerUpdateRegistration {
  update(): Promise<unknown>;
}

export interface ControllerContainer {
  controller: ServiceWorker | null;
  addEventListener(type: "controllerchange", listener: () => void): void;
}

export interface ReloadEnvironment {
  storage?: Pick<Storage, "getItem" | "setItem">;
  reload(): void;
}

/**
 * Reload the page when a newly deployed worker takes control, so the user gets
 * the new build without clearing the cache. The first worker that claims a page
 * on a first visit does not reload it.
 */
export function reloadOnNewServiceWorker(container: ControllerContainer, env: ReloadEnvironment): void {
  const { storage, reload } = env;
  const claimedBefore = () => {
    try {
      return storage?.getItem(CLAIMED_KEY) === "1";
    } catch {
      return false;
    }
  };
  let controlled = Boolean(container.controller);
  container.addEventListener("controllerchange", () => {
    if (!controlled && !claimedBefore()) {
      controlled = true;
      try {
        storage?.setItem(CLAIMED_KEY, "1");
      } catch {
        // Private mode can block storage; the next controller change still reloads.
      }
      return;
    }
    controlled = true;
    reload();
  });
}

/** The parts of the browser that the update checker uses. */
export interface UpdateCheckHost {
  navigator: { onLine?: boolean };
  document: {
    visibilityState: DocumentVisibilityState;
    addEventListener(type: "visibilitychange", listener: () => void): void;
    removeEventListener(type: "visibilitychange", listener: () => void): void;
  };
  setInterval(handler: () => void, timeout?: number): number;
  clearInterval(id: number): void;
  addEventListener(type: "online" | "focus", listener: () => void): void;
  removeEventListener(type: "online" | "focus", listener: () => void): void;
}

/**
 * Ask the browser to re-check sw.js now, every minute, and when the tab is
 * focused, visible, or back online. Browsers normally throttle service worker
 * update checks to once a day, so a new deploy can wait hours without this.
 * Returns a function that stops the checks.
 */
export function watchForServiceWorkerUpdates(
  registration: ServiceWorkerUpdateRegistration,
  host: UpdateCheckHost = window as unknown as UpdateCheckHost,
): () => void {
  const check = () => {
    if (host.navigator.onLine === false) return;
    void registration.update().catch(() => {
      // Offline or a short network error: the next check tries again.
    });
  };
  const onVisibilityChange = () => {
    if (host.document.visibilityState === "visible") check();
  };
  const timer = host.setInterval(check, UPDATE_CHECK_INTERVAL_MS);
  host.addEventListener("online", check);
  host.addEventListener("focus", check);
  host.document.addEventListener("visibilitychange", onVisibilityChange);
  check();
  return () => {
    host.clearInterval(timer);
    host.removeEventListener("online", check);
    host.removeEventListener("focus", check);
    host.document.removeEventListener("visibilitychange", onVisibilityChange);
  };
}
