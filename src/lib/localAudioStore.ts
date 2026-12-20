import { extractBaseMimeType, safeParseJsonResponse } from "./safeFetchJson";

const AUDIO_DB_NAME = "notulis-local-audio-db";
const AUDIO_DB_VERSION = 1;
const STORE_RECORDINGS = "recordings";

/**
 * Maximum binary audio size (~2.2 MB -> ~2.93 MB base64) sent in a single HTTP request.
 * Safely stays under Vercel Serverless 4.5 MB request body limit with room for JSON overhead.
 */
export const MAX_DIRECT_AUDIO_BYTES = 2_200_000;

/**
 * Chunk length (in seconds) when splitting large local recordings for transcription.
 * 35s @ 16 kHz mono 16-bit PCM WAV = ~1.12 MB binary (~1.5 MB base64).
 */
const CHUNK_DURATION_SECONDS = 35;
const CHUNK_SAMPLE_RATE = 16000;

export interface LocalRecordingEntry {
  meetingId: string;
  blob: Blob;
  mimeType: string;
  fileName: string;
  sizeBytes: number;
  durationSeconds: number;
  savedAtIso: string;
}

export interface LocalAudioChunkProgress {
  current: number;
  total: number;
  message: string;
}

function openAudioDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("Penyimpanan lokal IndexedDB tidak tersedia di browser ini."));
      return;
    }
    const req = indexedDB.open(AUDIO_DB_NAME, AUDIO_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_RECORDINGS)) {
        db.createObjectStore(STORE_RECORDINGS, { keyPath: "meetingId" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () =>
      reject(req.error ?? new Error("Gagal membuka penyimpanan rekaman lokal."));
  });
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 KB";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace(".", ",")} MB`;
}

export function buildRecordingFileName(mimeType: string, customName?: string): string {
  if (customName && customName.trim()) return customName.trim();
  const base = extractBaseMimeType(mimeType);
  if (base.includes("mp4") || base.includes("m4a")) return "rekaman-percakapan.m4a";
  if (base.includes("ogg")) return "rekaman-percakapan.ogg";
  if (base.includes("wav")) return "rekaman-percakapan.wav";
  if (base.includes("mp3") || base.includes("mpeg")) return "rekaman-percakapan.mp3";
  return "rekaman-percakapan.webm";
}

export async function saveLocalRecording(entry: LocalRecordingEntry): Promise<void> {
  if (!entry.meetingId || !entry.blob || entry.blob.size === 0) return;
  try {
    const db = await openAudioDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_RECORDINGS, "readwrite");
      tx.objectStore(STORE_RECORDINGS).put({
        ...entry,
        mimeType: extractBaseMimeType(entry.mimeType || entry.blob.type || "audio/webm"),
        sizeBytes: entry.blob.size,
        savedAtIso: entry.savedAtIso || new Date().toISOString(),
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () =>
        reject(tx.error ?? new Error("Gagal menyimpan rekaman ke perangkat."));
    });
  } catch (err) {
    console.warn("[localAudioStore] Gagal menyimpan audio lokal:", err);
  }
}

export async function getLocalRecording(
  meetingId: string
): Promise<LocalRecordingEntry | null> {
  if (!meetingId) return null;
  try {
    const db = await openAudioDb();
    return await new Promise<LocalRecordingEntry | null>((resolve, reject) => {
      const tx = db.transaction(STORE_RECORDINGS, "readonly");
      const req = tx.objectStore(STORE_RECORDINGS).get(meetingId);
      req.onsuccess = () => resolve((req.result as LocalRecordingEntry | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function deleteLocalRecording(meetingId: string): Promise<void> {
  if (!meetingId) return;
  try {
    const db = await openAudioDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_RECORDINGS, "readwrite");
      tx.objectStore(STORE_RECORDINGS).delete(meetingId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore
  }
}

export async function getLocalRecordingStats(): Promise<{
  count: number;
  totalBytes: number;
}> {
  try {
    const db = await openAudioDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_RECORDINGS, "readonly");
      const req = tx.objectStore(STORE_RECORDINGS).getAll();
      req.onsuccess = () => {
        const list = (req.result as LocalRecordingEntry[] | undefined) ?? [];
        const totalBytes = list.reduce((sum, item) => sum + (item.sizeBytes || 0), 0);
        resolve({ count: list.length, totalBytes });
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return { count: 0, totalBytes: 0 };
  }
}

export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = String(reader.result || "");
      const commaIdx = res.indexOf(",");
      resolve(commaIdx >= 0 ? res.slice(commaIdx + 1) : res);
    };
    reader.onerror = () => reject(new Error("Gagal membaca berkas audio lokal."));
    reader.readAsDataURL(blob);
  });
}

function uint8ArrayToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function encodeMonoFloat32ToWavBase64(samples: Float32Array, sampleRate: number): string {
  const dataBytes = samples.length * 2;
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
  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
    offset += 2;
  }

  return uint8ArrayToBase64(new Uint8Array(buffer));
}

function downsampleMono(
  input: Float32Array,
  fromRate: number,
  toRate: number = CHUNK_SAMPLE_RATE
): Float32Array {
  if (fromRate === toRate || fromRate <= 0) return input;
  const ratio = fromRate / toRate;
  const outLen = Math.max(1, Math.round(input.length / ratio));
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const srcIdx = i * ratio;
    const low = Math.floor(srcIdx);
    const high = Math.min(low + 1, input.length - 1);
    const frac = srcIdx - low;
    out[i] = input[low] * (1 - frac) + input[high] * frac;
  }
  return out;
}

