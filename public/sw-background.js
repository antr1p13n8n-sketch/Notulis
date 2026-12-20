// Background Service Worker Extension for Notulis
// Runs independently even when all Notulis app windows are closed.

const BG_DB_NAME = "notula-bg-db";
const BG_DB_VERSION = 1;
const STORE_REMINDERS = "scheduled_reminders";
const STORE_OUTBOX = "sync_outbox";

function openBgDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(BG_DB_NAME, BG_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_REMINDERS)) {
        db.createObjectStore(STORE_REMINDERS, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(STORE_OUTBOX)) {
        db.createObjectStore(STORE_OUTBOX, { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function getAllFromStore(storeName) {
  const db = await openBgDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readonly");
    const store = tx.objectStore(storeName);
    const req = store.getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}

async function putInStore(storeName, value) {
  const db = await openBgDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readwrite");
    tx.objectStore(storeName).put(value);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function deleteFromStore(storeName, id) {
  const db = await openBgDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readwrite");
    tx.objectStore(storeName).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function checkAndNotifyDueReminders() {
  try {
    const reminders = await getAllFromStore(STORE_REMINDERS);
    const now = Date.now();
    for (const rem of reminders) {
      if (!rem.notified && rem.triggerAtMs <= now + 60000) {
        await self.registration.showNotification(rem.title || "Pengingat Rapat Notulis", {
          body: rem.body || "Jadwal rapat Anda akan segera dimulai.",
          icon: "/pwa-192x192.png",
          badge: "/pwa-192x192.png",
          tag: `notula-rem-${rem.id}`,
          data: { url: "/" },
        });
        await putInStore(STORE_REMINDERS, { ...rem, notified: true });
      }
    }
  } catch (err) {
    console.error("[SW] Reminder check failed:", err);
  }
}

async function flushBackgroundOutbox() {
  try {
    const jobs = await getAllFromStore(STORE_OUTBOX);
    for (const job of jobs) {
      if (job.endpoint && job.payload) {
        const res = await fetch(job.endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(job.payload),
        });
        if (res.ok) {
          await deleteFromStore(STORE_OUTBOX, job.id);
        }
      }
    }
  } catch (err) {
    console.error("[SW] Background outbox flush error:", err);
  }
}

// Background Sync (fires even after the app window is closed)
self.addEventListener("sync", (event) => {
  if (event.tag === "notula-sync-queue") {
    event.waitUntil(Promise.all([flushBackgroundOutbox(), checkAndNotifyDueReminders()]));
  }
});

// Periodic Background Sync (checks reminders periodically when app is closed)
self.addEventListener("periodicsync", (event) => {
  if (event.tag === "notula-reminder-check") {
    event.waitUntil(checkAndNotifyDueReminders());
  }
});

// Handle Web Push messages if triggered
self.addEventListener("push", (event) => {
  let payload = { title: "Notulis", body: "Ada pembaruan catatan atau pengingat rapat." };
  try {
    if (event.data) {
      payload = event.data.json();
    }
  } catch {
    // fallback text
  }
  event.waitUntil(
    self.registration.showNotification(payload.title || "Notulis", {
      body: payload.body || "",
      icon: "/pwa-192x192.png",
      badge: "/pwa-192x192.png",
      data: { url: "/" },
    })
  );
});

// Focus existing window or reopen app when clicking a notification
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetUrl = (event.notification.data && event.notification.data.url) || "/";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ("focus" in client) {
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
    })
  );
});

// Allow app to request immediate background reminder verification
self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "CHECK_REMINDERS_NOW") {
    event.waitUntil(checkAndNotifyDueReminders());
  }
});
