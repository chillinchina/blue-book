import { useCallback, useEffect, useRef, useState } from "react";
import { api, errorMessage } from "./api";
import { useApi } from "./hooks";

export interface ModuleStateResult<T> {
  state: T;
  update: (updater: T | ((current: T) => T)) => T;
  ready: boolean;
  loading: boolean;
  error: string;
  saving: boolean;
  saveError: string;
  reload: () => void;
}

/**
 * Load and save one `/api/state/:module` payload.
 * Pass the module name only (for example "habits"), not the full API path.
 * `normalize` must be a stable (module-level) function. Updates save in order.
 * When the network is down, the API helper queues the PUT for later sync.
 */
export function useModuleState<T extends object>(
  module: string,
  normalize: (raw: unknown) => T,
  initial: () => T,
): ModuleStateResult<T> {
  const { data, loading, error, reload } = useApi<{ data: unknown; updatedAt: string | null }>(`/api/state/${module}`);
  const [state, setState] = useState<T>(() => initial());
  const [ready, setReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const readyRef = useRef(false);
  const stateRef = useRef(state);
  const normalizeRef = useRef(normalize);
  normalizeRef.current = normalize;
  const initialRef = useRef(initial);
  initialRef.current = initial;
  const hydratedRef = useRef(false);
  const chainRef = useRef<Promise<void>>(Promise.resolve());
  const pendingRef = useRef(0);

  stateRef.current = state;

  useEffect(() => {
    if (loading || hydratedRef.current || error) return;
    hydratedRef.current = true;
    const next = data?.data ? normalizeRef.current(data.data) : initialRef.current();
    stateRef.current = next;
    readyRef.current = true;
    setState(next);
    setReady(true);
  }, [loading, error, data]);

  const enqueueSave = useCallback(
    (snapshot: T) => {
      pendingRef.current += 1;
      setSaving(true);
      chainRef.current = chainRef.current
        .catch(() => {})
        .then(async () => {
          try {
            await api(`/api/state/${module}`, { method: "PUT", body: { data: snapshot }, queue: true });
            setSaveError("");
          } catch (err) {
            setSaveError(errorMessage(err) || "Could not save.");
          }
        })
        .finally(() => {
          pendingRef.current = Math.max(0, pendingRef.current - 1);
          if (pendingRef.current === 0) setSaving(false);
        });
    },
    [module],
  );

  const update = useCallback(
    (updater: T | ((current: T) => T)): T => {
      const current = stateRef.current;
      const next = typeof updater === "function" ? (updater as (value: T) => T)(current) : updater;
      stateRef.current = next;
      setState(next);
      if (readyRef.current) enqueueSave(next);
      return next;
    },
    [enqueueSave],
  );

  return { state, update, ready, loading, error, saving, saveError, reload };
}
