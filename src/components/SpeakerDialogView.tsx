import { useMemo, useState } from "react";
import { Check, Pencil, Trash2, Users, Wand2, X } from "lucide-react";
import type { ConfirmDialogRequest } from "../types/meeting";

interface SpeakerTurn {
  id: string;
  speaker: string;
  timestamp?: string;
  text: string;
}

interface SpeakerDialogViewProps {
  transcript: string;
  isRefining: boolean;
  onRefineSpeakers: () => Promise<void>;
  onRenameSpeaker: (oldName: string, newName: string) => void;
  onChangeTranscript?: (nextTranscript: string) => void;
  onRequestConfirm?: (req: ConfirmDialogRequest) => void;
}

const SPEAKER_PALETTES = [
  {
    bubble: "bg-sky-50/80 dark:bg-sky-950/35 border-sky-200/80 dark:border-sky-800/70",
    avatar: "bg-gradient-to-br from-sky-500 to-blue-600 text-white",
    name: "text-sky-800 dark:text-sky-300",
    chip: "border-sky-200 dark:border-sky-800 bg-sky-50/70 dark:bg-sky-950/40 text-sky-800 dark:text-sky-300",
  },
  {
    bubble: "bg-emerald-50/80 dark:bg-emerald-950/35 border-emerald-200/80 dark:border-emerald-800/70",
    avatar: "bg-gradient-to-br from-emerald-500 to-teal-600 text-white",
    name: "text-emerald-800 dark:text-emerald-300",
    chip: "border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300",
  },
  {
    bubble: "bg-violet-50/80 dark:bg-violet-950/35 border-violet-200/80 dark:border-violet-800/70",
    avatar: "bg-gradient-to-br from-violet-500 to-indigo-600 text-white",
    name: "text-violet-800 dark:text-violet-300",
    chip: "border-violet-200 dark:border-violet-800 bg-violet-50/70 dark:bg-violet-950/40 text-violet-800 dark:text-violet-300",
  },
  {
    bubble: "bg-amber-50/80 dark:bg-amber-950/35 border-amber-200/80 dark:border-amber-800/70",
    avatar: "bg-gradient-to-br from-amber-500 to-orange-600 text-white",
    name: "text-amber-800 dark:text-amber-300",
    chip: "border-amber-200 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300",
  },
  {
    bubble: "bg-rose-50/80 dark:bg-rose-950/35 border-rose-200/80 dark:border-rose-800/70",
    avatar: "bg-gradient-to-br from-rose-500 to-pink-600 text-white",
    name: "text-rose-800 dark:text-rose-300",
    chip: "border-rose-200 dark:border-rose-800 bg-rose-50/70 dark:bg-rose-950/40 text-rose-800 dark:text-rose-300",
  },
  {
    bubble: "bg-cyan-50/80 dark:bg-cyan-950/35 border-cyan-200/80 dark:border-cyan-800/70",
    avatar: "bg-gradient-to-br from-cyan-500 to-teal-600 text-white",
    name: "text-cyan-800 dark:text-cyan-300",
    chip: "border-cyan-200 dark:border-cyan-800 bg-cyan-50/70 dark:bg-cyan-950/40 text-cyan-800 dark:text-cyan-300",
  },
];

// Matches: "Pembicara 1: ...", "[00:12] Budi: ...", "Rina (01:20): ...", "**Andi:** ..."
const SPEAKER_LINE_RE =
  /^(?:\[(\d{1,2}:\d{2}(?::\d{2})?)\]\s*)?(?:\*\*)?([A-Za-zÀ-ÖØ-öø-ÿ][A-Za-zÀ-ÖØ-öø-ÿ0-9 ._-]{0,28})(?:\s*\((\d{1,2}:\d{2}(?::\d{2})?)\))?(?:\*\*)?\s*:\s*(.+)$/;

function getInitials(name: string): string {
  const numMatch = name.match(/\d+$/);
  if (/^pembicara\s*\d+$/i.test(name.trim()) && numMatch) {
    return `P${numMatch[0]}`;
  }
  if (/^speaker\s*\d+$/i.test(name.trim()) && numMatch) {
    return `S${numMatch[0]}`;
  }
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return name.trim().slice(0, 2).toUpperCase();
}

