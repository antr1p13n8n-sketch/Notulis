import { useState } from "react";
import { BellRing, Check, Compass, MapPin, Pencil, Plus, Trash2, X } from "lucide-react";
import type { ConfirmDialogRequest, LocationReminderItem, MeetingNoteRecord } from "../types/meeting";

interface LocationRemindersPanelProps {
  reminders: LocationReminderItem[];
  meetings: MeetingNoteRecord[];
  currentPosition: { latitude: number; longitude: number } | null;
  geoError: string | null;
  onCaptureCurrentLocation: () => Promise<{ latitude: number; longitude: number } | null>;
  onCreateReminder: (input: {
    title: string;
    locationName: string;
    meetingId?: string;
    latitude: number;
    longitude: number;
    radiusMeters: number;
    triggerOn: "arrive" | "leave";
  }) => Promise<void>;
  onUpdateReminder: (input: {
    id: string;
    title: string;
    locationName: string;
    meetingId?: string;
    latitude: number;
    longitude: number;
    radiusMeters: number;
    triggerOn: "arrive" | "leave";
  }) => Promise<void>;
  onToggleReminder: (reminder: LocationReminderItem) => Promise<void>;
  onDeleteReminder: (id: string) => Promise<void>;
  onTestTrigger: (reminder: LocationReminderItem) => void;
  onRequestConfirm: (req: ConfirmDialogRequest) => void;
}

export function haversineMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const R = 6371e3;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c);
}

