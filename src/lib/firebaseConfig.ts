import defaultFirebaseConfigJson from "../../firebase-applet-config.json";

export interface EditableFirebaseConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket: string;
  messagingSenderId: string;
  appId: string;
  firestoreDatabaseId?: string;
  measurementId?: string;
  oAuthClientId?: string;
}

export type FirebaseConfigSource = "custom" | "env" | "default";

export const CUSTOM_FIREBASE_CONFIG_KEY = "notulis_custom_firebase_config_v1";

const DEFAULT_CONFIG: EditableFirebaseConfig = {
  apiKey: String(defaultFirebaseConfigJson.apiKey ?? ""),
  authDomain: String(defaultFirebaseConfigJson.authDomain ?? ""),
  projectId: String(defaultFirebaseConfigJson.projectId ?? ""),
  storageBucket: String(defaultFirebaseConfigJson.storageBucket ?? ""),
  messagingSenderId: String(defaultFirebaseConfigJson.messagingSenderId ?? ""),
  appId: String(defaultFirebaseConfigJson.appId ?? ""),
  firestoreDatabaseId: String(
    (defaultFirebaseConfigJson as { firestoreDatabaseId?: string }).firestoreDatabaseId ?? ""
  ),
  measurementId: String(
    (defaultFirebaseConfigJson as { measurementId?: string }).measurementId ?? ""
  ),
  oAuthClientId: String(
    (defaultFirebaseConfigJson as { oAuthClientId?: string }).oAuthClientId ?? ""
  ),
};

function getEnvFirebaseConfig(): EditableFirebaseConfig | null {
  const apiKey = (import.meta.env.VITE_FIREBASE_API_KEY as string | undefined)?.trim();
  const authDomain = (import.meta.env.VITE_FIREBASE_AUTH_DOMAIN as string | undefined)?.trim();
  const projectId = (import.meta.env.VITE_FIREBASE_PROJECT_ID as string | undefined)?.trim();
  const appId = (import.meta.env.VITE_FIREBASE_APP_ID as string | undefined)?.trim();

  if (!apiKey || !authDomain || !projectId || !appId) {
    return null;
  }

  return {
    apiKey,
    authDomain,
    projectId,
    storageBucket: (import.meta.env.VITE_FIREBASE_STORAGE_BUCKET as string | undefined)?.trim() ?? "",
    messagingSenderId:
      (import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID as string | undefined)?.trim() ?? "",
    appId,
    firestoreDatabaseId:
      (import.meta.env.VITE_FIREBASE_DATABASE_ID as string | undefined)?.trim() ?? "",
    measurementId:
      (import.meta.env.VITE_FIREBASE_MEASUREMENT_ID as string | undefined)?.trim() ?? "",
  };
}

function sanitizeField(val: unknown, maxLen = 240): string {
  if (typeof val !== "string") return "";
  return val.trim().slice(0, maxLen);
}

export function normalizeFirebaseConfig(raw: Partial<EditableFirebaseConfig>): EditableFirebaseConfig {
  const dbIdRaw = sanitizeField(raw.firestoreDatabaseId, 128);
  return {
    apiKey: sanitizeField(raw.apiKey, 160),
    authDomain: sanitizeField(raw.authDomain, 200).replace(/^https?:\/\//i, "").replace(/\/+$/, ""),
    projectId: sanitizeField(raw.projectId, 120),
    storageBucket: sanitizeField(raw.storageBucket, 200),
    messagingSenderId: sanitizeField(raw.messagingSenderId, 80),
    appId: sanitizeField(raw.appId, 160),
    firestoreDatabaseId: dbIdRaw === "(default)" ? "" : dbIdRaw,
    measurementId: sanitizeField(raw.measurementId, 80),
    oAuthClientId: sanitizeField(raw.oAuthClientId, 200),
  };
}

export function validateFirebaseConfig(config: EditableFirebaseConfig): {
  valid: boolean;
  errors: string[];
} {
  const errors: string[] = [];
  if (!config.apiKey || config.apiKey.length < 10) {
    errors.push("API Key Firebase wajib diisi dengan benar.");
  }
  if (!config.authDomain || !config.authDomain.includes(".")) {
    errors.push("Auth Domain tidak valid (contoh: proyek-anda.firebaseapp.com).");
  }
  if (!config.projectId || !/^[a-z0-9-]+$/i.test(config.projectId)) {
    errors.push("Project ID hanya boleh berisi huruf, angka, dan tanda hubung (-).");
  }
  if (!config.appId || config.appId.length < 8) {
    errors.push("App ID Firebase wajib diisi.");
  }
  if (config.firestoreDatabaseId && !/^[a-zA-Z0-9._()-]+$/.test(config.firestoreDatabaseId)) {
    errors.push("Database ID mengandung karakter yang tidak valid.");
  }
  return { valid: errors.length === 0, errors };
}

export function loadCustomFirebaseConfig(): EditableFirebaseConfig | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(CUSTOM_FIREBASE_CONFIG_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<EditableFirebaseConfig>;
    const normalized = normalizeFirebaseConfig(parsed);
    if (!validateFirebaseConfig(normalized).valid) return null;
    return normalized;
  } catch {
    return null;
  }
}