export function parseSpeakerTurns(transcript: string): {
  turns: SpeakerTurn[];
  hasDetectedSpeakers: boolean;
} {
  const lines = transcript
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const turns: SpeakerTurn[] = [];
  let matchedCount = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const m = line.match(SPEAKER_LINE_RE);
    if (m) {
      const timestamp = m[1] || m[3] || undefined;
      const speaker = m[2].trim();
      const text = m[4].trim();
      // Skip common non-speaker headers like "Catatan:", "Ringkasan:", "Tanggal:"
      if (
        speaker.length >= 2 &&
        !/^(https?|catatan|judul|tanggal|lokasi|ringkasan|topik|catatan tambahan)$/i.test(speaker)
      ) {
        matchedCount += 1;
        turns.push({
          id: `turn-${i}`,
          speaker,
          timestamp,
          text,
        });
        continue;
      }
    }

    if (turns.length > 0 && matchedCount > 0) {
      turns[turns.length - 1].text = `${turns[turns.length - 1].text}\n${line}`;
    } else {
      turns.push({
        id: `turn-${i}`,
        speaker: "Catatan",
        text: line,
      });
    }
  }

  return {
    turns,
    hasDetectedSpeakers: matchedCount > 0,
  };
}

export function escapeSpeakerRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function serializeSpeakerTurns(
  turns: SpeakerTurn[],
  hasDetectedSpeakers: boolean
): string {
  return turns
    .map((t) => {
      const cleanedText = t.text.trim();
      if (!cleanedText) return "";
      if (!hasDetectedSpeakers || t.speaker === "Catatan") {
        return cleanedText;
      }
      const tsPrefix = t.timestamp ? `[${t.timestamp}] ` : "";
      return `${tsPrefix}${t.speaker}: ${cleanedText}`;
    })
    .filter(Boolean)
    .join("\n");
}

