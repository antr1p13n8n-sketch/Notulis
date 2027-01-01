import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { User } from "firebase/auth";
import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from "firebase/firestore";
import {
  BarChart3,
  Bell,
  Calendar,
  Check,
  Cloud,
  FileText,
  Lock,
  MapPin,
  Menu,
  Mic,
  Moon,
  Pencil,
  Plus,
  Search,
  ShieldCheck,
  Sun,
  Trash2,
  X,
} from "lucide-react";
import {
  db,
  formatFirebaseAuthError,
  getWorkspaceAccessToken,
  handleFirestoreError,
  initFirebaseAuth,
  OperationType,
  signInWithGoogleWorkspace,
  signOutUser,
} from "./lib/firebase";
import {
  createVerifierHash,
  decryptJsonPayload,
  deriveAesKey,
  encryptJsonPayload,
  exportKeyAsJwkString,
  generateSaltBase64,
  getKeyFingerprint,
  importKeyFromJwkString,
  verifyPassphraseWithHash,
} from "./lib/crypto";
import { extractBaseMimeType, safeParseJsonResponse } from "./lib/safeFetchJson";
import {
  backupEncryptedVaultToDrive,
  createCalendarFollowUpEvent,
  exportMeetingToGoogleDocs,
  fetchUpcomingCalendarEvents,
  syncMeetingSummaryToCalendarEvent,
} from "./lib/googleWorkspace";
import type {
  CalendarEventItem,
  ConfirmDialogRequest,
  LocationReminderItem,
  MeetingDecryptedContent,
  MeetingNoteRecord,
  MeetingRecordingAnalysis,
  UserVaultProfile,
} from "./types/meeting";
import { ConfirmDialog } from "./components/ConfirmDialog";
import { E2EEVaultModal } from "./components/E2EEVaultModal";
import { MeetingDocumentView } from "./components/MeetingDocumentView";
import { CalendarPanel } from "./components/CalendarPanel";
import { haversineMeters, LocationRemindersPanel } from "./components/LocationRemindersPanel";
import { BackupSettingsPanel } from "./components/BackupSettingsPanel";
import { GoogleSignInButton } from "./components/GoogleSignInButton";
import { PWAInstallBanner, PWAInstallButton } from "./components/PWAInstallButton";
import { OfflineIndicator } from "./components/OfflineIndicator";
import { AnalyticsOverviewPanel } from "./components/AnalyticsOverviewPanel";
import { DraftRecoveryBanner } from "./components/DraftRecoveryBanner";
import { QuickRecordMode } from "./components/QuickRecordMode";
import { formatQuickMeetingTitle } from "./lib/transcriptUtils";
import type { CapturedAudioPayload } from "./components/RecordingAnalysisPanel";
import {
  appendDraftAudioChunk,
  clearDraftAudioChunks,
  combineAudioChunksToPayload,
  deleteLocalDraft,
  loadAllLocalDrafts,
  saveLocalDraftSync,
  upsertLocalDraft,
  type LocalDraftSnapshot,
} from "./lib/localDraftStorage";
import {
  MAX_DIRECT_AUDIO_BYTES,
  blobToBase64,
  deleteLocalRecording,
  getLocalRecording,
  transcribeBlobInChunks,
} from "./lib/localAudioStore";
import {
  registerPeriodicBackgroundSync,
  releaseScreenWakeLock,
  requestScreenWakeLock,
  syncRemindersToServiceWorker,
} from "./lib/backgroundRunner";

type ActiveNav = "notes" | "analytics" | "calendar" | "location" | "backup";

const LOCAL_THEME_KEY = "notula_theme_mode";
const LOCAL_GUEST_NOTES_KEY = "notula_guest_meetings_v1";
const LOCAL_GUEST_REMINDERS_KEY = "notula_guest_reminders_v1";
const LOCAL_WAKE_LOCK_KEY = "notula_wake_lock_enabled";
const LOCAL_PENDING_AI_JOBS_KEY = "notula_pending_ai_jobs_v1";
const LOCAL_QUICK_MODE_KEY = "notula_quick_mode_v1";

interface PendingAiJob {
  jobId: string;
  meetingId: string;
  kind?: "summarize" | "analyze";
  createdAt: number;
}

interface AiSummaryResponsePayload {
  suggestedTitle?: string;
  summary?: string;
  keyPoints?: string[];
  decisions?: string[];
  actionItems?: Array<{ task?: string; assignee?: string; dueDate?: string }>;
  error?: string;
}

interface AiAnalyzeResponsePayload {
  analysis?: MeetingRecordingAnalysis;
  transcribedText?: string;
  error?: string;
}

function getSessionKeyStorageName(uid: string): string {
  return `notula_e2ee_jwk_${uid}`;
}

