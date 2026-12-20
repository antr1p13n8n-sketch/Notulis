import { useEffect, useMemo, useRef, useState } from "react";
import {
  AudioLines,
  Bot,
  CalendarPlus,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  Download,
  ExternalLink,
  FileSignature,
  FileSpreadsheet,
  FileText,
  MessageSquareText,
  Orbit,
  Plus,
  Search,
  Sparkles,
  Square,
  Trash2,
  Volume2,
  Wand2,
  X,
} from "lucide-react";
import type { ConfirmDialogRequest, MeetingActionItem, MeetingNoteRecord } from "../types/meeting";
import { SUPPORTED_LANGUAGES } from "../types/meeting";
import { exportMeetingToPdf, exportMeetingsToCsv } from "../lib/exporters";
import { VoiceRecorderBar } from "./VoiceRecorderBar";
import { MeetingCopilotPanel } from "./MeetingCopilotPanel";
import { NotulisStudioPanel } from "./NotulisStudioPanel";
import { MeetingIntelligence3DPanel } from "./MeetingIntelligence3DPanel";
import {
  escapeSpeakerRegExp,
  parseSpeakerTurns,
  SpeakerDialogView,
} from "./SpeakerDialogView";
import {
  RecordingAnalysisPanel,
  type CapturedAudioPayload,
} from "./RecordingAnalysisPanel";