export function getFirebaseConfigResolution(): {
  config: EditableFirebaseConfig;
  source: FirebaseConfigSource;
} {
  const custom = loadCustomFirebaseConfig();
  if (custom) {
    return { config: custom, source: "custom" };
  }
  const envCfg = getEnvFirebaseConfig();
  if (envCfg) {
    return { config: envCfg, source: "env" };
  }
  return { config: normalizeFirebaseConfig(DEFAULT_CONFIG), source: "default" };
}

export function getFallbackFirebaseConfig(): {
  config: EditableFirebaseConfig;
  source: Exclude<FirebaseConfigSource, "custom">;
} {
  const envCfg = getEnvFirebaseConfig();
  if (envCfg) {
    return { config: envCfg, source: "env" };
  }
  return { config: normalizeFirebaseConfig(DEFAULT_CONFIG), source: "default" };
}

export function saveCustomFirebaseConfig(config: EditableFirebaseConfig): void {
  const normalized = normalizeFirebaseConfig(config);
  const check = validateFirebaseConfig(normalized);
  if (!check.valid) {
    throw new Error(check.errors[0]);
  }
  window.localStorage.setItem(CUSTOM_FIREBASE_CONFIG_KEY, JSON.stringify(normalized));
}

export function clearCustomFirebaseConfig(): void {
  window.localStorage.removeItem(CUSTOM_FIREBASE_CONFIG_KEY);
}

/**
 * Safely parses either JSON or a Firebase Console JS object literal snippet
 * (e.g. `const firebaseConfig = { apiKey: "...", projectId: "..." };`)
 * without using eval() or Function().
 */
export function parseFirebaseSnippet(input: string): Partial<EditableFirebaseConfig> {
  const text = input.trim();
  if (!text) {
    throw new Error("Teks konfigurasi kosong.");
  }

  // Try strict JSON first
  try {
    const parsed = JSON.parse(text) as Record<string, unknown>;
    if (parsed && typeof parsed === "object") {
      return extractKnownFields(parsed);
    }
  } catch {
    // Fall through to safe regex key/value extraction
  }

  const keys: Array<keyof EditableFirebaseConfig> = [
    "apiKey",
    "authDomain",
    "projectId",
    "storageBucket",
    "messagingSenderId",
    "appId",
    "firestoreDatabaseId",
    "databaseId" as keyof EditableFirebaseConfig,
    "measurementId",
    "oAuthClientId",
  ];

  const result: Record<string, string> = {};
  for (const key of keys) {
    const pattern = new RegExp(`["']?${key}["']?\\s*:\\s*["']([^"'\\r\\n]+)["']`);
    const match = text.match(pattern);
    if (match?.[1]) {
      const targetKey = key === ("databaseId" as keyof EditableFirebaseConfig) ? "firestoreDatabaseId" : key;
      result[targetKey] = match[1].trim();
    }
  }

  if (Object.keys(result).length === 0) {
    throw new Error(
      "Tidak ditemukan properti Firebase yang dikenali. Tempel JSON atau potongan kode firebaseConfig dari Firebase Console."
    );
  }
  return result as Partial<EditableFirebaseConfig>;
}

function extractKnownFields(obj: Record<string, unknown>): Partial<EditableFirebaseConfig> {
  return {
    apiKey: typeof obj.apiKey === "string" ? obj.apiKey : undefined,
    authDomain: typeof obj.authDomain === "string" ? obj.authDomain : undefined,
    projectId: typeof obj.projectId === "string" ? obj.projectId : undefined,
    storageBucket: typeof obj.storageBucket === "string" ? obj.storageBucket : undefined,
    messagingSenderId:
      typeof obj.messagingSenderId === "string" ? obj.messagingSenderId : undefined,
    appId: typeof obj.appId === "string" ? obj.appId : undefined,
    firestoreDatabaseId:
      typeof obj.firestoreDatabaseId === "string"
        ? obj.firestoreDatabaseId
        : typeof obj.databaseId === "string"
          ? obj.databaseId
          : undefined,
    measurementId: typeof obj.measurementId === "string" ? obj.measurementId : undefined,
    oAuthClientId: typeof obj.oAuthClientId === "string" ? obj.oAuthClientId : undefined,
  };
}

export function formatVercelEnvSnippet(config: EditableFirebaseConfig): string {
  const normalized = normalizeFirebaseConfig(config);
  const lines = [
    `VITE_FIREBASE_API_KEY=${normalized.apiKey}`,
    `VITE_FIREBASE_AUTH_DOMAIN=${normalized.authDomain}`,
    `VITE_FIREBASE_PROJECT_ID=${normalized.projectId}`,
    `VITE_FIREBASE_STORAGE_BUCKET=${normalized.storageBucket}`,
    `VITE_FIREBASE_MESSAGING_SENDER_ID=${normalized.messagingSenderId}`,
    `VITE_FIREBASE_APP_ID=${normalized.appId}`,
  ];
  if (normalized.firestoreDatabaseId) {
    lines.push(`VITE_FIREBASE_DATABASE_ID=${normalized.firestoreDatabaseId}`);
  }
  if (normalized.measurementId) {
    lines.push(`VITE_FIREBASE_MEASUREMENT_ID=${normalized.measurementId}`);
  }
  return lines.join("\n");
}