function mixDownToMono(audioBuffer: AudioBuffer): Float32Array {
  const numChannels = audioBuffer.numberOfChannels;
  const length = audioBuffer.length;
  if (numChannels <= 1) {
    return audioBuffer.getChannelData(0);
  }
  const mixed = new Float32Array(length);
  for (let ch = 0; ch < numChannels; ch++) {
    const data = audioBuffer.getChannelData(ch);
    for (let i = 0; i < length; i++) {
      mixed[i] += data[i];
    }
  }
  const inv = 1 / numChannels;
  for (let i = 0; i < length; i++) {
    mixed[i] *= inv;
  }
  return mixed;
}

function computePeakRms(samples: Float32Array): number {
  let maxAbs = 0;
  const step = Math.max(1, Math.floor(samples.length / 4000));
  for (let i = 0; i < samples.length; i += step) {
    const v = Math.abs(samples[i]);
    if (v > maxAbs) maxAbs = v;
  }
  return maxAbs;
}

/**
 * Transcribes a local audio Blob of ANY size without exceeding server payload limits.
 * - Small blobs (<= 2.2 MB) are sent in a single request.
 * - Larger blobs are decoded locally in the browser and split into 35-second 16 kHz mono WAV
 *   chunks (~1.1 MB binary / ~1.5 MB base64 each) before calling /api/transcribe-audio.
 */
export async function transcribeBlobInChunks(
  blob: Blob,
  mimeType: string,
  language: string,
  onProgress?: (progress: LocalAudioChunkProgress) => void
): Promise<string> {
  const cleanMime = extractBaseMimeType(mimeType || blob.type || "audio/webm");

  if (blob.size <= MAX_DIRECT_AUDIO_BYTES) {
    onProgress?.({
      current: 1,
      total: 1,
      message: "Mengubah rekaman audio lokal menjadi teks...",
    });
    const base64 = await blobToBase64(blob);
    const resp = await fetch("/api/transcribe-audio", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ audioBase64: base64, mimeType: cleanMime, language }),
    });
    const data = await safeParseJsonResponse<{ transcript?: string; error?: string }>(
      resp,
      "Gagal mentranskripsi rekaman audio."
    );
    if (!resp.ok) {
      throw new Error(data.error || "Gagal mentranskripsi rekaman audio.");
    }
    return (data.transcript ?? "").trim();
  }

  onProgress?.({
    current: 0,
    total: 1,
    message: `Memecah rekaman lokal (${formatBytes(blob.size)}) agar aman dari batas server...`,
  });

  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) {
    throw new Error(
      "Browser ini belum mendukung pemecahan audio otomatis. Gunakan rekaman lebih pendek atau browser modern (Chrome/Edge/Safari)."
    );
  }

  const audioCtx = new AudioCtx();
  let decoded: AudioBuffer;
  try {
    const arrayBuffer = await blob.arrayBuffer();
    decoded = await audioCtx.decodeAudioData(arrayBuffer.slice(0));
  } catch {
    throw new Error(
      "Format audio lokal ini tidak dapat dipecah otomatis oleh browser. Gunakan file MP3/WAV/M4A/WEBM yang didukung atau rekam ulang dalam sesi lebih pendek."
    );
  } finally {
    void audioCtx.close().catch(() => {});
  }

  const monoOriginal = mixDownToMono(decoded);
  const mono16k = downsampleMono(monoOriginal, decoded.sampleRate, CHUNK_SAMPLE_RATE);
  const samplesPerChunk = CHUNK_DURATION_SECONDS * CHUNK_SAMPLE_RATE;
  const totalChunks = Math.max(1, Math.ceil(mono16k.length / samplesPerChunk));
  const transcripts: string[] = [];

  for (let idx = 0; idx < totalChunks; idx++) {
    const start = idx * samplesPerChunk;
    const end = Math.min(mono16k.length, start + samplesPerChunk);
    const slice = mono16k.subarray(start, end);
    if (slice.length < CHUNK_SAMPLE_RATE * 0.5) continue;

    onProgress?.({
      current: idx + 1,
      total: totalChunks,
      message: `Mentranskripsi rekaman lokal (bagian ${idx + 1}/${totalChunks})...`,
    });

    if (computePeakRms(slice) < 0.008) {
      continue;
    }

    const wavBase64 = encodeMonoFloat32ToWavBase64(slice, CHUNK_SAMPLE_RATE);
    const resp = await fetch("/api/transcribe-audio", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        audioBase64: wavBase64,
        mimeType: "audio/wav",
        language,
      }),
    });
    const data = await safeParseJsonResponse<{ transcript?: string; error?: string }>(
      resp,
      `Gagal mentranskripsi bagian ${idx + 1}/${totalChunks}.`
    );
    if (!resp.ok) {
      throw new Error(data.error || `Gagal mentranskripsi bagian ${idx + 1}/${totalChunks}.`);
    }
    const text = (data.transcript ?? "").trim();
    if (text) {
      transcripts.push(text);
    }
  }

  return transcripts.join("\n").trim();
}