interface MeetingDocumentViewProps {
  meeting: MeetingNoteRecord;
  isGoogleWorkspaceConnected: boolean;
  isSummarizing: boolean;
  isAnalyzing: boolean;
  autoSaveAtIso?: string | null;
  recoveredAudio?: { objectUrl: string; payload: CapturedAudioPayload } | null;
  onUpdateMeeting: (updated: MeetingNoteRecord) => void;
  onSummarizeAi: (meeting: MeetingNoteRecord) => Promise<void>;
  onAnalyzeRecording: (
    meeting: MeetingNoteRecord,
    audio?: CapturedAudioPayload | null
  ) => Promise<void>;
  onExportGoogleDocs: (meeting: MeetingNoteRecord) => Promise<{ url: string }>;
  onSyncToCalendar: (meeting: MeetingNoteRecord) => Promise<void>;
  onDeleteMeeting: (meetingId: string) => Promise<void>;
  onRequestConfirm: (req: ConfirmDialogRequest) => void;
  onRecordingStateChange?: (meetingId: string, state: { isRecording: boolean; interimText: string }) => void;
  onAutoSaveAudioChunk?: (meeting: MeetingNoteRecord, chunk: Blob, mimeType: string) => void;
  onCleanRecordingStop?: (meetingId: string) => void;
  onCreateFollowUpMeeting: (
    overrides: Partial<MeetingNoteRecord["content"]> & { meetingDate?: string },
    language?: string
  ) => Promise<void>;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function HighlightedText({
  text,
  query,
  activeMatchOffset,
  baseMatchIndex,
  registerMatchRef,
}: {
  text: string;
  query: string;
  activeMatchOffset: number;
  baseMatchIndex: number;
  registerMatchRef: (idx: number, el: HTMLElement | null) => void;
}) {
  if (!query.trim()) return <>{text}</>;
  const regex = new RegExp(`(${escapeRegExp(query.trim())})`, "gi");
  const parts = text.split(regex);
  let localCount = 0;

  return (
    <>
      {parts.map((part, i) => {
        if (part.toLowerCase() === query.trim().toLowerCase()) {
          const globalIdx = baseMatchIndex + localCount;
          localCount++;
          const isCurrent = globalIdx === activeMatchOffset;
          return (
            <mark
              key={i}
              ref={(el) => registerMatchRef(globalIdx, el)}
              className={`px-0.5 rounded-xs ${
                isCurrent
                  ? "bg-amber-400 text-slate-950 ring-2 ring-amber-500"
                  : "bg-amber-200/80 dark:bg-amber-500/30 text-slate-900 dark:text-amber-100"
              }`}
            >
              {part}
            </mark>
          );
        }
        return <span key={i}>{part}</span>;
      })}
    </>
  );
}

export function MeetingDocumentView({
  meeting,
  isGoogleWorkspaceConnected,
  isSummarizing,
  isAnalyzing,
  autoSaveAtIso,
  recoveredAudio,
  onUpdateMeeting,
  onSummarizeAi,
  onAnalyzeRecording,
  onExportGoogleDocs,
  onSyncToCalendar,
  onDeleteMeeting,
  onRequestConfirm,
  onRecordingStateChange,
  onAutoSaveAudioChunk,
  onCleanRecordingStop,
  onCreateFollowUpMeeting,
}: MeetingDocumentViewProps) {
  const [docTab, setDocTab] = useState<"minutes" | "graph3d" | "studio" | "analysis" | "copilot">("minutes");
  const [capturedAudio, setCapturedAudio] = useState<CapturedAudioPayload | null>(
    () => recoveredAudio?.payload ?? null
  );
  const [docSearchQuery, setDocSearchQuery] = useState("");
  const [activeMatchIndex, setActiveMatchIndex] = useState(0);
  const [transcriptViewMode, setTranscriptViewMode] = useState<"dialog" | "edit">(() =>
    parseSpeakerTurns(meeting.content.transcript).hasDetectedSpeakers ? "dialog" : "edit"
  );
  const [isRefiningTranscript, setIsRefiningTranscript] = useState(false);
  const [autoPipelineStage, setAutoPipelineStage] = useState<
    "idle" | "refining" | "summarizing" | "done" | "error"
  >("idle");
  const [autoPipelineMessage, setAutoPipelineMessage] = useState<string | null>(null);
  const [isGeneratingBriefing, setIsGeneratingBriefing] = useState(false);
  const [briefingAudioUrl, setBriefingAudioUrl] = useState<string | null>(null);
  const [newTaskText, setNewTaskText] = useState("");
  const [exportedDocUrl, setExportedDocUrl] = useState<string | null>(null);
  const [actionBanner, setActionBanner] = useState<string | null>(null);

  const latestMeetingRef = useRef(meeting);
  useEffect(() => {
    latestMeetingRef.current = meeting;
  }, [meeting]);

  const matchRefs = useRef<Map<number, HTMLElement>>(new Map());
  const registerMatchRef = (idx: number, el: HTMLElement | null) => {
    if (el) {
      matchRefs.current.set(idx, el);
    } else {
      matchRefs.current.delete(idx);
    }
  };

  // Reset search & session audio state when switching meeting document
  useEffect(() => {
    setDocSearchQuery("");
    setActiveMatchIndex(0);
    setExportedDocUrl(null);
    setActionBanner(null);
    setAutoPipelineStage("idle");
    setAutoPipelineMessage(null);
    setCapturedAudio(recoveredAudio?.payload ?? null);
    setBriefingAudioUrl(null);
    setTranscriptViewMode(
      parseSpeakerTurns(meeting.content.transcript).hasDetectedSpeakers ? "dialog" : "edit"
    );
  }, [meeting.id]);

  useEffect(() => {
    if (recoveredAudio?.payload) {
      setCapturedAudio((prev) => prev ?? recoveredAudio.payload);
    }
  }, [recoveredAudio]);

  // Count matches across Summary, KeyPoints, Decisions, PersonalNotes, and Transcript
  const matchSegments = useMemo(() => {
    const q = docSearchQuery.trim();
    if (!q) {
      return { total: 0, summaryBase: 0, transcriptBase: 0 };
    }
    const regex = new RegExp(escapeRegExp(q), "gi");
    const countMatches = (s: string) => (s.match(regex) ?? []).length;

    const summaryCount = countMatches(meeting.content.summary);
    const transcriptCount = countMatches(meeting.content.transcript);
    return {
      total: summaryCount + transcriptCount,
      summaryBase: 0,
      transcriptBase: summaryCount,
    };
  }, [docSearchQuery, meeting.content.summary, meeting.content.transcript]);

  useEffect(() => {
    if (matchSegments.total === 0) {
      setActiveMatchIndex(0);
      return;
    }
    if (activeMatchIndex >= matchSegments.total) {
      setActiveMatchIndex(0);
    }
    const target = matchRefs.current.get(activeMatchIndex);
    if (target) {
      target.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [activeMatchIndex, matchSegments.total, docSearchQuery]);

  const jumpMatch = (dir: 1 | -1) => {
    if (matchSegments.total === 0) return;
    setActiveMatchIndex(
      (prev) => (prev + dir + matchSegments.total) % matchSegments.total
    );
  };

  const updateContent = (patch: Partial<MeetingNoteRecord["content"]>) => {
    onUpdateMeeting({
      ...meeting,
      updatedAtIso: new Date().toISOString(),
      content: {
        ...meeting.content,
        ...patch,
      },
    });
  };

  const handleAppendTranscript = (chunk: string) => {
    const existing = meeting.content.transcript.trim();
    const next = existing ? `${existing}\n${chunk}` : chunk;
    updateContent({ transcript: next });
  };

  const handleDurationTick = (addedSeconds: number) => {
    onUpdateMeeting({
      ...meeting,
      durationSeconds: meeting.durationSeconds + addedSeconds,
      updatedAtIso: new Date().toISOString(),
    });
  };

  const handleToggleTask = (taskId: string) => {
    const nextTasks = meeting.content.actionItems.map((item) =>
      item.id === taskId ? { ...item, completed: !item.completed } : item
    );
    updateContent({ actionItems: nextTasks });
  };

  const handleAddTask = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTaskText.trim()) return;
    const item: MeetingActionItem = {
      id: crypto.randomUUID(),
      task: newTaskText.trim(),
      assignee: "Tim",
      dueDate: "-",
      completed: false,
    };
    updateContent({ actionItems: [...meeting.content.actionItems, item] });
    setNewTaskText("");
  };

  const handleRefineTranscript = async () => {
    const current = latestMeetingRef.current;
    if (!current.content.transcript.trim() || isRefiningTranscript) return;
    setIsRefiningTranscript(true);
    setActionBanner(null);
    try {
      const resp = await fetch("/api/refine-transcript", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          transcript: current.content.transcript,
          language: current.language,
        }),
      });
      const data = (await resp.json()) as { refinedTranscript?: string; error?: string };
      if (!resp.ok || !data.refinedTranscript) {
        throw new Error(data.error || "Gagal merapikan transkrip dengan AI.");
      }
      onUpdateMeeting({
        ...current,
        updatedAtIso: new Date().toISOString(),
        content: { ...current.content, transcript: data.refinedTranscript },
      });
      setTranscriptViewMode("dialog");
      setActionBanner("Transkrip berhasil dirapikan & dikelompokkan pembicaranya oleh AI.");
    } catch (err) {
      setActionBanner(err instanceof Error ? err.message : "Gagal merapikan transkrip.");
    } finally {
      setIsRefiningTranscript(false);
    }
  };

  const handleRenameSpeaker = (oldName: string, newName: string) => {
    const trimmedOld = oldName.trim();
    const trimmedNew = newName.trim();
    if (!trimmedOld || !trimmedNew || trimmedOld === trimmedNew) return;
    const current = latestMeetingRef.current;
    const pattern = new RegExp(
      `^(\\[\\d{1,2}:\\d{2}(?::\\d{2})?\\]\\s*)?(?:\\*\\*)?${escapeSpeakerRegExp(trimmedOld)}(?=\\s*(?:\\(\\d{1,2}:\\d{2}(?::\\d{2})?\\))?(?:\\*\\*)?\\s*:)`,
      "gm"
    );
    const updatedTranscript = current.content.transcript.replace(pattern, (_m, ts) => {
      return `${ts ?? ""}${trimmedNew}`;
    });
    const nextParticipants = Array.from(
      new Set([
        ...current.content.participants.filter((p) => p !== trimmedOld),
        trimmedNew,
      ])
    );
    onUpdateMeeting({
      ...current,
      updatedAtIso: new Date().toISOString(),
      content: {
        ...current.content,
        transcript: updatedTranscript,
        participants: nextParticipants,
      },
    });
    setActionBanner(`Nama pembicara "${trimmedOld}" diubah menjadi "${trimmedNew}".`);
  };

  const handleAutoSummarizeAfterStop = async (audioPayload: CapturedAudioPayload | null) => {
    let workingMeeting = latestMeetingRef.current;
    let workingTranscript = workingMeeting.content.transcript.trim();

    try {
      // Step 1: If live transcript is sparse but full audio exists, transcribe entire audio first
      if (workingTranscript.length < 15 && audioPayload?.base64) {
        setAutoPipelineStage("refining");
        setAutoPipelineMessage("Mengubah rekaman suara percakapan menjadi teks...");
        const trResp = await fetch("/api/transcribe-audio", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            audioBase64: audioPayload.base64,
            mimeType: audioPayload.mimeType,
            language: workingMeeting.language,
          }),
        });
        const trData = (await trResp.json()) as { transcript?: string; error?: string };
        if (trResp.ok && trData.transcript?.trim()) {
          workingTranscript = trData.transcript.trim();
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
      }

      if (workingTranscript.length < 15) {
        setAutoPipelineStage("idle");
        setAutoPipelineMessage(null);
        return;
      }

      // Step 2: Refine & separate speaker turns automatically
      setAutoPipelineStage("refining");
      setAutoPipelineMessage("Merapikan dialog & memisahkan pembicara secara otomatis...");
      setIsRefiningTranscript(true);
      try {
        const refResp = await fetch("/api/refine-transcript", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            transcript: workingTranscript,
            language: workingMeeting.language,
          }),
        });
        const refData = (await refResp.json()) as { refinedTranscript?: string };
        if (refResp.ok && refData.refinedTranscript?.trim()) {
          workingTranscript = refData.refinedTranscript.trim();
          workingMeeting = {
            ...latestMeetingRef.current,
            updatedAtIso: new Date().toISOString(),
            content: {
              ...latestMeetingRef.current.content,
              transcript: workingTranscript,
            },
          };
          onUpdateMeeting(workingMeeting);
          setTranscriptViewMode("dialog");
        }
      } finally {
        setIsRefiningTranscript(false);
      }

      // Step 3: Automatically summarize conversation into minutes, decisions & tasks
      setAutoPipelineStage("summarizing");
      setAutoPipelineMessage("Menyusun ringkasan otomatis, poin utama, keputusan & tugas...");
      await onSummarizeAi(workingMeeting);

      setAutoPipelineStage("done");
      setAutoPipelineMessage(
        "Percakapan selesai dipisah per pembicara dan diringkas otomatis!"
      );
      setDocTab("minutes");
    } catch (err) {
      setAutoPipelineStage("error");
      setAutoPipelineMessage(
        err instanceof Error
          ? err.message
          : "Gagal menyelesaikan perangkuman otomatis percakapan."
      );
    }
  };

  const handlePlayVoiceBriefing = async () => {
    const sourceText =
      meeting.content.summary.trim() ||
      meeting.content.keyPoints.join(". ") ||
      meeting.content.transcript.trim();
    if (!sourceText || isGeneratingBriefing) return;
    setIsGeneratingBriefing(true);
    setActionBanner(null);
    try {
      const resp = await fetch("/api/tts-briefing", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: meeting.content.title,
          text: sourceText,
          language: meeting.language,
        }),
      });
      const data = (await resp.json()) as {
        audioBase64?: string;
        mimeType?: string;
        error?: string;
      };
      if (!resp.ok || !data.audioBase64) {
        throw new Error(data.error || "Gagal membuat audio briefing AI.");
      }
      setBriefingAudioUrl(`data:${data.mimeType || "audio/wav"};base64,${data.audioBase64}`);
    } catch (err) {
      setActionBanner(err instanceof Error ? err.message : "Gagal membuat audio briefing AI.");
    } finally {
      setIsGeneratingBriefing(false);
    }
  };

  const handleGoogleDocsClick = () => {
    if (!isGoogleWorkspaceConnected) {
      setActionBanner("Masuk dengan Google terlebih dahulu untuk mengekspor ke Google Docs.");
      return;
    }
    onRequestConfirm({
      title: "Ekspor Catatan ke Google Docs?",
      description: `Notulis akan membuat dokumen Google Docs baru berjudul "Notulis — ${meeting.content.title || "Catatan Rapat"}" di akun Google Drive Anda.`,
      confirmLabel: "Buat Google Docs",
      onConfirm: async () => {
        const res = await onExportGoogleDocs(meeting);
        setExportedDocUrl(res.url);
        setActionBanner("Catatan berhasil diekspor ke Google Docs.");
      },
    });
  };

  const handleCalendarSyncClick = () => {
    if (!isGoogleWorkspaceConnected) {
      setActionBanner("Masuk dengan Google terlebih dahulu untuk menyinkronkan ke Google Calendar.");
      return;
    }
    const isUpdateExisting = Boolean(meeting.calendarEventId);
    onRequestConfirm({
      title: isUpdateExisting
        ? "Perbarui Deskripsi Acara di Google Calendar?"
        : "Buat Acara Rapat Baru di Google Calendar?",
      description: isUpdateExisting
        ? "Ringkasan AI dan daftar tindak lanjut rapat ini akan ditulis ke deskripsi acara Google Calendar yang tertaut."
        : `Acara baru berjudul "${meeting.content.title || "Catatan Rapat"}" beserta ringkasan AI akan ditambahkan ke Google Calendar Anda.`,
      confirmLabel: isUpdateExisting ? "Perbarui Acara" : "Simpan ke Kalender",
      onConfirm: async () => {
        await onSyncToCalendar(meeting);
        setActionBanner("Ringkasan rapat berhasil disinkronkan ke Google Calendar.");
      },
    });
  };

  const langLabel =
    SUPPORTED_LANGUAGES.find((l) => l.code === meeting.language)?.label ??
    meeting.language.toUpperCase();

  return (
    <div className="space-y-5">
      {/* Document Header & Metadata (Zero-Pill Discipline + Full-Colour Top Accent) */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-2xl overflow-hidden">
        <div className="h-1 bg-gradient-to-r from-cyan-500 via-indigo-500 to-rose-500" />
        <div className="p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex-1 min-w-[260px] space-y-1.5">
              <input
                type="text"
                value={meeting.content.title}
                onChange={(e) => updateContent({ title: e.target.value })}
                placeholder="Judul Rapat (klik untuk mengubah)..."
                className="w-full text-xl sm:text-2xl font-bold tracking-tight bg-transparent text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500/40 rounded-md px-1 -mx-1"
              />
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                <span>
                  {new Date(meeting.meetingDate).toLocaleString("id-ID", {
                    dateStyle: "long",
                    timeStyle: "short",
                  })}
                </span>
                <span aria-hidden="true">·</span>
                <span className="text-sky-700 dark:text-sky-400 font-medium">{langLabel}</span>
                <span aria-hidden="true">·</span>
                <span>
                  Durasi {Math.floor(meeting.durationSeconds / 60)}m {meeting.durationSeconds % 60}d
                </span>
                <span aria-hidden="true">·</span>
                <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                  Terenkripsi Ujung-ke-Ujung
                </span>
                {autoSaveAtIso && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-sky-700 dark:text-sky-400 font-medium">
                      Auto-save draf lokal{" "}
                      {new Date(autoSaveAtIso).toLocaleTimeString("id-ID", {
                        hour: "2-digit",
                        minute: "2-digit",
                        second: "2-digit",
                      })}
                    </span>
                  </>
                )}
                {meeting.content.analysis && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-violet-700 dark:text-violet-400 font-semibold">
                      Skor Efektivitas {meeting.content.analysis.effectivenessScore}/100
                    </span>
                  </>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void onSummarizeAi(meeting)}
                disabled={isSummarizing || !meeting.content.transcript.trim()}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-xl bg-gradient-to-r from-sky-500 via-blue-600 to-indigo-600 text-white hover:brightness-110 transition-all whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
              >
                <Sparkles className="w-3.5 h-3.5" />
                {isSummarizing ? "Meringkas..." : "Ringkas AI"}
              </button>

              <button
                type="button"
                onClick={() => {
                  setDocTab("analysis");
                  void onAnalyzeRecording(meeting, capturedAudio);
                }}
                disabled={
                  isAnalyzing ||
                  (!capturedAudio && meeting.content.transcript.trim().length < 10)
                }
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-xl bg-gradient-to-r from-violet-600 via-fuchsia-600 to-rose-500 text-white hover:brightness-110 transition-all whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
              >
                <AudioLines className="w-3.5 h-3.5" />
                {isAnalyzing ? "Menganalisa..." : "Analisa Rekaman"}
              </button>

              <button
                type="button"
                onClick={handleCalendarSyncClick}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-xl border border-emerald-200/80 dark:border-emerald-800/70 bg-emerald-50/50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100/70 dark:hover:bg-emerald-900/40 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <CalendarPlus className="w-3.5 h-3.5" />
                Kalender
              </button>

              <button
                type="button"
                onClick={() => exportMeetingToPdf(meeting)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-xl border border-rose-200/80 dark:border-rose-800/70 bg-rose-50/50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300 hover:bg-rose-100/70 dark:hover:bg-rose-900/40 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                PDF
              </button>

              <button
                type="button"
                onClick={() =>
                  exportMeetingsToCsv(
                    [meeting],
                    `${(meeting.content.title || "notulis").toLowerCase().replace(/[^a-z0-9]+/gi, "-")}.csv`
                  )
                }
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-xl border border-amber-200/80 dark:border-amber-800/70 bg-amber-50/50 dark:bg-amber-950/30 text-amber-700 dark:text-amber-300 hover:bg-amber-100/70 dark:hover:bg-amber-900/40 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                CSV
              </button>

              <button
                type="button"
                onClick={handleGoogleDocsClick}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-xl border border-sky-200/80 dark:border-sky-800/70 bg-sky-50/50 dark:bg-sky-950/30 text-sky-700 dark:text-sky-300 hover:bg-sky-100/70 dark:hover:bg-sky-900/40 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <FileText className="w-3.5 h-3.5" />
                Google Docs
              </button>

              <button
                type="button"
                onClick={() =>
                  onRequestConfirm({
                    title: "Hapus Catatan Rapat?",
                    description: `Catatan "${meeting.content.title || "Rapat Tanpa Judul"}" akan dihapus permanen dari cloud dan semua perangkat.`,
                    confirmLabel: "Hapus Catatan",
                    variant: "danger",
                    onConfirm: () => onDeleteMeeting(meeting.id),
                  })
                }
                aria-label="Hapus catatan rapat"
                className="p-2 rounded-xl text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          </div>

        {(actionBanner || exportedDocUrl) && (
          <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-800 dark:text-emerald-300">
            <span>{actionBanner}</span>
            {exportedDocUrl && (
              <a
                href={exportedDocUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-semibold underline"
              >
                Buka Google Docs
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            )}
          </div>
        )}

        {/* In-Document Text Search & Jump Navigator */}
        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={docSearchQuery}
              onChange={(e) => {
                setDocSearchQuery(e.target.value);
                setActiveMatchIndex(0);
              }}
              placeholder="Cari teks di dalam dokumen ini (ringkasan & transkrip)..."
              className="w-full pl-9 pr-8 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500"
            />
            {docSearchQuery && (
              <button
                type="button"
                onClick={() => setDocSearchQuery("")}
                aria-label="Bersihkan pencarian dokumen"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {docSearchQuery.trim() && (
            <div className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 tabular-nums">
              <span>
                {matchSegments.total > 0
                  ? `${activeMatchIndex + 1} / ${matchSegments.total} cocok`
                  : "0 cocok"}
              </span>
              <button
                type="button"
                onClick={() => jumpMatch(-1)}
                disabled={matchSegments.total === 0}
                aria-label="Hasil sebelumnya"
                className="p-1 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
              >
                <ChevronUp className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => jumpMatch(1)}
                disabled={matchSegments.total === 0}
                aria-label="Hasil berikutnya"
                className="p-1 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
              >
                <ChevronDown className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>
        </div>
      </div>

      {/* Voice Recording & Multi-Language Real-Time Transcription */}
      <VoiceRecorderBar
        meetingId={meeting.id}
        meetingTitle={meeting.content.title}
        transcriptText={meeting.content.transcript}
        selectedLanguage={meeting.language}
        recoveredAudioUrl={recoveredAudio?.objectUrl ?? null}
        autoPipelineStage={autoPipelineStage}
        autoPipelineMessage={autoPipelineMessage}
        onLanguageChange={(lang) =>
          onUpdateMeeting({ ...meeting, language: lang, updatedAtIso: new Date().toISOString() })
        }
        onAppendTranscript={handleAppendTranscript}
        onDurationTick={handleDurationTick}
        onAudioCaptured={setCapturedAudio}
        onRecordingStateChange={(state) => onRecordingStateChange?.(meeting.id, state)}
        onAutoSaveAudioChunk={(chunk, mimeType) =>
          onAutoSaveAudioChunk?.(meeting, chunk, mimeType)
        }
        onCleanRecordingStop={() => onCleanRecordingStop?.(meeting.id)}
        onAutoSummarizeAfterStop={(audio) => void handleAutoSummarizeAfterStop(audio)}
      />

      {/* Segmented Workspace Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-xl bg-slate-200/70 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700">
          <button
            type="button"
            onClick={() => setDocTab("minutes")}
            className={`inline-flex items-center gap-2 px-4 py-1.5 text-xs font-semibold rounded-lg transition-all whitespace-nowrap shrink-0 cursor-pointer ${
              docTab === "minutes"
                ? "bg-white dark:bg-slate-900 text-sky-700 dark:text-sky-300 shadow-xs"
                : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200"
            }`}
          >
            <FileText className="w-3.5 h-3.5" />
            Notulensi &amp; Transkrip
          </button>
          <button
            type="button"
            onClick={() => setDocTab("graph3d")}
            className={`inline-flex items-center gap-2 px-4 py-1.5 text-xs font-semibold rounded-lg transition-all whitespace-nowrap shrink-0 cursor-pointer ${
              docTab === "graph3d"
                ? "bg-white dark:bg-slate-900 text-cyan-700 dark:text-cyan-300 shadow-xs"
                : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200"
            }`}
          >
            <Orbit className="w-3.5 h-3.5" />
            Peta 3D &amp; Audit AI
          </button>
          <button
            type="button"
            onClick={() => setDocTab("studio")}
            className={`inline-flex items-center gap-2 px-4 py-1.5 text-xs font-semibold rounded-lg transition-all whitespace-nowrap shrink-0 cursor-pointer ${
              docTab === "studio"
                ? "bg-white dark:bg-slate-900 text-emerald-700 dark:text-emerald-300 shadow-xs"
                : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200"
            }`}
          >
            <FileSignature className="w-3.5 h-3.5" />
            Studio Notulis
          </button>
          <button
            type="button"
            onClick={() => setDocTab("analysis")}
            className={`inline-flex items-center gap-2 px-4 py-1.5 text-xs font-semibold rounded-lg transition-all whitespace-nowrap shrink-0 cursor-pointer ${
              docTab === "analysis"
                ? "bg-white dark:bg-slate-900 text-violet-700 dark:text-violet-300 shadow-xs"
                : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200"
            }`}
          >
            <AudioLines className="w-3.5 h-3.5" />
            Evaluasi &amp; Analisa Rekaman
          </button>
          <button
            type="button"
            onClick={() => setDocTab("copilot")}
            className={`inline-flex items-center gap-2 px-4 py-1.5 text-xs font-semibold rounded-lg transition-all whitespace-nowrap shrink-0 cursor-pointer ${
              docTab === "copilot"
                ? "bg-white dark:bg-slate-900 text-indigo-700 dark:text-indigo-300 shadow-xs"
                : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200"
            }`}
          >
            <Bot className="w-3.5 h-3.5" />
            Asisten AI Copilot
          </button>
        </div>

        {docTab === "minutes" && meeting.content.analysis && (
          <button
            type="button"
            onClick={() => setDocTab("analysis")}
            className="text-xs font-medium text-violet-700 dark:text-violet-400 hover:underline cursor-pointer tabular-nums"
          >
            Skor Evaluasi AI: {meeting.content.analysis.effectivenessScore}/100 · Lihat Analisa &rarr;
          </button>
        )}
      </div>

      {docTab === "graph3d" ? (
        <MeetingIntelligence3DPanel
          meeting={meeting}
          onUpdateMeeting={onUpdateMeeting}
        />
      ) : docTab === "studio" ? (
        <NotulisStudioPanel
          meeting={meeting}
          onUpdateMeeting={onUpdateMeeting}
          onCreateFollowUpMeeting={onCreateFollowUpMeeting}
        />
      ) : docTab === "analysis" ? (
        <RecordingAnalysisPanel
          meeting={meeting}
          capturedAudio={capturedAudio}
          isAnalyzing={isAnalyzing}
          onRunAnalysis={(audioOverride) =>
            onAnalyzeRecording(meeting, audioOverride ?? capturedAudio)
          }
        />
      ) : docTab === "copilot" ? (
        <MeetingCopilotPanel meeting={meeting} />
      ) : (
        /* Main Content Split: AI Summary + Action Items | Live Transcript */
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
          {/* Left: AI Summary, Key Points, Decisions, Action Items */}
          <div className="xl:col-span-5 space-y-5">
            <div className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-2xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Ringkasan Otomatis AI
              </h3>
              <div className="flex items-center gap-2">
                {meeting.content.summary && (
                  <button
                    type="button"
                    onClick={() => void handlePlayVoiceBriefing()}
                    disabled={isGeneratingBriefing}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-lg border border-sky-200 dark:border-sky-800 bg-sky-50/70 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 hover:bg-sky-100 dark:hover:bg-sky-900/50 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    <Volume2 className="w-3.5 h-3.5" />
                    {isGeneratingBriefing ? "Menyiapkan Suara..." : "Briefing Suara AI"}
                  </button>
                )}
              </div>
            </div>

            {briefingAudioUrl && (
              <div className="p-2.5 rounded-xl bg-sky-50/70 dark:bg-sky-950/40 border border-sky-200/70 dark:border-sky-800/60 flex items-center gap-2">
                <audio controls autoPlay src={briefingAudioUrl} className="w-full h-8" />
              </div>
            )}

            {meeting.content.summary ? (
              <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-wrap">
                <HighlightedText
                  text={meeting.content.summary}
                  query={docSearchQuery}
                  activeMatchOffset={activeMatchIndex}
                  baseMatchIndex={matchSegments.summaryBase}
                  registerMatchRef={registerMatchRef}
                />
              </p>
            ) : (
              <div className="p-4 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-dashed border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-400 space-y-2 leading-relaxed">
                <p className="font-medium text-slate-800 dark:text-slate-200">
                  Cara Mudah Menggunakan Notulis:
                </p>
                <p>1. Tekan tombol biru &ldquo;Rekam Suara Real-Time&rdquo; di atas atau tempel teks rapat.</p>
                <p>2. Suara Anda akan diubah menjadi transkrip otomatis dalam bahasa pilihan Anda.</p>
                <p>3. Klik &ldquo;Ringkas AI&rdquo; untuk intisari otomatis atau gunakan &ldquo;Asisten AI Copilot&rdquo; untuk tanya-jawab.</p>
              </div>
            )}

            {meeting.content.keyPoints.length > 0 && (
              <div className="space-y-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                <h4 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  Poin Pembahasan Utama
                </h4>
                <ul className="space-y-1.5 text-sm text-slate-600 dark:text-slate-300 list-disc pl-4">
                  {meeting.content.keyPoints.map((pt, idx) => (
                    <li key={idx} className="leading-relaxed">
                      {pt}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {meeting.content.decisions.length > 0 && (
              <div className="space-y-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                <h4 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  Keputusan Disepakati
                </h4>
                <ul className="space-y-1.5 text-sm text-slate-600 dark:text-slate-300 list-disc pl-4">
                  {meeting.content.decisions.map((dec, idx) => (
                    <li key={idx} className="leading-relaxed">
                      {dec}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          {/* Action Items */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Daftar Tindak Lanjut
              </h3>
              <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {meeting.content.actionItems.filter((a) => a.completed).length} /{" "}
                {meeting.content.actionItems.length} selesai
              </span>
            </div>

            <div className="space-y-2">
              {meeting.content.actionItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleToggleTask(item.id)}
                  className="w-full text-left flex items-start gap-2.5 p-2.5 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors cursor-pointer"
                >
                  {item.completed ? (
                    <CheckSquare className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                  ) : (
                    <Square className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                  )}
                  <div className="min-w-0 flex-1">
                    <p
                      className={`text-sm leading-snug ${
                        item.completed
                          ? "line-through text-slate-400 dark:text-slate-500"
                          : "text-slate-800 dark:text-slate-200"
                      }`}
                    >
                      {item.task}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                      PJ: {item.assignee} · Target: {item.dueDate}
                    </p>
                  </div>
                </button>
              ))}
            </div>

            <form onSubmit={handleAddTask} className="flex items-center gap-2 pt-1">
              <input
                type="text"
                value={newTaskText}
                onChange={(e) => setNewTaskText(e.target.value)}
                placeholder="Tambah tugas tindak lanjut..."
                className="flex-1 px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-lg bg-slate-900 dark:bg-slate-700 text-white hover:bg-slate-800 dark:hover:bg-slate-600 transition-colors cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Tambah
              </button>
            </form>
          </div>
        </div>

        {/* Right: Transcript & Personal Notes */}
        <div className="xl:col-span-7 space-y-5">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Transkrip Suara &amp; Dialog Percakapan
              </h3>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleRefineTranscript()}
                  disabled={isRefiningTranscript || meeting.content.transcript.trim().length < 15}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-lg border border-indigo-200 dark:border-indigo-800 bg-indigo-50/70 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-900/50 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  <Wand2 className="w-3.5 h-3.5" />
                  {isRefiningTranscript ? "Merapikan..." : "Pisah Pembicara AI"}
                </button>

                <div className="inline-flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                  <button
                    type="button"
                    onClick={() => setTranscriptViewMode("dialog")}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                      transcriptViewMode === "dialog"
                        ? "bg-white dark:bg-slate-900 text-sky-700 dark:text-sky-300 shadow-xs"
                        : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200"
                    }`}
                  >
                    <MessageSquareText className="w-3 h-3" />
                    Dialog
                  </button>
                  <button
                    type="button"
                    onClick={() => setTranscriptViewMode("edit")}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                      transcriptViewMode === "edit"
                        ? "bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs"
                        : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200"
                    }`}
                  >
                    Edit Teks
                  </button>
                </div>
              </div>
            </div>

            {docSearchQuery.trim() ? (
              <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-800/40 text-sm leading-relaxed text-slate-800 dark:text-slate-100 whitespace-pre-wrap max-h-[420px] overflow-y-auto">
                <HighlightedText
                  text={meeting.content.transcript}
                  query={docSearchQuery}
                  activeMatchOffset={activeMatchIndex}
                  baseMatchIndex={matchSegments.transcriptBase}
                  registerMatchRef={registerMatchRef}
                />
              </div>
            ) : transcriptViewMode === "dialog" ? (
              <SpeakerDialogView
                transcript={meeting.content.transcript}
                isRefining={isRefiningTranscript}
                onRefineSpeakers={handleRefineTranscript}
                onRenameSpeaker={handleRenameSpeaker}
              />
            ) : (
              <textarea
                value={meeting.content.transcript}
                onChange={(e) => updateContent({ transcript: e.target.value })}
                rows={14}
                placeholder="Transkrip suara real-time akan muncul otomatis di sini. Anda juga bisa mengetik atau menempelkan catatan rapat secara langsung..."
                className="w-full p-3.5 text-sm leading-relaxed rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-800/40 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500 resize-y"
              />
            )}
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-2xl p-5 space-y-2.5">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Catatan Pribadi Tambahan
            </h3>
            <textarea
              value={meeting.content.personalNotes}
              onChange={(e) => updateContent({ personalNotes: e.target.value })}
              rows={4}
              placeholder="Tambahkan catatan pribadi, konteks tambahan, atau ide tindak lanjut..."
              className="w-full p-3 text-sm leading-relaxed rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-800/40 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500 resize-y"
            />
          </div>
        </div>
      </div>
      )}
    </div>
  );
}
