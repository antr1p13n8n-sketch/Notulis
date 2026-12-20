import type { MeetingDecryptedContent } from "../types/meeting";
import type { CapturedAudioPayload } from "../components/RecordingAnalysisPanel";

const DRAFT_DB_NAME = "notulis-local-drafts-db";
const DRAFT_DB_VERSION = 1;
const STORE_DRAFTS = "drafts";
const SYNC_FALLBACK_KEY = "notula_active_draft_sync_v1";

export interface LocalDraftSnapshot {
  meetingId: string;
  ownerId: string;
  language: string;
  durationSeconds: number;
  meetingDate: string;
  calendarEventId?: string;
  content: MeetingDecryptedContent;
  interimText: string;
  wasRecording: boolean;
  savedAtIso: string;
  audioMimeType?: string;
  audioChunks?: Blob[];
}

type SyncFallbackMap = Record<string, Omit<LocalDraftSnapshot, "audioChunks">>;

function openDraftDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB tidak tersedia."));
      return;
    }
    const req = indexedDB.open(DRAFT_DB_NAME, DRAFT_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_DRAFTS)) {
        db.createObjectStore(STORE_DRAFTS, { keyPath: "meetingId" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Gagal membuka IndexedDB draf."));
  });
}

function readSyncFallbackMap(): SyncFallbackMap {
  try {
    const raw = localStorage.getItem(SYNC_FALLBACK_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as SyncFallbackMap;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function writeSyncFallbackMap(map: SyncFallbackMap): void {
  try {
    if (Object.keys(map).length === 0) {
      localStorage.removeItem(SYNC_FALLBACK_KEY);
    } else {
      localStorage.setItem(SYNC_FALLBACK_KEY, JSON.stringify(map));
    }
  } catch {
    // ignore storage quota errors
  }
}

export function saveLocalDraftSync(
  snapshot: Omit<LocalDraftSnapshot, "audioChunks">
): void {
  const map = readSyncFallbackMap();
  map[snapshot.meetingId] = snapshot;
  writeSyncFallbackMap(map);
}

export async function upsertLocalDraft(
  snapshot: Omit<LocalDraftSnapshot, "audioChunks">,
  options?: { preserveAudioChunks?: boolean }
): Promise<void> {
  saveLocalDraftSync(snapshot);
  try {
    const db = await openDraftDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_DRAFTS, "readwrite");
      const store = tx.objectStore(STORE_DRAFTS);
      const getReq = store.get(snapshot.meetingId);
      getReq.onsuccess = () => {
        const existing = getReq.result as LocalDraftSnapshot | undefined;
        const preserve = options?.preserveAudioChunks !== false;
        const nextRecord: LocalDraftSnapshot = {
          ...snapshot,
          audioMimeType: preserve
            ? snapshot.audioMimeType ?? existing?.audioMimeType
            : undefined,
          audioChunks: preserve ? existing?.audioChunks ?? [] : [],
        };
        store.put(nextRecord);
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("Gagal menyimpan draf ke IndexedDB."));
    });
  } catch {
    // Sync fallback in localStorage is already saved
  }
}

export async function appendDraftAudioChunk(
  meetingId: string,
  chunk: Blob,
  mimeType: string,
  fallbackMeta?: Omit<LocalDraftSnapshot, "audioChunks">
): Promise<void> {
  if (!chunk || chunk.size === 0) return;
  try {
    const db = await openDraftDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_DRAFTS, "readwrite");
      const store = tx.objectStore(STORE_DRAFTS);
      const getReq = store.get(meetingId);
      getReq.onsuccess = () => {
        const existing = getReq.result as LocalDraftSnapshot | undefined;
        const base = existing ?? fallbackMeta;
        if (!base) return;
        const prevChunks = existing?.audioChunks ?? [];
        // Keep up to 1800 chunks (~30 minutes at 1s/chunk) to protect browser memory
        const nextChunks =
          prevChunks.length >= 1800 ? [...prevChunks.slice(1), chunk] : [...prevChunks, chunk];
        const updated: LocalDraftSnapshot = {
          ...base,
          wasRecording: true,
          savedAtIso: new Date().toISOString(),
          audioMimeType: mimeType || existing?.audioMimeType || "audio/webm",
          audioChunks: nextChunks,
        };
        store.put(updated);
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("Gagal menyimpan potongan audio draf."));
    });
  } catch {
    // ignore IndexedDB audio append failures
  }
}

