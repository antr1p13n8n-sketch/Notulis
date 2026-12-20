// Background Execution, IndexedDB Service Worker Bridge, & Screen Wake Lock Helpers

const BG_DB_NAME = "notula-bg-db";
const BG_DB_VERSION = 1;
const STORE_REMINDERS = "scheduled_reminders";
const STORE_OUTBOX = "sync_outbox";

export interface ScheduledBgReminder {
  id: string;
  title: string;
  body: string;
  triggerAtMs: number;
  notified?: boolean;
}

function openBgDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB tidak tersedia."));
      return;
    }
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

export async function syncRemindersToServiceWorker(
  reminders: ScheduledBgReminder[]
): Promise<void> {
  try {
    const db = await openBgDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_REMINDERS, "readwrite");
      const store = tx.objectStore(STORE_REMINDERS);
      store.clear();
      for (const rem of reminders) {
        store.put({ ...rem, notified: Boolean(rem.notified) });
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });

    if ("serviceWorker" in navigator) {
      const reg = await navigator.serviceWorker.ready;
      if ("sync" in reg) {
        try {
          await (reg as ServiceWorkerRegistration & { sync: { register: (tag: string) => Promise<void> } }).sync.register("notula-sync-queue");
        } catch {
          // ignore if background sync permission denied
        }
      }
      if (reg.active) {
        reg.active.postMessage({ type: "CHECK_REMINDERS_NOW" });
      }
    }
  } catch {
    // ignore in restricted environments
  }
}

export async function registerPeriodicBackgroundSync(): Promise<{
  swActive: boolean;
  periodicSyncSupported: boolean;
  backgroundSyncSupported: boolean;
}> {
  if (!("serviceWorker" in navigator)) {
    return { swActive: false, periodicSyncSupported: false, backgroundSyncSupported: false };
  }

  try {
    const reg = await navigator.serviceWorker.ready;
    const backgroundSyncSupported = "sync" in reg;
    let periodicSyncSupported = false;

    if ("periodicSync" in reg) {
      try {
        const status = await navigator.permissions.query({
          name: "periodic-background-sync" as PermissionName,
        });
        if (status.state === "granted") {
          await (
            reg as ServiceWorkerRegistration & {
              periodicSync: {
                register: (tag: string, options: { minInterval: number }) => Promise<void>;
              };
            }
          ).periodicSync.register("notula-reminder-check", {
            minInterval: 15 * 60 * 1000,
          });
          periodicSyncSupported = true;
        }
      } catch {
        // Periodic sync not granted or unsupported in browser
      }
    }

    if (backgroundSyncSupported) {
      try {
        await (
          reg as ServiceWorkerRegistration & {
            sync: { register: (tag: string) => Promise<void> };
          }
        ).sync.register("notula-sync-queue");
      } catch {
        // ignore
      }
    }

    return {
      swActive: Boolean(reg.active),
      periodicSyncSupported,
      backgroundSyncSupported,
    };
  } catch {
    return { swActive: false, periodicSyncSupported: false, backgroundSyncSupported: false };
  }
}

let activeWakeLock: WakeLockSentinel | null = null;

export async function requestScreenWakeLock(): Promise<boolean> {
  if (typeof navigator === "undefined" || !("wakeLock" in navigator)) {
    return false;
  }
  try {
    activeWakeLock = await navigator.wakeLock.request("screen");
    activeWakeLock.addEventListener("release", () => {
      activeWakeLock = null;
    });
    return true;
  } catch {
    return false;
  }
}

export async function releaseScreenWakeLock(): Promise<void> {
  if (activeWakeLock) {
    try {
      await activeWakeLock.release();
    } catch {
      // ignore
    }
    activeWakeLock = null;
  }
}
