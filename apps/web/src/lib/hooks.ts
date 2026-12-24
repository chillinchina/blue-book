import { useCallback, useEffect, useRef, useState } from "react";
import { api, errorMessage } from "./api";

export interface UseApiResult<T> {
  data: T | null;
  loading: boolean;
  error: string;
  reload: () => void;
  setData: React.Dispatch<React.SetStateAction<T | null>>;
}

/**
 * Small data hook used by pages. Gives every screen a loading, error, and data
 * state, and reloads after queued offline edits sync.
 */
export function useApi<T>(path: string | null, deps: unknown[] = [], options: { cache?: boolean; reloadOnSync?: boolean } = {}): UseApiResult<T> {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState<boolean>(Boolean(path));
  const [error, setError] = useState("");
  const [tick, setTick] = useState(0);
  const mounted = useRef(true);
  const previousPath = useRef<string | null>(path);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (previousPath.current !== path) {
      previousPath.current = path;
      setData(null);
    }
    if (!path) {
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    setError("");
    api<T>(path, { cache: options.cache })
      .then((result) => {
        if (!active) return;
        setData(result);
        setLoading(false);
      })
      .catch((err) => {
        if (!active) return;
        setError(errorMessage(err));
        setLoading(false);
      });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, tick, ...deps]);

  const reload = useCallback(() => setTick((value) => value + 1), []);

  useEffect(() => {
    if (options.reloadOnSync === false) return;
    const onSynced = () => setTick((value) => value + 1);
    window.addEventListener("bb:synced", onSynced);
    return () => window.removeEventListener("bb:synced", onSynced);
  }, [options.reloadOnSync]);

  return { data, loading, error, reload, setData };
}

export function useOnline(): boolean {
  const [online, setOnline] = useState<boolean>(typeof navigator === "undefined" ? true : navigator.onLine);
  useEffect(() => {
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    return () => {
      window.removeEventListener("online", up);
      window.removeEventListener("offline", down);
    };
  }, []);
  return online;
}

export function useDocumentTitle(title: string): void {
  useEffect(() => {
    const previous = document.title;
    document.title = `${title} · Blue Book`;
    return () => {
      document.title = previous;
    };
  }, [title]);
}

/** Run an async action with a busy flag, an error string, and optional success handler. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const run = useCallback(async <T,>(action: () => Promise<T>, onSuccess?: (result: T) => void): Promise<T | undefined> => {
    setBusy(true);
    setError("");
    try {
      const result = await action();
      onSuccess?.(result);
      return result;
    } catch (err) {
      setError(errorMessage(err));
      return undefined;
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, error, setError, run };
}

/** Re-render every second; used by countdowns and the focus timer. */
export function useNow(intervalMs = 1000): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);
  return now;
}

export function useDebouncedValue<T>(value: T, delayMs = 350): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const id = window.setTimeout(() => setDebounced(value), delayMs);
    return () => window.clearTimeout(id);
  }, [value, delayMs]);
  return debounced;
}

export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState<boolean>(() => (typeof window === "undefined" ? false : window.matchMedia(query).matches));
  useEffect(() => {
    const media = window.matchMedia(query);
    const handler = () => setMatches(media.matches);
    handler();
    media.addEventListener("change", handler);
    return () => media.removeEventListener("change", handler);
  }, [query]);
  return matches;
}
