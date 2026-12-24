import { describe, expect, it, vi } from "vitest";
import { staticCacheControl } from "../../apps/server/src/app";
import {
  UPDATE_CHECK_INTERVAL_MS,
  reloadOnNewServiceWorker,
  watchForServiceWorkerUpdates,
  type ControllerContainer,
  type UpdateCheckHost,
} from "../../apps/web/src/lib/swUpdate";

function makeHost() {
  const windowListeners = new Map<string, () => void>();
  const documentListeners = new Map<string, () => void>();
  let interval: (() => void) | null = null;
  let intervalId = 0;
  let cleared = false;
  const host: UpdateCheckHost = {
    navigator: { onLine: true },
    document: {
      visibilityState: "visible",
      addEventListener: (type, listener) => {
        documentListeners.set(type, listener);
      },
      removeEventListener: (type, listener) => {
        if (documentListeners.get(type) === listener) documentListeners.delete(type);
      },
    },
    setInterval: (handler, timeout) => {
      expect(timeout).toBe(UPDATE_CHECK_INTERVAL_MS);
      interval = handler;
      intervalId = 42;
      return intervalId;
    },
    clearInterval: (id) => {
      if (id === intervalId) {
        interval = null;
        cleared = true;
      }
    },
    addEventListener: (type, listener) => {
      windowListeners.set(type, listener);
    },
    removeEventListener: (type, listener) => {
      if (windowListeners.get(type) === listener) windowListeners.delete(type);
    },
  };
  return {
    host,
    tick: () => interval?.(),
    fireWindow: (type: string) => windowListeners.get(type)?.(),
    fireVisibility: (state: DocumentVisibilityState) => {
      host.document.visibilityState = state;
      documentListeners.get("visibilitychange")?.();
    },
    stopped: () => cleared && interval === null && windowListeners.size === 0 && documentListeners.size === 0,
  };
}

describe("service worker update checks", () => {
  it("checks now, every minute, and when the tab is focused, visible, or online", () => {
    const update = vi.fn(async () => undefined);
    const fake = makeHost();
    const stop = watchForServiceWorkerUpdates({ update }, fake.host);

    expect(update).toHaveBeenCalledTimes(1);
    fake.tick();
    expect(update).toHaveBeenCalledTimes(2);
    fake.fireVisibility("hidden");
    expect(update).toHaveBeenCalledTimes(2);
    fake.fireVisibility("visible");
    expect(update).toHaveBeenCalledTimes(3);
    fake.fireWindow("focus");
    fake.fireWindow("online");
    expect(update).toHaveBeenCalledTimes(5);

    stop();
    expect(fake.stopped()).toBe(true);
    fake.tick();
    fake.fireWindow("online");
    expect(update).toHaveBeenCalledTimes(5);
  });

  it("skips checks while offline and ignores failed checks", async () => {
    const update = vi.fn(async () => {
      throw new Error("offline");
    });
    const fake = makeHost();
    fake.host.navigator.onLine = false;
    const stop = watchForServiceWorkerUpdates({ update }, fake.host);
    expect(update).not.toHaveBeenCalled();

    fake.host.navigator.onLine = true;
    fake.fireWindow("online");
    expect(update).toHaveBeenCalledTimes(1);
    fake.tick();
    expect(update).toHaveBeenCalledTimes(2);
    await Promise.resolve();
    stop();
  });
});

describe("reloadOnNewServiceWorker", () => {
  function makeContainer(controller: ServiceWorker | null) {
    let listener: (() => void) | null = null;
    const container: ControllerContainer = {
      controller,
      addEventListener: (type, handler) => {
        if (type === "controllerchange") listener = handler;
      },
    };
    return { container, fire: () => listener?.() };
  }

  function makeStorage(initial: Record<string, string> = {}) {
    const data = new Map(Object.entries(initial));
    return {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => {
        data.set(key, value);
      },
    };
  }

  it("reloads when a new worker takes over a controlled page", () => {
    const reload = vi.fn();
    const { container, fire } = makeContainer({} as ServiceWorker);
    reloadOnNewServiceWorker(container, { storage: makeStorage(), reload });
    fire();
    fire();
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it("skips the first claim on a new page, then reloads on a later change", () => {
    const reload = vi.fn();
    const storage = makeStorage();
    const { container, fire } = makeContainer(null);
    reloadOnNewServiceWorker(container, { storage, reload });
    fire();
    expect(reload).not.toHaveBeenCalled();
    expect(storage.getItem("bb_sw_claimed")).toBe("1");
    fire();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("reloads on a claim when this tab already had a worker before", () => {
    const reload = vi.fn();
    const storage = makeStorage({ bb_sw_claimed: "1" });
    const { container, fire } = makeContainer(null);
    reloadOnNewServiceWorker(container, { storage, reload });
    fire();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("still works when session storage is blocked", () => {
    const reload = vi.fn();
    const storage = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    };
    const { container, fire } = makeContainer(null);
    reloadOnNewServiceWorker(container, { storage, reload });
    fire();
    expect(reload).not.toHaveBeenCalled();
    fire();
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

describe("staticCacheControl", () => {
  it("caches hashed Vite assets for a year and makes shell files revalidate", () => {
    expect(staticCacheControl("apps/web/dist/assets/index-CUNaA4SC.js")).toBe("public, max-age=31536000, immutable");
    expect(staticCacheControl("/assets/ArcadePage-DbZf31oO.js")).toBe("public, max-age=31536000, immutable");
    expect(staticCacheControl("/assets/ArcadePage-DbZf31oO.js", 304)).toBe("public, max-age=31536000, immutable");
    expect(staticCacheControl("/sw.js")).toBe("no-cache");
    expect(staticCacheControl("/registerSW.js")).toBe("no-cache");
    expect(staticCacheControl("/push-sw.js")).toBe("no-cache");
    expect(staticCacheControl("/manifest.webmanifest")).toBe("no-cache");
    expect(staticCacheControl("apps/web/dist/index.html")).toBe("no-cache");
    expect(staticCacheControl("/assets/not-a-script.txt")).toBe("no-cache");
  });

  it("never caches an error response for an asset path", () => {
    expect(staticCacheControl("/assets/index-CUNaA4SC.js", 404)).toBe("no-cache");
    expect(staticCacheControl("/assets/index-CUNaA4SC.js", 500)).toBe("no-cache");
  });
});
