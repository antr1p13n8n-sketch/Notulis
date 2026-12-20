import {
  AudioLines,
  CheckSquare,
  Clock,
  FileText,
  Sparkles,
  TrendingUp,
} from "lucide-react";
import type { MeetingNoteRecord } from "../types/meeting";

interface AnalyticsOverviewPanelProps {
  meetings: MeetingNoteRecord[];
  analyzingMeetingId: string | null;
  onSelectMeetingForAnalysis: (meetingId: string) => void;
  onQuickAnalyzeMeeting: (meeting: MeetingNoteRecord) => Promise<void>;
}

const CHART_BAR_COLORS = [
  "from-sky-500 to-cyan-400",
  "from-indigo-500 to-violet-500",
  "from-emerald-500 to-teal-400",
  "from-amber-500 to-orange-400",
  "from-rose-500 to-pink-500",
];

export function AnalyticsOverviewPanel({
  meetings,
  analyzingMeetingId,
  onSelectMeetingForAnalysis,
  onQuickAnalyzeMeeting,
}: AnalyticsOverviewPanelProps) {
  const analyzedMeetings = meetings.filter((m) => Boolean(m.content.analysis));
  const totalSeconds = meetings.reduce((acc, m) => acc + (m.durationSeconds || 0), 0);
  const totalMinutes = Math.round(totalSeconds / 60);

  const allTasks = meetings.flatMap((m) => m.content.actionItems);
  const completedTasks = allTasks.filter((t) => t.completed).length;
  const taskCompletionRate =
    allTasks.length > 0 ? Math.round((completedTasks / allTasks.length) * 100) : 0;

  const avgEffectiveness =
    analyzedMeetings.length > 0
      ? Math.round(
          analyzedMeetings.reduce(
            (sum, m) => sum + (m.content.analysis?.effectivenessScore ?? 0),
            0
          ) / analyzedMeetings.length
        )
      : null;

  const recentMeetings = [...meetings]
    .sort((a, b) => b.meetingDate.localeCompare(a.meetingDate))
    .slice(0, 8);

  return (
    <div className="space-y-6 max-w-6xl">
      <div>
        <h2 className="text-xl font-semibold text-slate-900 dark:text-slate-100">
          Pusat Evaluasi &amp; Analitik Rekaman
        </h2>
        <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
          Pantau skor efektivitas rapat, kejelasan komunikasi, dan tingkat penyelesaian tindak lanjut dari seluruh rekaman Anda.
        </p>
      </div>

      {/* 4-Column Full-Colour KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-2xl p-5 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Total Rekaman &amp; Catatan
            </span>
            <div className="p-2 rounded-lg bg-sky-50 dark:bg-sky-950/60 text-sky-600 dark:text-sky-400">
              <FileText className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {meetings.length}
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {analyzedMeetings.length} sudah dievaluasi AI
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-2xl p-5 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Rata-Rata Efektivitas
            </span>
            <div className="p-2 rounded-lg bg-violet-50 dark:bg-violet-950/60 text-violet-600 dark:text-violet-400">
              <TrendingUp className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl font-bold font-mono tabular-nums text-violet-600 dark:text-violet-400">
            {avgEffectiveness !== null ? `${avgEffectiveness}/100` : "—"}
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400">
            {avgEffectiveness !== null ? "Berdasarkan analisa rekaman AI" : "Belum ada evaluasi AI"}
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-2xl p-5 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Total Durasi Rekaman
            </span>
            <div className="p-2 rounded-lg bg-amber-50 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400">
              <Clock className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {totalMinutes} <span className="text-sm font-normal text-slate-500">menit</span>
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {totalSeconds} detik terekam
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-2xl p-5 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Penyelesaian Tindak Lanjut
            </span>
            <div className="p-2 rounded-lg bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400">
              <CheckSquare className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
            {taskCompletionRate}%
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {completedTasks} / {allTasks.length} tugas selesai
          </div>
        </div>
      </div>

      {/* Visual Score Comparison Bar Chart */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Perbandingan Kualitas &amp; Skor Evaluasi per Rapat
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Klik baris rapat mana saja untuk membuka laporan evaluasi mendalam atau menjalankan analisa AI.
            </p>
          </div>
        </div>

        {recentMeetings.length === 0 ? (
          <div className="py-10 text-center text-sm text-slate-500 dark:text-slate-400">
            Belum ada catatan rapat untuk dianalisa.
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {recentMeetings.map((m, idx) => {
              const an = m.content.analysis;
              const isBusy = analyzingMeetingId === m.id;
              const hasTranscript = m.content.transcript.trim().length >= 10;

              return (
                <div
                  key={m.id}
                  className="py-3.5 flex flex-wrap items-center justify-between gap-4 hover:bg-slate-50/70 dark:hover:bg-slate-800/40 px-2 rounded-xl transition-colors"
                >
                  <button
                    type="button"
                    onClick={() => onSelectMeetingForAnalysis(m.id)}
                    className="flex-1 min-w-[220px] text-left space-y-1 cursor-pointer"
                  >
                    <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {m.content.title || "Rapat Tanpa Judul"}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      <span>
                        {new Date(m.meetingDate).toLocaleDateString("id-ID", {
                          day: "numeric",
                          month: "short",
                          year: "numeric",
                        })}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {Math.floor(m.durationSeconds / 60)}m {m.durationSeconds % 60}d
                      </span>
                      {an && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-indigo-600 dark:text-indigo-400 font-medium">
                            {an.sentiment}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{an.estimatedWpm} WPM</span>
                        </>
                      )}
                    </div>
                  </button>

                  {an ? (
                    <div className="flex items-center gap-4 min-w-[240px]">
                      <div className="flex-1 space-y-1">
                        <div className="flex items-center justify-between text-[11px] tabular-nums">
                          <span className="text-slate-500 dark:text-slate-400">Efektivitas</span>
                          <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                            {an.effectivenessScore}%
                          </span>
                        </div>
                        <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                          <div
                            style={{ width: `${an.effectivenessScore}%` }}
                            className={`h-full rounded-full bg-gradient-to-r ${CHART_BAR_COLORS[idx % CHART_BAR_COLORS.length]}`}
                          />
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => onSelectMeetingForAnalysis(m.id)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <AudioLines className="w-3.5 h-3.5 text-violet-500" />
                        Lihat Laporan
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={!hasTranscript || isBusy}
                        onClick={() => void onQuickAnalyzeMeeting(m)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-gradient-to-r from-violet-600 to-sky-600 text-white hover:brightness-110 transition-all whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-45"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        {isBusy
                          ? "Menganalisa..."
                          : hasTranscript
                          ? "Analisa AI"
                          : "Transkrip Kosong"}
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
