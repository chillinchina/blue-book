/* Push reminder handlers imported into the generated service worker. */
self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (error) {
    data = { body: event.data ? event.data.text() : "" };
  }
  const title = data.title || "Blue Book reminder";
  const options = {
    body: data.body || "",
    icon: "/icon-192.png",
    badge: "/icon-192.png",
    tag: data.kind ? `bb-${data.kind}` : undefined,
    renotify: Boolean(data.kind && data.kind !== "cards"),
    data: { url: data.url || "/", kind: data.kind || "reminder" },
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  let target = "/";
  try {
    const raw = (event.notification.data && event.notification.data.url) || "/";
    const url = new URL(raw, self.location.origin);
    if (url.origin === self.location.origin) target = url.href;
  } catch (error) {
    target = self.location.origin + "/";
  }
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const client of windows) {
        if (client.url === target && "focus" in client) return client.focus();
      }
      if (self.clients.openWindow) return self.clients.openWindow(target);
      return undefined;
    })(),
  );
});