export async function clearDraftAudioChunks(meetingId: string): Promise<void> {
  try {
    const db = await openDraftDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_DRAFTS, "readwrite");
      const store = tx.objectStore(STORE_DRAFTS);
      const getReq = store.get(meetingId);
      getReq.onsuccess = () => {
        const existing = getReq.result as LocalDraftSnapshot | undefined;
        if (existing) {
          store.put({ ...existing, audioChunks: [], audioMimeType: undefined });
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore
  }
}

export async function deleteLocalDraft(meetingId: string): Promise<void> {
  const map = readSyncFallbackMap();
  if (meetingId in map) {
    delete map[meetingId];
    writeSyncFallbackMap(map);
  }
  try {
    const db = await openDraftDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_DRAFTS, "readwrite");
      tx.objectStore(STORE_DRAFTS).delete(meetingId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore
  }
}

export async function loadAllLocalDrafts(): Promise<LocalDraftSnapshot[]> {
  const syncMap = readSyncFallbackMap();
  let idbDrafts: LocalDraftSnapshot[] = [];

  try {
    const db = await openDraftDb();
    idbDrafts = await new Promise<LocalDraftSnapshot[]>((resolve, reject) => {
      const tx = db.transaction(STORE_DRAFTS, "readonly");
      const req = tx.objectStore(STORE_DRAFTS).getAll();
      req.onsuccess = () => resolve((req.result as LocalDraftSnapshot[]) || []);
      req.onerror = () => reject(req.error);
    });
  } catch {
    idbDrafts = [];
  }

  const merged = new Map<string, LocalDraftSnapshot>();

  for (const d of idbDrafts) {
    merged.set(d.meetingId, d);
  }

  for (const [id, syncDraft] of Object.entries(syncMap)) {
    const existing = merged.get(id);
    if (!existing) {
      merged.set(id, syncDraft);
      continue;
    }
    const syncTime = new Date(syncDraft.savedAtIso).getTime();
    const idbTime = new Date(existing.savedAtIso).getTime();
    if (syncTime >= idbTime) {
      merged.set(id, {
        ...syncDraft,
        audioChunks: existing.audioChunks,
        audioMimeType: existing.audioMimeType ?? syncDraft.audioMimeType,
      });
    }
  }

  return Array.from(merged.values()).sort((a, b) =>
    b.savedAtIso.localeCompare(a.savedAtIso)
  );
}

export async function combineAudioChunksToPayload(
  chunks?: Blob[],
  mimeType?: string
): Promise<{ objectUrl: string; payload: CapturedAudioPayload } | null> {
  if (!chunks || chunks.length === 0) return null;
  const effectiveMime = mimeType || chunks[0].type || "audio/webm";
  const combinedBlob = new Blob(chunks, { type: effectiveMime });
  if (combinedBlob.size === 0) return null;

  const objectUrl = URL.createObjectURL(combinedBlob);
  const base64: string = await new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = String(reader.result || "");
      const commaIdx = res.indexOf(",");
      resolve(commaIdx >= 0 ? res.slice(commaIdx + 1) : res);
    };
    reader.onerror = () => resolve("");
    reader.readAsDataURL(combinedBlob);
  });

  if (!base64) {
    URL.revokeObjectURL(objectUrl);
    return null;
  }

  return {
    objectUrl,
    payload: {
      base64,
      mimeType: effectiveMime,
      fileName: "rekaman-dipulihkan.webm",
    },
  };
}