export function LocationRemindersPanel({
  reminders,
  meetings,
  currentPosition,
  geoError,
  onCaptureCurrentLocation,
  onCreateReminder,
  onUpdateReminder,
  onToggleReminder,
  onDeleteReminder,
  onTestTrigger,
  onRequestConfirm,
}: LocationRemindersPanelProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [locationName, setLocationName] = useState("");
  const [latitude, setLatitude] = useState<string>("-6.200000");
  const [longitude, setLongitude] = useState<string>("106.816666");
  const [radiusMeters, setRadiusMeters] = useState<number>(200);
  const [triggerOn, setTriggerOn] = useState<"arrive" | "leave">("arrive");
  const [meetingId, setMeetingId] = useState<string>("");
  const [isLocating, setIsLocating] = useState(false);

  const resetForm = () => {
    setEditingId(null);
    setTitle("");
    setLocationName("");
    setMeetingId("");
    setRadiusMeters(200);
    setTriggerOn("arrive");
  };

  const handleStartEdit = (rem: LocationReminderItem) => {
    setEditingId(rem.id);
    setTitle(rem.title);
    setLocationName(rem.locationName);
    setLatitude(String(rem.latitude));
    setLongitude(String(rem.longitude));
    setRadiusMeters(rem.radiusMeters);
    setTriggerOn(rem.triggerOn);
    setMeetingId(rem.meetingId ?? "");
  };

  const handleUseCurrentGps = async () => {
    setIsLocating(true);
    try {
      const pos = await onCaptureCurrentLocation();
      if (pos) {
        setLatitude(pos.latitude.toFixed(6));
        setLongitude(pos.longitude.toFixed(6));
        if (!locationName.trim()) {
          setLocationName("Lokasi Saya Saat Ini");
        }
      }
    } finally {
      setIsLocating(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const latNum = Number(latitude);
    const lngNum = Number(longitude);
    if (!title.trim() || !locationName.trim() || Number.isNaN(latNum) || Number.isNaN(lngNum)) {
      return;
    }

    const payload = {
      title: title.trim(),
      locationName: locationName.trim(),
      meetingId: meetingId || undefined,
      latitude: Math.max(-90, Math.min(90, latNum)),
      longitude: Math.max(-180, Math.min(180, lngNum)),
      radiusMeters,
      triggerOn,
    };

    if (editingId) {
      await onUpdateReminder({ id: editingId, ...payload });
    } else {
      await onCreateReminder(payload);
    }

    resetForm();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-900 dark:text-slate-100">
            Notifikasi Pengingat Berbasis Lokasi
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            Terima pengingat otomatis saat Anda tiba di ruang rapat atau meninggalkan kantor.
          </p>
        </div>

        <button
          type="button"
          onClick={handleUseCurrentGps}
          disabled={isLocating}
          className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Compass className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
          {isLocating ? "Mengambil Koordinat GPS..." : "Deteksi Lokasi GPS Sekarang"}
        </button>
      </div>

      {geoError && (
        <div className="px-4 py-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-300">
          {geoError}
        </div>
      )}

      {currentPosition && (
        <div className="px-4 py-2.5 rounded-lg bg-slate-100 dark:bg-slate-800/70 text-xs text-slate-600 dark:text-slate-300 flex flex-wrap items-center gap-2">
          <MapPin className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
          <span>Posisi GPS aktif:</span>
          <span className="font-mono">
            {currentPosition.latitude.toFixed(5)}, {currentPosition.longitude.toFixed(5)}
          </span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-2xl divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden">
          <div className="px-5 py-3.5 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Daftar Pengingat Lokasi
            </h3>
            <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {reminders.length} aturan
            </span>
          </div>

          {reminders.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
              Belum ada pengingat lokasi. Tambahkan lokasi kantor atau ruang rapat di formulir sebelah kanan.
            </div>
          ) : (
            reminders.map((rem) => {
              const distance = currentPosition
                ? haversineMeters(
                    currentPosition.latitude,
                    currentPosition.longitude,
                    rem.latitude,
                    rem.longitude
                  )
                : null;

              return (
                <div
                  key={rem.id}
                  className={`px-5 py-4 flex flex-wrap items-center justify-between gap-4 transition-colors ${
                    editingId === rem.id
                      ? "bg-amber-50/70 dark:bg-amber-950/25"
                      : ""
                  }`}
                >
                  <div className="space-y-1 min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                        {rem.title}
                      </span>
                      <span
                        className={`text-xs font-medium ${
                          rem.isActive
                            ? "text-emerald-700 dark:text-emerald-400"
                            : "text-slate-400 dark:text-slate-500"
                        }`}
                      >
                        · {rem.isActive ? "Aktif" : "Nonaktif"}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      <span>{rem.locationName}</span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {rem.triggerOn === "arrive" ? "Saat tiba" : "Saat meninggalkan"} (radius{" "}
                        {rem.radiusMeters} m)
                      </span>
                      {distance !== null && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>Jarak Anda: {distance} m</span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => onTestTrigger(rem)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                      title="Uji notifikasi pengingat sekarang"
                    >
                      <BellRing className="w-3.5 h-3.5" />
                      Uji Notifikasi
                    </button>

                    <button
                      type="button"
                      onClick={() => void onToggleReminder(rem)}
                      className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                    >
                      {rem.isActive ? "Matikan" : "Aktifkan"}
                    </button>

                    <button
                      type="button"
                      onClick={() => handleStartEdit(rem)}
                      aria-label="Edit pengingat lokasi"
                      title="Edit pengingat lokasi"
                      className="p-2 rounded-lg text-slate-400 hover:text-sky-600 dark:hover:text-sky-400 hover:bg-sky-50 dark:hover:bg-sky-950/40 transition-colors cursor-pointer"
                    >
                      <Pencil className="w-4 h-4" />
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        onRequestConfirm({
                          title: "Hapus Pengingat Lokasi?",
                          description: `Pengingat "${rem.title}" di ${rem.locationName} akan dihapus permanen.`,
                          confirmLabel: "Hapus",
                          variant: "danger",
                          onConfirm: async () => {
                            await onDeleteReminder(rem.id);
                            if (editingId === rem.id) resetForm();
                          },
                        })
                      }
                      aria-label="Hapus pengingat lokasi"
                      className="p-2 rounded-lg text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>

        <form
          onSubmit={handleSubmit}
          className={`bg-white dark:bg-slate-900 border rounded-2xl p-5 space-y-4 h-fit ${
            editingId
              ? "border-amber-300 dark:border-amber-700"
              : "border-slate-200/90 dark:border-slate-800"
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {editingId ? "Edit Pengingat Lokasi" : "Buat Pengingat Lokasi Baru"}
            </h3>
            {editingId && (
              <button
                type="button"
                onClick={resetForm}
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                Batal
              </button>
            )}
          </div>

          <div className="space-y-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Pesan Pengingat
              </label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Contoh: Siapkan catatan evaluasi Q4"
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Nama Lokasi
              </label>
              <input
                type="text"
                required
                value={locationName}
                onChange={(e) => setLocationName(e.target.value)}
                placeholder="Contoh: Kantor Pusat / Ruang Rapat Lt. 3"
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500"
              />
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Latitude
                </label>
                <input
                  type="number"
                  step="any"
                  required
                  value={latitude}
                  onChange={(e) => setLatitude(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Longitude
                </label>
                <input
                  type="number"
                  step="any"
                  required
                  value={longitude}
                  onChange={(e) => setLongitude(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500"
                />
              </div>
            </div>

            <button
              type="button"
              onClick={handleUseCurrentGps}
              className="w-full py-1.5 text-xs font-medium text-sky-600 dark:text-sky-400 border border-sky-200 dark:border-sky-800 rounded-lg hover:bg-sky-50 dark:hover:bg-sky-950/40 transition-colors cursor-pointer"
            >
              Isi Otomatis dari Lokasi Saat Ini
            </button>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Pemicu
                </label>
                <select
                  value={triggerOn}
                  onChange={(e) => setTriggerOn(e.target.value as "arrive" | "leave")}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500"
                >
                  <option value="arrive">Saat Tiba</option>
                  <option value="leave">Saat Pergi</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Radius (Meter)
                </label>
                <input
                  type="number"
                  min={50}
                  max={50000}
                  value={radiusMeters}
                  onChange={(e) => setRadiusMeters(Math.max(50, Number(e.target.value) || 200))}
                  className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500"
                />
              </div>
            </div>

            {meetings.length > 0 && (
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Tautkan ke Catatan (Opsional)
                </label>
                <select
                  value={meetingId}
                  onChange={(e) => setMeetingId(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500"
                >
                  <option value="">Tidak ditautkan</option>
                  {meetings.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.content.title || "Rapat Tanpa Judul"}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="submit"
              className={`flex-1 inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-semibold rounded-xl text-white hover:brightness-110 transition-all cursor-pointer ${
                editingId
                  ? "bg-gradient-to-r from-emerald-600 to-teal-600"
                  : "bg-gradient-to-r from-amber-500 via-orange-500 to-rose-500"
              }`}
            >
              {editingId ? <Check className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
              {editingId ? "Simpan Perubahan" : "Simpan Pengingat Lokasi"}
            </button>
            {editingId && (
              <button
                type="button"
                onClick={resetForm}
                className="px-3 py-2 text-sm font-medium rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                Batal
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
}
