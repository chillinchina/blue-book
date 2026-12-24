import { reloadOnNewServiceWorker, watchForServiceWorkerUpdates } from "./swUpdate";

const SW_URL = "/sw.js";
const SW_SCOPE = "/";

/**
 * Register the offline service worker. A reload happens when a new deploy takes
 * over, and open tabs check for a new deploy every minute and when they come
 * back into view, so users never need to clear the cache by hand.
 */
export function registerPwaUpdates(): void {
  if (!import.meta.env.PROD || typeof window === "undefined" || !("serviceWorker" in navigator)) return;
  const container = navigator.serviceWorker;
  let storage: Storage | undefined;
  try {
    storage = window.sessionStorage;
  } catch {
    // Private mode can block storage; updates still reload.
  }
  reloadOnNewServiceWorker(container, { storage, reload: () => window.location.reload() });
  container
    .register(SW_URL, { scope: SW_SCOPE })
    .then((registration) => watchForServiceWorkerUpdates(registration))
    .catch((error) => {
      // The app still works when the offline worker cannot start.
      console.warn("Blue Book could not register its offline worker.", error);
      // A short network error can fail register() on a page that already has a worker.
      container
        .getRegistration()
        .then((registration) => {
          if (registration) watchForServiceWorkerUpdates(registration);
        })
        .catch(() => {
          // The next page load registers again.
        });
    });
}
