import { useState } from "react";
import { Bell, Calendar, ExternalLink, FilePlus2, Plus, RefreshCw } from "lucide-react";
import type { CalendarEventItem, ConfirmDialogRequest } from "../types/meeting";
import { createCalendarFollowUpEvent } from "../lib/googleWorkspace";
import { GoogleSignInButton } from "./GoogleSignInButton";

interface CalendarPanelProps {
  isSignedIn: boolean;
  accessToken: string | null;
  events: CalendarEventItem[];
  isLoading: boolean;
  notificationsEnabled: boolean;
  onEnableNotifications: () => Promise<void>;
  onRefreshEvents: () => Promise<void>;
  onSignIn: () => Promise<void>;
  onCreateNoteFromEvent: (event: CalendarEventItem) => Promise<void>;
  onRequestConfirm: (req: ConfirmDialogRequest) => void;
}

export function CalendarPanel({
  isSignedIn,
  accessToken,
  events,
  isLoading,
  notificationsEnabled,
  onEnableNotifications,
  onRefreshEvents,
  onSignIn,
  onCreateNoteFromEvent,
  onRequestConfirm,
}: CalendarPanelProps) {
  const [newTitle, setNewTitle] = useState("");
  const [newStart, setNewStart] = useState(() => {
    const d = new Date(Date.now() + 60 * 60 * 1000);
    d.setMinutes(0, 0, 0);
    return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  });
  const [newLocation, setNewLocation] = useState("");
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const handleScheduleMeeting = (e: React.FormEvent) => {
    e.preventDefault();
    if (!accessToken || !newTitle.trim()) return;

    const startDate = new Date(newStart);
    const endDate = new Date(startDate.getTime() + 60 * 60 * 1000);

    onRequestConfirm({
      title: "Tambahkan Jadwal ke Google Calendar?",
      description: `Aplikasi akan membuat acara "${newTitle.trim()}" pada ${startDate.toLocaleString("id-ID")} di Google Calendar utama Anda.`,
      confirmLabel: "Buat Acara Kalender",
      onConfirm: async () => {
        await createCalendarFollowUpEvent(accessToken, {
          summary: newTitle.trim(),
          description: "Dijadwalkan melalui Notulis AI.",
          startIso: startDate.toISOString(),
          endIso: endDate.toISOString(),
          location: newLocation.trim() || undefined,
        });
        setNewTitle("");
        setNewLocation("");
        setStatusMessage("Jadwal rapat berhasil ditambahkan ke Google Calendar.");
        await onRefreshEvents();
      },
    });
  };

  if (!isSignedIn || !accessToken) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-2xl overflow-hidden max-w-2xl mx-auto text-center">
        <div className="h-1 bg-gradient-to-r from-sky-500 via-emerald-500 to-teal-500" />
        <div className="p-8 space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-sky-500 to-emerald-500 text-white flex items-center justify-center mx-auto">
            <Calendar className="w-6 h-6" />
          </div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
            Hubungkan Google Calendar Anda
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed max-w-md mx-auto">
            Masuk dengan akun Google untuk melihat daftar rapat mendatang, membuat catatan rapat otomatis dari jadwal, dan menerima pengingat pintar sebelum rapat dimulai.
          </p>
          <div className="flex justify-center pt-2">
            <GoogleSignInButton onClick={onSignIn} label="Hubungkan dengan Google" />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-900 dark:text-slate-100">
            Integrasi Google Calendar &amp; Pengingat Pintar
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            Ubah jadwal kalender menjadi catatan rapat dalam satu klik dan aktifkan pengingat otomatis.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={onEnableNotifications}
            className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              notificationsEnabled
                ? "border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300"
                : "border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
            }`}
          >
            <Bell className="w-3.5 h-3.5" />
            {notificationsEnabled ? "Pengingat Pintar Aktif" : "Aktifkan Notifikasi Jadwal"}
          </button>

          <button
            type="button"
            onClick={() => void onRefreshEvents()}
            disabled={isLoading}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? "animate-spin" : ""}`} />
            Segarkan Jadwal
          </button>
        </div>
      </div>

      {statusMessage && (
        <div className="px-4 py-2.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-800 dark:text-emerald-300">
          {statusMessage}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-2xl divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden">
          <div className="px-5 py-3.5 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Jadwal Rapat Mendatang
            </h3>
            <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {events.length} acara
            </span>
          </div>

          {isLoading ? (
            <div className="p-6 space-y-3">
              {[1, 2, 3].map((i) => (
                <div
                  key={i}
                  className="h-14 rounded-lg bg-slate-100 dark:bg-slate-800 animate-pulse"
                />
              ))}
            </div>
          ) : events.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
              Belum ada acara mendatang di Google Calendar Anda. Buat jadwal baru di panel sebelah kanan.
            </div>
          ) : (
            events.map((ev) => {
              const startDate = new Date(ev.startIso);
              const diffMins = Math.round((startDate.getTime() - Date.now()) / 60000);
              const isSoon = diffMins > 0 && diffMins <= 60;

              return (
                <div
                  key={ev.id}
                  className="px-5 py-4 flex flex-wrap items-center justify-between gap-4 hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
                >
                  <div className="space-y-1 min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                        {ev.summary}
                      </span>
                      {isSoon && (
                        <span className="text-xs font-medium text-amber-700 dark:text-amber-400 shrink-0 tabular-nums">
                          · Mulai {diffMins} mnt lagi
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      <span>
                        {startDate.toLocaleString("id-ID", {
                          weekday: "short",
                          day: "numeric",
                          month: "short",
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </span>
                      {ev.location && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="truncate max-w-[200px]">{ev.location}</span>
                        </>
                      )}
                      {ev.attendees.length > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{ev.attendees.length} peserta</span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {ev.htmlLink && (
                      <a
                        href={ev.htmlLink}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="p-2 rounded-lg text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                        title="Buka di Google Calendar"
                      >
                        <ExternalLink className="w-4 h-4" />
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => void onCreateNoteFromEvent(ev)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-xl bg-gradient-to-r from-sky-500 to-indigo-600 text-white hover:brightness-110 transition-all whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <FilePlus2 className="w-3.5 h-3.5" />
                      Catat Rapat Ini
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>

        <form
          onSubmit={handleScheduleMeeting}
          className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-2xl p-5 space-y-4 h-fit"
        >
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Jadwalkan Rapat Baru
          </h3>
          <div className="space-y-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Judul Rapat
              </label>
              <input
                type="text"
                required
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="Contoh: Review Sprint Mingguan"
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Waktu Mulai
              </label>
              <input
                type="datetime-local"
                required
                value={newStart}
                onChange={(e) => setNewStart(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Lokasi / Tautan (Opsional)
              </label>
              <input
                type="text"
                value={newLocation}
                onChange={(e) => setNewLocation(e.target.value)}
                placeholder="Ruang Meeting A atau Google Meet"
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500"
              />
            </div>
          </div>

          <button
            type="submit"
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-semibold rounded-xl bg-gradient-to-r from-emerald-500 to-teal-600 text-white hover:brightness-110 transition-all cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Simpan ke Google Calendar
          </button>
        </form>
      </div>
    </div>
  );
}