export function SpeakerDialogView({
  transcript,
  isRefining,
  onRefineSpeakers,
  onRenameSpeaker,
  onChangeTranscript,
  onRequestConfirm,
}: SpeakerDialogViewProps) {
  const [editingSpeaker, setEditingSpeaker] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [editingTurnIdx, setEditingTurnIdx] = useState<number | null>(null);
  const [turnSpeakerDraft, setTurnSpeakerDraft] = useState("");
  const [turnTextDraft, setTurnTextDraft] = useState("");

  const { turns, hasDetectedSpeakers } = useMemo(
    () => parseSpeakerTurns(transcript),
    [transcript]
  );

  const speakers = useMemo(() => {
    const unique: string[] = [];
    for (const t of turns) {
      if (hasDetectedSpeakers && t.speaker !== "Catatan" && !unique.includes(t.speaker)) {
        unique.push(t.speaker);
      }
    }
    return unique;
  }, [turns, hasDetectedSpeakers]);

  const speakerColorMap = useMemo(() => {
    const map = new Map<string, (typeof SPEAKER_PALETTES)[number]>();
    speakers.forEach((sp, idx) => {
      map.set(sp, SPEAKER_PALETTES[idx % SPEAKER_PALETTES.length]);
    });
    return map;
  }, [speakers]);

  const startRename = (speaker: string) => {
    setEditingSpeaker(speaker);
    setRenameDraft(speaker);
  };

  const commitRename = () => {
    if (!editingSpeaker) return;
    const next = renameDraft.trim();
    if (next && next !== editingSpeaker) {
      onRenameSpeaker(editingSpeaker, next);
    }
    setEditingSpeaker(null);
    setRenameDraft("");
  };

  const startEditTurn = (idx: number, turn: SpeakerTurn) => {
    setEditingTurnIdx(idx);
    setTurnSpeakerDraft(turn.speaker);
    setTurnTextDraft(turn.text);
  };

  const cancelEditTurn = () => {
    setEditingTurnIdx(null);
    setTurnSpeakerDraft("");
    setTurnTextDraft("");
  };

  const commitEditTurn = () => {
    if (editingTurnIdx === null || !onChangeTranscript) return;
    const nextText = turnTextDraft.trim();
    if (!nextText) return;
    const nextTurns = turns.map((t, idx) => {
      if (idx !== editingTurnIdx) return t;
      return {
        ...t,
        speaker: hasDetectedSpeakers ? turnSpeakerDraft.trim() || t.speaker : t.speaker,
        text: nextText,
      };
    });
    onChangeTranscript(serializeSpeakerTurns(nextTurns, hasDetectedSpeakers));
    cancelEditTurn();
  };

  const deleteTurn = (idx: number, turn: SpeakerTurn) => {
    if (!onChangeTranscript) return;
    const executeDelete = () => {
      const nextTurns = turns.filter((_, i) => i !== idx);
      onChangeTranscript(serializeSpeakerTurns(nextTurns, hasDetectedSpeakers));
      if (editingTurnIdx === idx) cancelEditTurn();
    };
    if (onRequestConfirm) {
      onRequestConfirm({
        title: "Hapus Baris Percakapan?",
        description: hasDetectedSpeakers
          ? `Giliran bicara dari "${turn.speaker}" akan dihapus dari transkrip.`
          : "Bagian teks transkrip ini akan dihapus.",
        confirmLabel: "Hapus",
        variant: "danger",
        onConfirm: executeDelete,
      });
    } else {
      executeDelete();
    }
  };

  if (!transcript.trim()) {
    return (
      <div className="p-6 rounded-xl border border-dashed border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 text-center space-y-2">
        <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
          Belum ada percakapan yang terekam.
        </p>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Tekan <strong>Rekam Suara Real-Time</strong> (atau pilih mode{" "}
          <strong>Percakapan 2 Arah</strong>) agar setiap giliran bicara otomatis muncul di sini.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {/* Speakers quick-rename bar */}
      {hasDetectedSpeakers ? (
        <div className="flex flex-wrap items-center gap-2 p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/70">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-600 dark:text-slate-300 mr-1">
            <Users className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
            Pembicara ({speakers.length}):
          </span>

          {speakers.map((sp) => {
            const palette = speakerColorMap.get(sp) ?? SPEAKER_PALETTES[0];
            if (editingSpeaker === sp) {
              return (
                <form
                  key={sp}
                  onSubmit={(e) => {
                    e.preventDefault();
                    commitRename();
                  }}
                  className="inline-flex items-center gap-1"
                >
                  <input
                    type="text"
                    value={renameDraft}
                    onChange={(e) => setRenameDraft(e.target.value)}
                    autoFocus
                    className="w-32 px-2 py-0.5 text-xs rounded-md border border-sky-400 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500/40"
                    placeholder="Nama asli..."
                  />
                  <button
                    type="submit"
                    aria-label="Simpan nama pembicara"
                    className="p-1 rounded bg-emerald-600 text-white hover:bg-emerald-700 cursor-pointer"
                  >
                    <Check className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingSpeaker(null)}
                    aria-label="Batal ubah nama"
                    className="p-1 rounded bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </form>
              );
            }

            return (
              <button
                key={sp}
                type="button"
                onClick={() => startRename(sp)}
                title={`Klik untuk mengganti nama "${sp}"`}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-medium hover:brightness-95 transition-all cursor-pointer ${palette.chip}`}
              >
                <span>{sp}</span>
                <Pencil className="w-3 h-3 opacity-70" />
              </button>
            );
          })}
          <span className="text-[10px] text-slate-400 ml-auto">
            Klik nama untuk mengganti dengan nama asli
          </span>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-indigo-50/60 dark:bg-indigo-950/30 border border-indigo-200/70 dark:border-indigo-800/60">
          <p className="text-xs text-indigo-800 dark:text-indigo-200">
            Transkrip belum dipisah per pembicara. Rapikan otomatis agar muncul sebagai gelembung dialog berwarna.
          </p>
          <button
            type="button"
            onClick={() => void onRefineSpeakers()}
            disabled={isRefining || transcript.trim().length < 15}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-indigo-600 text-white hover:bg-indigo-700 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <Wand2 className="w-3.5 h-3.5" />
            {isRefining ? "Memisahkan..." : "Pisahkan Pembicara AI"}
          </button>
        </div>
      )}

      {/* Dialog Bubbles */}
      <div className="max-h-[420px] overflow-y-auto space-y-2.5 pr-1">
        {turns.map((turn, idx) => {
          const palette = speakerColorMap.get(turn.speaker) ?? SPEAKER_PALETTES[0];
          const isAlt =
            hasDetectedSpeakers && speakers.indexOf(turn.speaker) % 2 === 1;
          const isEditingThis = editingTurnIdx === idx;

          return (
            <div
              key={turn.id}
              className={`group flex items-start gap-2.5 ${isAlt ? "flex-row-reverse" : ""}`}
            >
              <div
                className={`w-8 h-8 rounded-full flex items-center justify-center text-[11px] font-bold shrink-0 ${palette.avatar}`}
                aria-hidden="true"
              >
                {hasDetectedSpeakers ? getInitials(turn.speaker) : "NT"}
              </div>
              <div
                className={`flex-1 max-w-[88%] p-3 rounded-2xl border space-y-1.5 ${palette.bubble}`}
              >
                <div
                  className={`flex flex-wrap items-center gap-2 text-[11px] ${
                    isAlt ? "justify-between flex-row-reverse" : "justify-between"
                  }`}
                >
                  <div className="flex items-center gap-2">
                    {hasDetectedSpeakers ? (
                      <button
                        type="button"
                        onClick={() => startRename(turn.speaker)}
                        className={`font-semibold hover:underline cursor-pointer ${palette.name}`}
                      >
                        {turn.speaker}
                      </button>
                    ) : (
                      <span className={`font-semibold ${palette.name}`}>Transkrip</span>
                    )}
                    {turn.timestamp && (
                      <span className="text-slate-400 font-mono tabular-nums">
                        {turn.timestamp}
                      </span>
                    )}
                  </div>

                  {onChangeTranscript && !isEditingThis && (
                    <div className="flex items-center gap-1 opacity-75 sm:opacity-0 sm:group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                      <button
                        type="button"
                        onClick={() => startEditTurn(idx, turn)}
                        aria-label="Edit baris percakapan"
                        title="Edit dialog"
                        className="p-1 rounded-md text-slate-500 hover:text-sky-700 dark:hover:text-sky-300 hover:bg-white/70 dark:hover:bg-slate-800/70 transition-colors cursor-pointer"
                      >
                        <Pencil className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteTurn(idx, turn)}
                        aria-label="Hapus baris percakapan"
                        title="Hapus dialog"
                        className="p-1 rounded-md text-slate-500 hover:text-red-600 dark:hover:text-red-400 hover:bg-white/70 dark:hover:bg-slate-800/70 transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  )}
                </div>

                {isEditingThis ? (
                  <div className="space-y-2 pt-0.5">
                    {hasDetectedSpeakers && (
                      <input
                        type="text"
                        value={turnSpeakerDraft}
                        onChange={(e) => setTurnSpeakerDraft(e.target.value)}
                        placeholder="Nama pembicara..."
                        className="w-full sm:w-52 px-2.5 py-1 text-xs rounded-lg border border-sky-300 dark:border-sky-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500/40"
                      />
                    )}
                    <textarea
                      value={turnTextDraft}
                      onChange={(e) => setTurnTextDraft(e.target.value)}
                      rows={3}
                      autoFocus
                      className="w-full p-2.5 text-sm leading-relaxed rounded-lg border border-sky-300 dark:border-sky-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500/40 resize-y"
                    />
                    <div className="flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={cancelEditTurn}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium bg-white/80 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                        Batal
                      </button>
                      <button
                        type="button"
                        onClick={commitEditTurn}
                        disabled={!turnTextDraft.trim()}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                      >
                        <Check className="w-3 h-3" />
                        Simpan
                      </button>
                    </div>
                  </div>
                ) : (
                  <p className="text-sm text-slate-800 dark:text-slate-100 leading-relaxed whitespace-pre-wrap">
                    {turn.text}
                  </p>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
