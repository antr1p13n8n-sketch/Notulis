import { useState } from "react";
import { Clock, Disc, History, RotateCcw, Trash2 } from "lucide-react";
import type { LocalDraftSnapshot } from "../lib/localDraftStorage";

interface DraftRecoveryBannerProps {
  drafts: LocalDraftSnapshot[];
  onRestoreDraft: (draft: LocalDraftSnapshot) => Promise<void>;
  onDiscardDraft: (meetingId: string) => Promise<void>;
}

function formatDurationCompact(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}m ${String(s).padStart(2, "0")}d`;
}

export function DraftRecoveryBanner({
  drafts,
  onRestoreDraft,
  onDiscardDraft,
}: DraftRecoveryBannerProps) {
  const [busyId, setBusyId] = useState<string | null>(null);

  if (drafts.length === 0) return null;

  return (
    <div className="mb-5 space-y-3">
      {drafts.map((draft) => {
        const previewText = [draft.content.transcript.trim(), draft.interimText.trim()]
          .filter(Boolean)
          .join(" ")
          .slice(-220);
        const hasAudio = Boolean(draft.audioChunks && draft.audioChunks.length > 0);
        const isBusy = busyId === draft.meetingId;

        return (
          <div
            key={draft.meetingId}
            className="bg-white dark:bg-slate-900 border border-amber-200/90 dark:border-amber-800/70 rounded-2xl overflow-hidden shadow-sm"
          >
            <div className="h-1 bg-gradient-to-r from-amber-500 via-orange-500 to-rose-500" />
            <div className="p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div className="space-y-1.5 min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="p-1.5 rounded-lg bg-amber-100 dark:bg-amber-950/70 text-amber-700 dark:text-amber-300 shrink-0">
                    {draft.wasRecording ? (
                      <Disc className="w-4 h-4" />
                    ) : (
                      <History className="w-4 h-4" />
                    )}
                  </div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {draft.wasRecording
                      ? "Rekaman Rapat Terhenti Sebelum Selesai — Draf Lokal Ditemukan"
                      : "Perubahan Draf Lokal Belum Tersinkron Ditemukan"}
                  </h3>
                </div>

                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    {draft.content.title || "Rapat Tanpa Judul"}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1">
                    <Clock className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                    Tersimpan otomatis{" "}
                    {new Date(draft.savedAtIso).toLocaleString("id-ID", {
                      dateStyle: "medium",
                      timeStyle: "medium",
                    })}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>Durasi {formatDurationCompact(draft.durationSeconds)}</span>
                  {hasAudio && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                        Audio rekaman ikut tersimpan
                      </span>
                    </>
                  )}
                </div>

                {previewText && (
                  <p className="text-xs text-slate-500 dark:text-slate-400 line-clamp-2 bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/70 rounded-lg px-3 py-2">
                    {draft.content.transcript.length + draft.interimText.length > 220 ? "..." : ""}
                    {previewText}
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={async () => {
                    setBusyId(draft.meetingId);
                    try {
                      await onDiscardDraft(draft.meetingId);
                    } finally {
                      setBusyId(null);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Abaikan Draf
                </button>

                <button
                  type="button"
                  disabled={isBusy}
                  onClick={async () => {
                    setBusyId(draft.meetingId);
                    try {
                      await onRestoreDraft(draft);
                    } finally {
                      setBusyId(null);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-xl bg-gradient-to-r from-amber-500 via-orange-500 to-rose-500 text-white hover:brightness-110 transition-all whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  {isBusy ? "Memulihkan..." : "Pulihkan Konten Terakhir"}
                </button>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
