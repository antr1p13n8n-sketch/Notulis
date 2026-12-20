import { useEffect, useState } from "react";
import {
  CheckCircle2,
  Download,
  ExternalLink,
  Laptop,
  Share,
  Smartphone,
  X,
} from "lucide-react";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}

export type InstallPlatform = "pc" | "android" | "ios";

const BANNER_DISMISS_KEY = "notulis_install_banner_dismissed_v1";

function detectPlatform(): InstallPlatform {
  if (typeof navigator === "undefined") return "pc";
  const ua = navigator.userAgent.toLowerCase();
  const isIPadDesktopMode =
    navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1;
  if (/iphone|ipad|ipod/.test(ua) || isIPadDesktopMode) {
    return "ios";
  }
  if (/android/.test(ua)) {
    return "android";
  }
  return "pc";
}

function checkIsStandalone(): boolean {
  if (typeof window === "undefined") return false;
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    window.matchMedia("(display-mode: window-controls-overlay)").matches ||
    (window.navigator as unknown as { standalone?: boolean }).standalone === true
  );
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState<boolean>(checkIsStandalone);
  const [platform] = useState<InstallPlatform>(detectPlatform);
  const [isInIframe] = useState<boolean>(() => {
    try {
      return window.self !== window.top;
    } catch {
      return true;
    }
  });

  useEffect(() => {
    const standaloneQuery = window.matchMedia("(display-mode: standalone)");
    const updateStandalone = () => setIsInstalled(checkIsStandalone());
    updateStandalone();
    standaloneQuery.addEventListener?.("change", updateStandalone);

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const handleAppInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    window.addEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
    window.addEventListener("appinstalled", handleAppInstalled);

    return () => {
      standaloneQuery.removeEventListener?.("change", updateStandalone);
      window.removeEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
      window.removeEventListener("appinstalled", handleAppInstalled);
    };
  }, []);

  const install = async () => {
    if (!deferredPrompt) return false;
    try {
      await deferredPrompt.prompt();
      const { outcome } = await deferredPrompt.userChoice;
      if (outcome === "accepted") {
        setIsInstalled(true);
        setDeferredPrompt(null);
        return true;
      }
    } catch {
      return false;
    }
    return false;
  };

  return {
    isInstallable: Boolean(deferredPrompt),
    isInstalled,
    isIOS: platform === "ios",
    platform,
    isInIframe,
    install,
  };
}

