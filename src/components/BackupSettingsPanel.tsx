import { Activity, Cloud, ExternalLink, FileSpreadsheet, HardDrive, KeyRound, Lock, RefreshCw, ShieldCheck } from "lucide-react";
import type { ConfirmDialogRequest, MeetingNoteRecord, UserVaultProfile } from "../types/meeting";
import { exportMeetingsToCsv } from "../lib/exporters";
import { GoogleSignInButton } from "./GoogleSignInButton";
import { PWAInstallButton } from "./PWAInstallButton";
import { FirebaseConfigCard } from "./FirebaseConfigCard";

interface BackupSettingsPanelProps {
  isSignedIn: boolean;
  hasWorkspaceToken: boolean;
  userEmail: string | null;
  profile: UserVaultProfile | null;
  e2eeUnlocked: boolean;
  e2eeFingerprint: string | null;
  meetings: MeetingNoteRecord[];
  isBackingUp: boolean;
  bgStatus: {
    swActive: boolean;
    periodicSyncSupported: boolean;
    backgroundSyncSupported: boolean;
  };
  wakeLockEnabled: boolean;
  onToggleWakeLock: (enabled: boolean) => void;
  onSignIn: () => Promise<void>;
  onSignOut: () => Promise<void>;
  onOpenE2EEModal: () => void;
  onToggleAutoDriveBackup: (enabled: boolean) => Promise<void>;
  onManualDriveBackup: () => Promise<void>;
  onRequestConfirm: (req: ConfirmDialogRequest) => void;
}