function safeGetStorage(key: string): string | null {
  try {
    return typeof window !== "undefined" ? window.localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

function safeSetStorage(key: string, value: string): void {
  try {
    if (typeof window !== "undefined") {
      window.localStorage.setItem(key, value);
    }
  } catch {
    // ignore storage quota or privacy-mode errors
  }
}

function safeRandomId(): string {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return crypto.randomUUID();
    }
  } catch {
    // fallback below
  }
  return `m_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function isValidMeetingRecord(item: unknown): item is MeetingNoteRecord {
  if (!item || typeof item !== "object") return false;
  const rec = item as Partial<MeetingNoteRecord>;
  return Boolean(
    typeof rec.id === "string" &&
      rec.id &&
      rec.content &&
      typeof rec.content === "object" &&
      typeof rec.content.title === "string" &&
      typeof rec.content.transcript === "string" &&
      typeof rec.content.summary === "string" &&
      Array.isArray(rec.content.keyPoints) &&
      Array.isArray(rec.content.decisions) &&
      Array.isArray(rec.content.actionItems)
  );
}

function createEmptyMeeting(
  ownerId: string,
  overrides?: Partial<MeetingDecryptedContent> & {
    calendarEventId?: string;
    meetingDate?: string;
    language?: string;
  }
): MeetingNoteRecord {
  const nowIso = new Date().toISOString();
  return {
    id: safeRandomId(),
    ownerId,
    encryptedPayload: "",
    encryptionIv: "",
    language: overrides?.language ?? "auto",
    durationSeconds: 0,
    calendarEventId: overrides?.calendarEventId,
    meetingDate: overrides?.meetingDate ?? nowIso,
    isArchived: false,
    createdAtIso: nowIso,
    updatedAtIso: nowIso,
    content: {
      title: overrides?.title ?? "Rapat Baru",
      transcript: overrides?.transcript ?? "",
      summary: overrides?.summary ?? "",
      keyPoints: overrides?.keyPoints ?? [],
      decisions: overrides?.decisions ?? [],
      actionItems: overrides?.actionItems ?? [],
      personalNotes: overrides?.personalNotes ?? "",
      participants: overrides?.participants ?? [],
      locationLabel: overrides?.locationLabel,
      documentNumber: overrides?.documentNumber,
      chairperson: overrides?.chairperson,
      notulisName: overrides?.notulisName,
    },
  };
}

export default function App() {
  // Theme state (Light / Dark)
  const [isDark, setIsDark] = useState<boolean>(() => {
    const saved = safeGetStorage(LOCAL_THEME_KEY);
    if (saved) return saved === "dark";
    try {
      return window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false;
    } catch {
      return false;
    }
  });

  useEffect(() => {
    const root = document.documentElement;
    if (isDark) {
      root.classList.add("dark");
    } else {
      root.classList.remove("dark");
    }
    safeSetStorage(LOCAL_THEME_KEY, isDark ? "dark" : "light");
  }, [isDark]);

  // Navigation & Responsive Sidebar
  const [activeNav, setActiveNav] = useState<ActiveNav>(() => {
    if (typeof window === "undefined") return "notes";
    const tab = new URLSearchParams(window.location.search).get("tab");
    if (tab === "analytics" || tab === "calendar" || tab === "location" || tab === "backup" || tab === "notes") {
      return tab;
    }
    return "notes";
  });
  const pendingNewShortcutRef = useRef<boolean>(
    typeof window !== "undefined" &&
      new URLSearchParams(window.location.search).get("action") === "new"
  );
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [editingSidebarMeetingId, setEditingSidebarMeetingId] = useState<string | null>(null);
  const [sidebarTitleDraft, setSidebarTitleDraft] = useState("");
  const [isQuickMode, setIsQuickMode] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    const modeParam = new URLSearchParams(window.location.search).get("mode");
    if (modeParam === "quick") return true;
    if (modeParam === "full") return false;
    return safeGetStorage(LOCAL_QUICK_MODE_KEY) === "true";
  });
  const [quickAutoStartNonce, setQuickAutoStartNonce] = useState(0);

  useEffect(() => {
    safeSetStorage(LOCAL_QUICK_MODE_KEY, isQuickMode ? "true" : "false");
  }, [isQuickMode]);

  // Auth & Workspace Token State
  const [user, setUser] = useState<User | null>(null);
  const [hasWorkspaceToken, setHasWorkspaceToken] = useState(false);
  const [authReady, setAuthReady] = useState(false);
  const [userProfile, setUserProfile] = useState<UserVaultProfile | null>(null);

  // E2EE State
  const [e2eeKey, setE2eeKey] = useState<CryptoKey | null>(null);
  const [e2eeFingerprint, setE2eeFingerprint] = useState<string | null>(null);
  const [e2eeModalOpen, setE2eeModalOpen] = useState(false);
  const [e2eeModalMode, setE2eeModalMode] = useState<"setup" | "unlock" | "manage">("setup");

  // Meetings & Search State
  const [meetings, setMeetings] = useState<MeetingNoteRecord[]>(() => {
    try {
      const raw = safeGetStorage(LOCAL_GUEST_NOTES_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as unknown;
        if (Array.isArray(parsed)) {
          const valid = parsed.filter(isValidMeetingRecord);
          if (valid.length > 0) return valid;
        }
      }
    } catch {
      // ignore corrupted local storage
    }
    return [createEmptyMeeting("guest", { title: "Catatan Rapat Pertama Anda" })];
  });
  const [selectedMeetingId, setSelectedMeetingId] = useState<string>(() => meetings[0]?.id ?? "");
  const [globalSearchQuery, setGlobalSearchQuery] = useState("");
  const [isSummarizing, setIsSummarizing] = useState(false);
  const [analyzingMeetingId, setAnalyzingMeetingId] = useState<string | null>(null);

  // Calendar & Smart Reminders
  const [calendarEvents, setCalendarEvents] = useState<CalendarEventItem[]>([]);
  const [isCalendarLoading, setIsCalendarLoading] = useState(false);
  const [notificationsEnabled, setNotificationsEnabled] = useState<boolean>(
    typeof Notification !== "undefined" && Notification.permission === "granted"
  );
  const [smartAlertBanner, setSmartAlertBanner] = useState<string | null>(null);
  const notifiedIdsRef = useRef<Set<string>>(new Set());

  // Location-Based Reminders
  const [locationReminders, setLocationReminders] = useState<LocationReminderItem[]>(() => {
    try {
      const raw = localStorage.getItem(LOCAL_GUEST_REMINDERS_KEY);
      if (raw) return JSON.parse(raw) as LocationReminderItem[];
    } catch {
      // ignore
    }
    return [];
  });
  const [currentPosition, setCurrentPosition] = useState<{ latitude: number; longitude: number } | null>(null);
  const [geoError, setGeoError] = useState<string | null>(null);
  const geofenceStateRef = useRef<Map<string, boolean>>(new Map());

  // Drive Auto-Backup & Confirmation Modal
  const [isBackingUp, setIsBackingUp] = useState(false);
  const [confirmRequest, setConfirmRequest] = useState<ConfirmDialogRequest | null>(null);

  // Background Execution, Service Worker & Wake Lock State
  const [bgStatus, setBgStatus] = useState({
    swActive: false,
    periodicSyncSupported: false,
    backgroundSyncSupported: false,
  });
  const [wakeLockEnabled, setWakeLockEnabled] = useState<boolean>(
    () => safeGetStorage(LOCAL_WAKE_LOCK_KEY) === "true"
  );

  // Auto-Save Draf Lokal & Crash Recovery State
  const [cloudMeetingsLoaded, setCloudMeetingsLoaded] = useState(false);
  const [recoverableDrafts, setRecoverableDrafts] = useState<LocalDraftSnapshot[]>([]);
  const [autoSaveAtById, setAutoSaveAtById] = useState<Record<string, string>>({});
  const [recoveredAudioById, setRecoveredAudioById] = useState<
    Record<string, { objectUrl: string; payload: CapturedAudioPayload }>
  >({});
  const activeRecordingRef = useRef<{
    meetingId: string;
    isRecording: boolean;
    interimText: string;
  }>({ meetingId: "", isRecording: false, interimText: "" });
  const draftCheckSignatureRef = useRef<string | null>(null);
  const draftDebounceRef = useRef<number | null>(null);

  const e2eeKeyRef = useRef<CryptoKey | null>(null);
  useEffect(() => {
    e2eeKeyRef.current = e2eeKey;
  }, [e2eeKey]);

  const meetingsRef = useRef<MeetingNoteRecord[]>(meetings);
  useEffect(() => {
    meetingsRef.current = meetings;
  }, [meetings]);

  const selectedMeetingIdRef = useRef<string>(selectedMeetingId);
  useEffect(() => {
    selectedMeetingIdRef.current = selectedMeetingId;
  }, [selectedMeetingId]);

  useEffect(() => {
    void registerPeriodicBackgroundSync().then(setBgStatus);
  }, []);

  useEffect(() => {
    safeSetStorage(LOCAL_WAKE_LOCK_KEY, wakeLockEnabled ? "true" : "false");
    if (!wakeLockEnabled) {
      void releaseScreenWakeLock();
      return;
    }

    void requestScreenWakeLock();
    const handleVisibility = () => {
      if (document.visibilityState === "visible" && wakeLockEnabled) {
        void requestScreenWakeLock();
      }
    };
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibility);
      void releaseScreenWakeLock();
    };
  }, [wakeLockEnabled]);

  const saveDebounceRef = useRef<number | null>(null);
  const autoBackupDebounceRef = useRef<number | null>(null);

  // Persist guest data locally when not signed in
  useEffect(() => {
    if (!user) {
      try {
        localStorage.setItem(LOCAL_GUEST_NOTES_KEY, JSON.stringify(meetings));
      } catch {
        // ignore quota errors
      }
    }
  }, [meetings, user]);

  useEffect(() => {
    if (!user) {
      try {
        localStorage.setItem(LOCAL_GUEST_REMINDERS_KEY, JSON.stringify(locationReminders));
      } catch {
        // ignore
      }
    }
  }, [locationReminders, user]);

  // Initialize Firebase Auth Listener
  useEffect(() => {
    const unsub = initFirebaseAuth(async (firebaseUser, hasToken) => {
      setUser(firebaseUser);
      setHasWorkspaceToken(hasToken || Boolean(getWorkspaceAccessToken()));
      setAuthReady(true);

      if (!firebaseUser) {
        setUserProfile(null);
        setE2eeKey(null);
        setE2eeFingerprint(null);
        return;
      }

      // Ensure user profile document exists in Firestore
      const userDocRef = doc(db, "users", firebaseUser.uid);
      try {
        const snap = await getDoc(userDocRef);
        if (!snap.exists()) {
          await setDoc(userDocRef, {
            uid: firebaseUser.uid,
            email: firebaseUser.email ?? "",
            displayName: firebaseUser.displayName ?? "Pengguna Notulis",
            e2eeEnabled: false,
            autoDriveBackup: false,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `users/${firebaseUser.uid}`);
      }
    });

    return () => unsub();
  }, []);

  // Subscribe to User Profile & Restore Saved Device E2EE Key
  useEffect(() => {
    if (!authReady || !user) return;
    const userDocRef = doc(db, "users", user.uid);

    const unsub = onSnapshot(
      userDocRef,
      async (snap) => {
        if (!snap.exists()) return;
        const data = snap.data() as UserVaultProfile;
        setUserProfile(data);

        if (data.e2eeEnabled && !e2eeKeyRef.current) {
          const rememberedJwk = localStorage.getItem(getSessionKeyStorageName(user.uid));
          if (rememberedJwk) {
            try {
              const restored = await importKeyFromJwkString(rememberedJwk);
              setE2eeKey(restored);
              setE2eeFingerprint(await getKeyFingerprint(restored));
            } catch {
              setE2eeModalMode("unlock");
              setE2eeModalOpen(true);
            }
          } else {
            setE2eeModalMode("unlock");
            setE2eeModalOpen(true);
          }
        } else if (!data.e2eeEnabled && !e2eeKeyRef.current) {
          setE2eeModalMode("setup");
          setE2eeModalOpen(true);
        }
      },
      (err) => {
        handleFirestoreError(err, OperationType.GET, `users/${user.uid}`);
      }
    );

    return () => unsub();
  }, [authReady, user]);

  // Real-Time Firestore Listener for Encrypted Meetings (cross-device sync)
  useEffect(() => {
    if (!authReady || !user) return;
    const meetingsCol = collection(db, "users", user.uid, "meetings");
    const q = query(meetingsCol, where("ownerId", "==", user.uid));

    const unsub = onSnapshot(
      q,
      async (snapshot) => {
        const key = e2eeKeyRef.current;
        const decryptedList: MeetingNoteRecord[] = [];

        for (const docSnap of snapshot.docs) {
          const raw = docSnap.data() as {
            id: string;
            ownerId: string;
            encryptedPayload: string;
            encryptionIv: string;
            language: string;
            durationSeconds: number;
            calendarEventId?: string;
            meetingDate: string;
            isArchived: boolean;
            createdAt?: { toDate?: () => Date };
            updatedAt?: { toDate?: () => Date };
          };

          const createdAtIso = raw.createdAt?.toDate?.()?.toISOString() ?? raw.meetingDate;
          const updatedAtIso = raw.updatedAt?.toDate?.()?.toISOString() ?? raw.meetingDate;

          if (!key) {
            decryptedList.push({
              id: raw.id,
              ownerId: raw.ownerId,
              encryptedPayload: raw.encryptedPayload,
              encryptionIv: raw.encryptionIv,
              language: raw.language,
              durationSeconds: raw.durationSeconds,
              calendarEventId: raw.calendarEventId,
              meetingDate: raw.meetingDate,
              isArchived: raw.isArchived,
              createdAtIso,
              updatedAtIso,
              decryptionError: true,
              content: {
                title: "Catatan Terenkripsi (Buka Brankas)",
                transcript: "",
                summary: "",
                keyPoints: [],
                decisions: [],
                actionItems: [],
                personalNotes: "",
                participants: [],
              },
            });
            continue;
          }

          try {
            const content = await decryptJsonPayload<MeetingDecryptedContent>(
              key,
              raw.encryptedPayload,
              raw.encryptionIv
            );
            decryptedList.push({
              id: raw.id,
              ownerId: raw.ownerId,
              encryptedPayload: raw.encryptedPayload,
              encryptionIv: raw.encryptionIv,
              language: raw.language,
              durationSeconds: raw.durationSeconds,
              calendarEventId: raw.calendarEventId,
              meetingDate: raw.meetingDate,
              isArchived: raw.isArchived,
              createdAtIso,
              updatedAtIso,
              content,
            });
          } catch {
            decryptedList.push({
              id: raw.id,
              ownerId: raw.ownerId,
              encryptedPayload: raw.encryptedPayload,
              encryptionIv: raw.encryptionIv,
              language: raw.language,
              durationSeconds: raw.durationSeconds,
              calendarEventId: raw.calendarEventId,
              meetingDate: raw.meetingDate,
              isArchived: raw.isArchived,
              createdAtIso,
              updatedAtIso,
              decryptionError: true,
              content: {
                title: "Gagal Mendekripsi Catatan",
                transcript: "",
                summary: "",
                keyPoints: [],
                decisions: [],
                actionItems: [],
                personalNotes: "",
                participants: [],
              },
            });
          }
        }

        decryptedList.sort((a, b) => b.updatedAtIso.localeCompare(a.updatedAtIso));
        setMeetings(decryptedList);
        setCloudMeetingsLoaded(true);
        if (decryptedList.length > 0) {
          setSelectedMeetingId((prev) =>
            decryptedList.some((m) => m.id === prev) ? prev : decryptedList[0].id
          );
        }
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, `users/${user.uid}/meetings`);
      }
    );

    return () => {
      setCloudMeetingsLoaded(false);
      unsub();
    };
  }, [authReady, user, e2eeKey]);

  // Real-Time Firestore Listener for Location Reminders
  useEffect(() => {
    if (!authReady || !user) return;
    const colRef = collection(db, "users", user.uid, "locationReminders");
    const q = query(colRef, where("ownerId", "==", user.uid));

    const unsub = onSnapshot(
      q,
      (snapshot) => {
        const items: LocationReminderItem[] = snapshot.docs.map((d) => {
          const raw = d.data() as {
            id: string;
            ownerId: string;
            title: string;
            locationName: string;
            meetingId?: string;
            latitude: number;
            longitude: number;
            radiusMeters: number;
            triggerOn: "arrive" | "leave";
            isActive: boolean;
            lastTriggeredAt?: string;
            createdAt?: { toDate?: () => Date };
            updatedAt?: { toDate?: () => Date };
          };
          return {
            id: raw.id,
            ownerId: raw.ownerId,
            title: raw.title,
            locationName: raw.locationName,
            meetingId: raw.meetingId,
            latitude: raw.latitude,
            longitude: raw.longitude,
            radiusMeters: raw.radiusMeters,
            triggerOn: raw.triggerOn,
            isActive: raw.isActive,
            lastTriggeredAt: raw.lastTriggeredAt,
            createdAtIso: raw.createdAt?.toDate?.()?.toISOString() ?? new Date().toISOString(),
            updatedAtIso: raw.updatedAt?.toDate?.()?.toISOString() ?? new Date().toISOString(),
          };
        });
        items.sort((a, b) => b.updatedAtIso.localeCompare(a.updatedAtIso));
        setLocationReminders(items);
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, `users/${user.uid}/locationReminders`);
      }
    );

    return () => unsub();
  }, [authReady, user]);

  // Helper to show Browser / Service Worker OS Notification + In-App Banner
  const fireNotification = useCallback((title: string, body: string) => {
    setSmartAlertBanner(`${title} — ${body}`);
    if (typeof Notification !== "undefined" && Notification.permission === "granted") {
      if ("serviceWorker" in navigator) {
        void navigator.serviceWorker.ready
          .then((reg) =>
            reg.showNotification(title, {
              body,
              icon: "/pwa-192x192.png",
              badge: "/pwa-192x192.png",
              tag: `notula-${Date.now()}`,
            })
          )
          .catch(() => {
            try {
              new Notification(title, { body });
            } catch {
              // ignore if blocked by iframe policy
            }
          });
      } else {
        try {
          new Notification(title, { body });
        } catch {
          // ignore if blocked by iframe policy
        }
      }
    }
  }, []);

  // Sync upcoming calendar reminders into Service Worker IndexedDB for background checking
  useEffect(() => {
    const now = Date.now();
    const horizon = now + 48 * 60 * 60 * 1000;
    const upcoming = calendarEvents
      .map((ev) => {
        const startMs = new Date(ev.startIso).getTime();
        return {
          id: `cal_${ev.id}`,
          title: "Pengingat Rapat Mendatang",
          body: `"${ev.summary}" akan dimulai dalam 15 menit.`,
          triggerAtMs: startMs - 15 * 60 * 1000,
          startMs,
        };
      })
      .filter((item) => Number.isFinite(item.startMs) && item.startMs > now && item.startMs <= horizon)
      .map(({ id, title, body, triggerAtMs }) => ({ id, title, body, triggerAtMs }));

    void syncRemindersToServiceWorker(upcoming);
  }, [calendarEvents]);

  // Smart Schedule Reminder Checker (every 60s while app/PWA is open)
  useEffect(() => {
    if (calendarEvents.length === 0) return;

    const checkSchedule = () => {
      const now = Date.now();
      for (const ev of calendarEvents) {
        const diffMs = new Date(ev.startIso).getTime() - now;
        const diffMins = Math.round(diffMs / 60000);
        if (diffMins >= 0 && diffMins <= 15 && !notifiedIdsRef.current.has(ev.id)) {
          notifiedIdsRef.current.add(ev.id);
          fireNotification(
            "Pengingat Rapat Mendatang",
            `"${ev.summary}" dimulai dalam ${diffMins === 0 ? "beberapa saat" : `${diffMins} menit`}.`
          );
        }
      }
    };

    checkSchedule();
    const interval = window.setInterval(checkSchedule, 60_000);
    return () => window.clearInterval(interval);
  }, [calendarEvents, fireNotification]);

  // Active Location-Based Geofence Watcher
  useEffect(() => {
    const activeReminders = locationReminders.filter((r) => r.isActive);
    if (activeReminders.length === 0 || !("geolocation" in navigator)) return;

    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        setGeoError(null);
        const coords = {
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
        };
        setCurrentPosition(coords);

        for (const rem of activeReminders) {
          const dist = haversineMeters(
            coords.latitude,
            coords.longitude,
            rem.latitude,
            rem.longitude
          );
          const isInside = dist <= rem.radiusMeters;
          const prevInside = geofenceStateRef.current.get(rem.id);

          if (prevInside !== undefined) {
            if (!prevInside && isInside && rem.triggerOn === "arrive") {
              fireNotification(`Tiba di ${rem.locationName}`, rem.title);
            } else if (prevInside && !isInside && rem.triggerOn === "leave") {
              fireNotification(`Meninggalkan ${rem.locationName}`, rem.title);
            }
          }
          geofenceStateRef.current.set(rem.id, isInside);
        }
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          setGeoError("Izin lokasi GPS belum diberikan di browser.");
        }
      },
      { enableHighAccuracy: true, maximumAge: 15_000, timeout: 15_000 }
    );

    return () => navigator.geolocation.clearWatch(watchId);
  }, [locationReminders, fireNotification]);

  const handleCaptureCurrentLocation = async (): Promise<{
    latitude: number;
    longitude: number;
  } | null> => {
    if (!("geolocation" in navigator)) {
      setGeoError("Browser Anda tidak mendukung fitur geolokasi.");
      return null;
    }
    return new Promise((resolve) => {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          setGeoError(null);
          const coords = {
            latitude: pos.coords.latitude,
            longitude: pos.coords.longitude,
          };
          setCurrentPosition(coords);
          resolve(coords);
        },
        (err) => {
          setGeoError(`Gagal mendeteksi lokasi: ${err.message}`);
          resolve(null);
        },
        { enableHighAccuracy: true, timeout: 10_000 }
      );
    });
  };

  // Persist encrypted meeting note to Firestore
  const saveMeetingToCloud = useCallback(
    async (meeting: MeetingNoteRecord, keyOverride?: CryptoKey) => {
      if (!user) return;
      const activeKey = keyOverride ?? e2eeKeyRef.current;
      if (!activeKey) return;

      const { encryptedPayload, encryptionIv } = await encryptJsonPayload(
        activeKey,
        meeting.content
      );

      const docRef = doc(db, "users", user.uid, "meetings", meeting.id);
      try {
        const snap = await getDoc(docRef);
        const payload: Record<string, unknown> = {
          id: meeting.id,
          ownerId: user.uid,
          encryptedPayload,
          encryptionIv,
          language: meeting.language || "auto",
          durationSeconds: Math.max(0, Math.round(meeting.durationSeconds)),
          meetingDate: meeting.meetingDate,
          isArchived: Boolean(meeting.isArchived),
          updatedAt: serverTimestamp(),
        };
        if (meeting.calendarEventId) {
          payload.calendarEventId = meeting.calendarEventId;
        }

        if (!snap.exists()) {
          payload.createdAt = serverTimestamp();
          await setDoc(docRef, payload);
        } else {
          const updateFields: Record<string, unknown> = {
            encryptedPayload,
            encryptionIv,
            language: meeting.language || "auto",
            durationSeconds: Math.max(0, Math.round(meeting.durationSeconds)),
            meetingDate: meeting.meetingDate,
            isArchived: Boolean(meeting.isArchived),
            updatedAt: serverTimestamp(),
          };
          if (meeting.calendarEventId) {
            updateFields.calendarEventId = meeting.calendarEventId;
          }
          await updateDoc(docRef, updateFields);
        }
        const rec = activeRecordingRef.current;
        if (!(rec.isRecording && rec.meetingId === meeting.id)) {
          void deleteLocalDraft(meeting.id);
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `users/${user.uid}/meetings/${meeting.id}`);
      }
    },
    [user]
  );

  // Automatic Drive Backup Helper
  const performDriveBackup = useCallback(
    async (notesToBackup: MeetingNoteRecord[]) => {
      const token = getWorkspaceAccessToken();
      if (!user || !token || notesToBackup.length === 0) return;

      setIsBackingUp(true);
      try {
        const encryptedNotes = notesToBackup
          .filter((m) => m.encryptedPayload && m.encryptionIv)
          .map((m) => ({
            id: m.id,
            meetingDate: m.meetingDate,
            language: m.language,
            durationSeconds: m.durationSeconds,
            encryptedPayload: m.encryptedPayload,
            encryptionIv: m.encryptionIv,
            updatedAtIso: m.updatedAtIso,
          }));

        const result = await backupEncryptedVaultToDrive(
          token,
          userProfile?.driveBackupFileId,
          {
            version: 1,
            exportedAt: new Date().toISOString(),
            totalNotes: encryptedNotes.length,
            encryptedNotes,
          }
        );

        const nowIso = new Date().toISOString();
        const userDocRef = doc(db, "users", user.uid);
        try {
          await updateDoc(userDocRef, {
            driveBackupFileId: result.fileId,
            lastBackupAt: nowIso,
            updatedAt: serverTimestamp(),
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, `users/${user.uid}`);
        }
      } finally {
        setIsBackingUp(false);
      }
    },
    [user, userProfile?.driveBackupFileId]
  );

  // Auto-backup trigger when enabled and notes change
  useEffect(() => {
    if (!user || !userProfile?.autoDriveBackup || !hasWorkspaceToken || meetings.length === 0) {
      return;
    }
    if (autoBackupDebounceRef.current) {
      window.clearTimeout(autoBackupDebounceRef.current);
    }
    autoBackupDebounceRef.current = window.setTimeout(() => {
      void performDriveBackup(meetings);
    }, 6000);

    return () => {
      if (autoBackupDebounceRef.current) {
        window.clearTimeout(autoBackupDebounceRef.current);
      }
    };
  }, [meetings, user, userProfile?.autoDriveBackup, hasWorkspaceToken, performDriveBackup]);

  // E2EE Setup & Unlock Handlers
  const handleSetupE2EE = async (passphrase: string, rememberOnDevice: boolean) => {
    if (!user) return;
    const salt = generateSaltBase64();
    const key = await deriveAesKey(passphrase, salt);
    const verifierHash = await createVerifierHash(key);
    const fp = await getKeyFingerprint(key);

    const userDocRef = doc(db, "users", user.uid);
    try {
      await updateDoc(userDocRef, {
        e2eeSalt: salt,
        e2eeVerificationHash: verifierHash,
        e2eeEnabled: true,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${user.uid}`);
    }

    if (rememberOnDevice) {
      localStorage.setItem(getSessionKeyStorageName(user.uid), await exportKeyAsJwkString(key));
    }

    setE2eeKey(key);
    setE2eeFingerprint(fp);
    e2eeKeyRef.current = key;

    // Migrate any local guest meetings into encrypted cloud storage
    for (const localNote of meetings) {
      await saveMeetingToCloud({ ...localNote, ownerId: user.uid }, key);
    }
  };

  const handleUnlockE2EE = async (
    passphrase: string,
    rememberOnDevice: boolean
  ): Promise<boolean> => {
    if (!user || !userProfile?.e2eeSalt || !userProfile?.e2eeVerificationHash) {
      return false;
    }
    const key = await verifyPassphraseWithHash(
      passphrase,
      userProfile.e2eeSalt,
      userProfile.e2eeVerificationHash
    );
    if (!key) return false;

    if (rememberOnDevice) {
      localStorage.setItem(getSessionKeyStorageName(user.uid), await exportKeyAsJwkString(key));
    }
    setE2eeKey(key);
    setE2eeFingerprint(await getKeyFingerprint(key));
    return true;
  };

  const handleLockVault = () => {
    if (user) {
      localStorage.removeItem(getSessionKeyStorageName(user.uid));
    }
    setE2eeKey(null);
    setE2eeFingerprint(null);
  };

  const handleSignIn = async () => {
    try {
      const result = await signInWithGoogleWorkspace();
      setHasWorkspaceToken(Boolean(result.accessToken));
      if (result.accessToken) {
        void loadCalendarEvents(result.accessToken);
      }
    } catch (err) {
      setSmartAlertBanner(formatFirebaseAuthError(err));
    }
  };

  const handleConnectGoogleDrive = async (): Promise<string | null> => {
    try {
      const result = await signInWithGoogleWorkspace({ includeWorkspaceScopes: true });
      setHasWorkspaceToken(Boolean(result.accessToken));
      return result.accessToken;
    } catch (err) {
      setSmartAlertBanner(formatFirebaseAuthError(err));
      return null;
    }
  };

  const loadCalendarEvents = async (tokenOverride?: string) => {
    const token = tokenOverride ?? getWorkspaceAccessToken();
    if (!token) return;
    setIsCalendarLoading(true);
    try {
      const items = await fetchUpcomingCalendarEvents(token);
      setCalendarEvents(items);
    } catch (err) {
      setSmartAlertBanner(
        err instanceof Error ? err.message : "Gagal memuat acara Google Calendar."
      );
    } finally {
      setIsCalendarLoading(false);
    }
  };

  const buildDraftSnapshot = useCallback((meeting: MeetingNoteRecord) => {
    const rec = activeRecordingRef.current;
    const isThisRecording = rec.isRecording && rec.meetingId === meeting.id;
    return {
      meetingId: meeting.id,
      ownerId: meeting.ownerId,
      language: meeting.language,
      durationSeconds: meeting.durationSeconds,
      meetingDate: meeting.meetingDate,
      calendarEventId: meeting.calendarEventId,
      content: meeting.content,
      interimText: isThisRecording ? rec.interimText : "",
      wasRecording: isThisRecording,
      savedAtIso: new Date().toISOString(),
    };
  }, []);

  const persistLocalDraftNow = useCallback(
    async (meeting: MeetingNoteRecord, options?: { preserveAudioChunks?: boolean }) => {
      const snap = buildDraftSnapshot(meeting);
      await upsertLocalDraft(snap, options);
      setAutoSaveAtById((prev) => ({ ...prev, [meeting.id]: snap.savedAtIso }));
    },
    [buildDraftSnapshot]
  );

  // Auto-save active recording draft every 2s & flush synchronously on accidental tab/app close
  useEffect(() => {
    const flushEmergencyDraft = () => {
      const rec = activeRecordingRef.current;
      const targetId = rec.isRecording ? rec.meetingId : selectedMeetingIdRef.current;
      const target = meetingsRef.current.find((m) => m.id === targetId);
      if (!target) return;
      if (rec.isRecording || saveDebounceRef.current !== null) {
        saveLocalDraftSync(buildDraftSnapshot(target));
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        flushEmergencyDraft();
        const rec = activeRecordingRef.current;
        if (rec.isRecording) {
          const target = meetingsRef.current.find((m) => m.id === rec.meetingId);
          if (target) {
            void persistLocalDraftNow(target);
          }
        }
      }
    };

    window.addEventListener("pagehide", flushEmergencyDraft);
    window.addEventListener("beforeunload", flushEmergencyDraft);
    document.addEventListener("visibilitychange", handleVisibilityChange);

    const intervalId = window.setInterval(() => {
      const rec = activeRecordingRef.current;
      if (!rec.isRecording) return;
      const target = meetingsRef.current.find((m) => m.id === rec.meetingId);
      if (target) {
        void persistLocalDraftNow(target);
      }
    }, 2000);

    return () => {
      window.removeEventListener("pagehide", flushEmergencyDraft);
      window.removeEventListener("beforeunload", flushEmergencyDraft);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.clearInterval(intervalId);
    };
  }, [buildDraftSnapshot, persistLocalDraftNow]);

  // Detect unfinalized or unsaved local drafts when opening app (or unlocking E2EE)
  useEffect(() => {
    if (!authReady) return;
    if (user && (!e2eeKey || !cloudMeetingsLoaded)) return;

    const signature = `${user?.uid ?? "guest"}_${Boolean(e2eeKey)}`;
    if (draftCheckSignatureRef.current === signature) return;
    draftCheckSignatureRef.current = signature;

    void (async () => {
      const drafts = await loadAllLocalDrafts();
      if (drafts.length === 0) return;

      const currentOwner = user?.uid ?? "guest";
      const currentMeetings = meetingsRef.current;
      const qualifying: LocalDraftSnapshot[] = [];

      for (const draft of drafts) {
        if (draft.ownerId !== currentOwner && draft.ownerId !== "guest") {
          continue;
        }
        const existing = currentMeetings.find((m) => m.id === draft.meetingId);
        const hasAudio = Boolean(draft.audioChunks && draft.audioChunks.length > 0);
        const hasInterim = draft.interimText.trim().length > 0;
        const hasSubstantialNewContent =
          !existing &&
          (draft.content.transcript.trim().length > 0 ||
            draft.content.personalNotes.trim().length > 0 ||
            draft.content.summary.trim().length > 0 ||
            (draft.content.title.trim() !== "" &&
              draft.content.title !== "Rapat Baru" &&
              draft.content.title !== "Catatan Rapat Pertama Anda"));

        const differsFromStored =
          Boolean(existing) &&
          (draft.content.transcript !== existing!.content.transcript ||
            draft.content.personalNotes !== existing!.content.personalNotes ||
            draft.content.title !== existing!.content.title ||
            draft.content.summary !== existing!.content.summary ||
            draft.durationSeconds > existing!.durationSeconds);

        if (draft.wasRecording || hasAudio || hasInterim || hasSubstantialNewContent || differsFromStored) {
          qualifying.push(draft);
        } else {
          void deleteLocalDraft(draft.meetingId);
        }
      }

      if (qualifying.length > 0) {
        setRecoverableDrafts(qualifying);
      }
    })();
  }, [authReady, user, e2eeKey, cloudMeetingsLoaded]);

  const handleRecordingStateChange = useCallback(
    (meetingId: string, state: { isRecording: boolean; interimText: string }) => {
      const wasActiveSameMeeting =
        activeRecordingRef.current.isRecording && activeRecordingRef.current.meetingId === meetingId;
      activeRecordingRef.current = {
        meetingId: state.isRecording ? meetingId : "",
        isRecording: state.isRecording,
        interimText: state.interimText,
      };
      if (state.isRecording) {
        const target = meetingsRef.current.find((m) => m.id === meetingId);
        if (target) {
          if (!wasActiveSameMeeting) {
            void clearDraftAudioChunks(meetingId).then(() => persistLocalDraftNow(target));
          } else {
            saveLocalDraftSync(buildDraftSnapshot(target));
          }
        }
      }
    },
    [buildDraftSnapshot, persistLocalDraftNow]
  );

  const handleAutoSaveAudioChunk = useCallback(
    (meeting: MeetingNoteRecord, chunk: Blob, mimeType: string) => {
      void appendDraftAudioChunk(meeting.id, chunk, mimeType, buildDraftSnapshot(meeting));
    },
    [buildDraftSnapshot]
  );

  const handleCleanRecordingStop = useCallback(
    (meetingId: string) => {
      activeRecordingRef.current = { meetingId: "", isRecording: false, interimText: "" };
      const target = meetingsRef.current.find((m) => m.id === meetingId);
      if (user && e2eeKeyRef.current && target) {
        void saveMeetingToCloud(target);
      } else {
        void deleteLocalDraft(meetingId);
      }
    },
    [user, saveMeetingToCloud]
  );

  const handleRestoreDraft = async (draft: LocalDraftSnapshot) => {
    const baseTranscript = draft.content.transcript.trim();
    const interim = draft.interimText.trim();
    const mergedTranscript =
      interim && !baseTranscript.endsWith(interim)
        ? baseTranscript
          ? `${baseTranscript}\n${interim}`
          : interim
        : draft.content.transcript;

    const restoredRecord: MeetingNoteRecord = {
      id: draft.meetingId,
      ownerId: user?.uid ?? draft.ownerId ?? "guest",
      encryptedPayload: "",
      encryptionIv: "",
      language: draft.language || "auto",
      durationSeconds: draft.durationSeconds,
      calendarEventId: draft.calendarEventId,
      meetingDate: draft.meetingDate || new Date().toISOString(),
      isArchived: false,
      createdAtIso: draft.meetingDate || new Date().toISOString(),
      updatedAtIso: new Date().toISOString(),
      content: {
        ...draft.content,
        transcript: mergedTranscript,
      },
    };

    if (draft.audioChunks && draft.audioChunks.length > 0) {
      const audioBundle = await combineAudioChunksToPayload(
        draft.audioChunks,
        draft.audioMimeType
      );
      if (audioBundle) {
        setRecoveredAudioById((prev) => ({
          ...prev,
          [draft.meetingId]: audioBundle,
        }));
      }
    }

    setMeetings((prev) => {
      const exists = prev.some((m) => m.id === restoredRecord.id);
      if (exists) {
        return prev.map((m) => (m.id === restoredRecord.id ? restoredRecord : m));
      }
      return [restoredRecord, ...prev];
    });
    setSelectedMeetingId(restoredRecord.id);
    setActiveNav("notes");

    if (user && e2eeKeyRef.current) {
      await saveMeetingToCloud(restoredRecord);
    }

    await deleteLocalDraft(draft.meetingId);
    setRecoverableDrafts((prev) => prev.filter((d) => d.meetingId !== draft.meetingId));
    setAutoSaveAtById((prev) => ({
      ...prev,
      [restoredRecord.id]: new Date().toISOString(),
    }));
    setSmartAlertBanner(
      `Draf "${restoredRecord.content.title || "Rapat Tanpa Judul"}" berhasil dipulihkan.`
    );
  };

  const handleDiscardDraft = async (meetingId: string) => {
    await deleteLocalDraft(meetingId);
    setRecoverableDrafts((prev) => prev.filter((d) => d.meetingId !== meetingId));
  };

  const handleCreateNewMeeting = async (
    overrides?: Partial<MeetingDecryptedContent> & { calendarEventId?: string; meetingDate?: string },
    language?: string
  ) => {
    const newNote = createEmptyMeeting(user?.uid ?? "guest", { ...overrides, language });
    setMeetings((prev) => [newNote, ...prev]);
    setSelectedMeetingId(newNote.id);
    setActiveNav("notes");
    setMobileSidebarOpen(false);
    if (user && e2eeKeyRef.current) {
      await saveMeetingToCloud(newNote);
    }
  };

  const handleOpenQuickRecordMode = async (forceNew = false) => {
    const current = meetingsRef.current.find((m) => m.id === selectedMeetingIdRef.current);
    const isReusableEmpty =
      !forceNew &&
      current &&
      !current.decryptionError &&
      current.durationSeconds === 0 &&
      !current.content.transcript.trim() &&
      !current.content.summary.trim() &&
      (!current.content.title.trim() ||
        current.content.title === "Rapat Baru" ||
        current.content.title === "Catatan Rapat Pertama Anda");

    if (isReusableEmpty && current) {
      const updated: MeetingNoteRecord = {
        ...current,
        updatedAtIso: new Date().toISOString(),
        content: {
          ...current.content,
          title: formatQuickMeetingTitle(),
        },
      };
      setMeetings((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
      setSelectedMeetingId(updated.id);
      if (user && e2eeKeyRef.current) {
        void saveMeetingToCloud(updated);
      }
    } else {
      const newNote = createEmptyMeeting(user?.uid ?? "guest", {
        title: formatQuickMeetingTitle(),
      });
      setMeetings((prev) => [newNote, ...prev]);
      setSelectedMeetingId(newNote.id);
      if (user && e2eeKeyRef.current) {
        void saveMeetingToCloud(newNote);
      }
    }

    setActiveNav("notes");
    setMobileSidebarOpen(false);
    setIsQuickMode(true);
    setQuickAutoStartNonce((n) => n + 1);
  };

  // Handle PWA Manifest shortcut URLs (?action=new, ?tab=...) once app is ready
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    if (params.has("tab") && !params.has("action")) {
      params.delete("tab");
      const next = params.toString();
      window.history.replaceState({}, "", `${window.location.pathname}${next ? `?${next}` : ""}${window.location.hash}`);
    }
  }, []);

  useEffect(() => {
    if (!pendingNewShortcutRef.current || !authReady) return;
    if (user && (!e2eeKey || !cloudMeetingsLoaded)) return;
    pendingNewShortcutRef.current = false;
    const params = new URLSearchParams(window.location.search);
    params.delete("action");
    params.delete("tab");
    const next = params.toString();
    window.history.replaceState({}, "", `${window.location.pathname}${next ? `?${next}` : ""}${window.location.hash}`);
    void handleCreateNewMeeting();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authReady, user, e2eeKey, cloudMeetingsLoaded]);

  const handleUpdateMeeting = (updated: MeetingNoteRecord) => {
    setMeetings((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));

    // Immediate local draft protection during active recording or before cloud debounce flushes
    if (activeRecordingRef.current.isRecording && activeRecordingRef.current.meetingId === updated.id) {
      saveLocalDraftSync(buildDraftSnapshot(updated));
    }
    if (draftDebounceRef.current) {
      window.clearTimeout(draftDebounceRef.current);
    }
    draftDebounceRef.current = window.setTimeout(() => {
      void persistLocalDraftNow(updated);
    }, 350);

    if (user && e2eeKeyRef.current) {
      if (saveDebounceRef.current) {
        window.clearTimeout(saveDebounceRef.current);
      }
      saveDebounceRef.current = window.setTimeout(() => {
        saveDebounceRef.current = null;
        void saveMeetingToCloud(updated);
      }, 700);
    }
  };

  const handleDeleteMeeting = async (meetingId: string) => {
    if (draftDebounceRef.current) {
      window.clearTimeout(draftDebounceRef.current);
      draftDebounceRef.current = null;
    }
    if (saveDebounceRef.current) {
      window.clearTimeout(saveDebounceRef.current);
      saveDebounceRef.current = null;
    }
    void deleteLocalDraft(meetingId);
    void deleteLocalRecording(meetingId);
    setRecoverableDrafts((prev) => prev.filter((d) => d.meetingId !== meetingId));
    setMeetings((prev) => {
      const next = prev.filter((m) => m.id !== meetingId);
      if (selectedMeetingId === meetingId) {
        setSelectedMeetingId(next[0]?.id ?? "");
      }
      return next;
    });
    if (user) {
      try {
        await deleteDoc(doc(db, "users", user.uid, "meetings", meetingId));
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, `users/${user.uid}/meetings/${meetingId}`);
      }
    }
  };

  const applyAiSummaryToMeeting = useCallback(
    async (meetingId: string, data: AiSummaryResponsePayload) => {
      const target = meetingsRef.current.find((m) => m.id === meetingId);
      if (!target) return;

      const isDefaultTitle =
        !target.content.title.trim() ||
        target.content.title === "Rapat Baru" ||
        target.content.title === "Catatan Rapat Pertama Anda";

      const updated: MeetingNoteRecord = {
        ...target,
        updatedAtIso: new Date().toISOString(),
        content: {
          ...target.content,
          title: isDefaultTitle && data.suggestedTitle ? data.suggestedTitle : target.content.title,
          summary: data.summary ?? target.content.summary,
          keyPoints: Array.isArray(data.keyPoints) ? data.keyPoints : target.content.keyPoints,
          decisions: Array.isArray(data.decisions) ? data.decisions : target.content.decisions,
          actionItems: Array.isArray(data.actionItems)
            ? data.actionItems.map((a) => ({
                id: crypto.randomUUID(),
                task: a.task || "-",
                assignee: a.assignee || "Tim",
                dueDate: a.dueDate || "-",
                completed: false,
              }))
            : target.content.actionItems,
        },
      };

      setMeetings((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
      if (user && e2eeKeyRef.current) {
        await saveMeetingToCloud(updated);
      }
    },
    [user, saveMeetingToCloud]
  );

  const applyAiAnalysisToMeeting = useCallback(
    async (meetingId: string, data: AiAnalyzeResponsePayload) => {
      const target = meetingsRef.current.find((m) => m.id === meetingId);
      if (!target || !data.analysis) return;

      const updatedTranscript =
        data.transcribedText && !target.content.transcript.trim()
          ? data.transcribedText
          : target.content.transcript;

      const updated: MeetingNoteRecord = {
        ...target,
        updatedAtIso: new Date().toISOString(),
        content: {
          ...target.content,
          transcript: updatedTranscript,
          analysis: data.analysis,
        },
      };

      setMeetings((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
      if (user && e2eeKeyRef.current) {
        await saveMeetingToCloud(updated);
      }
    },
    [user, saveMeetingToCloud]
  );

  // Resume server-side background AI jobs (summary & evaluation) if the window was closed before completion
  useEffect(() => {
    let cancelled = false;
    let timerId: number | null = null;

    const checkPendingJobs = async () => {
      let pending: PendingAiJob[] = [];
      try {
        const raw = localStorage.getItem(LOCAL_PENDING_AI_JOBS_KEY);
        if (raw) {
          const parsed = JSON.parse(raw) as PendingAiJob[];
          if (Array.isArray(parsed)) pending = parsed;
        }
      } catch {
        pending = [];
      }
      if (pending.length === 0) return;

      const stillPending: PendingAiJob[] = [];
      for (const job of pending) {
        const targetExists = meetingsRef.current.some((m) => m.id === job.meetingId);
        if (!targetExists) {
          if (Date.now() - job.createdAt < 24 * 60 * 60 * 1000) {
            stillPending.push(job);
          }
          continue;
        }

        try {
          const resp = await fetch(`/api/background/jobs/${encodeURIComponent(job.jobId)}`);
          if (!resp.ok) {
            continue;
          }
          const payload = await safeParseJsonResponse<{
            kind?: "summarize" | "analyze";
            status: "running" | "done" | "error";
            result?: AiSummaryResponsePayload & AiAnalyzeResponsePayload;
            error?: string;
          }>(resp, "Gagal membaca status tugas latar belakang.");
          const jobKind = payload.kind ?? job.kind ?? "summarize";
          if (payload.status === "done" && payload.result) {
            if (jobKind === "analyze") {
              await applyAiAnalysisToMeeting(job.meetingId, payload.result);
              fireNotification(
                "Evaluasi Rekaman AI Selesai",
                "Hasil analisa kualitas & evaluasi rekaman telah diterapkan."
              );
            } else {
              await applyAiSummaryToMeeting(job.meetingId, payload.result);
              fireNotification(
                "Ringkasan AI Latar Belakang Selesai",
                "Ringkasan rapat telah siap dan otomatis diterapkan ke catatan Anda."
              );
            }
          } else if (payload.status === "running") {
            stillPending.push(job);
          }
        } catch {
          stillPending.push(job);
        }
      }

      try {
        if (stillPending.length === 0) {
          localStorage.removeItem(LOCAL_PENDING_AI_JOBS_KEY);
        } else {
          localStorage.setItem(LOCAL_PENDING_AI_JOBS_KEY, JSON.stringify(stillPending));
          if (!cancelled) {
            timerId = window.setTimeout(() => void checkPendingJobs(), 3000);
          }
        }
      } catch {
        // ignore storage errors
      }
    };

    void checkPendingJobs();
    return () => {
      cancelled = true;
      if (timerId) window.clearTimeout(timerId);
    };
  }, [
    meetings.length,
    user,
    e2eeKey,
    applyAiSummaryToMeeting,
    applyAiAnalysisToMeeting,
    fireNotification,
  ]);

  const handleAnalyzeRecording = async (
    meeting: MeetingNoteRecord,
    audio?: CapturedAudioPayload | null
  ) => {
    setAnalyzingMeetingId(meeting.id);
    try {
      let workingTranscript = meeting.content.transcript.trim();
      let localBlob: Blob | null = audio?.blob ?? null;
      let localMime = audio?.mimeType || "audio/webm";

      if (!localBlob) {
        const saved = await getLocalRecording(meeting.id);
        if (saved?.blob && saved.blob.size > 0) {
          localBlob = saved.blob;
          localMime = saved.mimeType;
        }
      }

      // If transcript is empty/sparse and local audio exists, transcribe locally in small safe chunks first
      if (workingTranscript.length < 10 && localBlob && localBlob.size > 0) {
        const chunkedText = await transcribeBlobInChunks(
          localBlob,
          localMime,
          meeting.language,
          (prog) => setSmartAlertBanner(prog.message),
          (chunkText) => {
            if (!chunkText) return;
            workingTranscript = workingTranscript
              ? `${workingTranscript}\n${chunkText}`
              : chunkText;
            const partialMeeting: MeetingNoteRecord = {
              ...meeting,
              updatedAtIso: new Date().toISOString(),
              content: { ...meeting.content, transcript: workingTranscript },
            };
            setMeetings((prev) =>
              prev.map((m) => (m.id === meeting.id ? partialMeeting : m))
            );
          }
        );
        setSmartAlertBanner(null);
        if (chunkedText && workingTranscript.length < chunkedText.length) {
          workingTranscript = chunkedText;
        }
        if (workingTranscript) {
          const updatedMeeting: MeetingNoteRecord = {
            ...meeting,
            updatedAtIso: new Date().toISOString(),
            content: { ...meeting.content, transcript: workingTranscript },
          };
          setMeetings((prev) =>
            prev.map((m) => (m.id === meeting.id ? updatedMeeting : m))
          );
          if (user && e2eeKeyRef.current) {
            void saveMeetingToCloud(updatedMeeting);
          }
        }
      }

      // Keep audio purely local if it exceeds safe single-request limit; analyze using transcript text instead
      let audioBase64ToSend: string | undefined;
      let audioMimeToSend: string | undefined;
      if (localBlob && localBlob.size <= MAX_DIRECT_AUDIO_BYTES) {
        audioBase64ToSend = audio?.base64 ?? (await blobToBase64(localBlob).catch(() => undefined));
        audioMimeToSend = extractBaseMimeType(localMime);
      } else if (!localBlob && audio?.base64 && audio.base64.length <= 3_000_000) {
        audioBase64ToSend = audio.base64;
        audioMimeToSend = extractBaseMimeType(audio.mimeType);
      }

      const enqueueResp = await fetch("/api/background/analyze-job", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          meetingId: meeting.id,
          transcript: workingTranscript,
          title: meeting.content.title,
          durationSeconds: meeting.durationSeconds,
          language: meeting.language,
          audioBase64: audioBase64ToSend,
          mimeType: audioMimeToSend,
        }),
      });

      const enqueueData = await safeParseJsonResponse<{
        jobId?: string;
        status?: "running" | "done" | "error";
        result?: AiAnalyzeResponsePayload;
        error?: string;
      }>(enqueueResp, "Gagal memulai evaluasi rekaman AI.");
      if (!enqueueResp.ok || !enqueueData.jobId) {
        throw new Error(enqueueData.error || "Gagal memulai evaluasi rekaman AI.");
      }

      if (enqueueData.status === "done" && enqueueData.result) {
        await applyAiAnalysisToMeeting(meeting.id, enqueueData.result);
        return;
      }

      const jobId = enqueueData.jobId;
      try {
        const existingRaw = localStorage.getItem(LOCAL_PENDING_AI_JOBS_KEY);
        const existing = existingRaw ? (JSON.parse(existingRaw) as PendingAiJob[]) : [];
        const nextPending: PendingAiJob[] = [
          ...existing.filter((j) => j.jobId !== jobId),
          { jobId, meetingId: meeting.id, kind: "analyze", createdAt: Date.now() },
        ];
        localStorage.setItem(LOCAL_PENDING_AI_JOBS_KEY, JSON.stringify(nextPending));
      } catch {
        // ignore
      }

      for (let attempt = 0; attempt < 60; attempt++) {
        await new Promise((r) => setTimeout(r, 1500));
        const statusResp = await fetch(`/api/background/jobs/${encodeURIComponent(jobId)}`);
        if (!statusResp.ok) {
          throw new Error("Status pekerjaan evaluasi rekaman tidak ditemukan.");
        }
        const jobStatus = await safeParseJsonResponse<{
          status: "running" | "done" | "error";
          result?: AiAnalyzeResponsePayload;
          error?: string;
        }>(statusResp, "Gagal membaca status evaluasi rekaman AI.");

        if (jobStatus.status === "done" && jobStatus.result) {
          await applyAiAnalysisToMeeting(meeting.id, jobStatus.result);
          try {
            const raw = localStorage.getItem(LOCAL_PENDING_AI_JOBS_KEY);
            if (raw) {
              const filtered = (JSON.parse(raw) as PendingAiJob[]).filter((j) => j.jobId !== jobId);
              if (filtered.length === 0) localStorage.removeItem(LOCAL_PENDING_AI_JOBS_KEY);
              else localStorage.setItem(LOCAL_PENDING_AI_JOBS_KEY, JSON.stringify(filtered));
            }
          } catch {
            // ignore
          }
          return;
        }
        if (jobStatus.status === "error") {
          throw new Error(jobStatus.error || "Gagal mengevaluasi rekaman.");
        }
      }
      throw new Error("Analisa rekaman masih berjalan di server dan akan diterapkan otomatis.");
    } catch (err) {
      setSmartAlertBanner(
        err instanceof Error ? err.message : "Gagal mengevaluasi rekaman dengan AI."
      );
    } finally {
      setAnalyzingMeetingId(null);
    }
  };

  const handleSummarizeAi = async (meeting: MeetingNoteRecord) => {
    setIsSummarizing(true);
    try {
      const enqueueResp = await fetch("/api/background/summarize-job", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          meetingId: meeting.id,
          transcript: meeting.content.transcript,
          title: meeting.content.title,
          outputLanguage: meeting.language === "en" ? "en" : "id",
        }),
      });

      const enqueueData = await safeParseJsonResponse<{
        jobId?: string;
        status?: "running" | "done" | "error";
        result?: AiSummaryResponsePayload;
        error?: string;
      }>(enqueueResp, "Gagal memulai ringkasan AI.");
      if (!enqueueResp.ok || !enqueueData.jobId) {
        throw new Error(enqueueData.error || "Gagal memulai ringkasan AI.");
      }

      if (enqueueData.status === "done" && enqueueData.result) {
        await applyAiSummaryToMeeting(meeting.id, enqueueData.result);
        return;
      }

      const jobId = enqueueData.jobId;
      try {
        const existingRaw = localStorage.getItem(LOCAL_PENDING_AI_JOBS_KEY);
        const existing = existingRaw ? (JSON.parse(existingRaw) as PendingAiJob[]) : [];
        const nextPending = [
          ...existing.filter((j) => j.jobId !== jobId),
          { jobId, meetingId: meeting.id, createdAt: Date.now() },
        ];
        localStorage.setItem(LOCAL_PENDING_AI_JOBS_KEY, JSON.stringify(nextPending));
      } catch {
        // ignore
      }

      // Poll until completion (if user closes window, server finishes and resume effect applies on reopen)
      for (let attempt = 0; attempt < 60; attempt++) {
        await new Promise((r) => setTimeout(r, 1500));
        const statusResp = await fetch(`/api/background/jobs/${encodeURIComponent(jobId)}`);
        if (!statusResp.ok) {
          throw new Error("Status pekerjaan ringkasan AI tidak ditemukan.");
        }
        const jobStatus = await safeParseJsonResponse<{
          status: "running" | "done" | "error";
          result?: AiSummaryResponsePayload;
          error?: string;
        }>(statusResp, "Gagal membaca status ringkasan AI.");

        if (jobStatus.status === "done" && jobStatus.result) {
          await applyAiSummaryToMeeting(meeting.id, jobStatus.result);
          try {
            const raw = localStorage.getItem(LOCAL_PENDING_AI_JOBS_KEY);
            if (raw) {
              const filtered = (JSON.parse(raw) as PendingAiJob[]).filter((j) => j.jobId !== jobId);
              if (filtered.length === 0) localStorage.removeItem(LOCAL_PENDING_AI_JOBS_KEY);
              else localStorage.setItem(LOCAL_PENDING_AI_JOBS_KEY, JSON.stringify(filtered));
            }
          } catch {
            // ignore
          }
          return;
        }
        if (jobStatus.status === "error") {
          throw new Error(jobStatus.error || "Gagal meringkas rapat dengan AI.");
        }
      }
      throw new Error("Proses ringkasan masih berjalan di server dan akan diterapkan otomatis.");
    } catch (err) {
      setSmartAlertBanner(
        err instanceof Error ? err.message : "Gagal meringkas catatan dengan AI."
      );
    } finally {
      setIsSummarizing(false);
    }
  };

  const handleExportGoogleDocs = async (meeting: MeetingNoteRecord) => {
    const token = getWorkspaceAccessToken();
    if (!token) {
      throw new Error("Akses Google Workspace belum aktif. Silakan masuk ulang dengan Google.");
    }
    return exportMeetingToGoogleDocs(token, meeting);
  };

  const handleSyncToCalendar = async (meeting: MeetingNoteRecord) => {
    const token = getWorkspaceAccessToken();
    if (!token) {
      throw new Error("Akses Google Calendar belum aktif. Silakan masuk ulang dengan Google.");
    }
    if (meeting.calendarEventId) {
      await syncMeetingSummaryToCalendarEvent(token, meeting.calendarEventId, meeting);
    } else {
      const start = new Date(meeting.meetingDate);
      const end = new Date(start.getTime() + Math.max(30, Math.round(meeting.durationSeconds / 60)) * 60000);
      const created = await createCalendarFollowUpEvent(token, {
        summary: meeting.content.title || "Catatan Rapat Notulis",
        description: meeting.content.summary || meeting.content.transcript.slice(0, 1500),
        startIso: start.toISOString(),
        endIso: end.toISOString(),
      });
      handleUpdateMeeting({ ...meeting, calendarEventId: created.id });
    }
    void loadCalendarEvents(token);
  };

  const handleCreateLocationReminder = async (input: {
    title: string;
    locationName: string;
    meetingId?: string;
    latitude: number;
    longitude: number;
    radiusMeters: number;
    triggerOn: "arrive" | "leave";
  }) => {
    const id = crypto.randomUUID();
    const nowIso = new Date().toISOString();
    const newItem: LocationReminderItem = {
      id,
      ownerId: user?.uid ?? "guest",
      title: input.title,
      locationName: input.locationName,
      meetingId: input.meetingId,
      latitude: input.latitude,
      longitude: input.longitude,
      radiusMeters: input.radiusMeters,
      triggerOn: input.triggerOn,
      isActive: true,
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
    };

    if (!user) {
      setLocationReminders((prev) => [newItem, ...prev]);
      return;
    }

    const docRef = doc(db, "users", user.uid, "locationReminders", id);
    try {
      const payload: Record<string, unknown> = {
        id,
        ownerId: user.uid,
        title: input.title,
        locationName: input.locationName,
        latitude: input.latitude,
        longitude: input.longitude,
        radiusMeters: input.radiusMeters,
        triggerOn: input.triggerOn,
        isActive: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (input.meetingId) {
        payload.meetingId = input.meetingId;
      }
      await setDoc(docRef, payload);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `users/${user.uid}/locationReminders/${id}`);
    }
  };

  const handleUpdateLocationReminder = async (input: {
    id: string;
    title: string;
    locationName: string;
    meetingId?: string;
    latitude: number;
    longitude: number;
    radiusMeters: number;
    triggerOn: "arrive" | "leave";
  }) => {
    const nowIso = new Date().toISOString();
    if (!user) {
      setLocationReminders((prev) =>
        prev.map((r) =>
          r.id === input.id
            ? {
                ...r,
                title: input.title,
                locationName: input.locationName,
                meetingId: input.meetingId,
                latitude: input.latitude,
                longitude: input.longitude,
                radiusMeters: input.radiusMeters,
                triggerOn: input.triggerOn,
                updatedAtIso: nowIso,
              }
            : r
        )
      );
      return;
    }

    const docRef = doc(db, "users", user.uid, "locationReminders", input.id);
    try {
      await updateDoc(docRef, {
        title: input.title,
        locationName: input.locationName,
        meetingId: input.meetingId ? input.meetingId : deleteField(),
        latitude: input.latitude,
        longitude: input.longitude,
        radiusMeters: input.radiusMeters,
        triggerOn: input.triggerOn,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(
        err,
        OperationType.UPDATE,
        `users/${user.uid}/locationReminders/${input.id}`
      );
    }
  };

  const handleToggleLocationReminder = async (reminder: LocationReminderItem) => {
    if (!user) {
      setLocationReminders((prev) =>
        prev.map((r) => (r.id === reminder.id ? { ...r, isActive: !r.isActive } : r))
      );
      return;
    }
    const docRef = doc(db, "users", user.uid, "locationReminders", reminder.id);
    try {
      await updateDoc(docRef, {
        isActive: !reminder.isActive,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(
        err,
        OperationType.UPDATE,
        `users/${user.uid}/locationReminders/${reminder.id}`
      );
    }
  };

  const handleDeleteLocationReminder = async (id: string) => {
    if (!user) {
      setLocationReminders((prev) => prev.filter((r) => r.id !== id));
      return;
    }
    const docRef = doc(db, "users", user.uid, "locationReminders", id);
    try {
      await deleteDoc(docRef);
    } catch (err) {
      handleFirestoreError(
        err,
        OperationType.DELETE,
        `users/${user.uid}/locationReminders/${id}`
      );
    }
  };

  const handleEnableBrowserNotifications = async () => {
    if (typeof Notification === "undefined") {
      setSmartAlertBanner("Browser Anda tidak mendukung API notifikasi desktop.");
      return;
    }
    const permission = await Notification.requestPermission();
    setNotificationsEnabled(permission === "granted");
    if (permission === "granted") {
      fireNotification("Notifikasi Pintar Aktif", "Anda akan menerima pengingat jadwal rapat & lokasi.");
    }
  };

  const filteredMeetings = useMemo(() => {
    const q = globalSearchQuery.trim().toLowerCase();
    if (!q) return meetings;
    return meetings.filter((m) => {
      const c = m.content;
      return (
        c.title.toLowerCase().includes(q) ||
        c.summary.toLowerCase().includes(q) ||
        c.transcript.toLowerCase().includes(q) ||
        c.actionItems.some((a) => a.task.toLowerCase().includes(q))
      );
    });
  }, [meetings, globalSearchQuery]);

  const activeMeeting =
    meetings.find((m) => m.id === selectedMeetingId) ?? filteredMeetings[0] ?? null;

  if (isQuickMode && (!user || e2eeKey) && activeMeeting) {
    return (
      <>
        <QuickRecordMode
          meeting={activeMeeting}
          isDark={isDark}
          isSummarizing={isSummarizing}
          autoStartNonce={quickAutoStartNonce}
          autoSaveAtIso={autoSaveAtById[activeMeeting.id] ?? null}
          recoveredAudio={recoveredAudioById[activeMeeting.id] ?? null}
          onToggleTheme={() => setIsDark((d) => !d)}
          onExitToFullMode={() => {
            setIsQuickMode(false);
            setActiveNav("notes");
          }}
          onStartNewQuickMeeting={() => void handleOpenQuickRecordMode(true)}
          onUpdateMeeting={handleUpdateMeeting}
          onSummarizeAi={handleSummarizeAi}
          getDriveAccessToken={getWorkspaceAccessToken}
          onConnectGoogleDrive={handleConnectGoogleDrive}
          onOpenServerDiagnostics={() => {
            setIsQuickMode(false);
            setActiveNav("backup");
          }}
          onRequestConfirm={setConfirmRequest}
          onRecordingStateChange={handleRecordingStateChange}
          onAutoSaveAudioChunk={handleAutoSaveAudioChunk}
          onCleanRecordingStop={handleCleanRecordingStop}
        />
        <ConfirmDialog
          request={confirmRequest}
          onClose={() => setConfirmRequest(null)}
        />
        <OfflineIndicator />
      </>
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-[#F5F7FC] dark:bg-[#080C18] text-slate-900 dark:text-slate-100 relative overflow-x-hidden">
      {/* Subtle Modern Full-Colour Ambient Aura */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-x-0 top-0 h-72 bg-gradient-to-r from-sky-500/8 via-violet-500/8 to-rose-500/8 dark:from-sky-500/10 dark:via-indigo-500/10 dark:to-fuchsia-500/10 blur-3xl"
      />

      {/* Top Bar Contract: Exactly 3 Zones (Wordmark | 5 Single-Line Nav Links | 1 Primary CTA) */}
      <header className="sticky top-0 z-30 h-14 px-4 sm:px-6 flex items-center justify-between gap-8 bg-white/90 dark:bg-slate-900/90 backdrop-blur-md border-b border-slate-200/80 dark:border-slate-800">
        {/* Zone 1: Single Text Wordmark */}
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => setMobileSidebarOpen((v) => !v)}
            aria-label="Buka menu daftar rapat"
            className="lg:hidden p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <Menu className="w-5 h-5" />
          </button>
          <a
            href="#notes"
            onClick={(e) => {
              e.preventDefault();
              setActiveNav("notes");
            }}
            className="text-lg font-extrabold tracking-tight bg-gradient-to-r from-sky-600 via-indigo-600 to-violet-600 dark:from-sky-400 dark:via-indigo-400 dark:to-violet-400 bg-clip-text text-transparent whitespace-nowrap shrink-0"
          >
            Notulis
          </a>
        </div>

        {/* Zone 2: 5 Concise Single-Line Navigation Links */}
        <nav className="hidden md:flex items-center gap-6 text-sm font-medium">
          {(
            [
              { id: "notes", label: "Catatan", border: "border-sky-500" },
              { id: "analytics", label: "Analisis", border: "border-violet-500" },
              { id: "calendar", label: "Kalender", border: "border-emerald-500" },
              { id: "location", label: "Lokasi", border: "border-amber-500" },
              { id: "backup", label: "Cadangan", border: "border-indigo-500" },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveNav(item.id)}
              className={`py-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer border-b-2 ${
                activeNav === item.id
                  ? `${item.border} text-slate-900 dark:text-slate-100 font-semibold`
                  : "border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200"
              }`}
            >
              {item.label}
            </button>
          ))}
        </nav>

        {/* Zone 3: Quick Record Mode + New Meeting CTA */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void handleOpenQuickRecordMode(false)}
            className="inline-flex items-center gap-1.5 px-3 sm:px-3.5 py-2 text-xs font-semibold rounded-xl bg-gradient-to-r from-rose-500 to-red-600 text-white hover:brightness-110 transition-all whitespace-nowrap shrink-0 cursor-pointer"
            title="Buka Mode Ringkas dan langsung mulai merekam"
          >
            <Mic className="w-3.5 h-3.5" />
            <span>Mode Ringkas</span>
          </button>
          <button
            type="button"
            onClick={() => void handleCreateNewMeeting()}
            className="hidden sm:inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-xl bg-gradient-to-r from-sky-500 via-blue-600 to-indigo-600 text-white hover:brightness-110 transition-all whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Rapat Baru
          </button>
        </div>
      </header>

      {/* Mobile Navigation Strip */}
      <div className="md:hidden flex items-center justify-around border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 px-2 py-1.5 text-xs font-medium overflow-x-auto">
        {(
          [
            { id: "notes", label: "Catatan", Icon: FileText, activeCls: "bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300" },
            { id: "analytics", label: "Analisis", Icon: BarChart3, activeCls: "bg-violet-50 dark:bg-violet-950/60 text-violet-700 dark:text-violet-300" },
            { id: "calendar", label: "Kalender", Icon: Calendar, activeCls: "bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300" },
            { id: "location", label: "Lokasi", Icon: MapPin, activeCls: "bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300" },
            { id: "backup", label: "Cadangan", Icon: Cloud, activeCls: "bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300" },
          ] as const
        ).map(({ id, label, Icon, activeCls }) => (
          <button
            key={id}
            type="button"
            onClick={() => setActiveNav(id)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg whitespace-nowrap shrink-0 cursor-pointer ${
              activeNav === id ? activeCls : "text-slate-600 dark:text-slate-400"
            }`}
          >
            <Icon className="w-3.5 h-3.5" />
            {label}
          </button>
        ))}
      </div>

      {/* Smart Reminder / Location Notification Alert Banner */}
      {smartAlertBanner && (
        <div className="bg-gradient-to-r from-sky-600 via-indigo-600 to-violet-600 text-white px-4 sm:px-6 py-2.5 text-xs flex items-center justify-between gap-4 relative z-20">
          <div className="flex items-center gap-2">
            <Bell className="w-4 h-4 shrink-0" />
            <span>{smartAlertBanner}</span>
          </div>
          <button
            type="button"
            onClick={() => setSmartAlertBanner(null)}
            aria-label="Tutup notifikasi"
            className="p-1 rounded hover:bg-white/15 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Workspace Body: Sidebar + Main Viewport */}
      <div className="flex-1 flex relative z-10">
        {/* Sidebar: Search, Meeting List, Dark Mode, Cloud & E2EE Toolbar */}
        <aside
          className={`${
            mobileSidebarOpen ? "fixed inset-y-14 left-0 z-40 flex" : "hidden"
          } lg:static lg:flex w-72 shrink-0 flex-col bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800`}
        >
          {/* Workspace Utility Bar (Dark Mode, E2EE, Cloud Sync) */}
          <div className="p-4 border-b border-slate-100 dark:border-slate-800 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setIsDark((d) => !d)}
                className="inline-flex items-center gap-2 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                {isDark ? <Sun className="w-3.5 h-3.5 text-amber-400" /> : <Moon className="w-3.5 h-3.5" />}
                {isDark ? "Mode Terang" : "Mode Gelap"}
              </button>

              {user ? (
                <button
                  type="button"
                  onClick={() => {
                    setE2eeModalMode(
                      e2eeKey ? "manage" : userProfile?.e2eeEnabled ? "unlock" : "setup"
                    );
                    setE2eeModalOpen(true);
                  }}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
                    e2eeKey
                      ? "border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300"
                      : "border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300"
                  }`}
                >
                  {e2eeKey ? <ShieldCheck className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
                  {e2eeKey ? "E2EE Aktif" : "Buka E2EE"}
                </button>
              ) : (
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  Mode Lokal
                </span>
              )}
            </div>

            {!user ? (
              <div className="space-y-2">
                <GoogleSignInButton onClick={handleSignIn} label="Masuk & Sinkronkan Cloud" />
                <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
                  Masuk dengan Google untuk sinkronisasi real-time antarperangkat, Google Calendar, dan Google Docs.
                </p>
              </div>
            ) : (
              <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                <span className="truncate">{user.email}</span>
                <button
                  type="button"
                  onClick={() => void signOutUser()}
                  className="text-sky-600 dark:text-sky-400 hover:underline shrink-0 ml-2 cursor-pointer"
                >
                  Keluar
                </button>
              </div>
            )}

            <PWAInstallButton />

            {/* Global Text Search Across All Documents */}
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={globalSearchQuery}
                onChange={(e) => setGlobalSearchQuery(e.target.value)}
                placeholder="Cari di semua catatan..."
                className="w-full pl-8 pr-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500"
              />
            </div>
          </div>

          {/* Meeting Documents List */}
          <div className="flex-1 overflow-y-auto p-3 space-y-1">
            <div className="px-2 py-1 text-xs font-semibold text-slate-500 dark:text-slate-400 flex items-center justify-between">
              <span>Daftar Rapat</span>
              <span className="tabular-nums">{filteredMeetings.length}</span>
            </div>

            {filteredMeetings.length === 0 ? (
              <div className="px-3 py-6 text-center text-xs text-slate-500 dark:text-slate-400 space-y-2">
                <p>Tidak ada catatan yang cocok.</p>
                <button
                  type="button"
                  onClick={() => void handleCreateNewMeeting()}
                  className="text-sky-600 dark:text-sky-400 font-medium hover:underline cursor-pointer"
                >
                  + Buat Catatan Rapat Baru
                </button>
              </div>
            ) : (
              filteredMeetings.map((m) => {
                const isSelected = activeMeeting?.id === m.id && activeNav === "notes";
                const isRenaming = editingSidebarMeetingId === m.id;
                return (
                  <div
                    key={m.id}
                    className={`group flex items-start gap-1 px-2 py-2 rounded-xl transition-colors ${
                      isSelected
                        ? "bg-gradient-to-r from-sky-50 to-indigo-50 dark:from-sky-950/60 dark:to-indigo-950/50 text-indigo-950 dark:text-sky-100 border border-indigo-200/70 dark:border-indigo-800/60"
                        : "hover:bg-slate-50 dark:hover:bg-slate-800/60 text-slate-700 dark:text-slate-300 border border-transparent"
                    }`}
                  >
                    {isRenaming ? (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          const nextTitle = sidebarTitleDraft.trim();
                          handleUpdateMeeting({
                            ...m,
                            updatedAtIso: new Date().toISOString(),
                            content: { ...m.content, title: nextTitle },
                          });
                          setEditingSidebarMeetingId(null);
                          setSidebarTitleDraft("");
                        }}
                        className="flex-1 flex items-center gap-1 min-w-0"
                      >
                        <input
                          type="text"
                          value={sidebarTitleDraft}
                          onChange={(e) => setSidebarTitleDraft(e.target.value)}
                          autoFocus
                          placeholder="Judul rapat..."
                          className="flex-1 min-w-0 px-2 py-1 text-xs rounded-lg border border-sky-400 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500/40"
                        />
                        <button
                          type="submit"
                          aria-label="Simpan judul"
                          className="p-1 rounded bg-emerald-600 text-white hover:bg-emerald-700 shrink-0 cursor-pointer"
                        >
                          <Check className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingSidebarMeetingId(null);
                            setSidebarTitleDraft("");
                          }}
                          aria-label="Batal ubah judul"
                          className="p-1 rounded bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 shrink-0 cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </form>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedMeetingId(m.id);
                            setActiveNav("notes");
                            setMobileSidebarOpen(false);
                          }}
                          className="flex-1 min-w-0 text-left px-1 space-y-1 cursor-pointer"
                        >
                          <div className="text-xs font-semibold truncate">
                            {m.content.title || "Rapat Tanpa Judul"}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5 tabular-nums">
                            <span>
                              {new Date(m.meetingDate).toLocaleDateString("id-ID", {
                                day: "numeric",
                                month: "short",
                              })}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>{m.language.toUpperCase()}</span>
                            {m.content.summary && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="text-sky-600 dark:text-sky-400 font-medium">
                                  AI
                                </span>
                              </>
                            )}
                            {m.content.analysis && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="text-violet-600 dark:text-violet-400 font-semibold">
                                  {m.content.analysis.effectivenessScore}%
                                </span>
                              </>
                            )}
                          </div>
                        </button>
                        <div className="flex items-center gap-0.5 opacity-70 sm:opacity-0 sm:group-hover:opacity-100 focus-within:opacity-100 transition-opacity shrink-0">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setEditingSidebarMeetingId(m.id);
                              setSidebarTitleDraft(m.content.title);
                            }}
                            aria-label="Ubah judul rapat"
                            title="Ubah judul rapat"
                            className="p-1 rounded-md text-slate-400 hover:text-sky-600 dark:hover:text-sky-400 hover:bg-white/70 dark:hover:bg-slate-800 cursor-pointer"
                          >
                            <Pencil className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setConfirmRequest({
                                title: "Hapus Catatan Rapat?",
                                description: `Catatan "${m.content.title || "Rapat Tanpa Judul"}" akan dihapus permanen.`,
                                confirmLabel: "Hapus Catatan",
                                variant: "danger",
                                onConfirm: () => handleDeleteMeeting(m.id),
                              });
                            }}
                            aria-label="Hapus catatan rapat"
                            title="Hapus catatan rapat"
                            className="p-1 rounded-md text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </aside>

        {/* Main Content Viewport */}
        <main className="flex-1 min-w-0 p-4 sm:p-6 lg:p-8 max-w-6xl mx-auto w-full">
          <PWAInstallBanner />

          {(!user || e2eeKey) && recoverableDrafts.length > 0 && (
            <DraftRecoveryBanner
              drafts={recoverableDrafts}
              onRestoreDraft={handleRestoreDraft}
              onDiscardDraft={handleDiscardDraft}
            />
          )}

          {activeNav === "notes" && (
            <>
              {user && !e2eeKey ? (
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 max-w-lg mx-auto text-center space-y-4">
                  <div className="w-12 h-12 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center mx-auto">
                    <Lock className="w-6 h-6" />
                  </div>
                  <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                    {userProfile?.e2eeEnabled
                      ? "Brankas Catatan Terenkripsi Terkunci"
                      : "Lindungi Catatan dengan Enkripsi Ujung-ke-Ujung"}
                  </h2>
                  <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                    {userProfile?.e2eeEnabled
                      ? "Masukkan frasa sandi Anda untuk membuka dan mendekripsi seluruh catatan rapat yang tersinkron di cloud."
                      : "Atur frasa sandi privasi sekali saja agar catatan Anda dienkripsi AES-256-GCM sebelum disimpan ke cloud."}
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setE2eeModalMode(userProfile?.e2eeEnabled ? "unlock" : "setup");
                      setE2eeModalOpen(true);
                    }}
                    className="px-5 py-2.5 text-sm font-semibold rounded-lg bg-sky-600 text-white hover:bg-sky-700 transition-colors cursor-pointer"
                  >
                    {userProfile?.e2eeEnabled ? "Buka Brankas Sekarang" : "Atur Kunci Enkripsi"}
                  </button>
                </div>
              ) : activeMeeting ? (
                <MeetingDocumentView
                  meeting={activeMeeting}
                  isGoogleWorkspaceConnected={Boolean(user && hasWorkspaceToken)}
                  isSummarizing={isSummarizing}
                  isAnalyzing={analyzingMeetingId === activeMeeting.id}
                  autoSaveAtIso={autoSaveAtById[activeMeeting.id] ?? null}
                  recoveredAudio={recoveredAudioById[activeMeeting.id] ?? null}
                  onUpdateMeeting={handleUpdateMeeting}
                  onSummarizeAi={handleSummarizeAi}
                  onAnalyzeRecording={handleAnalyzeRecording}
                  getDriveAccessToken={getWorkspaceAccessToken}
                  onConnectGoogleDrive={handleConnectGoogleDrive}
                  onOpenServerDiagnostics={() => setActiveNav("backup")}
                  onExportGoogleDocs={handleExportGoogleDocs}
                  onSyncToCalendar={handleSyncToCalendar}
                  onDeleteMeeting={handleDeleteMeeting}
                  onRequestConfirm={setConfirmRequest}
                  onRecordingStateChange={handleRecordingStateChange}
                  onAutoSaveAudioChunk={handleAutoSaveAudioChunk}
                  onCleanRecordingStop={handleCleanRecordingStop}
                  onCreateFollowUpMeeting={handleCreateNewMeeting}
                />
              ) : (
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-10 max-w-lg mx-auto text-center space-y-4">
                  <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-sky-500 to-indigo-600 text-white flex items-center justify-center mx-auto">
                    <Mic className="w-6 h-6" />
                  </div>
                  <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                    Mulai Catatan Rapat Pertama Anda
                  </h2>
                  <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                    Rekam suara rapat secara langsung dalam berbagai bahasa, buat ringkasan serta evaluasi otomatis dengan AI, dan ekspor ke PDF, CSV, atau Google Docs.
                  </p>
                  <button
                    type="button"
                    onClick={() => void handleCreateNewMeeting()}
                    className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold rounded-xl bg-gradient-to-r from-sky-500 to-indigo-600 text-white hover:brightness-110 transition-all cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    Buat Rapat Baru
                  </button>
                </div>
              )}
            </>
          )}

          {activeNav === "analytics" && (
            <AnalyticsOverviewPanel
              meetings={meetings}
              analyzingMeetingId={analyzingMeetingId}
              onSelectMeetingForAnalysis={(id) => {
                setSelectedMeetingId(id);
                setActiveNav("notes");
              }}
              onQuickAnalyzeMeeting={(m) => handleAnalyzeRecording(m)}
            />
          )}

          {activeNav === "calendar" && (
            <CalendarPanel
              isSignedIn={Boolean(user)}
              accessToken={getWorkspaceAccessToken()}
              events={calendarEvents}
              isLoading={isCalendarLoading}
              notificationsEnabled={notificationsEnabled}
              onEnableNotifications={handleEnableBrowserNotifications}
              onRefreshEvents={() => loadCalendarEvents()}
              onSignIn={handleSignIn}
              onCreateNoteFromEvent={async (ev) => {
                await handleCreateNewMeeting({
                  title: ev.summary,
                  calendarEventId: ev.id,
                  meetingDate: ev.startIso,
                  participants: ev.attendees,
                  locationLabel: ev.location,
                  personalNotes: ev.description ? `Agenda Kalender:\n${ev.description}` : "",
                });
              }}
              onRequestConfirm={setConfirmRequest}
            />
          )}

          {activeNav === "location" && (
            <LocationRemindersPanel
              reminders={locationReminders}
              meetings={meetings}
              currentPosition={currentPosition}
              geoError={geoError}
              onCaptureCurrentLocation={handleCaptureCurrentLocation}
              onCreateReminder={handleCreateLocationReminder}
              onUpdateReminder={handleUpdateLocationReminder}
              onToggleReminder={handleToggleLocationReminder}
              onDeleteReminder={handleDeleteLocationReminder}
              onTestTrigger={(rem) =>
                fireNotification(
                  `Pengingat Lokasi: ${rem.locationName}`,
                  rem.title
                )
              }
              onRequestConfirm={setConfirmRequest}
            />
          )}

          {activeNav === "backup" && (
            <BackupSettingsPanel
              isSignedIn={Boolean(user)}
              hasWorkspaceToken={hasWorkspaceToken}
              userEmail={user?.email ?? null}
              profile={userProfile}
              e2eeUnlocked={Boolean(e2eeKey)}
              e2eeFingerprint={e2eeFingerprint}
              meetings={meetings}
              isBackingUp={isBackingUp}
              bgStatus={bgStatus}
              wakeLockEnabled={wakeLockEnabled}
              onToggleWakeLock={setWakeLockEnabled}
              onSignIn={handleSignIn}
              onSignOut={signOutUser}
              onOpenE2EEModal={() => {
                setE2eeModalMode(
                  e2eeKey ? "manage" : userProfile?.e2eeEnabled ? "unlock" : "setup"
                );
                setE2eeModalOpen(true);
              }}
              onToggleAutoDriveBackup={async (enabled) => {
                if (!user) return;
                const userDocRef = doc(db, "users", user.uid);
                try {
                  await updateDoc(userDocRef, {
                    autoDriveBackup: enabled,
                    updatedAt: serverTimestamp(),
                  });
                } catch (err) {
                  handleFirestoreError(err, OperationType.UPDATE, `users/${user.uid}`);
                }
              }}
              onManualDriveBackup={() => performDriveBackup(meetings)}
              onRequestConfirm={setConfirmRequest}
            />
          )}
        </main>
      </div>

      {/* E2EE Vault Modal */}
      <E2EEVaultModal
        isOpen={e2eeModalOpen}
        mode={e2eeModalMode}
        fingerprint={e2eeFingerprint}
        onSetupPassphrase={handleSetupE2EE}
        onUnlockPassphrase={handleUnlockE2EE}
        onLockVault={handleLockVault}
        onClose={() => setE2eeModalOpen(false)}
      />

      {/* Explicit Confirmation Modal for Workspace Writes & Deletions */}
      <ConfirmDialog
        request={confirmRequest}
        onClose={() => setConfirmRequest(null)}
      />

      {/* Offline Status Banner */}
      <OfflineIndicator />
    </div>
  );
}
