import { useState } from "react";
import {
  Check,
  CheckCircle2,
  Code2,
  Copy,
  Database,
  ExternalLink,
  Eye,
  EyeOff,
  Flame,
  Globe,
  Loader2,
  RotateCcw,
  Save,
  ShieldAlert,
} from "lucide-react";
import {
  activeFirebaseConfig,
  activeFirebaseConfigSource,
  testFirebaseCandidateConfig,
} from "../lib/firebase";
import {
  clearCustomFirebaseConfig,
  formatVercelEnvSnippet,
  getFallbackFirebaseConfig,
  normalizeFirebaseConfig,
  parseFirebaseSnippet,
  saveCustomFirebaseConfig,
  validateFirebaseConfig,
  type EditableFirebaseConfig,
} from "../lib/firebaseConfig";
import type { ConfirmDialogRequest } from "../types/meeting";

interface FirebaseConfigCardProps {
  onRequestConfirm: (req: ConfirmDialogRequest) => void;
}

const SOURCE_LABELS = {
  custom: {
    text: "Kustom (Tersimpan di Browser)",
    color: "text-amber-700 dark:text-amber-400",
  },
  env: {
    text: "Variabel Environment (Vercel)",
    color: "text-emerald-700 dark:text-emerald-400",
  },
  default: {
    text: "Bawaan Aplikasi",
    color: "text-sky-700 dark:text-sky-400",
  },
} as const;

