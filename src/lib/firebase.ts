import { deleteApp, initializeApp } from "firebase/app";
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from "firebase/auth";
import {
  doc,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
} from "firebase/firestore";
import {
  getFirebaseConfigResolution,
  normalizeFirebaseConfig,
  validateFirebaseConfig,
  type EditableFirebaseConfig,
} from "./firebaseConfig";

const resolution = getFirebaseConfigResolution();
export const activeFirebaseConfig = resolution.config;
export const activeFirebaseConfigSource = resolution.source;

const firebaseInitOptions = {
  apiKey: activeFirebaseConfig.apiKey,
  authDomain: activeFirebaseConfig.authDomain,
  projectId: activeFirebaseConfig.projectId,
  storageBucket: activeFirebaseConfig.storageBucket || undefined,
  messagingSenderId: activeFirebaseConfig.messagingSenderId || undefined,
  appId: activeFirebaseConfig.appId,
  measurementId: activeFirebaseConfig.measurementId || undefined,
};

const app = initializeApp(firebaseInitOptions);
const dbCacheSettings = {
  localCache: persistentLocalCache({
    tabManager: persistentMultipleTabManager(),
  }),
};

const customDbId = activeFirebaseConfig.firestoreDatabaseId?.trim();

function createResilientFirestore() {
  try {
    return customDbId
      ? initializeFirestore(app, dbCacheSettings, customDbId)
      : initializeFirestore(app, dbCacheSettings);
  } catch (err) {
    console.warn("Firestore persistent cache unavailable, falling back to default:", err);
    return customDbId ? getFirestore(app, customDbId) : getFirestore(app);
  }
}

export const db = createResilientFirestore();
export const auth = getAuth(app);

