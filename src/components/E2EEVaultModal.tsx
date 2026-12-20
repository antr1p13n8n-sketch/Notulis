import { useState } from "react";
import { KeyRound, Lock, RefreshCw, ShieldCheck, X } from "lucide-react";
import { generateStrongPassphrase } from "../lib/crypto";

interface E2EEVaultModalProps {
  isOpen: boolean;
  mode: "setup" | "unlock" | "manage";
  fingerprint: string | null;
  onSetupPassphrase: (passphrase: string, rememberOnDevice: boolean) => Promise<void>;
  onUnlockPassphrase: (passphrase: string, rememberOnDevice: boolean) => Promise<boolean>;
  onLockVault: () => void;
  onClose: () => void;
}

export function E2EEVaultModal({
  isOpen,
  mode,
  fingerprint,
  onSetupPassphrase,
  onUnlockPassphrase,
  onLockVault,
  onClose,
}: E2EEVaultModalProps) {
  const [passphrase, setPassphrase] = useState("");
  const [rememberOnDevice, setRememberOnDevice] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);

  if (!isOpen) return null;

  const handleGenerate = () => {
    setPassphrase(generateStrongPassphrase());
    setError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (passphrase.trim().length < 6) {
      setError("Frasa sandi minimal 6 karakter agar enkripsi kuat.");
      return;
    }

    setIsBusy(true);
    try {
      if (mode === "setup") {
        await onSetupPassphrase(passphrase.trim(), rememberOnDevice);
        setPassphrase("");
        onClose();
      } else if (mode === "unlock") {
        const ok = await onUnlockPassphrase(passphrase.trim(), rememberOnDevice);
        if (!ok) {
          setError("Frasa sandi tidak cocok dengan brankas enkripsi akun ini.");
        } else {
          setPassphrase("");
          onClose();
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal memproses kunci enkripsi.");
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="e2ee-modal-title"
    >
      <div className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5 shadow-xl">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="p-2.5 rounded-lg bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-400 shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h3
                id="e2ee-modal-title"
                className="text-base font-semibold text-slate-900 dark:text-slate-100"
              >
                {mode === "setup"
                  ? "Aktifkan Enkripsi Ujung-ke-Ujung (E2EE)"
                  : mode === "unlock"
                  ? "Buka Brankas Catatan Terenkripsi"
                  : "Keamanan & Kunci Privasi (E2EE)"}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                Seluruh judul, transkrip, dan ringkasan rapat dienkripsi AES-256-GCM langsung di perangkat Anda sebelum disinkronkan ke cloud.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup modal keamanan"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {mode === "manage" ? (
          <div className="space-y-4">
            <div className="p-4 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 space-y-2">
              <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                <span>Status Enkripsi</span>
                <span className="font-medium text-emerald-700 dark:text-emerald-400">
                  Aktif · AES-256-GCM + PBKDF2
                </span>
              </div>
              {fingerprint && (
                <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                  <span>Sidik Jari Kunci Perangkat</span>
                  <span className="font-mono text-slate-800 dark:text-slate-200">
                    {fingerprint}
                  </span>
                </div>
              )}
            </div>

            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              Server cloud dan penyimpanan Google Drive hanya menerima data terenkripsi. Gunakan frasa sandi yang sama saat membuka Notulis di perangkat lain.
            </p>

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => {
                  onLockVault();
                  onClose();
                }}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <Lock className="w-4 h-4" />
                Kunci Brankas Sekarang
              </button>
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-sm font-medium rounded-lg bg-sky-600 text-white hover:bg-sky-700 transition-colors cursor-pointer"
              >
                Selesai
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label
                  htmlFor="e2ee-passphrase-input"
                  className="text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Frasa Sandi Privasi
                </label>
                {mode === "setup" && (
                  <button
                    type="button"
                    onClick={handleGenerate}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-sky-600 dark:text-sky-400 hover:underline cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    Buat Frasa Acak
                  </button>
                )}
              </div>
              <div className="relative">
                <KeyRound className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  id="e2ee-passphrase-input"
                  type="text"
                  value={passphrase}
                  onChange={(e) => setPassphrase(e.target.value)}
                  placeholder="Contoh: meranti-cakrawala-pelita-482"
                  className="w-full pl-9 pr-3 py-2.5 text-sm font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500"
                  autoFocus
                />
              </div>
              {mode === "setup" && (
                <p className="text-xs text-amber-700 dark:text-amber-400">
                  Simpan frasa sandi ini di tempat aman. Kami tidak dapat memulihkan catatan jika frasa sandi hilang.
                </p>
              )}
            </div>

            <label className="flex items-center gap-2.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={rememberOnDevice}
                onChange={(e) => setRememberOnDevice(e.target.checked)}
                className="rounded border-slate-300 dark:border-slate-600 text-sky-600 focus:ring-sky-500"
              />
              Ingat kunci dekripsi di browser perangkat ini agar sinkronisasi otomatis tanpa mengetik ulang
            </label>

            {error && (
              <p className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 rounded-lg px-3 py-2">
                {error}
              </p>
            )}

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-sm font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                Tutup
              </button>
              <button
                type="submit"
                disabled={isBusy}
                className="px-4 py-2 text-sm font-medium rounded-lg bg-sky-600 text-white hover:bg-sky-700 transition-colors cursor-pointer disabled:opacity-60"
              >
                {isBusy
                  ? "Memproses Kunci..."
                  : mode === "setup"
                  ? "Simpan & Enkripsi Brankas"
                  : "Buka Brankas"}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