export function FirebaseConfigCard({ onRequestConfirm }: FirebaseConfigCardProps) {
  const [form, setForm] = useState<EditableFirebaseConfig>({
    apiKey: activeFirebaseConfig.apiKey,
    authDomain: activeFirebaseConfig.authDomain,
    projectId: activeFirebaseConfig.projectId,
    storageBucket: activeFirebaseConfig.storageBucket,
    messagingSenderId: activeFirebaseConfig.messagingSenderId,
    appId: activeFirebaseConfig.appId,
    firestoreDatabaseId: activeFirebaseConfig.firestoreDatabaseId ?? "",
    measurementId: activeFirebaseConfig.measurementId ?? "",
  });
  const [showApiKey, setShowApiKey] = useState(false);
  const [showSnippetBox, setShowSnippetBox] = useState(false);
  const [snippetInput, setSnippetInput] = useState("");
  const [isTesting, setIsTesting] = useState(false);
  const [copiedEnv, setCopiedEnv] = useState(false);
  const [copiedHost, setCopiedHost] = useState(false);
  const [feedback, setFeedback] = useState<{
    kind: "success" | "error" | "info";
    message: string;
  } | null>(null);

  const sourceMeta = SOURCE_LABELS[activeFirebaseConfigSource];

  const updateField = (key: keyof EditableFirebaseConfig, value: string) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    setFeedback(null);
  };

  const handleApplySnippet = () => {
    try {
      const parsed = parseFirebaseSnippet(snippetInput);
      setForm((prev) => ({
        ...prev,
        ...parsed,
        firestoreDatabaseId: parsed.firestoreDatabaseId ?? prev.firestoreDatabaseId ?? "",
        measurementId: parsed.measurementId ?? prev.measurementId ?? "",
      }));
      setShowSnippetBox(false);
      setSnippetInput("");
      setFeedback({
        kind: "info",
        message:
          "Konfigurasi berhasil dibaca ke formulir. Klik 'Uji Koneksi' atau 'Simpan & Terapkan'.",
      });
    } catch (err) {
      setFeedback({
        kind: "error",
        message: err instanceof Error ? err.message : "Gagal membaca potongan konfigurasi.",
      });
    }
  };

  const handleTestConnection = async () => {
    setIsTesting(true);
    setFeedback(null);
    try {
      const result = await testFirebaseCandidateConfig(form);
      setFeedback({
        kind: result.ok ? "success" : "error",
        message: result.message,
      });
    } finally {
      setIsTesting(false);
    }
  };

  const handleSave = () => {
    const normalized = normalizeFirebaseConfig(form);
    const check = validateFirebaseConfig(normalized);
    if (!check.valid) {
      setFeedback({ kind: "error", message: check.errors[0] });
      return;
    }

    onRequestConfirm({
      title: "Simpan Konfigurasi Firebase Baru?",
      description: `Notulis akan menggunakan proyek Firebase "${normalized.projectId}"${
        normalized.firestoreDatabaseId
          ? ` (database: ${normalized.firestoreDatabaseId})`
          : " (database default)"
      } lalu memuat ulang halaman agar koneksi diperbarui. Pastikan Firestore Rules dan Authorized Domains sudah disiapkan di proyek tersebut.`,
      confirmLabel: "Simpan & Muat Ulang",
      onConfirm: () => {
        saveCustomFirebaseConfig(normalized);
        window.location.reload();
      },
    });
  };

  const handleReset = () => {
    const fallback = getFallbackFirebaseConfig();
    onRequestConfirm({
      title: "Reset ke Konfigurasi Bawaan?",
      description: `Pengaturan Firebase kustom di browser ini akan dihapus dan aplikasi kembali ke proyek "${fallback.config.projectId}" (${SOURCE_LABELS[fallback.source].text}).`,
      confirmLabel: "Reset & Muat Ulang",
      variant: "danger",
      onConfirm: () => {
        clearCustomFirebaseConfig();
        window.location.reload();
      },
    });
  };

  const handleCopyVercelEnv = async () => {
    const text = formatVercelEnvSnippet(form);
    try {
      await navigator.clipboard.writeText(text);
      setCopiedEnv(true);
      setFeedback({
        kind: "success",
        message:
          "Variabel VITE_FIREBASE_* disalin. Tempel di Vercel Dashboard → Settings → Environment Variables.",
      });
      window.setTimeout(() => setCopiedEnv(false), 2500);
    } catch {
      setFeedback({
        kind: "error",
        message: "Gagal menyalin otomatis. Salin secara manual dari kolom formulir.",
      });
    }
  };

  const currentHost =
    typeof window !== "undefined" ? window.location.hostname : "";
  const safeConsoleProjectId = encodeURIComponent(
    form.projectId.trim() || activeFirebaseConfig.projectId || ""
  );

  const handleCopyCurrentHost = async () => {
    if (!currentHost) return;
    try {
      await navigator.clipboard.writeText(currentHost);
      setCopiedHost(true);
      setFeedback({
        kind: "success",
        message: `Domain "${currentHost}" disalin. Tempel di Firebase Console → Authentication → Settings → Authorized domains.`,
      });
      window.setTimeout(() => setCopiedHost(false), 2500);
    } catch {
      setFeedback({
        kind: "error",
        message: `Salin domain ini secara manual: ${currentHost}`,
      });
    }
  };

  return (
    <div className="md:col-span-2 space-y-5">
      {/* Editable Firebase API Key & Project Config Card */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-2xl overflow-hidden">
        <div className="h-1 bg-gradient-to-r from-amber-500 via-orange-500 to-rose-500" />
        <div className="p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="p-2.5 rounded-xl bg-gradient-to-br from-amber-500 to-orange-600 text-white shrink-0">
                <Flame className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Konfigurasi &amp; API Key Firebase (Dapat Diedit)
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed max-w-2xl">
                  Ubah proyek Firebase tujuan langsung dari sini atau gunakan variabel environment{" "}
                  <span className="font-mono text-[11px]">VITE_FIREBASE_*</span> saat online di
                  Vercel. Perubahan lokal tersimpan di browser ini saja.
                </p>
                <p className="text-[11px] mt-1.5 text-slate-500 dark:text-slate-400">
                  Sumber aktif:{" "}
                  <span className={`font-semibold ${sourceMeta.color}`}>{sourceMeta.text}</span> ·
                  Proyek:{" "}
                  <span className="font-mono font-medium text-slate-800 dark:text-slate-200">
                    {activeFirebaseConfig.projectId || "-"}
                  </span>
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setShowSnippetBox((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 hover:bg-amber-100/80 dark:hover:bg-amber-900/40 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Code2 className="w-3.5 h-3.5" />
              {showSnippetBox ? "Tutup Impor Snippet" : "Tempel Snippet Firebase"}
            </button>
          </div>

          {showSnippetBox && (
            <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-2.5">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-200">
                Tempel JSON atau potongan kode <code className="font-mono">firebaseConfig</code> dari Firebase Console:
              </label>
              <textarea
                value={snippetInput}
                onChange={(e) => setSnippetInput(e.target.value)}
                rows={5}
                placeholder={`const firebaseConfig = {\n  apiKey: "AIza...",\n  authDomain: "proyek-anda.firebaseapp.com",\n  projectId: "proyek-anda",\n  appId: "1:123456:web:abcdef"\n};`}
                className="w-full p-2.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setShowSnippetBox(false);
                    setSnippetInput("");
                  }}
                  className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={handleApplySnippet}
                  disabled={!snippetInput.trim()}
                  className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-amber-600 text-white hover:bg-amber-700 transition-colors cursor-pointer disabled:opacity-50"
                >
                  Isi Otomatis ke Form
                </button>
              </div>
            </div>
          )}

          {/* Editable Form Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 pt-1">
            <div className="space-y-1 sm:col-span-2">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                API Key Firebase <span className="text-rose-500">*</span>
              </label>
              <div className="relative">
                <input
                  type={showApiKey ? "text" : "password"}
                  value={form.apiKey}
                  onChange={(e) => updateField("apiKey", e.target.value)}
                  placeholder="AIza..."
                  autoComplete="off"
                  className="w-full pr-10 px-3 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500"
                />
                <button
                  type="button"
                  onClick={() => setShowApiKey((v) => !v)}
                  aria-label={showApiKey ? "Sembunyikan API Key" : "Tampilkan API Key"}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                >
                  {showApiKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Project ID <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                value={form.projectId}
                onChange={(e) => updateField("projectId", e.target.value)}
                placeholder="proyek-notulis-anda"
                className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Auth Domain <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                value={form.authDomain}
                onChange={(e) => updateField("authDomain", e.target.value)}
                placeholder="proyek-notulis-anda.firebaseapp.com"
                className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                App ID <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                value={form.appId}
                onChange={(e) => updateField("appId", e.target.value)}
                placeholder="1:1234567890:web:abcdef..."
                className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Firestore Database ID{" "}
                <span className="font-normal text-slate-400">(kosongkan untuk default)</span>
              </label>
              <input
                type="text"
                value={form.firestoreDatabaseId ?? ""}
                onChange={(e) => updateField("firestoreDatabaseId", e.target.value)}
                placeholder="(default)"
                className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Storage Bucket
              </label>
              <input
                type="text"
                value={form.storageBucket}
                onChange={(e) => updateField("storageBucket", e.target.value)}
                placeholder="proyek-notulis-anda.firebasestorage.app"
                className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Messaging Sender ID
              </label>
              <input
                type="text"
                value={form.messagingSenderId}
                onChange={(e) => updateField("messagingSenderId", e.target.value)}
                placeholder="1234567890"
                className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500"
              />
            </div>
          </div>

          <div className="flex flex-col gap-2 p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50 text-[11px] text-slate-600 dark:text-slate-400">
            <div className="flex items-start gap-2">
              <ShieldAlert className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <span>
                Konfigurasi web Firebase bersifat publik di browser dan dilindungi oleh{" "}
                <strong>Firestore Security Rules</strong> serta daftar <strong>Authorized Domains</strong>.
                Jangan pernah memasukkan <code className="font-mono">GEMINI_API_KEY</code> di form ini—simpan{" "}
                <code className="font-mono">GEMINI_API_KEY</code> hanya di Environment Variables server Vercel.
              </span>
            </div>
            {safeConsoleProjectId && (
              <div className="flex flex-wrap items-center gap-3 pl-6">
                <a
                  href={`https://console.firebase.google.com/project/${safeConsoleProjectId}/authentication/providers`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-semibold text-amber-700 dark:text-amber-300 hover:underline"
                >
                  Buka Authentication ({form.projectId.trim() || activeFirebaseConfig.projectId})
                  <ExternalLink className="w-3 h-3" />
                </a>
                {currentHost && (
                  <button
                    type="button"
                    onClick={() => void handleCopyCurrentHost()}
                    className="inline-flex items-center gap-1 font-medium text-sky-700 dark:text-sky-400 hover:underline cursor-pointer"
                  >
                    {copiedHost ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                    {copiedHost
                      ? "Domain tersalin"
                      : `Salin domain: ${currentHost}`}
                  </button>
                )}
              </div>
            )}
          </div>

          {feedback && (
            <div
              className={`flex items-center gap-2 px-3.5 py-2.5 rounded-xl border text-xs ${
                feedback.kind === "success"
                  ? "bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300"
                  : feedback.kind === "error"
                    ? "bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300"
                    : "bg-sky-50 dark:bg-sky-950/40 border-sky-200 dark:border-sky-800 text-sky-800 dark:text-sky-300"
              }`}
            >
              {feedback.kind === "success" && <CheckCircle2 className="w-4 h-4 shrink-0" />}
              <span>{feedback.message}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleReset}
                disabled={activeFirebaseConfigSource !== "custom"}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer disabled:opacity-40"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reset ke Bawaan
              </button>

              <button
                type="button"
                onClick={() => void handleCopyVercelEnv()}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                {copiedEnv ? (
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                {copiedEnv ? "Tersalin!" : "Salin .env Vercel"}
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void handleTestConnection()}
                disabled={isTesting}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/40 transition-colors cursor-pointer disabled:opacity-50"
              >
                {isTesting ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Database className="w-3.5 h-3.5" />
                )}
                {isTesting ? "Menguji..." : "Uji Koneksi"}
              </button>

              <button
                type="button"
                onClick={handleSave}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-xl bg-gradient-to-r from-amber-500 via-orange-500 to-rose-500 text-white hover:brightness-110 transition-all cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                Simpan &amp; Terapkan
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Vercel Online Deployment Guide Card */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-2xl p-5 space-y-3">
        <div className="flex items-start gap-3">
          <div className="p-2.5 rounded-xl bg-gradient-to-br from-slate-800 to-slate-950 dark:from-slate-100 dark:to-slate-300 text-white dark:text-slate-900 shrink-0">
            <Globe className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Siap Online di Vercel
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
              Aplikasi ini sudah dilengkapi konfigurasi <code className="font-mono">vercel.json</code> dan
              fungsi serverless API agar seluruh fitur AI dan PWA berjalan langsung di Vercel.
            </p>
          </div>
        </div>

        <ol className="space-y-2 text-xs text-slate-700 dark:text-slate-300 list-decimal pl-5 leading-relaxed">
          <li>
            Sinkronkan / push kode proyek ini ke repositori <strong>GitHub</strong>, lalu impor repositori tersebut di{" "}
            <strong>vercel.com</strong>.
          </li>
          <li>
            Di <strong>Vercel → Project Settings → Environment Variables</strong>, wajib tambahkan{" "}
            <code className="font-mono font-semibold">GEMINI_API_KEY</code> (server-side) dan opsional tempel hasil tombol{" "}
            <strong>Salin .env Vercel</strong> di atas.
          </li>
          <li>
            Setelah domain Vercel aktif (misalnya <code className="font-mono">notulis-anda.vercel.app</code>), tambahkan domain tersebut ke{" "}
            <strong>Firebase Console → Authentication → Settings → Authorized domains</strong> agar login Google berjalan lancar.
          </li>
          <li>
            Pastikan <strong>Firestore Security Rules</strong> sudah terpasang pada proyek Firebase Anda. Transkripsi audio di Vercel otomatis memakai mode unggah/rekam cepat (<code className="font-mono">/api/transcribe-audio</code>) karena serverless Vercel tidak mendukung WebSocket persisten.
          </li>
        </ol>
      </div>
    </div>
  );
}