export function BackupSettingsPanel({
  isSignedIn,
  hasWorkspaceToken,
  userEmail,
  profile,
  e2eeUnlocked,
  e2eeFingerprint,
  meetings,
  isBackingUp,
  bgStatus,
  wakeLockEnabled,
  onToggleWakeLock,
  onSignIn,
  onSignOut,
  onOpenE2EEModal,
  onToggleAutoDriveBackup,
  onManualDriveBackup,
  onRequestConfirm,
}: BackupSettingsPanelProps) {
  const handleDriveBackupClick = () => {
    onRequestConfirm({
      title: "Cadangkan Brankas Terenkripsi ke Google Drive?",
      description: `Sebanyak ${meetings.length} catatan rapat terenkripsi (AES-256-GCM) akan disimpan ke berkas "Notulis-E2EE-Backup.json" di Google Drive Anda.`,
      confirmLabel: "Cadangkan Sekarang",
      onConfirm: onManualDriveBackup,
    });
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h2 className="text-xl font-semibold text-slate-900 dark:text-slate-100">
          Sinkronisasi Cloud, Enkripsi &amp; Mode Latar Belakang
        </h2>
        <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
          Kelola sinkronisasi antarperangkat real-time, kunci privasi ujung-ke-ujung, mode latar belakang (PWA), dan cadangan Google Drive.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        {/* Background Execution & Standalone PWA Card */}
        <div className="md:col-span-2 bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-2xl overflow-hidden">
          <div className="h-1 bg-gradient-to-r from-sky-500 via-indigo-500 to-emerald-500" />
          <div className="p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="p-2.5 rounded-xl bg-gradient-to-br from-sky-500 to-indigo-600 text-white shrink-0">
                <Activity className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Berjalan di Latar Belakang &amp; Aplikasi Mandiri (PWA)
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed max-w-2xl">
                  Service Worker, penyimpanan offline IndexedDB, antrean sinkronisasi latar belakang, notifikasi jadwal, dan proses ringkasan AI di server tetap berjalan meskipun jendela aplikasi ditutup. Pasang sebagai aplikasi mandiri agar Notulis terpisah dari tab browser biasa.
                </p>
              </div>
            </div>

            <div className="shrink-0">
              <PWAInstallButton compact />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/70 text-xs space-y-1">
              <div className="text-slate-500 dark:text-slate-400">Service Worker</div>
              <div className="font-medium text-emerald-700 dark:text-emerald-400">
                {bgStatus.swActive ? "Aktif (Offline & Notifikasi)" : "Menyiapkan..."}
              </div>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/70 text-xs space-y-1">
              <div className="text-slate-500 dark:text-slate-400">Sinkronisasi Latar Belakang</div>
              <div className="font-medium text-slate-800 dark:text-slate-200">
                {bgStatus.backgroundSyncSupported ? "Didukung Browser" : "Sinkronisasi Otomatis Saat Buka"}
              </div>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/70 text-xs space-y-1">
              <div className="text-slate-500 dark:text-slate-400">Pemeriksaan Pengingat Berkala</div>
              <div className="font-medium text-slate-800 dark:text-slate-200">
                {bgStatus.periodicSyncSupported ? "Aktif di Latar Belakang" : "Aktif via Notifikasi & Server"}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
            <label className="inline-flex items-center gap-2.5 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={wakeLockEnabled}
                onChange={(e) => onToggleWakeLock(e.target.checked)}
                className="rounded border-slate-300 dark:border-slate-600 text-sky-600 focus:ring-sky-500"
              />
              Jaga perangkat tetap menyala selama aplikasi terbuka (Screen Wake Lock)
            </label>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              Catatan: Perekaman mikrofon langsung tetap memerlukan jendela aplikasi atau PWA terbuka demi keamanan browser.
            </span>
          </div>
          </div>
        </div>

        {/* Account & Real-Time Cloud Sync Card */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-2xl p-5 space-y-4">
          <div className="flex items-start gap-3">
            <div className="p-2.5 rounded-xl bg-gradient-to-br from-cyan-500 to-blue-600 text-white shrink-0">
              <Cloud className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Sinkronisasi Cloud Real-Time
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
                Setiap catatan dan tugas tersinkron otomatis di semua perangkat yang masuk dengan akun Google Anda.
              </p>
            </div>
          </div>

          {isSignedIn ? (
            <div className="space-y-3 pt-1">
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/70 text-xs space-y-1">
                <div className="text-slate-500 dark:text-slate-400">Akun Terhubung</div>
                <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
                  {userEmail || "Pengguna Google"}
                </div>
                <div className="text-emerald-700 dark:text-emerald-400 font-medium">
                  Sinkronisasi Cloud Aktif
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {!hasWorkspaceToken && (
                  <GoogleSignInButton onClick={onSignIn} label="Segarkan Akses Google Workspace" />
                )}
                <button
                  type="button"
                  onClick={() => void onSignOut()}
                  className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  Keluar Akun
                </button>
              </div>
            </div>
          ) : (
            <div className="pt-2">
              <GoogleSignInButton onClick={onSignIn} label="Masuk untuk Sinkronisasi Cloud" />
            </div>
          )}
        </div>

        {/* End-to-End Encryption Card */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-2xl p-5 space-y-4">
          <div className="flex items-start gap-3">
            <div className="p-2.5 rounded-xl bg-gradient-to-br from-emerald-500 to-teal-600 text-white shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Enkripsi Ujung-ke-Ujung (E2EE)
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
                Catatan dienkripsi AES-256-GCM sebelum meninggalkan browser. Hanya pemegang frasa sandi yang dapat membacanya.
              </p>
            </div>
          </div>

          <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/70 text-xs space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-slate-500 dark:text-slate-400">Status Brankas</span>
              <span
                className={`font-medium ${
                  e2eeUnlocked
                    ? "text-emerald-700 dark:text-emerald-400"
                    : "text-amber-700 dark:text-amber-400"
                }`}
              >
                {e2eeUnlocked ? "Terbuka & Terenkripsi" : "Terkunci / Belum Diatur"}
              </span>
            </div>
            {e2eeFingerprint && (
              <div className="flex items-center justify-between">
                <span className="text-slate-500 dark:text-slate-400">Sidik Jari Kunci</span>
                <span className="font-mono text-slate-800 dark:text-slate-200">
                  {e2eeFingerprint}
                </span>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={onOpenE2EEModal}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            {e2eeUnlocked ? <KeyRound className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
            {e2eeUnlocked ? "Kelola Kunci Enkripsi" : "Atur / Buka Brankas E2EE"}
          </button>
        </div>

        {/* Google Drive Automatic Third-Party Cloud Backup */}
        <div className="md:col-span-2 bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="p-2.5 rounded-xl bg-gradient-to-br from-amber-500 to-orange-600 text-white shrink-0">
                <HardDrive className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Cadangan Otomatis Google Drive
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
                  Simpan salinan cadangan terenkripsi secara otomatis ke penyimpanan cloud Google Drive Anda (`Notulis-E2EE-Backup.json`).
                </p>
              </div>
            </div>

            <label className="inline-flex items-center gap-2.5 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={Boolean(profile?.autoDriveBackup)}
                disabled={!isSignedIn}
                onChange={(e) => void onToggleAutoDriveBackup(e.target.checked)}
                className="rounded border-slate-300 dark:border-slate-600 text-sky-600 focus:ring-sky-500"
              />
              Aktifkan Cadangan Otomatis
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
            <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums space-y-0.5">
              <div>
                Cadangan terakhir:{" "}
                <span className="text-slate-800 dark:text-slate-200 font-medium">
                  {profile?.lastBackupAt
                    ? new Date(profile.lastBackupAt).toLocaleString("id-ID")
                    : "Belum pernah dicadangkan"}
                </span>
              </div>
              {profile?.driveBackupFileId && (
                <a
                  href={`https://drive.google.com/file/d/${profile.driveBackupFileId}/view`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-sky-600 dark:text-sky-400 hover:underline"
                >
                  Lihat file cadangan di Google Drive
                  <ExternalLink className="w-3 h-3" />
                </a>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => exportMeetingsToCsv(meetings, "notulis-semua-rapat.csv")}
                disabled={meetings.length === 0}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer disabled:opacity-50"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                Ekspor Semua ke CSV
              </button>

              <button
                type="button"
                onClick={handleDriveBackupClick}
                disabled={!isSignedIn || !hasWorkspaceToken || isBackingUp}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-xl bg-gradient-to-r from-sky-500 via-blue-600 to-indigo-600 text-white hover:brightness-110 transition-all cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isBackingUp ? "animate-spin" : ""}`} />
                {isBackingUp ? "Mencadangkan..." : "Cadangkan ke Drive Sekarang"}
              </button>
            </div>
          </div>
        </div>

        {/* Editable Firebase API Key & Vercel Deployment Guide */}
        <FirebaseConfigCard onRequestConfirm={onRequestConfirm} />
      </div>
    </div>
  );
}
