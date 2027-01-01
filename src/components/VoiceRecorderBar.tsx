import { useCallback, useEffect, useRef, useState } from "react";
import {
  Cloud,
  CloudDownload,
  CloudUpload,
  Download,
  Globe,
  HardDrive,
  Headphones,
  Loader2,
  Mic,
  Pause,
  Play,
  Radio,
  RefreshCw,
  Sparkles,
  Square,
  Trash2,
  Upload,
} from "lucide-react";
import { SUPPORTED_LANGUAGES, type ConfirmDialogRequest } from "../types/meeting";
import { releaseScreenWakeLock, requestScreenWakeLock } from "../lib/backgroundRunner";
import { extractBaseMimeType, safeParseJsonResponse } from "../lib/safeFetchJson";
import {
  downloadAudioFromDrive,
  uploadAudioToDriveResumable,
} from "../lib/googleWorkspace";
import {
  MAX_DIRECT_AUDIO_BYTES,
  blobToBase64,
  buildRecordingFileName,
  deleteLocalRecording,
  formatBytes,
  getLocalRecording,
  requestPersistentLocalStorage,
  saveLocalRecording,
  transcribeBlobInChunks,
} from "../lib/localAudioStore";
import type { CapturedAudioPayload } from "./RecordingAnalysisPanel";

export interface DriveAudioMeta {
  fileId: string;
  fileName?: string;
  mimeType?: string;
  sizeBytes?: number;
  syncedAtIso?: string;
}

interface VoiceRecorderBarProps {
  meetingId?: string;
  meetingTitle?: string;
  meetingDurationSeconds?: number;
  transcriptText?: string;
  selectedLanguage: string;
  recoveredAudioUrl?: string | null;
  driveAudio?: DriveAudioMeta | null;
  getDriveAccessToken?: () => string | null;
  onConnectGoogleDrive?: () => Promise<string | null>;
  onSaveDriveAudioMeta?: (meta: DriveAudioMeta) => void;
  onOpenServerDiagnostics?: () => void;
  autoPipelineStage?: "idle" | "refining" | "summarizing" | "done" | "error";
  autoPipelineMessage?: string | null;
  onLanguageChange: (lang: string) => void;
  onAppendTranscript: (text: string) => void;
  onDurationTick: (addedSeconds: number) => void;
  onAudioCaptured?: (audio: CapturedAudioPayload | null) => void;
  onRecordingStateChange?: (state: { isRecording: boolean; interimText: string }) => void;
  onAutoSaveAudioChunk?: (chunk: Blob, mimeType: string) => void;
  onCleanRecordingStop?: () => void;
  onAutoSummarizeAfterStop?: (audio: CapturedAudioPayload | null) => void;
  onRequestConfirm?: (req: ConfirmDialogRequest) => void;
  layout?: "full" | "compact";
  autoStartNonce?: number;
  forceAutoSummarize?: boolean;
  stopLabel?: string;
}

type CaptureEngineMode = "idle" | "connecting" | "live" | "adaptive";
type AudioSourceMode = "mic" | "dual";

interface LiveMiniSummary {
  generatedAtIso: string;
  headline: string;
  bullets: string[];
  openQuestion: string;
}

const AUTO_SUMMARIZE_PREF_KEY = "notulis_auto_summarize_on_stop_v1";
const TARGET_SAMPLE_RATE = 16000;

const WORKLET_PROCESSOR_CODE = `
class PcmCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this._buffer = [];
    this._chunkTarget = 2048;
  }
  process(inputs) {
    const input = inputs[0];
    if (input && input[0] && input[0].length > 0) {
      const ch = input[0];
      for (let i = 0; i < ch.length; i++) {
        this._buffer.push(ch[i]);
      }
      if (this._buffer.length >= this._chunkTarget) {
        const out = new Float32Array(this._buffer);
        this._buffer.length = 0;
        this.port.postMessage(out, [out.buffer]);
      }
    }
    return true;
  }
}
registerProcessor("notulis-pcm-processor", PcmCaptureProcessor);
`;

function downsampleFloat32(
  input: Float32Array,
  fromRate: number,
  toRate: number = TARGET_SAMPLE_RATE
): Float32Array {
  if (fromRate === toRate || fromRate <= 0) {
    return input;
  }
  const ratio = fromRate / toRate;
  const outputLength = Math.max(1, Math.round(input.length / ratio));
  const result = new Float32Array(outputLength);
  for (let i = 0; i < outputLength; i++) {
    const srcIdx = i * ratio;
    const low = Math.floor(srcIdx);
    const high = Math.min(low + 1, input.length - 1);
    const frac = srcIdx - low;
    result[i] = input[low] * (1 - frac) + input[high] * frac;
  }
  return result;
}

function uint8ArrayToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function float32ToPcm16Base64(float32: Float32Array): string {
  const buffer = new ArrayBuffer(float32.length * 2);
  const view = new DataView(buffer);
  for (let i = 0; i < float32.length; i++) {
    const clamped = Math.max(-1, Math.min(1, float32[i]));
    view.setInt16(i * 2, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
  }
  return uint8ArrayToBase64(new Uint8Array(buffer));
}

function encodeFloat32ChunksToWavBase64(
  chunks: Float32Array[],
  sampleRate: number = TARGET_SAMPLE_RATE
): string {
  let totalSamples = 0;
  for (const c of chunks) totalSamples += c.length;
  const dataBytes = totalSamples * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);

  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };

  writeStr(0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, dataBytes, true);

  let offset = 44;
  for (const chunk of chunks) {
    for (let i = 0; i < chunk.length; i++) {
      const clamped = Math.max(-1, Math.min(1, chunk[i]));
      view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
      offset += 2;
    }
  }

  return uint8ArrayToBase64(new Uint8Array(buffer));
}

function computeRms(samples: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < samples.length; i++) {
    sum += samples[i] * samples[i];
  }
  return Math.sqrt(sum / Math.max(1, samples.length));
}

