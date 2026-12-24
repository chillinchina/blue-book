import { api } from "./api";

export interface PushState {
  supported: boolean;
  permission: NotificationPermission | "unsupported";
  subscribed: boolean;
  endpoint: string | null;
  subscriptions: number;
}

function urlBase64ToUint8Array(base64: string): Uint8Array {
  const padding = "=".repeat((4 - (base64.length % 4)) % 4);
  const normalized = (base64 + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(normalized);
  const output = new Uint8Array(raw.length);
  for (let index = 0; index < raw.length; index += 1) output[index] = raw.charCodeAt(index);
  return output;
}

export function pushSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window
  );
}

async function registration(): Promise<ServiceWorkerRegistration | null> {
  if (!pushSupported()) return null;
  try {
    return await navigator.serviceWorker.ready;
  } catch {
    return null;
  }
}

async function currentSubscription(): Promise<PushSubscription | null> {
  const reg = await registration();
  if (!reg) return null;
  try {
    return await reg.pushManager.getSubscription();
  } catch {
    return null;
  }
}

export async function getPushState(): Promise<PushState> {
  if (!pushSupported()) {
    return { supported: false, permission: "unsupported", subscribed: false, endpoint: null, subscriptions: 0 };
  }
  const permission = Notification.permission;
  const subscription = await currentSubscription();
  let subscriptions = 0;
  try {
    const key = await api<{ publicKey: string; subscriptions: number }>("/api/push/key", { cache: false, queue: false });
    subscriptions = key.subscriptions ?? 0;
  } catch {
    // Offline or server error: local subscription state is still useful.
  }
  return {
    supported: true,
    permission,
    subscribed: Boolean(subscription),
    endpoint: subscription?.endpoint ?? null,
    subscriptions,
  };
}

/** Ask for permission, subscribe through PushManager, and save the subscription on the server. */
export async function enablePush(): Promise<PushState> {
  if (!pushSupported()) throw new Error("This browser does not support push reminders. Add Blue Book to your home screen on iPhone or iPad first.");
  if (!window.isSecureContext) throw new Error("Push reminders need HTTPS (or localhost). Open Blue Book over a secure connection.");
  let permission = Notification.permission;
  if (permission === "default") permission = await Notification.requestPermission();
  if (permission !== "granted") throw new Error("Notification permission was not granted. Allow notifications in your browser’s site settings, then try again.");
  const key = await api<{ publicKey: string; subscriptions: number }>("/api/push/key", { cache: false, queue: false });
  if (!key.publicKey) throw new Error("Push reminders are not configured on this server.");
  const reg = await registration();
  if (!reg) throw new Error("The Blue Book service worker is not ready yet. Reload the page once, then try again.");
  let subscription = await reg.pushManager.getSubscription();
  if (!subscription) {
    subscription = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(key.publicKey) as unknown as BufferSource,
    });
  }
  const json = subscription.toJSON();
  if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) throw new Error("The browser did not return a complete push subscription. Try again.");
  const saved = await api<{ subscriptions: number }>("/api/push/subscribe", {
    method: "POST",
    body: { endpoint: json.endpoint, keys: { p256dh: json.keys.p256dh, auth: json.keys.auth } },
    cache: false,
    queue: false,
  });
  return {
    supported: true,
    permission: Notification.permission,
    subscribed: true,
    endpoint: subscription.endpoint,
    subscriptions: saved.subscriptions ?? 1,
  };
}

/** Remove this device's subscription locally and on the server. */
export async function disablePush(): Promise<PushState> {
  const subscription = await currentSubscription();
  try {
    await api("/api/push/unsubscribe", {
      method: "POST",
      body: subscription?.endpoint ? { endpoint: subscription.endpoint } : {},
      cache: false,
      queue: false,
    });
  } catch {
    // Local unsubscribe still matters if the server cannot be reached.
  }
  try {
    await subscription?.unsubscribe();
  } catch {
    // ignore
  }
  const state = await getPushState();
  return { ...state, subscribed: false, endpoint: null };
}
