import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  LayoutGrid,
  Loader2,
  Mic,
  Moon,
  Plus,
  Sparkles,
  Sun,
} from "lucide-react";
import type { ConfirmDialogRequest, MeetingNoteRecord } from "../types/meeting";
import { exportMeetingToPdf } from "../lib/exporters";
import { safeParseJsonResponse } from "../lib/safeFetchJson";
import { getLocalRecording, transcribeBlobInChunks } from "../lib/localAudioStore";
import { buildShareableSummaryText, splitTranscriptForRefine } from "../lib/transcriptUtils";
import { VoiceRecorderBar } from "./VoiceRecorderBar";
import type { CapturedAudioPayload } from "./RecordingAnalysisPanel";

interface QuickRecordModeProps {
  meeting: MeetingNoteRecord;
  isDark: boolean;
  isSummarizing: boolean;
  autoStartNonce: number;
  autoSaveAtIso?: string | null;
  recoveredAudio?: { objectUrl: string; payload: CapturedAudioPayload } | null;
  onToggleTheme: () => void;
  onExitToFullMode: () => void;
  onStartNewQuickMeeting: () => void;
  onUpdateMeeting: (updated: MeetingNoteRecord) => void;
  onSummarizeAi: (meeting: MeetingNoteRecord) => Promise<void>;
  getDriveAccessToken?: () => string | null;
  onConnectGoogleDrive?: () => Promise<string | null>;
  onOpenServerDiagnostics?: () => void;
  onRequestConfirm: (req: ConfirmDialogRequest) => void;
  onRecordingStateChange?: (
    meetingId: string,
    state: { isRecording: boolean; interimText: string }
  ) => void;
  onAutoSaveAudioChunk?: (meeting: MeetingNoteRecord, chunk: Blob, mimeType: string) => void;
  onCleanRecordingStop?: (meetingId: string) => void;
}

type PipelineStage = "idle" | "refining" | "summarizing" | "done" | "error";