function formatClock(totalSeconds: number): string {
  const hrs = Math.floor(totalSeconds / 3600);
  const mins = Math.floor((totalSeconds % 3600) / 60);
  const secs = totalSeconds % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

const SPECTRUM_BAR_COLORS = [
  "bg-cyan-500",
  "bg-cyan-400",
  "bg-sky-500",
  "bg-sky-400",
  "bg-blue-500",
  "bg-indigo-500",
  "bg-indigo-400",
  "bg-violet-500",
  "bg-violet-400",
  "bg-purple-500",
  "bg-fuchsia-500",
  "bg-pink-500",
  "bg-rose-500",
  "bg-amber-500",
  "bg-emerald-500",
  "bg-teal-500",
];

export function VoiceRecorderBar({
  meetingId,
  meetingTitle,
  meetingDurationSeconds = 0,
  transcriptText = "",
  selectedLanguage,
  recoveredAudioUrl,
  driveAudio,
  getDriveAccessToken,
  onConnectGoogleDrive,
  onSaveDriveAudioMeta,
  onOpenServerDiagnostics,
  autoPipelineStage = "idle",
  autoPipelineMessage = null,
  onLanguageChange,
  onAppendTranscript,
  onDurationTick,
  onAudioCaptured,
  onRecordingStateChange,
  onAutoSaveAudioChunk,
  onCleanRecordingStop,
  onAutoSummarizeAfterStop,
  onRequestConfirm,
  layout = "full",
  autoStartNonce = 0,
  forceAutoSummarize = false,
  stopLabel,
}: VoiceRecorderBarProps) {
  const [isRecording, setIsRecording] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [isConnecting, setIsConnecting] = useState(false);
  const [engineMode, setEngineMode] = useState<CaptureEngineMode>("idle");
  const [audioSourceMode, setAudioSourceMode] = useState<AudioSourceMode>("mic");
  const [autoSummarizeOnStop, setAutoSummarizeOnStop] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(AUTO_SUMMARIZE_PREF_KEY);
      return saved === null ? true : saved === "true";
    } catch {
      return true;
    }
  });
  const [isUploadingAudio, setIsUploadingAudio] = useState(false);
  const [uploadProgressMsg, setUploadProgressMsg] = useState<string | null>(null);
  const [driveSyncState, setDriveSyncState] = useState<"idle" | "uploading" | "downloading">("idle");
  const [driveSyncPercent, setDriveSyncPercent] = useState<number>(0);
  const [driveSyncError, setDriveSyncError] = useState<string | null>(null);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [interimText, setInterimText] = useState("");
  const [statusError, setStatusError] = useState<string | null>(null);
  const [engineNotice, setEngineNotice] = useState<string | null>(null);
  const [audioLevels, setAudioLevels] = useState<number[]>(Array(16).fill(12));
  const [recordedAudioUrl, setRecordedAudioUrl] = useState<string | null>(null);
  const [localAudioMeta, setLocalAudioMeta] = useState<{
    fileName: string;
    sizeBytes: number;
    mimeType: string;
    blob: Blob;
  } | null>(null);
  const [liveMiniSummary, setLiveMiniSummary] = useState<LiveMiniSummary | null>(null);
  const [isUpdatingMiniSummary, setIsUpdatingMiniSummary] = useState(false);

  const wsRef = useRef<WebSocket | null>(null);
  const isLiveReadyRef = useRef(false);
  const streamRef = useRef<MediaStream | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const displayStreamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const workletNodeRef = useRef<AudioWorkletNode | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const workletUrlRef = useRef<string | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const animFrameRef = useRef<number | null>(null);
  const timerRef = useRef<number | null>(null);
  const pingTimerRef = useRef<number | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const isPausedRef = useRef(false);
  const isRecordingActiveRef = useRef(false);
  const isMountedRef = useRef(true);
  const engineModeRef = useRef<CaptureEngineMode>("idle");
  const reconnectAttemptsRef = useRef(0);
  const adaptiveBufferRef = useRef<Float32Array[]>([]);
  const adaptiveSamplesCountRef = useRef(0);
  const adaptiveFlushInFlightRef = useRef(false);
  const adaptiveFlushPromiseRef = useRef<Promise<void> | null>(null);
  const selectedLangRef = useRef(selectedLanguage);
  const transcriptRef = useRef(transcriptText);
  const titleRef = useRef(meetingTitle);
  const meetingIdRef = useRef(meetingId);
  const durationRef = useRef(meetingDurationSeconds);
  const lastMiniSummaryLenRef = useRef(0);
  const lastMiniSummaryTimeRef = useRef(0);
  const pendingAutoSummarizeRef = useRef(false);
  const autoSummarizeOnStopRef = useRef(autoSummarizeOnStop);
  const forceAutoSummarizeRef = useRef(forceAutoSummarize);
  const lastHandledAutoStartRef = useRef<number>(0);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const canCaptureTabAudio =
    typeof navigator !== "undefined" &&
    Boolean(navigator.mediaDevices && typeof navigator.mediaDevices.getDisplayMedia === "function");

  const onAppendRef = useRef(onAppendTranscript);
  const onTickRef = useRef(onDurationTick);
  const onAudioCapturedRef = useRef(onAudioCaptured);
  const onRecordingStateRef = useRef(onRecordingStateChange);
  const onAutoSaveAudioChunkRef = useRef(onAutoSaveAudioChunk);
  const onCleanRecordingStopRef = useRef(onCleanRecordingStop);
  const onAutoSummarizeRef = useRef(onAutoSummarizeAfterStop);
  useEffect(() => {
    onAppendRef.current = onAppendTranscript;
  }, [onAppendTranscript]);
  useEffect(() => {
    onTickRef.current = onDurationTick;
  }, [onDurationTick]);
  useEffect(() => {
    onAudioCapturedRef.current = onAudioCaptured;
  }, [onAudioCaptured]);
  useEffect(() => {
    onRecordingStateRef.current = onRecordingStateChange;
  }, [onRecordingStateChange]);
  useEffect(() => {
    onAutoSaveAudioChunkRef.current = onAutoSaveAudioChunk;
  }, [onAutoSaveAudioChunk]);
  useEffect(() => {
    onCleanRecordingStopRef.current = onCleanRecordingStop;
  }, [onCleanRecordingStop]);
  useEffect(() => {
    onAutoSummarizeRef.current = onAutoSummarizeAfterStop;
  }, [onAutoSummarizeAfterStop]);
  useEffect(() => {
    selectedLangRef.current = selectedLanguage;
  }, [selectedLanguage]);
  useEffect(() => {
    transcriptRef.current = transcriptText;
  }, [transcriptText]);
  useEffect(() => {
    titleRef.current = meetingTitle;
  }, [meetingTitle]);
  useEffect(() => {
    meetingIdRef.current = meetingId;
  }, [meetingId]);
  useEffect(() => {
    durationRef.current = meetingDurationSeconds;
  }, [meetingDurationSeconds]);
  useEffect(() => {
    forceAutoSummarizeRef.current = forceAutoSummarize;
  }, [forceAutoSummarize]);
  useEffect(() => {
    autoSummarizeOnStopRef.current = autoSummarizeOnStop;
    try {
      localStorage.setItem(AUTO_SUMMARIZE_PREF_KEY, String(autoSummarizeOnStop));
    } catch {
      // ignore
    }
  }, [autoSummarizeOnStop]);

  // Reset mini-summary when switching meetings
  useEffect(() => {
    setLiveMiniSummary(null);
    lastMiniSummaryLenRef.current = 0;
    lastMiniSummaryTimeRef.current = 0;
  }, [meetingId]);

  const refreshLiveMiniSummary = useCallback(async (force = false) => {
    const text = (transcriptRef.current ?? "").trim();
    if (text.length < 30) return;
    if (
      !force &&
      (text.length < 80 ||
        text.length - lastMiniSummaryLenRef.current < 60 ||
        Date.now() - lastMiniSummaryTimeRef.current < 40_000)
    ) {
      return;
    }

    lastMiniSummaryLenRef.current = text.length;
    lastMiniSummaryTimeRef.current = Date.now();
    if (isMountedRef.current) setIsUpdatingMiniSummary(true);
    try {
      const resp = await fetch("/api/live-mini-summary", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          transcript: text,
          title: titleRef.current,
          language: selectedLangRef.current,
        }),
      });
      if (!resp.ok) return;
      const data = await safeParseJsonResponse<LiveMiniSummary>(resp, "Gagal memperbarui ringkasan singkat.");
      if (isMountedRef.current && data.headline) {
        setLiveMiniSummary(data);
      }
    } catch {
      // keep recording unaffected
    } finally {
      if (isMountedRef.current) setIsUpdatingMiniSummary(false);
    }
  }, []);

  // Periodic live mini-summary updater while actively recording
  useEffect(() => {
    if (!isRecording || isPaused) return;
    const interval = window.setInterval(() => {
      void refreshLiveMiniSummary(false);
    }, 15_000);
    return () => window.clearInterval(interval);
  }, [isRecording, isPaused, refreshLiveMiniSummary]);

  // Notify parent whenever active recording or interim transcript changes
  useEffect(() => {
    onRecordingStateRef.current?.({
      isRecording: isRecording || isConnecting,
      interimText,
    });
  }, [isRecording, isConnecting, interimText]);

  // Load locally saved IndexedDB audio recording when switching between meetings
  useEffect(() => {
    let cancelled = false;
    setRecordedAudioUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    setLocalAudioMeta(null);
    setUploadProgressMsg(null);
    setDriveSyncError(null);
    setDriveSyncState("idle");
    setDriveSyncPercent(0);

    if (!meetingId) return;
    void getLocalRecording(meetingId).then(async (entry) => {
      if (cancelled || !entry?.blob || entry.blob.size === 0) return;
      const objUrl = URL.createObjectURL(entry.blob);
      if (cancelled) {
        URL.revokeObjectURL(objUrl);
        return;
      }
      setRecordedAudioUrl(objUrl);
      setLocalAudioMeta({
        fileName: entry.fileName,
        sizeBytes: entry.blob.size,
        mimeType: entry.mimeType,
        blob: entry.blob,
      });
      let base64: string | undefined;
      if (entry.blob.size <= MAX_DIRECT_AUDIO_BYTES) {
        try {
          base64 = await blobToBase64(entry.blob);
        } catch {
          base64 = undefined;
        }
      }
      if (!cancelled) {
        onAudioCapturedRef.current?.({
          base64,
          blob: entry.blob,
          mimeType: entry.mimeType,
          fileName: entry.fileName,
          sizeBytes: entry.blob.size,
          isLocalOnly: true,
        });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [meetingId]);

  const flushAdaptiveWavChunk = (forceFlush = false): Promise<void> => {
    const minSamples = forceFlush ? TARGET_SAMPLE_RATE * 0.6 : TARGET_SAMPLE_RATE * 5.2;
    if (!forceFlush && adaptiveFlushInFlightRef.current) {
      return adaptiveFlushPromiseRef.current ?? Promise.resolve();
    }
    if (adaptiveSamplesCountRef.current < minSamples) {
      return adaptiveFlushPromiseRef.current ?? Promise.resolve();
    }

    const chunks = adaptiveBufferRef.current;
    adaptiveBufferRef.current = [];
    adaptiveSamplesCountRef.current = 0;

    let maxRms = 0;
    for (const c of chunks) {
      const r = computeRms(c);
      if (r > maxRms) maxRms = r;
    }
    if (maxRms < 0.006) {
      return adaptiveFlushPromiseRef.current ?? Promise.resolve();
    }

    const previousPromise = forceFlush ? adaptiveFlushPromiseRef.current : null;
    adaptiveFlushInFlightRef.current = true;
    let flushPromise: Promise<void> | null = null;
    flushPromise = (async () => {
      if (previousPromise) {
        await previousPromise.catch(() => {});
      }
      try {
        const wavBase64 = encodeFloat32ChunksToWavBase64(chunks, TARGET_SAMPLE_RATE);
        let data: { transcript?: string; error?: string } | null = null;
        let lastRespOk = false;

        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            const response = await fetch("/api/transcribe-audio", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                audioBase64: wavBase64,
                mimeType: "audio/wav",
                language: selectedLangRef.current,
              }),
            });
            data = await safeParseJsonResponse<{ transcript?: string; error?: string }>(
              response,
              "Gagal mentranskripsi potongan audio."
            );
            lastRespOk = response.ok;
            if (response.ok) break;
            if (
              response.status === 400 ||
              response.status === 401 ||
              response.status === 403 ||
              response.status === 413 ||
              /GEMINI_API_KEY|API_KEY|PERMISSION_DENIED/i.test(data.error || "")
            ) {
              break;
            }
          } catch (attemptErr) {
            const msg = attemptErr instanceof Error ? attemptErr.message : "";
            if (
              attempt === 1 ||
              /GEMINI_API_KEY|API_KEY|PERMISSION_DENIED|terlalu besar/i.test(msg)
            ) {
              throw attemptErr;
            }
          }
          await new Promise((r) => setTimeout(r, 800));
        }

        if (!lastRespOk) {
          if (
            data?.error &&
            /API_KEY|GEMINI_API_KEY|PERMISSION_DENIED|server|terlalu besar|timeout/i.test(
              data.error
            ) &&
            isMountedRef.current
          ) {
            setStatusError(data.error);
          }
          return;
        }
        if (isMountedRef.current) {
          setStatusError((prev) =>
            prev && /API_KEY|GEMINI_API_KEY|Server API|timeout|terlalu besar/i.test(prev)
              ? null
              : prev
          );
        }
        if (data?.transcript?.trim() && isMountedRef.current) {
          onAppendRef.current(data.transcript.trim());
        }
      } catch (err) {
        if (
          err instanceof Error &&
          /API_KEY|GEMINI_API_KEY|PERMISSION_DENIED|Server API|timeout|terlalu besar/i.test(
            err.message
          ) &&
          isMountedRef.current
        ) {
          setStatusError(err.message);
        }
      } finally {
        if (adaptiveFlushPromiseRef.current === flushPromise) {
          adaptiveFlushInFlightRef.current = false;
          adaptiveFlushPromiseRef.current = null;
        }
      }
    })();
    adaptiveFlushPromiseRef.current = flushPromise;
    return flushPromise;
  };

  const cleanupTimersAndWs = () => {
    if (pingTimerRef.current !== null) {
      window.clearInterval(pingTimerRef.current);
      pingTimerRef.current = null;
    }
    if (reconnectTimerRef.current !== null) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    if (wsRef.current) {
      try {
        wsRef.current.onopen = null;
        wsRef.current.onmessage = null;
        wsRef.current.onerror = null;
        wsRef.current.onclose = null;
        wsRef.current.close();
      } catch {
        // ignore
      }
      wsRef.current = null;
    }
    isLiveReadyRef.current = false;
  };

  const stopAllCapture = () => {
    const wasAdaptive = engineModeRef.current === "adaptive";
    isRecordingActiveRef.current = false;
    engineModeRef.current = "idle";

    if (wasAdaptive && adaptiveSamplesCountRef.current > TARGET_SAMPLE_RATE * 0.6) {
      void flushAdaptiveWavChunk(true);
    }

    if (animFrameRef.current !== null) {
      cancelAnimationFrame(animFrameRef.current);
      animFrameRef.current = null;
    }
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
      try {
        mediaRecorderRef.current.stop();
      } catch {
        // ignore
      }
    }
    mediaRecorderRef.current = null;

    if (workletNodeRef.current) {
      try {
        workletNodeRef.current.port.onmessage = null;
        workletNodeRef.current.disconnect();
      } catch {
        // ignore
      }
      workletNodeRef.current = null;
    }
    if (workletUrlRef.current) {
      URL.revokeObjectURL(workletUrlRef.current);
      workletUrlRef.current = null;
    }
    if (processorRef.current) {
      try {
        processorRef.current.onaudioprocess = null;
        processorRef.current.disconnect();
      } catch {
        // ignore
      }
      processorRef.current = null;
    }
    if (audioCtxRef.current) {
      try {
        void audioCtxRef.current.close();
      } catch {
        // ignore
      }
      audioCtxRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach((t) => t.stop());
      micStreamRef.current = null;
    }
    if (displayStreamRef.current) {
      displayStreamRef.current.getTracks().forEach((t) => t.stop());
      displayStreamRef.current = null;
    }

    cleanupTimersAndWs();
    adaptiveBufferRef.current = [];
    adaptiveSamplesCountRef.current = 0;

    void releaseScreenWakeLock();
    isPausedRef.current = false;
    if (isMountedRef.current) {
      setIsRecording(false);
      setIsPaused(false);
      setIsConnecting(false);
      setEngineMode("idle");
      setInterimText("");
      setEngineNotice(null);
      setAudioLevels(Array(16).fill(12));
    }
  };

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      stopAllCapture();
    };
  }, []);

  const handleUserStopRecording = () => {
    const shouldAutoSummarize =
      (forceAutoSummarizeRef.current || autoSummarizeOnStopRef.current) &&
      Boolean(onAutoSummarizeRef.current);
    pendingAutoSummarizeRef.current = shouldAutoSummarize;
    const hadRecorder = Boolean(
      mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive"
    );

    stopAllCapture();
    const pendingFlush = adaptiveFlushPromiseRef.current;
    onCleanRecordingStopRef.current?.();

    if (shouldAutoSummarize && !hadRecorder) {
      pendingAutoSummarizeRef.current = false;
      void (async () => {
        if (pendingFlush) await pendingFlush.catch(() => {});
        await new Promise((r) => setTimeout(r, 300));
        onAutoSummarizeRef.current?.(null);
      })();
    }
  };

  const switchToAdaptiveFallback = (reason?: string, scheduleReconnect = true) => {
    if (!isRecordingActiveRef.current || !isMountedRef.current) return;

    cleanupTimersAndWs();
    engineModeRef.current = "adaptive";
    setEngineMode("adaptive");
    setIsConnecting(false);
    setIsRecording(true);
    setInterimText("");
    setEngineNotice(
      reason && /API_KEY|GEMINI_API_KEY|PERMISSION_DENIED/i.test(reason)
        ? null
        : "Mode Transkripsi Adaptif AI aktif — suara Anda tetap direkam & ditranskripsi otomatis setiap beberapa detik."
    );

    if (reason && /API_KEY|GEMINI_API_KEY|PERMISSION_DENIED/i.test(reason)) {
      setStatusError(reason);
      stopAllCapture();
      return;
    }

    if (scheduleReconnect && reconnectAttemptsRef.current < 2) {
      reconnectAttemptsRef.current += 1;
      const delayMs = reconnectAttemptsRef.current === 1 ? 3500 : 8000;
      reconnectTimerRef.current = window.setTimeout(() => {
        if (isRecordingActiveRef.current && engineModeRef.current === "adaptive") {
          openLiveWebSocket(true);
        }
      }, delayMs);
    }
  };

  const openLiveWebSocket = (isRetry = false) => {
    if (!isRecordingActiveRef.current) return;
    // Vercel serverless functions do not support persistent WebSockets — go straight to adaptive HTTP chunks
    if (
      typeof window !== "undefined" &&
      window.location.hostname.endsWith(".vercel.app")
    ) {
      switchToAdaptiveFallback(undefined, false);
      return;
    }
    cleanupTimersAndWs();

    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    const ws = new WebSocket(
      `${protocol}//${window.location.host}/api/transcribe-live?lang=${encodeURIComponent(selectedLangRef.current)}`
    );
    wsRef.current = ws;

    const readyWatchdog = window.setTimeout(() => {
      if (isRecordingActiveRef.current && !isLiveReadyRef.current) {
        switchToAdaptiveFallback("Sesi streaming lambat merespons.", !isRetry);
      }
    }, 6000);

    ws.onopen = () => {
      pingTimerRef.current = window.setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: "ping" }));
        }
      }, 15_000);
    };

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data as string) as {
          type: string;
          text?: string;
          error?: string;
        };
        if (msg.type === "ready") {
          window.clearTimeout(readyWatchdog);
          isLiveReadyRef.current = true;
          reconnectAttemptsRef.current = 0;
          engineModeRef.current = "live";
          if (isMountedRef.current) {
            setIsConnecting(false);
            setIsRecording(true);
            setEngineMode("live");
            setEngineNotice(null);
            setStatusError(null);
          }
          // Flush any pending adaptive snippet before resuming live frames
          if (adaptiveSamplesCountRef.current > TARGET_SAMPLE_RATE * 0.6) {
            void flushAdaptiveWavChunk(true);
          } else {
            adaptiveBufferRef.current = [];
            adaptiveSamplesCountRef.current = 0;
          }
        } else if (msg.type === "interim" && msg.text) {
          if (isMountedRef.current) setInterimText(msg.text);
        } else if (msg.type === "final" && msg.text) {
          if (isMountedRef.current) setInterimText("");
          onAppendRef.current(msg.text.trim());
        } else if (msg.type === "error" || msg.type === "closed") {
          window.clearTimeout(readyWatchdog);
          if (isRecordingActiveRef.current) {
            switchToAdaptiveFallback(msg.error, !isRetry);
          }
        }
      } catch {
        // ignore non-json
      }
    };

    ws.onerror = () => {
      window.clearTimeout(readyWatchdog);
      if (isRecordingActiveRef.current) {
        switchToAdaptiveFallback(undefined, !isRetry);
      }
    };

    ws.onclose = () => {
      window.clearTimeout(readyWatchdog);
      if (isRecordingActiveRef.current && engineModeRef.current !== "adaptive") {
        switchToAdaptiveFallback(undefined, !isRetry);
      }
    };
  };

  const handleCapturedFloat32Frame = (rawFrame: Float32Array, sourceRate: number) => {
    if (!isRecordingActiveRef.current || isPausedRef.current) return;
    const pcm16k = downsampleFloat32(rawFrame, sourceRate, TARGET_SAMPLE_RATE);

    if (
      engineModeRef.current === "live" &&
      isLiveReadyRef.current &&
      wsRef.current?.readyState === WebSocket.OPEN
    ) {
      const base64Pcm = float32ToPcm16Base64(pcm16k);
      wsRef.current.send(JSON.stringify({ audio: base64Pcm }));
      return;
    }

    // Buffer 16kHz PCM for adaptive chunk transcription while connecting or in adaptive mode
    adaptiveBufferRef.current.push(pcm16k);
    adaptiveSamplesCountRef.current += pcm16k.length;
    if (
      engineModeRef.current === "adaptive" &&
      adaptiveSamplesCountRef.current >= TARGET_SAMPLE_RATE * 5.5
    ) {
      void flushAdaptiveWavChunk(false);
    }
  };

  const startLiveRecording = async () => {
    setStatusError(null);
    setEngineNotice(null);
    setIsConnecting(true);
    setEngineMode("connecting");
    engineModeRef.current = "connecting";
    isRecordingActiveRef.current = true;
    reconnectAttemptsRef.current = 0;
    adaptiveBufferRef.current = [];
    adaptiveSamplesCountRef.current = 0;
    setElapsedSeconds(0);

    if (recordedAudioUrl) {
      URL.revokeObjectURL(recordedAudioUrl);
      setRecordedAudioUrl(null);
    }

    try {
      const micStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      micStreamRef.current = micStream;

      // Initialize AudioContext cleanly (with native sample rate fallback + linear resampling)
      let audioCtx: AudioContext;
      try {
        audioCtx = new AudioContext({ sampleRate: TARGET_SAMPLE_RATE });
      } catch {
        audioCtx = new AudioContext();
      }
      if (audioCtx.state === "suspended") {
        await audioCtx.resume();
      }
      audioCtxRef.current = audioCtx;
      const sourceSampleRate = audioCtx.sampleRate;

      let recordingStream: MediaStream = micStream;
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 64;
      analyserRef.current = analyser;

      if (audioSourceMode === "dual" && canCaptureTabAudio) {
        try {
          const displayStream = await navigator.mediaDevices.getDisplayMedia({
            video: true,
            audio: {
              echoCancellation: false,
              noiseSuppression: false,
              autoGainControl: false,
            },
          });
          displayStreamRef.current = displayStream;

          const remoteAudioTracks = displayStream.getAudioTracks();
          if (remoteAudioTracks.length === 0) {
            setEngineNotice(
              "Audio tab belum dicentang saat berbagi layar — merekam suara dari mikrofon saja. Centang 'Bagikan audio tab' agar percakapan 2 arah ikut terekam."
            );
            displayStream.getTracks().forEach((t) => t.stop());
            displayStreamRef.current = null;
            const micSource = audioCtx.createMediaStreamSource(micStream);
            micSource.connect(analyser);
          } else {
            // Mix microphone + remote tab audio into a single MediaStreamDestination
            const mixerDest = audioCtx.createMediaStreamDestination();
            const micSource = audioCtx.createMediaStreamSource(micStream);
            const remoteSource = audioCtx.createMediaStreamSource(
              new MediaStream(remoteAudioTracks)
            );
            const micGain = audioCtx.createGain();
            micGain.gain.value = 1.0;
            const remoteGain = audioCtx.createGain();
            remoteGain.gain.value = 1.0;

            micSource.connect(micGain);
            remoteSource.connect(remoteGain);
            micGain.connect(mixerDest);
            remoteGain.connect(mixerDest);
            micGain.connect(analyser);
            remoteGain.connect(analyser);

            recordingStream = mixerDest.stream;

            // Stop capture cleanly if user clicks "Stop sharing" in browser bar
            displayStream.getVideoTracks()[0]?.addEventListener("ended", () => {
              if (isRecordingActiveRef.current) {
                handleUserStopRecording();
              }
            });
          }
        } catch {
          setEngineNotice(
            "Berbagi audio tab dibatalkan — melanjutkan perekaman menggunakan mikrofon saja."
          );
          const micSource = audioCtx.createMediaStreamSource(micStream);
          micSource.connect(analyser);
        }
      } else {
        const micSource = audioCtx.createMediaStreamSource(micStream);
        micSource.connect(analyser);
      }

      streamRef.current = recordingStream;
      void requestScreenWakeLock();
      void requestPersistentLocalStorage();

      // Capture full audio recording via MediaRecorder at compact 32 kbps voice bitrate
      // (~14 MB/hour -> ~43 MB for a full 3-hour meeting, clear speech & safe for Drive/mobile)
      recordedChunksRef.current = [];
      if (typeof MediaRecorder !== "undefined") {
        const mimeType = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
          ? "audio/webm;codecs=opus"
          : MediaRecorder.isTypeSupported("audio/webm")
          ? "audio/webm"
          : "";
        let recorder: MediaRecorder;
        try {
          recorder = mimeType
            ? new MediaRecorder(recordingStream, { mimeType, audioBitsPerSecond: 32_000 })
            : new MediaRecorder(recordingStream, { audioBitsPerSecond: 32_000 });
        } catch {
          recorder = mimeType
            ? new MediaRecorder(recordingStream, { mimeType })
            : new MediaRecorder(recordingStream);
        }
        recorder.ondataavailable = (ev) => {
          if (ev.data.size > 0) {
            recordedChunksRef.current.push(ev.data);
            onAutoSaveAudioChunkRef.current?.(ev.data, recorder.mimeType || "audio/webm");
          }
        };
        recorder.onstop = () => {
          const triggerAuto = pendingAutoSummarizeRef.current;
          pendingAutoSummarizeRef.current = false;

          if (recordedChunksRef.current.length > 0 && isMountedRef.current) {
            const rawMime = recorder.mimeType || "audio/webm";
            const baseMime = extractBaseMimeType(rawMime);
            const blob = new Blob(recordedChunksRef.current, { type: rawMime });
            const fileName = buildRecordingFileName(baseMime);
            const objUrl = URL.createObjectURL(blob);
            setRecordedAudioUrl((prev) => {
              if (prev) URL.revokeObjectURL(prev);
              return objUrl;
            });
            setLocalAudioMeta({
              fileName,
              sizeBytes: blob.size,
              mimeType: baseMime,
              blob,
            });

            void (async () => {
              const activeMeetingId = meetingIdRef.current;
              if (activeMeetingId) {
                await saveLocalRecording({
                  meetingId: activeMeetingId,
                  blob,
                  mimeType: baseMime,
                  fileName,
                  sizeBytes: blob.size,
                  durationSeconds: durationRef.current,
                  savedAtIso: new Date().toISOString(),
                });
              }

              let smallBase64: string | undefined;
              if (blob.size <= MAX_DIRECT_AUDIO_BYTES) {
                try {
                  smallBase64 = await blobToBase64(blob);
                } catch {
                  smallBase64 = undefined;
                }
              }

              const payload: CapturedAudioPayload = {
                base64: smallBase64,
                blob,
                mimeType: baseMime,
                fileName,
                sizeBytes: blob.size,
                isLocalOnly: true,
              };
              onAudioCapturedRef.current?.(payload);

              if (triggerAuto) {
                const flushP = adaptiveFlushPromiseRef.current;
                if (flushP) await flushP.catch(() => {});
                await new Promise((r) => setTimeout(r, 300));
                onAutoSummarizeRef.current?.(payload);
              }
            })();
          } else if (triggerAuto) {
            void (async () => {
              const flushP = adaptiveFlushPromiseRef.current;
              if (flushP) await flushP.catch(() => {});
              await new Promise((r) => setTimeout(r, 300));
              onAutoSummarizeRef.current?.(null);
            })();
          }
        };
        recorder.start(1000);
        mediaRecorderRef.current = recorder;
      }

      // Silent gain sink prevents audio echo while keeping graph active
      const silentGain = audioCtx.createGain();
      silentGain.gain.value = 0;
      silentGain.connect(audioCtx.destination);

      let workletAttached = false;
      if (audioCtx.audioWorklet) {
        try {
          const blob = new Blob([WORKLET_PROCESSOR_CODE], { type: "application/javascript" });
          const workletUrl = URL.createObjectURL(blob);
          workletUrlRef.current = workletUrl;
          await audioCtx.audioWorklet.addModule(workletUrl);
          const workletNode = new AudioWorkletNode(audioCtx, "notulis-pcm-processor");
          workletNode.port.onmessage = (e: MessageEvent<Float32Array>) => {
            handleCapturedFloat32Frame(e.data, sourceSampleRate);
          };
          analyser.connect(workletNode);
          workletNode.connect(silentGain);
          workletNodeRef.current = workletNode;
          workletAttached = true;
        } catch {
          workletAttached = false;
        }
      }

      if (!workletAttached) {
        const processor = audioCtx.createScriptProcessor(4096, 1, 1);
        processor.onaudioprocess = (ev) => {
          handleCapturedFloat32Frame(ev.inputBuffer.getChannelData(0), sourceSampleRate);
        };
        analyser.connect(processor);
        processor.connect(silentGain);
        processorRef.current = processor;
      }

      // Live visualizer loop
      const freqData = new Uint8Array(analyser.frequencyBinCount);
      const renderWave = () => {
        if (!analyserRef.current) return;
        analyserRef.current.getByteFrequencyData(freqData);
        const bars: number[] = [];
        for (let i = 0; i < 16; i++) {
          const val = freqData[i] ?? 0;
          bars.push(
            isPausedRef.current
              ? 12
              : Math.max(12, Math.min(100, Math.round((val / 255) * 100)))
          );
        }
        setAudioLevels(bars);
        animFrameRef.current = requestAnimationFrame(renderWave);
      };
      animFrameRef.current = requestAnimationFrame(renderWave);

      timerRef.current = window.setInterval(() => {
        if (!isPausedRef.current && isRecordingActiveRef.current) {
          setElapsedSeconds((prev) => prev + 1);
          onTickRef.current(1);
        }
      }, 1000);

      // Connect Gemini Live WebSocket
      openLiveWebSocket(false);
    } catch (err) {
      const msg =
        err instanceof Error && err.name === "NotAllowedError"
          ? "Izin mikrofon ditolak. Aktifkan izin mikrofon di browser Anda untuk mulai merekam."
          : err instanceof Error
          ? err.message
          : "Tidak dapat mengakses mikrofon.";
      setStatusError(msg);
      stopAllCapture();
    }
  };

  const togglePause = () => {
    const next = !isPaused;
    isPausedRef.current = next;
    setIsPaused(next);
    if (mediaRecorderRef.current) {
      if (next && mediaRecorderRef.current.state === "recording") {
        mediaRecorderRef.current.pause();
      } else if (!next && mediaRecorderRef.current.state === "paused") {
        mediaRecorderRef.current.resume();
      }
    }
  };

  // Trigger instant recording once per autoStartNonce (used by Quick Record Mode)
  useEffect(() => {
    if (!autoStartNonce || autoStartNonce <= 0) return;
    if (lastHandledAutoStartRef.current === autoStartNonce) return;
    lastHandledAutoStartRef.current = autoStartNonce;
    if (!isRecordingActiveRef.current) {
      void startLiveRecording();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoStartNonce]);

  const handleAudioFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = "";
    setStatusError(null);
    setIsUploadingAudio(true);
    setUploadProgressMsg(`Menyimpan ${file.name} secara lokal di perangkat...`);

    try {
      const mimeType = extractBaseMimeType(file.type || "audio/mp3");
      const objUrl = URL.createObjectURL(file);
      setRecordedAudioUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return objUrl;
      });
      setLocalAudioMeta({
        fileName: file.name,
        sizeBytes: file.size,
        mimeType,
        blob: file,
      });

      if (meetingId) {
        await saveLocalRecording({
          meetingId,
          blob: file,
          mimeType,
          fileName: file.name,
          sizeBytes: file.size,
          durationSeconds: meetingDurationSeconds,
          savedAtIso: new Date().toISOString(),
        });
      }

      let smallBase64: string | undefined;
      if (file.size <= MAX_DIRECT_AUDIO_BYTES) {
        try {
          smallBase64 = await blobToBase64(file);
        } catch {
          smallBase64 = undefined;
        }
      }

      onAudioCapturedRef.current?.({
        base64: smallBase64,
        blob: file,
        mimeType,
        fileName: file.name,
        sizeBytes: file.size,
        isLocalOnly: true,
      });

      const transcript = await transcribeBlobInChunks(
        file,
        mimeType,
        selectedLanguage,
        (prog) => {
          if (isMountedRef.current) setUploadProgressMsg(prog.message);
        },
        (chunkText) => {
          if (isMountedRef.current && chunkText) {
            onAppendTranscript(chunkText);
          }
        }
      );

      void transcript;
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : "Gagal memproses file audio.");
    } finally {
      setIsUploadingAudio(false);
      setUploadProgressMsg(null);
    }
  };

  const handleUploadAudioToDrive = async () => {
    if (!localAudioMeta || driveSyncState !== "idle") return;
    setDriveSyncError(null);
    setDriveSyncPercent(0);
    setDriveSyncState("uploading");

    try {
      let token = getDriveAccessToken?.() ?? null;
      if (!token && onConnectGoogleDrive) {
        token = await onConnectGoogleDrive();
      }
      if (!token) {
        throw new Error(
          "Akses Google Drive diperlukan untuk menyinkronkan audio antarperangkat."
        );
      }

      const safeTitle = (titleRef.current || "Rapat")
        .replace(/[^\w\s-]/g, "")
        .trim()
        .slice(0, 48);
      const driveFileName = safeTitle
        ? `Notulis - ${safeTitle}.${localAudioMeta.fileName.split(".").pop() || "webm"}`
        : localAudioMeta.fileName;

      const uploaded = await uploadAudioToDriveResumable(
        token,
        localAudioMeta.blob,
        driveFileName,
        localAudioMeta.mimeType,
        driveAudio?.fileId,
        (pct) => {
          if (isMountedRef.current) setDriveSyncPercent(pct);
        }
      );

      onSaveDriveAudioMeta?.({
        fileId: uploaded.fileId,
        fileName: uploaded.fileName,
        mimeType: uploaded.mimeType,
        sizeBytes: uploaded.sizeBytes,
        syncedAtIso: new Date().toISOString(),
      });
    } catch (err) {
      if (isMountedRef.current) {
        setDriveSyncError(
          err instanceof Error
            ? err.message
            : "Gagal mengunggah rekaman audio ke Google Drive."
        );
      }
    } finally {
      if (isMountedRef.current) {
        setDriveSyncState("idle");
        setDriveSyncPercent(0);
      }
    }
  };

  const handleDownloadAudioFromDrive = async () => {
    if (!driveAudio?.fileId || driveSyncState !== "idle") return;
    setDriveSyncError(null);
    setDriveSyncPercent(0);
    setDriveSyncState("downloading");

    try {
      let token = getDriveAccessToken?.() ?? null;
      if (!token && onConnectGoogleDrive) {
        token = await onConnectGoogleDrive();
      }
      if (!token) {
        throw new Error(
          "Hubungkan Google Drive terlebih dahulu untuk mengambil audio dari perangkat lain."
        );
      }

      const downloadedBlob = await downloadAudioFromDrive(
        token,
        driveAudio.fileId,
        driveAudio.mimeType || "audio/webm",
        (pct) => {
          if (isMountedRef.current) setDriveSyncPercent(pct);
        }
      );

      const mimeType = extractBaseMimeType(
        driveAudio.mimeType || downloadedBlob.type || "audio/webm"
      );
      const fileName = driveAudio.fileName || buildRecordingFileName(mimeType);
      const objUrl = URL.createObjectURL(downloadedBlob);

      setRecordedAudioUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return objUrl;
      });
      setLocalAudioMeta({
        fileName,
        sizeBytes: downloadedBlob.size,
        mimeType,
        blob: downloadedBlob,
      });

      const activeMeetingId = meetingIdRef.current;
      if (activeMeetingId) {
        await saveLocalRecording({
          meetingId: activeMeetingId,
          blob: downloadedBlob,
          mimeType,
          fileName,
          sizeBytes: downloadedBlob.size,
          durationSeconds: durationRef.current,
          savedAtIso: new Date().toISOString(),
        });
      }

      let smallBase64: string | undefined;
      if (downloadedBlob.size <= MAX_DIRECT_AUDIO_BYTES) {
        try {
          smallBase64 = await blobToBase64(downloadedBlob);
        } catch {
          smallBase64 = undefined;
        }
      }
      onAudioCapturedRef.current?.({
        base64: smallBase64,
        blob: downloadedBlob,
        mimeType,
        fileName,
        sizeBytes: downloadedBlob.size,
        isLocalOnly: true,
      });
    } catch (err) {
      if (isMountedRef.current) {
        setDriveSyncError(
          err instanceof Error
            ? err.message
            : "Gagal mengambil rekaman audio dari Google Drive."
        );
      }
    } finally {
      if (isMountedRef.current) {
        setDriveSyncState("idle");
        setDriveSyncPercent(0);
      }
    }
  };

  const handleDownloadLocalAudio = () => {
    const activeUrl = recordedAudioUrl ?? recoveredAudioUrl;
    if (!activeUrl) return;
    const link = document.createElement("a");
    link.href = activeUrl;
    link.download = localAudioMeta?.fileName || "rekaman-percakapan.webm";
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  const handleDeleteLocalAudio = () => {
    const performDelete = () => {
      if (meetingId) {
        void deleteLocalRecording(meetingId);
      }
      setRecordedAudioUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return null;
      });
      setLocalAudioMeta(null);
      onAudioCapturedRef.current?.(null);
    };

    if (onRequestConfirm) {
      onRequestConfirm({
        title: "Hapus Rekaman Audio Lokal?",
        description:
          "File rekaman suara di perangkat ini akan dihapus untuk menghemat memori. Teks transkrip dan ringkasan rapat tetap tersimpan.",
        confirmLabel: "Hapus Audio Lokal",
        variant: "danger",
        onConfirm: performDelete,
      });
    } else {
      performDelete();
    }
  };

  const isCompact = layout === "compact";

  return (
    <div
      className={
        isCompact
          ? "bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-3xl p-6 sm:p-8 space-y-5 shadow-xs"
          : "bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-2xl p-4 space-y-3"
      }
    >
      {isCompact ? (
        <div className="space-y-5">
          {/* Hidden audio upload input for quick import option */}
          <input
            ref={fileInputRef}
            type="file"
            accept="audio/*"
            onChange={handleAudioFileUpload}
            className="hidden"
          />

          <div className="flex flex-col items-center text-center space-y-4">
            {/* Live status badge */}
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-semibold border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300">
              <span
                className={`w-2 h-2 rounded-full ${
                  isConnecting
                    ? "bg-sky-500 animate-pulse"
                    : isRecording && !isPaused
                      ? "bg-rose-500 animate-pulse"
                      : isPaused
                        ? "bg-amber-500"
                        : "bg-emerald-500"
                }`}
              />
              {isConnecting
                ? "Menyiapkan mikrofon..."
                : isRecording && isPaused
                  ? "Rekaman dijeda"
                  : isRecording
                    ? engineMode === "live"
                      ? "Sedang merekam · Langsung"
                      : "Sedang merekam · AI Adaptif"
                    : "Siap merekam"}
            </div>

            {/* Timer + Spectrum when active, or big circular mic trigger when idle */}
            {!isRecording && !isConnecting ? (
              <div className="flex flex-col items-center gap-3 py-2">
                <button
                  type="button"
                  onClick={startLiveRecording}
                  className="group relative w-24 h-24 sm:w-28 sm:h-28 rounded-full bg-gradient-to-br from-rose-500 via-red-500 to-indigo-600 text-white shadow-lg shadow-rose-500/25 hover:scale-105 active:scale-95 transition-all flex items-center justify-center cursor-pointer"
                  aria-label="Mulai rekam sekarang"
                >
                  <span
                    aria-hidden="true"
                    className="absolute inset-0 rounded-full bg-rose-500/25 group-hover:scale-110 transition-transform"
                  />
                  <Mic className="w-10 h-10 sm:w-11 sm:h-11 relative z-10" />
                </button>
                <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">
                  Ketuk untuk mulai merekam
                </p>
              </div>
            ) : (
              <div className="w-full max-w-md space-y-4 py-1">
                <div className="text-4xl sm:text-5xl font-mono font-bold tracking-tight text-slate-900 dark:text-slate-100 tabular-nums">
                  {isConnecting ? "--:--" : formatClock(elapsedSeconds)}
                </div>

                <div
                  className="flex items-end justify-center gap-1 h-12"
                  aria-hidden="true"
                >
                  {audioLevels.map((lvl, idx) => (
                    <span
                      key={idx}
                      style={{ height: `${Math.max(14, lvl)}%` }}
                      className={`w-1.5 rounded-full transition-all duration-75 ${
                        isPaused
                          ? "bg-slate-300 dark:bg-slate-700"
                          : SPECTRUM_BAR_COLORS[idx % SPECTRUM_BAR_COLORS.length]
                      }`}
                    />
                  ))}
                </div>

                <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
                  <button
                    type="button"
                    onClick={togglePause}
                    disabled={isConnecting}
                    className="inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold rounded-2xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-900/50 transition-colors min-w-[128px] cursor-pointer disabled:opacity-50"
                  >
                    {isPaused ? <Play className="w-4 h-4" /> : <Pause className="w-4 h-4" />}
                    {isPaused ? "Lanjutkan" : "Jeda"}
                  </button>
                  <button
                    type="button"
                    onClick={handleUserStopRecording}
                    className="inline-flex items-center justify-center gap-2 px-6 py-3 text-sm font-semibold rounded-2xl bg-gradient-to-r from-rose-600 via-red-600 to-indigo-600 text-white shadow-md shadow-rose-500/20 hover:brightness-110 transition-all min-w-[168px] cursor-pointer"
                  >
                    <Square className="w-4 h-4 fill-current" />
                    {stopLabel || "Selesai & Ringkas"}
                  </button>
                </div>
              </div>
            )}

            {/* Minimal inline options */}
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1 text-xs">
              <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-slate-700 dark:text-slate-200">
                <Globe className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <span className="sr-only">Pilih Bahasa Transkripsi</span>
                <select
                  value={selectedLanguage}
                  onChange={(e) => onLanguageChange(e.target.value)}
                  disabled={isRecording || isConnecting}
                  className="bg-transparent text-xs font-medium focus:outline-none cursor-pointer disabled:opacity-60"
                >
                  {SUPPORTED_LANGUAGES.map((lang) => (
                    <option key={lang.code} value={lang.code} className="bg-white dark:bg-slate-900">
                      {lang.label}
                    </option>
                  ))}
                </select>
              </label>

              {canCaptureTabAudio && !isRecording && !isConnecting && (
                <button
                  type="button"
                  onClick={() =>
                    setAudioSourceMode((m) => (m === "mic" ? "dual" : "mic"))
                  }
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-medium transition-colors cursor-pointer ${
                    audioSourceMode === "dual"
                      ? "border-indigo-300 dark:border-indigo-700 bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300"
                      : "border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                  }`}
                >
                  {audioSourceMode === "dual" ? (
                    <Headphones className="w-3.5 h-3.5" />
                  ) : (
                    <Mic className="w-3.5 h-3.5" />
                  )}
                  {audioSourceMode === "dual" ? "Mic + Tab" : "Mikrofon"}
                </button>
              )}

              {!isRecording && !isConnecting && (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={isUploadingAudio}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer disabled:opacity-50"
                >
                  <Upload className="w-3.5 h-3.5" />
                  {isUploadingAudio ? "Mentranskripsi..." : "Unggah Audio"}
                </button>
              )}
            </div>
          </div>
        </div>
      ) : (
      <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          {!isRecording && !isConnecting ? (
            <button
              type="button"
              onClick={startLiveRecording}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold rounded-xl bg-gradient-to-r from-sky-500 via-blue-600 to-indigo-600 text-white hover:brightness-110 transition-all whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Mic className="w-4 h-4" />
              Rekam Suara Real-Time
            </button>
          ) : (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={togglePause}
                disabled={isConnecting}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-900/50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {isPaused ? <Play className="w-4 h-4" /> : <Pause className="w-4 h-4" />}
                {isPaused ? "Lanjutkan" : "Jeda"}
              </button>
              <button
                type="button"
                onClick={handleUserStopRecording}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-semibold rounded-xl bg-gradient-to-r from-rose-600 to-red-600 text-white hover:brightness-110 transition-all whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
                Selesai Rekam
              </button>
            </div>
          )}

          <label className="inline-flex items-center gap-2 px-3 py-2 text-xs font-medium rounded-xl border border-emerald-200/80 dark:border-emerald-800/70 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-200">
            <Globe className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span className="sr-only">Pilih Bahasa Transkripsi</span>
            <select
              value={selectedLanguage}
              onChange={(e) => onLanguageChange(e.target.value)}
              disabled={isRecording || isConnecting}
              className="bg-transparent text-xs font-medium text-slate-800 dark:text-slate-100 focus:outline-none cursor-pointer disabled:opacity-60"
            >
              {SUPPORTED_LANGUAGES.map((lang) => (
                <option key={lang.code} value={lang.code} className="bg-white dark:bg-slate-900">
                  {lang.label}
                </option>
              ))}
            </select>
          </label>

          <input
            ref={fileInputRef}
            type="file"
            accept="audio/*"
            onChange={handleAudioFileUpload}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={isRecording || isUploadingAudio}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-xl border border-violet-200/80 dark:border-violet-800/70 bg-violet-50/60 dark:bg-violet-950/30 text-violet-700 dark:text-violet-300 hover:bg-violet-100/80 dark:hover:bg-violet-900/40 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
          >
            <Upload className="w-3.5 h-3.5" />
            {isUploadingAudio ? "Mentranskripsi Audio..." : "Unggah Rekaman Suara"}
          </button>
        </div>

        {(isRecording || isConnecting) && (
          <div className="flex items-center gap-3">
            <span className="hidden sm:inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 dark:text-slate-400">
              <Radio
                className={`w-3.5 h-3.5 ${
                  engineMode === "live"
                    ? "text-emerald-500"
                    : engineMode === "adaptive"
                    ? "text-amber-500"
                    : "text-sky-500"
                }`}
              />
              {engineMode === "live"
                ? "AudioWorklet Live"
                : engineMode === "adaptive"
                ? "AI Adaptif"
                : "Menyambung"}
            </span>
            <div className="flex items-end gap-0.5 h-5" aria-hidden="true">
              {audioLevels.map((lvl, idx) => (
                <span
                  key={idx}
                  style={{ height: `${lvl}%` }}
                  className={`w-1 rounded-full transition-all duration-75 ${
                    isPaused
                      ? "bg-slate-300 dark:bg-slate-600"
                      : SPECTRUM_BAR_COLORS[idx % SPECTRUM_BAR_COLORS.length]
                  }`}
                />
              ))}
            </div>
            <span className="text-xs font-mono font-semibold text-indigo-700 dark:text-indigo-300 tabular-nums">
              {isConnecting
                ? "Menghubungkan..."
                : isPaused
                ? `Jeda · ${formatClock(elapsedSeconds)}`
                : formatClock(elapsedSeconds)}
            </span>
          </div>
        )}
      </div>

      {/* Secondary Conversation Options Bar: 2-Way Source + Auto-Summarize Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-2.5 border-t border-slate-100 dark:border-slate-800/80 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
            Sumber Audio:
          </span>
          <div className="inline-flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
            <button
              type="button"
              onClick={() => setAudioSourceMode("mic")}
              disabled={isRecording || isConnecting}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer disabled:opacity-60 ${
                audioSourceMode === "mic"
                  ? "bg-white dark:bg-slate-900 text-sky-700 dark:text-sky-300 shadow-xs"
                  : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200"
              }`}
            >
              <Mic className="w-3 h-3" />
              Mikrofon
            </button>
            <button
              type="button"
              onClick={() => setAudioSourceMode("dual")}
              disabled={isRecording || isConnecting || !canCaptureTabAudio}
              title={
                canCaptureTabAudio
                  ? "Rekam suara Anda (Mikrofon) + lawan bicara dari tab browser (Meet/Zoom/WA Web)"
                  : "Perekaman 2 arah audio tab hanya tersedia di browser desktop (Chrome/Edge)"
              }
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer disabled:opacity-50 ${
                audioSourceMode === "dual"
                  ? "bg-white dark:bg-slate-900 text-indigo-700 dark:text-indigo-300 shadow-xs"
                  : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200"
              }`}
            >
              <Headphones className="w-3 h-3" />
              Percakapan 2 Arah (Mic + Tab)
            </button>
          </div>
        </div>

        <label className="inline-flex items-center gap-2 text-[11px] font-medium text-slate-700 dark:text-slate-300 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={autoSummarizeOnStop}
            onChange={(e) => setAutoSummarizeOnStop(e.target.checked)}
            className="rounded border-slate-300 dark:border-slate-600 text-sky-600 focus:ring-sky-500"
          />
          Otomatis pisah pembicara &amp; ringkas saat selesai
        </label>
      </div>
      </>
      )}

      {/* Auto-Pipeline Progress Banner */}
      {autoPipelineStage !== "idle" && autoPipelineMessage && (
        <div
          className={`flex items-center gap-2 px-3.5 py-2.5 rounded-xl border text-xs font-medium ${
            autoPipelineStage === "error"
              ? "bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300"
              : autoPipelineStage === "done"
                ? "bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300"
                : "bg-indigo-50 dark:bg-indigo-950/40 border-indigo-200 dark:border-indigo-800 text-indigo-800 dark:text-indigo-200"
          }`}
        >
          {(autoPipelineStage === "refining" || autoPipelineStage === "summarizing") && (
            <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
          )}
          {autoPipelineStage === "done" && <Sparkles className="w-3.5 h-3.5 shrink-0" />}
          <span>{autoPipelineMessage}</span>
        </div>
      )}

      {engineNotice && (
        <div className="px-3 py-2 rounded-lg bg-amber-50/80 dark:bg-amber-950/40 border border-amber-200/80 dark:border-amber-800/60 text-xs text-amber-800 dark:text-amber-200">
          {engineNotice}
        </div>
      )}

      {interimText && (
        <div className="px-3 py-2 rounded-lg bg-sky-50/70 dark:bg-sky-950/40 border border-sky-200/70 dark:border-sky-800/60 text-xs text-sky-900 dark:text-sky-200">
          <span className="font-medium mr-1.5">Mendengarkan:</span>
          <span>{interimText}</span>
        </div>
      )}

      {/* Periodic Live Mini-Summary Card */}
      {(isRecording || liveMiniSummary) && transcriptText.trim().length >= 30 && (
        <div className="p-3.5 rounded-xl bg-gradient-to-br from-sky-50/70 via-indigo-50/50 to-violet-50/50 dark:from-sky-950/30 dark:via-indigo-950/25 dark:to-violet-950/25 border border-sky-200/70 dark:border-sky-800/60 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-indigo-700 dark:text-indigo-300">
              <Sparkles className="w-3.5 h-3.5" />
              Ringkasan Sementara Langsung
              {liveMiniSummary && (
                <span className="font-normal text-slate-500 dark:text-slate-400 tabular-nums">
                  ·{" "}
                  {new Date(liveMiniSummary.generatedAtIso).toLocaleTimeString("id-ID", {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => void refreshLiveMiniSummary(true)}
              disabled={isUpdatingMiniSummary}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium bg-white/80 dark:bg-slate-900/70 border border-indigo-200 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300 hover:bg-white cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3 h-3 ${isUpdatingMiniSummary ? "animate-spin" : ""}`} />
              {isUpdatingMiniSummary ? "Merangkum..." : "Perbarui"}
            </button>
          </div>

          {liveMiniSummary ? (
            <div className="space-y-1.5 text-xs text-slate-700 dark:text-slate-200">
              <p className="font-medium leading-snug">{liveMiniSummary.headline}</p>
              {liveMiniSummary.bullets.length > 0 && (
                <ul className="list-disc pl-4 space-y-0.5 text-slate-600 dark:text-slate-300">
                  {liveMiniSummary.bullets.map((b, i) => (
                    <li key={i}>{b}</li>
                  ))}
                </ul>
              )}
              {liveMiniSummary.openQuestion && (
                <p className="text-[11px] text-amber-700 dark:text-amber-300">
                  <strong>Masih terbuka:</strong> {liveMiniSummary.openQuestion}
                </p>
              )}
            </div>
          ) : (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Ringkasan sementara akan muncul otomatis saat percakapan berlangsung, atau klik{" "}
              <strong>Perbarui</strong> untuk merangkum sekarang.
            </p>
          )}
        </div>
      )}

      {uploadProgressMsg && (
        <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-sky-50/80 dark:bg-sky-950/40 border border-sky-200/80 dark:border-sky-800/60 text-xs text-sky-800 dark:text-sky-200">
          <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
          <span>{uploadProgressMsg}</span>
        </div>
      )}

      {(recordedAudioUrl || recoveredAudioUrl) && !isRecording && (
        <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800/80 text-xs text-slate-600 dark:text-slate-400">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5 min-w-0 w-full sm:w-auto">
              <span className="inline-flex items-center gap-1.5 font-medium text-slate-700 dark:text-slate-300">
                <HardDrive className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                {localAudioMeta
                  ? `Tersimpan lokal (${formatBytes(localAudioMeta.sizeBytes)})`
                  : recordedAudioUrl
                    ? "Rekaman Lokal:"
                    : "Rekaman Dipulihkan:"}
              </span>
              <audio
                controls
                src={recordedAudioUrl ?? recoveredAudioUrl ?? undefined}
                className="h-9 w-full sm:w-64 max-w-full"
              />
            </div>

            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              {localAudioMeta && onSaveDriveAudioMeta && (
                <button
                  type="button"
                  onClick={() => void handleUploadAudioToDrive()}
                  disabled={driveSyncState !== "idle"}
                  className="inline-flex items-center gap-1.5 px-3 py-2 sm:py-1.5 rounded-lg border border-sky-200 dark:border-sky-800 bg-sky-50/80 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 hover:bg-sky-100 dark:hover:bg-sky-900/50 transition-colors cursor-pointer disabled:opacity-60 font-medium"
                  title="Simpan audio ke Google Drive agar bisa dibuka di HP & PC lain"
                >
                  {driveSyncState === "uploading" ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <CloudUpload className="w-3.5 h-3.5" />
                  )}
                  {driveSyncState === "uploading"
                    ? `Mengunggah ${driveSyncPercent}%`
                    : driveAudio?.fileId
                      ? "Tersinkron Drive"
                      : "Simpan ke Drive"}
                </button>
              )}

              <button
                type="button"
                onClick={handleDownloadLocalAudio}
                className="inline-flex items-center gap-1 px-3 py-2 sm:py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors cursor-pointer"
                title="Unduh file rekaman audio ke perangkat"
              >
                <Download className="w-3.5 h-3.5" />
                Unduh Audio
              </button>
              {localAudioMeta && (
                <button
                  type="button"
                  onClick={handleDeleteLocalAudio}
                  className="inline-flex items-center gap-1 px-3 py-2 sm:py-1.5 rounded-lg border border-rose-200 dark:border-rose-900/70 bg-rose-50/70 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-900/50 transition-colors cursor-pointer"
                  title="Hapus file rekaman lokal untuk menghemat ruang perangkat"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Hapus Lokal
                </button>
              )}
            </div>
          </div>

          {driveSyncError && (
            <p className="text-xs text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 rounded-lg px-3 py-1.5">
              {driveSyncError}
            </p>
          )}
        </div>
      )}

      {!recordedAudioUrl && !recoveredAudioUrl && !isRecording && driveAudio?.fileId && (
        <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800/80 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2.5 px-3 py-2.5 rounded-xl bg-sky-50/70 dark:bg-sky-950/35 border border-sky-200/80 dark:border-sky-800/60">
            <div className="flex items-center gap-2 text-sky-800 dark:text-sky-200 min-w-0">
              <Cloud className="w-4 h-4 shrink-0" />
              <span className="truncate">
                Rekaman tersedia di Google Drive
                {driveAudio.sizeBytes ? ` (${formatBytes(driveAudio.sizeBytes)})` : ""} — ambil untuk diputar di perangkat ini.
              </span>
            </div>
            <button
              type="button"
              onClick={() => void handleDownloadAudioFromDrive()}
              disabled={driveSyncState !== "idle"}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white font-medium transition-colors cursor-pointer disabled:opacity-60 shrink-0"
            >
              {driveSyncState === "downloading" ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <CloudDownload className="w-3.5 h-3.5" />
              )}
              {driveSyncState === "downloading"
                ? `Mengunduh ${driveSyncPercent}%`
                : "Ambil dari Drive"}
            </button>
          </div>
          {driveSyncError && (
            <p className="text-xs text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 rounded-lg px-3 py-1.5">
              {driveSyncError}
            </p>
          )}
        </div>
      )}

      {statusError && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 rounded-lg px-3 py-2">
          <span>{statusError}</span>
          {onOpenServerDiagnostics && /GEMINI_API_KEY|API_KEY|Server API/i.test(statusError) && (
            <button
              type="button"
              onClick={onOpenServerDiagnostics}
              className="px-2.5 py-1 rounded-md bg-white dark:bg-slate-900 border border-red-300 dark:border-red-800 text-red-700 dark:text-red-300 font-medium hover:bg-red-100 dark:hover:bg-red-900/40 cursor-pointer shrink-0"
            >
              Cek Status Server AI
            </button>
          )}
        </div>
      )}
    </div>
  );
}