function InstallGuideModal({
  initialPlatform,
  isInIframe,
  onClose,
}: {
  initialPlatform: InstallPlatform;
  isInIframe: boolean;
  onClose: () => void;
}) {
  const [selectedTab, setSelectedTab] =
    useState<InstallPlatform>(initialPlatform);

  const openUrl =
    typeof window !== "undefined" ? window.location.href : "/";

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="notulis-install-guide-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-2xl">
        <div className="h-1 bg-gradient-to-r from-sky-500 via-indigo-500 to-violet-500" />
        <div className="p-6 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3
                id="notulis-install-guide-title"
                className="text-base font-semibold text-slate-900 dark:text-slate-100"
              >
                Pasang Notulis di PC &amp; HP
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Gunakan seperti aplikasi native dengan mode offline &amp; pengingat latar belakang.
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Tutup panduan instalasi"
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 dark:hover:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {isInIframe && (
            <div className="rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/40 p-3 text-xs text-amber-900 dark:text-amber-200 space-y-2">
              <p className="leading-relaxed">
                Browser tidak menampilkan dialog instalasi langsung di dalam jendela pratinjau. Buka Notulis di tab browser baru untuk memasang aplikasi.
              </p>
              <a
                href={openUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 font-semibold text-amber-900 dark:text-amber-100 underline underline-offset-2"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                Buka Notulis di Tab Baru
              </a>
            </div>
          )}

          {/* Platform Switcher */}
          <div
            className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800/80"
            role="tablist"
            aria-label="Pilih perangkat"
          >
            {(
              [
                { id: "pc", label: "PC / Laptop", Icon: Laptop },
                { id: "android", label: "Android", Icon: Smartphone },
                { id: "ios", label: "iPhone / iPad", Icon: Share },
              ] as const
            ).map(({ id, label, Icon }) => {
              const active = selectedTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setSelectedTab(id)}
                  className={`inline-flex items-center justify-center gap-1.5 px-2 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? "bg-white dark:bg-slate-900 text-sky-700 dark:text-sky-300 shadow-xs"
                      : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200"
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span>{label}</span>
                </button>
              );
            })}
          </div>

          {selectedTab === "pc" && (
            <div className="text-sm text-slate-600 dark:text-slate-300 space-y-2.5 leading-relaxed">
              <p className="font-medium text-slate-900 dark:text-slate-100">
                Windows, macOS, &amp; Linux (Chrome / Edge):
              </p>
              <ol className="list-decimal list-inside space-y-1.5 text-xs">
                <li>
                  Klik ikon <strong>Pasang / Install</strong> di sisi kanan bilah alamat browser.
                </li>
                <li>
                  Atau buka menu browser (&vellip;) &rarr; <strong>Simpan dan Bagikan</strong> (atau <strong>Aplikasi</strong>) &rarr; <strong>Pasang Notulis</strong>.
                </li>
                <li>
                  Notulis akan muncul di Start Menu, Desktop, atau Dock sebagai jendela aplikasi mandiri.
                </li>
              </ol>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Di macOS Safari, pilih menu <strong>File &rarr; Tambahkan ke Dock (Add to Dock)</strong>.
              </p>
            </div>
          )}

          {selectedTab === "android" && (
            <div className="text-sm text-slate-600 dark:text-slate-300 space-y-2.5 leading-relaxed">
              <p className="font-medium text-slate-900 dark:text-slate-100">
                Android (Chrome / Edge / Samsung Internet):
              </p>
              <ol className="list-decimal list-inside space-y-1.5 text-xs">
                <li>
                  Buka Notulis di <strong>Google Chrome</strong> atau browser Chromium Anda.
                </li>
                <li>
                  Ketuk ikon menu (&vellip;) di pojok kanan atas layar.
                </li>
                <li>
                  Pilih <strong>Pasang aplikasi</strong> atau <strong>Tambahkan ke Layar utama</strong>, lalu konfirmasi <strong>Pasang</strong>.
                </li>
              </ol>
            </div>
          )}

          {selectedTab === "ios" && (
            <div className="text-sm text-slate-600 dark:text-slate-300 space-y-2.5 leading-relaxed">
              <p className="font-medium text-slate-900 dark:text-slate-100">
                iPhone &amp; iPad (Safari):
              </p>
              <ol className="list-decimal list-inside space-y-1.5 text-xs">
                <li>
                  Pastikan Anda membuka Notulis menggunakan browser <strong>Safari</strong>.
                </li>
                <li>
                  Ketuk tombol <strong>Bagikan (Share)</strong> di bilah navigasi Safari.
                </li>
                <li>
                  Gulir ke bawah lalu pilih <strong>Tambahkan ke Layar Utama (Add to Home Screen)</strong>.
                </li>
                <li>
                  Ketuk <strong>Tambah</strong>, lalu buka Notulis dari ikon di Layar Utama.
                </li>
              </ol>
            </div>
          )}

          <button
            type="button"
            onClick={onClose}
            className="w-full py-2.5 text-xs font-semibold rounded-xl bg-gradient-to-r from-sky-600 to-indigo-600 text-white hover:brightness-110 transition-all cursor-pointer"
          >
            Mengerti
          </button>
        </div>
      </div>
    </div>
  );
}

export function PWAInstallButton({ compact = false }: { compact?: boolean }) {
  const { isInstallable, isInstalled, platform, isInIframe, install } =
    usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    if (!compact) return null;
    return (
      <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 text-xs font-medium whitespace-nowrap shrink-0">
        <CheckCircle2 className="w-3.5 h-3.5" />
        Terpasang
      </span>
    );
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        className={`inline-flex items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-sky-600 to-indigo-600 text-white font-semibold hover:brightness-110 transition-all whitespace-nowrap shrink-0 cursor-pointer ${
          compact ? "px-3 py-1.5 text-xs" : "px-4 py-2 text-xs w-full"
        }`}
      >
        <Download className="w-3.5 h-3.5" />
        Pasang Aplikasi Notulis
      </button>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setShowGuide(true)}
        className={`inline-flex items-center justify-center gap-2 rounded-lg border border-sky-200 dark:border-sky-800/80 bg-sky-50/70 dark:bg-sky-950/35 text-sky-800 dark:text-sky-200 hover:bg-sky-100/80 dark:hover:bg-sky-950/60 font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
          compact ? "px-3 py-1.5 text-xs" : "px-3 py-2 text-xs w-full"
        }`}
      >
        {platform === "pc" ? (
          <Laptop className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
        ) : (
          <Smartphone className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
        )}
        Pasang di PC / HP
      </button>

      {showGuide && (
        <InstallGuideModal
          initialPlatform={platform}
          isInIframe={isInIframe}
          onClose={() => setShowGuide(false)}
        />
      )}
    </>
  );
}

export function PWAInstallBanner() {
  const { isInstallable, isInstalled, platform, isInIframe, install } =
    usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);
  const [dismissed, setDismissed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(BANNER_DISMISS_KEY) === "true";
    } catch {
      return false;
    }
  });

  if (isInstalled || dismissed) {
    return null;
  }

  // Show prominently when native install prompt is available or on mobile devices (Android/iOS)
  const shouldShow = isInstallable || platform === "android" || platform === "ios";
  if (!shouldShow) {
    return null;
  }

  const handleDismiss = () => {
    setDismissed(true);
    try {
      localStorage.setItem(BANNER_DISMISS_KEY, "true");
    } catch {
      // ignore
    }
  };

  return (
    <>
      <div className="mb-4 rounded-2xl border border-sky-200/80 dark:border-sky-800/70 bg-gradient-to-r from-sky-50 via-indigo-50/70 to-violet-50/70 dark:from-sky-950/40 dark:via-indigo-950/35 dark:to-violet-950/35 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-sky-500 to-indigo-600 text-white flex items-center justify-center shrink-0">
            {platform === "pc" ? (
              <Laptop className="w-4 h-4" />
            ) : (
              <Smartphone className="w-4 h-4" />
            )}
          </div>
          <div className="min-w-0">
            <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              {platform === "pc"
                ? "Pasang Notulis di PC Anda"
                : "Pasang Notulis di Layar Utama HP"}
            </div>
            <div className="text-[11px] text-slate-600 dark:text-slate-300">
              Akses lebih cepat dalam jendela mandiri, siap offline, &amp; pengingat tetap aktif.
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {isInstallable ? (
            <button
              type="button"
              onClick={() => void install()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-gradient-to-r from-sky-600 to-indigo-600 text-white text-xs font-semibold hover:brightness-110 transition-all cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Pasang Sekarang
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setShowGuide(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-600 text-white text-xs font-semibold hover:bg-sky-700 transition-colors cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Cara Pasang
            </button>
          )}
          <button
            type="button"
            onClick={handleDismiss}
            aria-label="Sembunyikan saran instalasi"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-white/60 dark:hover:text-slate-200 dark:hover:bg-slate-800/60 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {showGuide && (
        <InstallGuideModal
          initialPlatform={platform}
          isInIframe={isInIframe}
          onClose={() => setShowGuide(false)}
        />
      )}
    </>
  );
}