export function QuickRecordMode({
  meeting,
  isDark,
  isSummarizing,
  autoStartNonce,
  autoSaveAtIso,
  recoveredAudio,
  onToggleTheme,
  onExitToFullMode,
  onStartNewQuickMeeting,
  onUpdateMeeting,
  onSummarizeAi,
  getDriveAccessToken,
  onConnectGoogleDrive,
  onOpenServerDiagnostics,
  onRequestConfirm,
  onRecordingStateChange,
  onAutoSaveAudioChunk,
  onCleanRecordingStop,
}: QuickRecordModeProps) {
  const [pipelineStage, setPipelineStage] = useState<PipelineStage>("idle");
  const [pipelineMessage, setPipelineMessage] = useState<string | null>(null);
  const [isRecordingNow, setIsRecordingNow] = useState(false);
  const [showTranscript, setShowTranscript] = useState(false);
  const [copiedFeedback, setCopiedFeedback] = useState(false);
  const [lastCapturedAudio, setLastCapturedAudio] = useState<CapturedAudioPayload | null>(
    () => recoveredAudio?.payload ?? null
  );

  const latestMeetingRef = useRef(meeting);
  useEffect(() => {
    latestMeetingRef.current = meeting;
  }, [meeting]);

  // Reset local step UI when switching to a brand new quick meeting
  useEffect(() => {
    setPipelineStage("idle");
    setPipelineMessage(null);
    setShowTranscript(false);
    setCopiedFeedback(false);
    setLastCapturedAudio(recoveredAudio?.payload ?? null);
  }, [meeting.id]);

  const updateContent = (patch: Partial<MeetingNoteRecord["content"]>) => {
    const current = latestMeetingRef.current;
    onUpdateMeeting({
      ...current,
      updatedAtIso: new Date().toISOString(),
      content: {
        ...current.content,
        ...patch,
      },
    });
  };

  const handleAppendTranscript = (chunk: string) => {
    const current = latestMeetingRef.current;
    const existing = current.content.transcript.trim();
    const next = existing ? `${existing}\n${chunk}` : chunk;
    onUpdateMeeting({
      ...current,
      updatedAtIso: new Date().toISOString(),
      content: {
        ...current.content,
        transcript: next,
      },
    });
  };

  const handleDurationTick = (addedSeconds: number) => {
    const current = latestMeetingRef.current;
    onUpdateMeeting({
      ...current,
      durationSeconds: current.durationSeconds + addedSeconds,
      updatedAtIso: new Date().toISOString(),
    });
  };

  const hasSummaryOutput = useMemo(() => {
    return (
      Boolean(meeting.content.summary.trim()) ||
      meeting.content.keyPoints.length > 0 ||
      meeting.content.decisions.length > 0 ||
      meeting.content.actionItems.length > 0
    );
  }, [
    meeting.content.summary,
    meeting.content.keyPoints.length,
    meeting.content.decisions.length,
    meeting.content.actionItems.length,
  ]);

  const activeStep: 1 | 2 | 3 = useMemo(() => {
    if (isRecordingNow) return 1;
    if (pipelineStage === "refining" || pipelineStage === "summarizing" || isSummarizing) {
      return 2;
    }
    if (pipelineStage === "done" || hasSummaryOutput) {
      return 3;
    }
    return 1;
  }, [isRecordingNow, pipelineStage, isSummarizing, hasSummaryOutput]);

  const runSimpleSummarizePipeline = async (audioPayload: CapturedAudioPayload | null) => {
    let workingMeeting = latestMeetingRef.current;
    let workingTranscript = workingMeeting.content.transcript.trim();
    let transcribeErrorMsg: string | null = null;

    try {
      // 1) If transcript is still sparse, transcribe saved local audio in safe chunks
      if (workingTranscript.length < 15) {
        let localBlob: Blob | null = audioPayload?.blob ?? lastCapturedAudio?.blob ?? null;
        let localMime = audioPayload?.mimeType || lastCapturedAudio?.mimeType || "audio/webm";

        if (!localBlob && workingMeeting.id) {
          const saved = await getLocalRecording(workingMeeting.id);
          if (saved?.blob && saved.blob.size > 0) {
            localBlob = saved.blob;
            localMime = saved.mimeType;
          }
        }

        if (localBlob && localBlob.size > 0) {
          setPipelineStage("refining");
          setPipelineMessage("Mengubah rekaman suara menjadi teks...");
          try {
            const chunkedTranscript = await transcribeBlobInChunks(
              localBlob,
              localMime,
              workingMeeting.language,
              (prog) => setPipelineMessage(prog.message),
              (chunkText) => {
                if (!chunkText) return;
                const prevText = latestMeetingRef.current.content.transcript.trim();
                const merged = prevText ? `${prevText}\n${chunkText}` : chunkText;
                workingTranscript = merged;
                workingMeeting = {
                  ...latestMeetingRef.current,
                  updatedAtIso: new Date().toISOString(),
                  content: {
                    ...latestMeetingRef.current.content,
                    transcript: merged,
                  },
                };
                onUpdateMeeting(workingMeeting);
              }
            );
            if (chunkedTranscript && workingTranscript.length < chunkedTranscript.length) {
              workingTranscript = chunkedTranscript;
            }
          } catch (trErr) {
            transcribeErrorMsg =
              trErr instanceof Error
                ? trErr.message
                : "Gagal mengubah rekaman audio menjadi teks.";
          }
        }
      }

      if (workingTranscript.length < 15) {
        workingMeeting = latestMeetingRef.current;
        workingTranscript = workingMeeting.content.transcript.trim();
      }

      if (workingTranscript.length < 15) {
        if (transcribeErrorMsg) {
          setPipelineStage("error");
          setPipelineMessage(transcribeErrorMsg);
        } else {
          setPipelineStage("idle");
          setPipelineMessage("Belum ada suara yang cukup jelas untuk diringkas. Anda bisa rekam ulang.");
        }
        return;
      }

      // 2) Clean & separate speakers automatically (chunked for 3-hour meetings)
      setPipelineStage("refining");
      setPipelineMessage("Merapikan percakapan & memisahkan pembicara...");
      let refineSkipped = false;
      try {
        const segments = splitTranscriptForRefine(workingTranscript);
        const refinedParts: string[] = [];
        for (let i = 0; i < segments.length; i++) {
          if (segments.length > 1) {
            setPipelineMessage(`Merapikan dialog (bagian ${i + 1}/${segments.length})...`);
          }
          const resp = await fetch("/api/refine-transcript", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              transcript: segments[i],
              language: workingMeeting.language,
            }),
          });
          const data = await safeParseJsonResponse<{ refinedTranscript?: string; error?: string }>(
            resp,
            "Gagal merapikan transkrip."
          );
          if (resp.ok && data.refinedTranscript?.trim()) {
            refinedParts.push(data.refinedTranscript.trim());
          } else {
            refinedParts.push(segments[i]);
            refineSkipped = true;
          }
        }

        if (!refineSkipped || refinedParts.some((p, idx) => p !== segments[idx])) {
          workingTranscript = refinedParts.join("\n\n");
          workingMeeting = {
            ...latestMeetingRef.current,
            updatedAtIso: new Date().toISOString(),
            content: {
              ...latestMeetingRef.current.content,
              transcript: workingTranscript,
            },
          };
          onUpdateMeeting(workingMeeting);
        }
      } catch {
        refineSkipped = true;
      }

      // 3) Create simple AI summary, decisions & tasks
      setPipelineStage("summarizing");
      setPipelineMessage("Menyusun ringkasan, poin penting & tindak lanjut...");
      await onSummarizeAi(workingMeeting);

      setPipelineStage("done");
      setPipelineMessage(
        refineSkipped
          ? "Ringkasan siap! (Pemisahan pembicara dilewati sementara.)"
          : "Selesai! Ringkasan rapat dan tindak lanjut sudah siap."
      );
    } catch (err) {
      setPipelineStage("error");
      setPipelineMessage(
        err instanceof Error ? err.message : "Gagal meringkas rekaman saat ini."
      );
    }
  };

  const handleCopySummary = async () => {
    const text = buildShareableSummaryText(meeting);
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedFeedback(true);
      window.setTimeout(() => setCopiedFeedback(false), 2200);
    } catch {
      // Fallback copy
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
      setCopiedFeedback(true);
      window.setTimeout(() => setCopiedFeedback(false), 2200);
    }
  };

  const handleToggleTask = (taskId: string) => {
    const nextTasks = meeting.content.actionItems.map((item) =>
      item.id === taskId ? { ...item, completed: !item.completed } : item
    );
    updateContent({ actionItems: nextTasks });
  };

  const transcriptPreview = useMemo(() => {
    const raw = meeting.content.transcript.trim();
    if (!raw) return "";
    if (showTranscript) return raw;
    const tail = raw.slice(-420);
    return raw.length > 420 ? `…${tail}` : tail;
  }, [meeting.content.transcript, showTranscript]);

  return (
    <div className="min-h-screen flex flex-col bg-[#F5F7FC] dark:bg-[#080C18] text-slate-900 dark:text-slate-100 relative overflow-x-hidden">
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-x-0 top-0 h-80 bg-gradient-to-br from-rose-500/8 via-sky-500/8 to-indigo-500/10 dark:from-rose-500/10 dark:via-sky-500/10 dark:to-indigo-500/12 blur-3xl"
      />

      {/* Minimal distraction-free top bar */}
      <header className="sticky top-0 z-30 h-14 px-4 sm:px-6 flex items-center justify-between gap-3 bg-white/90 dark:bg-slate-900/90 backdrop-blur-md border-b border-slate-200/80 dark:border-slate-800">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="text-lg font-extrabold tracking-tight bg-gradient-to-r from-sky-600 via-indigo-600 to-violet-600 dark:from-sky-400 dark:via-indigo-400 dark:to-violet-400 bg-clip-text text-transparent">
            Notulis
          </span>
          <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border border-rose-200/80 dark:border-rose-800/70 whitespace-nowrap">
            Mode Ringkas
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={isDark ? "Ubah ke mode terang" : "Ubah ke mode gelap"}
            className="p-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            {isDark ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={onExitToFullMode}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap"
          >
            <LayoutGrid className="w-3.5 h-3.5" />
            Mode Lengkap
          </button>
        </div>
      </header>

      <main className="flex-1 w-full max-w-2xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-5 relative z-10">
        {/* Simple 3-Step Indicator */}
        <ol className="grid grid-cols-3 gap-2 sm:gap-3" aria-label="Langkah Mode Ringkas">
          {(
            [
              { step: 1, label: "1. Rekam" },
              { step: 2, label: "2. Ringkas" },
              { step: 3, label: "3. Bagikan" },
            ] as const
          ).map(({ step, label }) => {
            const isActive = activeStep === step;
            const isDone = activeStep > step;
            return (
              <li
                key={step}
                className={`flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-2xl text-xs font-semibold border transition-all ${
                  isActive
                    ? "bg-white dark:bg-slate-900 border-sky-400 dark:border-sky-600 text-sky-700 dark:text-sky-300 shadow-xs"
                    : isDone
                      ? "bg-emerald-50/80 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800/70 text-emerald-700 dark:text-emerald-300"
                      : "bg-slate-100/70 dark:bg-slate-900/40 border-slate-200/70 dark:border-slate-800 text-slate-500 dark:text-slate-400"
                }`}
              >
                {isDone && <Check className="w-3.5 h-3.5 shrink-0" />}
                <span className="truncate">{label}</span>
              </li>
            );
          })}
        </ol>

        {/* Editable Meeting Title (minimal, zero clutter) */}
        <div className="text-center space-y-1 px-2">
          <input
            type="text"
            value={meeting.content.title}
            onChange={(e) => updateContent({ title: e.target.value })}
            placeholder="Judul rapat (opsional)..."
            className="w-full text-center text-xl sm:text-2xl font-bold tracking-tight bg-transparent text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500/30 rounded-xl px-2 py-1"
          />
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Audio disimpan hemat di perangkat (aman hingga 3 jam+)
            {autoSaveAtIso
              ? ` · Tersimpan ${new Date(autoSaveAtIso).toLocaleTimeString("id-ID", {
                  hour: "2-digit",
                  minute: "2-digit",
                })}`
              : ""}
          </p>
        </div>

        {/* Step 1: Instant Compact Recorder (reuses full VoiceRecorderBar engine) */}
        <VoiceRecorderBar
          meetingId={meeting.id}
          meetingTitle={meeting.content.title}
          meetingDurationSeconds={meeting.durationSeconds}
          transcriptText={meeting.content.transcript}
          selectedLanguage={meeting.language}
          recoveredAudioUrl={recoveredAudio?.objectUrl ?? null}
          driveAudio={
            meeting.content.driveAudioFileId
              ? {
                  fileId: meeting.content.driveAudioFileId,
                  fileName: meeting.content.driveAudioFileName,
                  mimeType: meeting.content.driveAudioMimeType,
                  sizeBytes: meeting.content.driveAudioSizeBytes,
                  syncedAtIso: meeting.content.driveAudioSyncedAtIso,
                }
              : null
          }
          getDriveAccessToken={getDriveAccessToken}
          onConnectGoogleDrive={onConnectGoogleDrive}
          onSaveDriveAudioMeta={(meta) =>
            updateContent({
              driveAudioFileId: meta.fileId,
              driveAudioFileName: meta.fileName,
              driveAudioMimeType: meta.mimeType,
              driveAudioSizeBytes: meta.sizeBytes,
              driveAudioSyncedAtIso: meta.syncedAtIso,
            })
          }
          onOpenServerDiagnostics={onOpenServerDiagnostics}
          autoPipelineStage={pipelineStage === "error" ? "error" : "idle"}
          autoPipelineMessage={pipelineStage === "error" ? pipelineMessage : null}
          onLanguageChange={(lang) =>
            onUpdateMeeting({
              ...latestMeetingRef.current,
              language: lang,
              updatedAtIso: new Date().toISOString(),
            })
          }
          onAppendTranscript={handleAppendTranscript}
          onDurationTick={handleDurationTick}
          onAudioCaptured={setLastCapturedAudio}
          onRecordingStateChange={(state) => {
            setIsRecordingNow(state.isRecording);
            onRecordingStateChange?.(meeting.id, state);
          }}
          onAutoSaveAudioChunk={(chunk, mimeType) =>
            onAutoSaveAudioChunk?.(latestMeetingRef.current, chunk, mimeType)
          }
          onCleanRecordingStop={() => onCleanRecordingStop?.(meeting.id)}
          onAutoSummarizeAfterStop={(audio) => void runSimpleSummarizePipeline(audio)}
          onRequestConfirm={onRequestConfirm}
          layout="compact"
          autoStartNonce={autoStartNonce}
          forceAutoSummarize={true}
          stopLabel="Selesai & Ringkas"
        />

        {/* Step 2 / Manual Retry Action when idle with existing transcript/audio but no summary yet */}
        {!isRecordingNow &&
          !hasSummaryOutput &&
          pipelineStage !== "refining" &&
          pipelineStage !== "summarizing" &&
          (meeting.content.transcript.trim().length >= 15 || lastCapturedAudio) && (
            <div className="flex flex-col sm:flex-row items-center justify-between gap-3 p-4 rounded-2xl bg-sky-50/80 dark:bg-sky-950/35 border border-sky-200/80 dark:border-sky-800/70">
              <div className="text-xs sm:text-sm text-sky-900 dark:text-sky-200">
                <span className="font-semibold block">Langkah berikutnya:</span>
                Ubah rekaman ini menjadi ringkasan rapi &amp; daftar tugas dalam 1 ketukan.
              </div>
              <button
                type="button"
                onClick={() => void runSimpleSummarizePipeline(lastCapturedAudio)}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-gradient-to-r from-sky-500 to-indigo-600 text-white text-xs font-semibold hover:brightness-110 transition-all cursor-pointer shrink-0"
              >
                <Sparkles className="w-4 h-4" />
                Ringkas Sekarang
              </button>
            </div>
          )}

        {/* Clear loading card for Step 2 */}
        {(pipelineStage === "refining" || pipelineStage === "summarizing" || isSummarizing) && (
          <div className="flex items-center gap-3 p-4 rounded-2xl bg-indigo-50/80 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800/70 text-indigo-900 dark:text-indigo-200 text-sm">
            <Loader2 className="w-5 h-5 animate-spin shrink-0 text-indigo-600 dark:text-indigo-400" />
            <div className="min-w-0">
              <p className="font-semibold">Menyiapkan ringkasan rapat...</p>
              <p className="text-xs text-indigo-700/80 dark:text-indigo-300/80">
                {pipelineMessage || "Mohon tunggu sebentar."}
              </p>
            </div>
          </div>
        )}

        {/* Step 3: Clean Summary & Simple Next Actions */}
        {hasSummaryOutput && (
          <section className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-3xl p-5 sm:p-6 space-y-5 shadow-xs">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-400">
                <CheckCircle2 className="w-5 h-5 shrink-0" />
                <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                  Hasil Ringkasan
                </h2>
              </div>
              <button
                type="button"
                onClick={() => void runSimpleSummarizePipeline(lastCapturedAudio)}
                disabled={isSummarizing || pipelineStage === "refining" || pipelineStage === "summarizing"}
                className="text-xs font-medium text-sky-600 dark:text-sky-400 hover:underline cursor-pointer disabled:opacity-50"
              >
                Ringkas ulang
              </button>
            </div>

            {meeting.content.summary.trim() && (
              <p className="text-sm leading-relaxed text-slate-700 dark:text-slate-200 whitespace-pre-line">
                {meeting.content.summary}
              </p>
            )}

            {meeting.content.keyPoints.length > 0 && (
              <div className="space-y-1.5">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  Poin Penting
                </h3>
                <ul className="space-y-1.5 text-sm text-slate-700 dark:text-slate-200 list-disc pl-5">
                  {meeting.content.keyPoints.map((pt, i) => (
                    <li key={i}>{pt}</li>
                  ))}
                </ul>
              </div>
            )}

            {meeting.content.decisions.length > 0 && (
              <div className="space-y-1.5">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  Keputusan
                </h3>
                <ul className="space-y-1.5 text-sm text-slate-700 dark:text-slate-200 list-disc pl-5">
                  {meeting.content.decisions.map((dec, i) => (
                    <li key={i}>{dec}</li>
                  ))}
                </ul>
              </div>
            )}

            {meeting.content.actionItems.length > 0 && (
              <div className="space-y-2">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  Tindak Lanjut
                </h3>
                <div className="space-y-2">
                  {meeting.content.actionItems.map((item) => (
                    <label
                      key={item.id}
                      className="flex items-start gap-2.5 p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/60 cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={item.completed}
                        onChange={() => handleToggleTask(item.id)}
                        className="mt-0.5 rounded border-slate-300 dark:border-slate-600 text-sky-600 focus:ring-sky-500"
                      />
                      <span className="text-sm flex-1 min-w-0">
                        <span
                          className={
                            item.completed
                              ? "line-through text-slate-400 dark:text-slate-500"
                              : "text-slate-800 dark:text-slate-100"
                          }
                        >
                          {item.task}
                        </span>
                        {(item.assignee || (item.dueDate && item.dueDate !== "-")) && (
                          <span className="block text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                            {item.assignee}
                            {item.dueDate && item.dueDate !== "-" ? ` · ${item.dueDate}` : ""}
                          </span>
                        )}
                      </span>
                    </label>
                  ))}
                </div>
              </div>
            )}

            {/* Simple Next-Step Action Buttons */}
            <div className="pt-3 border-t border-slate-100 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => void handleCopySummary()}
                className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-gradient-to-r from-sky-500 to-indigo-600 text-white text-sm font-semibold hover:brightness-110 transition-all cursor-pointer"
              >
                {copiedFeedback ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                {copiedFeedback ? "Ringkasan Disalin" : "Salin Ringkasan"}
              </button>

              <button
                type="button"
                onClick={() => exportMeetingToPdf(meeting)}
                className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 text-sm font-semibold hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors cursor-pointer"
              >
                <Download className="w-4 h-4" />
                Unduh PDF
              </button>

              <button
                type="button"
                onClick={onStartNewQuickMeeting}
                className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-rose-200 dark:border-rose-900/70 bg-rose-50/70 dark:bg-rose-950/35 text-rose-700 dark:text-rose-300 text-sm font-semibold hover:bg-rose-100 dark:hover:bg-rose-900/40 transition-colors cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                Rekam Rapat Baru
              </button>

              <button
                type="button"
                onClick={onExitToFullMode}
                className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 text-slate-700 dark:text-slate-200 text-sm font-semibold hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                Edit di Mode Lengkap
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </section>
        )}

        {/* Compact Collapsible Live Transcript Preview */}
        {meeting.content.transcript.trim().length > 0 && (
          <section className="bg-white/90 dark:bg-slate-900/90 border border-slate-200/80 dark:border-slate-800 rounded-2xl overflow-hidden">
            <button
              type="button"
              onClick={() => setShowTranscript((v) => !v)}
              className="w-full px-4 py-3 flex items-center justify-between text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors cursor-pointer"
            >
              <span className="inline-flex items-center gap-2">
                <Mic className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                Transkrip {isRecordingNow ? "Langsung" : "Tersimpan"} (
                {meeting.content.transcript.trim().split(/\s+/).length} kata)
              </span>
              {showTranscript ? (
                <ChevronUp className="w-4 h-4 text-slate-400" />
              ) : (
                <ChevronDown className="w-4 h-4 text-slate-400" />
              )}
            </button>
            <div className="px-4 pb-4 text-xs sm:text-sm leading-relaxed text-slate-600 dark:text-slate-300 whitespace-pre-line border-t border-slate-100 dark:border-slate-800 pt-3 max-h-80 overflow-y-auto">
              {transcriptPreview}
            </div>
          </section>
        )}

        {/* Subtle reassurance footer */}
        {!hasSummaryOutput && !isRecordingNow && (
          <p className="text-center text-xs text-slate-500 dark:text-slate-400 pt-1">
            Alur sederhana: <strong>Rekam</strong> → tekan{" "}
            <strong>Selesai &amp; Ringkas</strong> → <strong>Salin / Unduh PDF</strong>.
          </p>
        )}
      </main>
    </div>
  );
}