export async function testFirebaseCandidateConfig(
  candidate: EditableFirebaseConfig
): Promise<{ ok: boolean; message: string }> {
  const normalized = normalizeFirebaseConfig(candidate);
  const check = validateFirebaseConfig(normalized);
  if (!check.valid) {
    return { ok: false, message: check.errors[0] };
  }

  const tempAppName = `notulis-config-test-${Date.now()}`;
  const tempApp = initializeApp(
    {
      apiKey: normalized.apiKey,
      authDomain: normalized.authDomain,
      projectId: normalized.projectId,
      storageBucket: normalized.storageBucket || undefined,
      messagingSenderId: normalized.messagingSenderId || undefined,
      appId: normalized.appId,
      measurementId: normalized.measurementId || undefined,
    },
    tempAppName
  );

  try {
    const tempAuth = getAuth(tempApp);
    if (!tempAuth.app.options.apiKey) {
      return { ok: false, message: "Konfigurasi Auth Firebase tidak valid." };
    }

    // 1. Check Firebase Authentication readiness via Identity Toolkit
    let authWarning = "";
    try {
      const continueUri =
        typeof window !== "undefined" ? window.location.origin : "http://localhost";
      const authProbeResp = await fetch(
        `https://identitytoolkit.googleapis.com/v1/accounts:createAuthUri?key=${encodeURIComponent(
          normalized.apiKey
        )}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            identifier: "probe@example.com",
            continueUri,
          }),
        }
      );
      if (!authProbeResp.ok) {
        const authErrJson = (await authProbeResp.json().catch(() => ({}))) as {
          error?: { message?: string };
        };
        const code = authErrJson.error?.message || "";
        if (code.includes("CONFIGURATION_NOT_FOUND")) {
          authWarning = `Firestore siap, tetapi Firebase Authentication belum diaktifkan di proyek "${normalized.projectId}". Buka Firebase Console → Authentication → klik "Get started" lalu aktifkan Google Sign-In.`;
        } else if (code.includes("API_KEY_INVALID")) {
          return {
            ok: false,
            message: `API Key Firebase ditolak oleh Google untuk proyek "${normalized.projectId}". Periksa kembali apiKey.`,
          };
        }
      }
    } catch {
      // Ignore network hiccup on auth probe; proceed with Firestore probe
    }

    // 2. Check Firestore reachability (non-destructive)
    const dbId = normalized.firestoreDatabaseId?.trim();
    const tempDb = dbId ? getFirestore(tempApp, dbId) : getFirestore(tempApp);
    await Promise.race([
      getDocFromServer(doc(tempDb, "test", "connection")),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("timeout")), 5000)
      ),
    ]);

    if (authWarning) {
      return { ok: false, message: authWarning };
    }
    return {
      ok: true,
      message: `Koneksi Firestore & Authentication berhasil ke proyek "${normalized.projectId}".`,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    // Permission denied means Firebase project & Firestore ARE reachable!
    if (msg.toLowerCase().includes("permission") || msg.toLowerCase().includes("missing or insufficient")) {
      return {
        ok: true,
        message: `Proyek "${normalized.projectId}" berhasil dijangkau (server Firestore merespons). Pastikan Authentication & Firestore Rules sudah aktif.`,
      };
    }
    if (msg === "timeout") {
      return {
        ok: false,
        message: `Waktu tunggu habis saat menghubungi "${normalized.projectId}". Periksa Project ID, Database ID, atau koneksi internet.`,
      };
    }
    if (msg.toLowerCase().includes("api key") || msg.toLowerCase().includes("invalid")) {
      return { ok: false, message: `API Key atau konfigurasi ditolak Firebase: ${msg}` };
    }
    return { ok: false, message: `Gagal menguji konfigurasi Firebase: ${msg}` };
  } finally {
    await deleteApp(tempApp).catch(() => {});
  }
}

export const WORKSPACE_SCOPES = [
  "https://www.googleapis.com/auth/calendar.events",
  "https://www.googleapis.com/auth/documents",
  "https://www.googleapis.com/auth/drive.file",
] as const;

const isAiStudioDefaultProject =
  activeFirebaseConfig.projectId === "gen-lang-client-0052944944";

const basicGoogleProvider = new GoogleAuthProvider();
basicGoogleProvider.setCustomParameters({
  prompt: "select_account",
});

const workspaceGoogleProvider = new GoogleAuthProvider();
for (const scope of WORKSPACE_SCOPES) {
  workspaceGoogleProvider.addScope(scope);
}
workspaceGoogleProvider.setCustomParameters({
  prompt: "select_account",
});

// Strictly in-memory OAuth access token cache (never stored in localStorage/sessionStorage)
let isSigningIn = false;
let cachedAccessToken: string | null = null;

export function getWorkspaceAccessToken(): string | null {
  return cachedAccessToken;
}

export function formatFirebaseAuthError(error: unknown): string {
  const code =
    typeof error === "object" && error !== null && "code" in error
      ? String((error as { code?: unknown }).code ?? "")
      : "";
  const rawMessage = error instanceof Error ? error.message : String(error ?? "");
  const projectId = activeFirebaseConfig.projectId || "proyek-anda";
  const host =
    typeof window !== "undefined" ? window.location.hostname : "domain-aplikasi-anda";

  if (code === "auth/configuration-not-found" || rawMessage.includes("CONFIGURATION_NOT_FOUND")) {
    return `Firebase Authentication belum diaktifkan di proyek "${projectId}". Buka Firebase Console → Authentication → klik "Get started" (Mulai), lalu aktifkan metode login Google dan tambahkan "${host}" ke Authorized domains.`;
  }
  if (code === "auth/operation-not-allowed") {
    return `Metode login Google belum diaktifkan di proyek "${projectId}". Buka Firebase Console → Authentication → Sign-in method → aktifkan Google.`;
  }
  if (code === "auth/unauthorized-domain") {
    return `Domain "${host}" belum diizinkan pada proyek "${projectId}". Tambahkan "${host}" di Firebase Console → Authentication → Settings → Authorized domains.`;
  }
  if (code === "auth/invalid-api-key" || rawMessage.includes("API_KEY_INVALID")) {
    return `API Key Firebase untuk proyek "${projectId}" tidak valid. Periksa kembali di menu Sinkronisasi & Cadangan → Konfigurasi Firebase.`;
  }
  if (code === "auth/popup-blocked") {
    return "Jendela pop-up login Google diblokir oleh browser. Izinkan pop-up untuk situs ini lalu coba lagi.";
  }
  if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request") {
    return "Jendela login Google ditutup sebelum proses masuk selesai.";
  }
  if (code === "auth/network-request-failed") {
    return "Koneksi internet ke server Firebase Auth terputus. Periksa jaringan Anda lalu coba lagi.";
  }
  return rawMessage || "Gagal masuk dengan Google.";
}

export function initFirebaseAuth(
  onUserState: (user: User | null, hasWorkspaceToken: boolean) => void
): () => void {
  return onAuthStateChanged(auth, (user) => {
    if (!user) {
      cachedAccessToken = null;
      onUserState(null, false);
      return;
    }
    if (!isSigningIn) {
      onUserState(user, Boolean(cachedAccessToken));
    }
  });
}

export async function signInWithGoogleWorkspace(options?: {
  includeWorkspaceScopes?: boolean;
}): Promise<{
  user: User;
  accessToken: string | null;
}> {
  isSigningIn = true;
  try {
    const useWorkspaceScopes =
      options?.includeWorkspaceScopes ?? isAiStudioDefaultProject;
    const selectedProvider = useWorkspaceScopes
      ? workspaceGoogleProvider
      : basicGoogleProvider;
    const result = await signInWithPopup(auth, selectedProvider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    cachedAccessToken = useWorkspaceScopes ? (credential?.accessToken ?? null) : null;
    return {
      user: result.user,
      accessToken: cachedAccessToken,
    };
  } finally {
    isSigningIn = false;
  }
}

export async function signOutUser(): Promise<void> {
  cachedAccessToken = null;
  await signOut(auth);
}

// Connection Validation on Boot
async function testConnection() {
  try {
    await getDocFromServer(doc(db, "test", "connection"));
  } catch (error) {
    if (error instanceof Error && error.message.includes("the client is offline")) {
      console.error("Please check your Firebase configuration.");
    }
  }
}
void testConnection();

export enum OperationType {
  CREATE = "create",
  UPDATE = "update",
  DELETE = "delete",
  LIST = "list",
  GET = "get",
  WRITE = "write",
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((p) => ({
          providerId: p.providerId,
          email: p.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error("Firestore Error: ", JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}
