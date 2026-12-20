import { useRef } from "react";
import {
  Activity,
  AlertTriangle,
  AudioLines,
  CheckCircle2,
  Lightbulb,
  Sparkles,
  Trash2,
  TrendingUp,
  Upload,
} from "lucide-react";
import type {
  ConfirmDialogRequest,
  MeetingNoteRecord,
  MeetingRecordingAnalysis,
} from "../types/meeting";

import {
  MAX_DIRECT_AUDIO_BYTES,
  blobToBase64,
  formatBytes,
  saveLocalRecording,
} from "../lib/localAudioStore";
import { extractBaseMimeType } from "../lib/safeFetchJson";

export interface CapturedAudioPayload {
  base64?: string;
  blob?: Blob;
  mimeType: string;
  fileName?: string;
  sizeBytes?: number;
  isLocalOnly?: boolean;
}

interface RecordingAnalysisPanelProps {
  meeting: MeetingNoteRecord;
  capturedAudio: CapturedAudioPayload | null;
  isAnalyzing: boolean;
  onRunAnalysis: (audioOverride?: CapturedAudioPayload | null) => Promise<void>;
  onDeleteAnalysis?: () => void;
  onRequestConfirm?: (req: ConfirmDialogRequest) => void;
}

const TOPIC_BAR_GRADIENTS = [
  "from-sky-500 to-cyan-400",
  "from-indigo-500 to-violet-500",
  "from-emerald-500 to-teal-400",
  "from-amber-500 to-orange-400",
  "from-rose-500 to-pink-500",
  "from-fuchsia-500 to-purple-500",
];

const TOPIC_DOT_COLORS = [
  "bg-sky-500",
  "bg-indigo-500",
  "bg-emerald-500",
  "bg-amber-500",
  "bg-rose-500",
  "bg-fuchsia-500",
];

function ScoreRing({
  label,
  score,
  strokeClass,
  textClass,
  subtitle,
}: {
  label: string;
  score: number;
  strokeClass: string;
  textClass: string;
  subtitle: string;
}) {
  const clamped = Math.max(0, Math.min(100, score));
  const radius = 32;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - clamped / 100);

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-2xl p-5 flex items-center gap-4">
      <div className="relative w-20 h-20 shrink-0">
        <svg className="w-20 h-20 -rotate-90" viewBox="0 0 80 80" aria-hidden="true">
          <circle
            cx="40"
            cy="40"
            r={radius}
            fill="none"
            strokeWidth="7"
            className="stroke-slate-100 dark:stroke-slate-800"
          />
          <circle
            cx="40"
            cy="40"
            r={radius}
            fill="none"
            strokeWidth="7"
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={dashOffset}
            className={`${strokeClass} transition-all duration-500`}
          />
        </svg>
        <div className="absolute inset-0 flex items-center justify-center">
          <span className={`text-lg font-bold font-mono tabular-nums ${textClass}`}>
            {clamped}
          </span>
        </div>
      </div>

      <div className="min-w-0">
        <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          {label}
        </div>
        <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-snug">
          {subtitle}
        </div>
      </div>
    </div>
  );
}

function getSentimentStyle(sentiment: string): string {
  const s = sentiment.toLowerCase();
  if (s.includes("positif") || s.includes("produktif")) {
    return "text-emerald-700 dark:text-emerald-400";
  }
  if (s.includes("kritis") || s.includes("perhatian")) {
    return "text-amber-700 dark:text-amber-400";
  }
  if (s.includes("tegang") || s.includes("konflik")) {
    return "text-rose-700 dark:text-rose-400";
  }
  return "text-sky-700 dark:text-sky-400";
}

