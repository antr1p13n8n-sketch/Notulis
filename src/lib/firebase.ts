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
export const db = customDbId
  ? initializeFirestore(app, dbCacheSettings, customDbId)
  : initializeFirestore(app, dbCacheSettings);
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
    const dbId = normalized.firestoreDatabaseId?.trim();
    const tempDb = dbId ? getFirestore(tempApp, dbId) : getFirestore(tempApp);
    // Non-destructive connectivity probe with short timeout
    await Promise.race([
      getDocFromServer(doc(tempDb, "test", "connection")),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("timeout")), 5000)
      ),
    ]);
    return {
      ok: true,
      message: `Koneksi berhasil ke proyek "${normalized.projectId}".`,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    // Permission denied means Firebase project & Firestore ARE reachable!
    if (msg.toLowerCase().includes("permission") || msg.toLowerCase().includes("missing or insufficient")) {
      return {
        ok: true,
        message: `Proyek "${normalized.projectId}" berhasil dijangkau (server Firestore merespons). Pastikan Firestore Rules sudah diterapkan.`,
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

const provider = new GoogleAuthProvider();
for (const scope of WORKSPACE_SCOPES) {
  provider.addScope(scope);
}
provider.setCustomParameters({
  prompt: "select_account",
});

// Strictly in-memory OAuth access token cache (never stored in localStorage/sessionStorage)
let isSigningIn = false;
let cachedAccessToken: string | null = null;

export function getWorkspaceAccessToken(): string | null {
  return cachedAccessToken;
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

export async function signInWithGoogleWorkspace(): Promise<{
  user: User;
  accessToken: string | null;
}> {
  isSigningIn = true;
  try {
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    cachedAccessToken = credential?.accessToken ?? null;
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