export function RecordingAnalysisPanel({
  meeting,
  capturedAudio,
  isAnalyzing,
  onRunAnalysis,
  onDeleteAnalysis,
  onRequestConfirm,
}: RecordingAnalysisPanelProps) {
  const audioInputRef = useRef<HTMLInputElement | null>(null);
  const analysis: MeetingRecordingAnalysis | undefined = meeting.content.analysis;
  const canAnalyze = Boolean(capturedAudio) || meeting.content.transcript.trim().length >= 10;

  const handleDirectAudioUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = "";

    const mimeType = extractBaseMimeType(file.type || "audio/mp3");
    await saveLocalRecording({
      meetingId: meeting.id,
      blob: file,
      mimeType,
      fileName: file.name,
      sizeBytes: file.size,
      durationSeconds: meeting.durationSeconds,
      savedAtIso: new Date().toISOString(),
    });

    let base64: string | undefined;
    if (file.size <= MAX_DIRECT_AUDIO_BYTES) {
      try {
        base64 = await blobToBase64(file);
      } catch {
        base64 = undefined;
      }
    }

    await onRunAnalysis({
      base64,
      blob: file,
      mimeType,
      fileName: file.name,
      sizeBytes: file.size,
      isLocalOnly: true,
    });
  };

  return (
    <div className="space-y-5">
      {/* Smart Evaluation Action Bar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-2xl overflow-hidden">
        <div className="h-1 bg-gradient-to-r from-sky-500 via-violet-500 to-rose-500" />
        <div className="p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start gap-3.5 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-violet-500 to-indigo-600 text-white flex items-center justify-center shrink-0">
              <AudioLines className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Evaluasi &amp; Analisa Cerdas Rekaman
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
                {capturedAudio
                  ? `Sumber tersimpan lokal di perangkat: ${capturedAudio.fileName || "rekaman sesi ini"}${
                      capturedAudio.sizeBytes ? ` (${formatBytes(capturedAudio.sizeBytes)})` : ""
                    }. File besar otomatis dipecah saat diproses AI.`
                  : "AI menilai kejelasan komunikasi, distribusi topik, sentimen, hambatan, serta saran perbaikan dari rekaman lokal dan transkrip."}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <input
              ref={audioInputRef}
              type="file"
              accept="audio/*"
              onChange={(e) => void handleDirectAudioUpload(e)}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => audioInputRef.current?.click()}
              disabled={isAnalyzing}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-xl border border-indigo-200 dark:border-indigo-800 bg-indigo-50/70 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-900/50 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              <Upload className="w-3.5 h-3.5" />
              Analisa File Audio
            </button>

            <button
              type="button"
              onClick={() => void onRunAnalysis(capturedAudio)}
              disabled={isAnalyzing || !canAnalyze}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-xl bg-gradient-to-r from-violet-600 via-indigo-600 to-sky-600 text-white hover:brightness-110 transition-all whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              <Sparkles className="w-3.5 h-3.5" />
              {isAnalyzing
                ? "Menganalisa Rekaman..."
                : analysis
                ? "Evaluasi Ulang"
                : "Analisa Rekaman Sekarang"}
            </button>

            {analysis && onDeleteAnalysis && (
              <button
                type="button"
                onClick={() => {
                  if (onRequestConfirm) {
                    onRequestConfirm({
                      title: "Hapus Hasil Analisa Rekaman?",
                      description:
                        "Skor efektivitas, peta topik, dan saran perbaikan AI untuk rapat ini akan dihapus.",
                      confirmLabel: "Hapus Analisa",
                      variant: "danger",
                      onConfirm: onDeleteAnalysis,
                    });
                  } else {
                    onDeleteAnalysis();
                  }
                }}
                disabled={isAnalyzing}
                aria-label="Hapus hasil analisa rekaman"
                title="Hapus hasil analisa"
                className="p-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors cursor-pointer disabled:opacity-50"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Loading State */}
      {isAnalyzing && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4">
          <div className="flex items-center gap-3 text-sm font-medium text-indigo-700 dark:text-indigo-300">
            <Activity className="w-4 h-4 animate-spin" />
            <span>AI sedang mengevaluasi intonasi, tempo bicara, sentimen, topik, dan kualitas tindak lanjut...</span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {[1, 2, 3].map((i) => (
              <div
                key={i}
                className="h-24 rounded-xl bg-slate-100 dark:bg-slate-800 animate-pulse"
              />
            ))}
          </div>
        </div>
      )}

      {/* Empty State */}
      {!analysis && !isAnalyzing && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-10 text-center space-y-4">
          <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-sky-500 via-indigo-500 to-violet-600 text-white flex items-center justify-center mx-auto">
            <TrendingUp className="w-7 h-7" />
          </div>
          <div className="max-w-lg mx-auto space-y-1.5">
            <h4 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Belum Ada Evaluasi Rekaman
            </h4>
            <p className="text-sm text-slate-500 dark:text-slate-400 leading-relaxed">
              {canAnalyze
                ? "Rekaman atau transkrip rapat sudah siap. Jalankan analisa cerdas untuk melihat skor efektivitas, sentimen, pemetaan topik, dan rekomendasi perbaikan."
                : "Rekam suara rapat, unggah berkas audio, atau ketik transkrip minimal 10 karakter terlebih dahulu agar AI dapat mengevaluasi kualitas rapat ini."}
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
            {canAnalyze && (
              <button
                type="button"
                onClick={() => void onRunAnalysis(capturedAudio)}
                className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold rounded-xl bg-gradient-to-r from-violet-600 to-sky-600 text-white hover:brightness-110 transition-all cursor-pointer"
              >
                <Sparkles className="w-4 h-4" />
                Jalankan Analisa Cerdas
              </button>
            )}
            <button
              type="button"
              onClick={() => audioInputRef.current?.click()}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-medium rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5 text-indigo-500" />
              Unggah Rekaman Audio untuk Dianalisa
            </button>
          </div>
        </div>
      )}

      {/* Populated Analysis Dashboard */}
      {analysis && !isAnalyzing && (
        <div className="space-y-5">
          {/* 3 Radial Score Rings */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <ScoreRing
              label="Efektivitas Rapat"
              score={analysis.effectivenessScore}
              strokeClass="stroke-emerald-500"
              textClass="text-emerald-600 dark:text-emerald-400"
              subtitle="Pencapaian agenda & fokus diskusi"
            />
            <ScoreRing
              label="Kejelasan Komunikasi"
              score={analysis.clarityScore}
              strokeClass="stroke-sky-500"
              textClass="text-sky-600 dark:text-sky-400"
              subtitle="Struktur penyampaian & artikulasi"
            />
            <ScoreRing
              label="Ketajaman Tindak Lanjut"
              score={analysis.actionabilityScore}
              strokeClass="stroke-amber-500"
              textClass="text-amber-600 dark:text-amber-400"
              subtitle="Kejelasan keputusan & penanggung jawab"
            />
          </div>

          {/* Executive Verdict & Acoustic / Pacing Metrics */}
          <div className="bg-gradient-to-br from-sky-50/90 via-indigo-50/70 to-violet-50/80 dark:from-sky-950/35 dark:via-indigo-950/30 dark:to-violet-950/35 border border-indigo-200/80 dark:border-indigo-900/70 rounded-2xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Kesimpulan Evaluasi AI
              </h4>
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                <span className={`font-semibold ${getSentimentStyle(analysis.sentiment)}`}>
                  {analysis.sentiment}
                </span>
                <span aria-hidden="true">·</span>
                <span>{analysis.pacingLabel}</span>
                <span aria-hidden="true">·</span>
                <span>{analysis.wordCount} kata</span>
                <span aria-hidden="true">·</span>
                <span>{analysis.estimatedWpm} WPM</span>
                <span aria-hidden="true">·</span>
                <span>
                  {analysis.sourceType === "audio+transcript" ? "Audio + Transkrip" : "Transkrip"}
                </span>
              </div>
            </div>

            <p className="text-sm text-slate-800 dark:text-slate-200 leading-relaxed">
              {analysis.executiveVerdict || "Evaluasi berhasil diselesaikan berdasarkan isi rekaman."}
            </p>
          </div>

          {/* Topic Distribution & Speaker Contributions */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* Topic Breakdown */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-2xl p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Peta Topik &amp; Dinamika Pembahasan
                </h4>
                <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  {analysis.topicBreakdown.length} topik
                </span>
              </div>

              {analysis.topicBreakdown.length > 0 ? (
                <>
                  {/* Multi-colour stacked bar */}
                  <div className="h-3 w-full rounded-lg overflow-hidden flex gap-0.5 bg-slate-100 dark:bg-slate-800">
                    {analysis.topicBreakdown.map((t, idx) => (
                      <div
                        key={idx}
                        style={{ width: `${Math.max(5, t.sharePercent)}%` }}
                        className={`h-full bg-gradient-to-r ${TOPIC_BAR_GRADIENTS[idx % TOPIC_BAR_GRADIENTS.length]}`}
                        title={`${t.topic}: ${t.sharePercent}%`}
                      />
                    ))}
                  </div>

                  <div className="space-y-2.5 pt-1">
                    {analysis.topicBreakdown.map((t, idx) => (
                      <div key={idx} className="flex items-center justify-between gap-3 text-xs">
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className={`w-2.5 h-2.5 rounded-xs shrink-0 ${TOPIC_DOT_COLORS[idx % TOPIC_DOT_COLORS.length]}`}
                            aria-hidden="true"
                          />
                          <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
                            {t.topic}
                          </span>
                          <span className="text-slate-400 dark:text-slate-500 shrink-0">
                            · {t.tone}
                          </span>
                        </div>
                        <span className="font-mono font-semibold text-slate-700 dark:text-slate-300 tabular-nums shrink-0">
                          {t.sharePercent}%
                        </span>
                      </div>
                    ))}
                  </div>
                </>
              ) : (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Distribusi topik tidak tersedia untuk catatan singkat.
                </p>
              )}
            </div>

            {/* Speaker / Role Highlights */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-2xl p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Pola Kontribusi Pembicara
                </h4>
                <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  {analysis.speakerHighlights.length} peran
                </span>
              </div>

              {analysis.speakerHighlights.length > 0 ? (
                <div className="space-y-3">
                  {analysis.speakerHighlights.map((sp, idx) => (
                    <div key={idx} className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-slate-800 dark:text-slate-200 truncate">
                          {sp.label}
                        </span>
                        <span className="font-mono text-slate-600 dark:text-slate-300 tabular-nums shrink-0">
                          {sp.sharePercent}%
                        </span>
                      </div>
                      <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                        <div
                          style={{ width: `${Math.min(100, sp.sharePercent)}%` }}
                          className={`h-full rounded-full bg-gradient-to-r ${TOPIC_BAR_GRADIENTS[(idx + 1) % TOPIC_BAR_GRADIENTS.length]}`}
                        />
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
                        {sp.contributionFocus}
                      </p>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Belum ada pemisahan pembicara yang terdeteksi dalam rekaman.
                </p>
              )}
            </div>
          </div>

          {/* Strengths, Coaching Improvements & Risks */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            <div className="bg-white dark:bg-slate-900 border border-emerald-200/80 dark:border-emerald-900/60 rounded-2xl p-5 space-y-3">
              <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-400">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <h4 className="text-sm font-semibold">Keunggulan Rapat</h4>
              </div>
              {analysis.strengths.length > 0 ? (
                <ul className="space-y-2 text-xs text-slate-700 dark:text-slate-300 list-disc pl-4 leading-relaxed">
                  {analysis.strengths.map((item, idx) => (
                    <li key={idx}>{item}</li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-slate-500 dark:text-slate-400">Tidak ada catatan.</p>
              )}
            </div>

            <div className="bg-white dark:bg-slate-900 border border-sky-200/80 dark:border-sky-900/60 rounded-2xl p-5 space-y-3">
              <div className="flex items-center gap-2 text-sky-700 dark:text-sky-400">
                <Lightbulb className="w-4 h-4 shrink-0" />
                <h4 className="text-sm font-semibold">Saran Perbaikan Cerdas</h4>
              </div>
              {analysis.improvements.length > 0 ? (
                <ul className="space-y-2 text-xs text-slate-700 dark:text-slate-300 list-disc pl-4 leading-relaxed">
                  {analysis.improvements.map((item, idx) => (
                    <li key={idx}>{item}</li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-slate-500 dark:text-slate-400">Tidak ada saran tambahan.</p>
              )}
            </div>

            <div className="bg-white dark:bg-slate-900 border border-rose-200/80 dark:border-rose-900/60 rounded-2xl p-5 space-y-3">
              <div className="flex items-center gap-2 text-rose-700 dark:text-rose-400">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <h4 className="text-sm font-semibold">Risiko &amp; Hambatan</h4>
              </div>
              {analysis.risksAndBlockers.length > 0 ? (
                <ul className="space-y-2 text-xs text-slate-700 dark:text-slate-300 list-disc pl-4 leading-relaxed">
                  {analysis.risksAndBlockers.map((item, idx) => (
                    <li key={idx}>{item}</li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Tidak ditemukan risiko kritis atau hambatan besar.
                </p>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
