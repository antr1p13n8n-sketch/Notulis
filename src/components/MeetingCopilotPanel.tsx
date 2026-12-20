import { useState } from "react";
import { Bot, Send, Sparkles, User } from "lucide-react";
import type { MeetingNoteRecord } from "../types/meeting";
import { safeParseJsonResponse } from "../lib/safeFetchJson";

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
}

interface MeetingCopilotPanelProps {
  meeting: MeetingNoteRecord;
}

const QUICK_PROMPTS = [
  "Buat draf email tindak lanjut untuk seluruh peserta rapat",
  "Apa keputusan penting dan risiko utama dari rapat ini?",
  "Rangkum daftar tugas per penanggung jawab secara singkat",
  "Pertanyaan terbuka apa yang belum terjawab di rapat ini?",
];

export function MeetingCopilotPanel({ meeting }: MeetingCopilotPanelProps) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [isAsking, setIsAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const hasContent =
    meeting.content.transcript.trim().length > 10 ||
    meeting.content.summary.trim().length > 10;

  const askQuestion = async (questionText: string) => {
    const q = questionText.trim();
    if (!q || isAsking) return;

    setError(null);
    const userMsg: ChatMessage = {
      id: crypto.randomUUID(),
      role: "user",
      text: q,
    };
    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    setInput("");
    setIsAsking(true);

    try {
      const resp = await fetch("/api/ask-meeting", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question: q,
          title: meeting.content.title,
          summary: meeting.content.summary,
          keyPoints: meeting.content.keyPoints,
          decisions: meeting.content.decisions,
          actionItems: meeting.content.actionItems,
          transcript: meeting.content.transcript,
          history: messages.slice(-6).map((m) => ({ role: m.role, text: m.text })),
        }),
      });

      const data = await safeParseJsonResponse<{ answer?: string; error?: string }>(
        resp,
        "Gagal mendapatkan jawaban dari Notulis AI Copilot."
      );
      if (!resp.ok || !data.answer) {
        throw new Error(data.error || "Gagal mendapatkan jawaban dari Notulis AI Copilot.");
      }

      setMessages((prev) => [
        ...prev,
        {
          id: crypto.randomUUID(),
          role: "assistant",
          text: data.answer as string,
        },
      ]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Terjadi kendala saat menghubungi AI.");
    } finally {
      setIsAsking(false);
    }
  };

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-2xl overflow-hidden">
      <div className="h-1 bg-gradient-to-r from-indigo-500 via-sky-500 to-teal-500" />
      <div className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="p-2.5 rounded-xl bg-gradient-to-br from-indigo-500 to-sky-600 text-white shrink-0">
              <Bot className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Notulis AI Copilot — Tanya-Jawab Kontekstual Rapat
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Tanyakan detail pembahasan, susun email follow-up otomatis, atau gali keputusan &amp; tindak lanjut langsung dari dokumen ini.
              </p>
            </div>
          </div>
        </div>

        {/* Quick smart action buttons */}
        <div className="flex flex-wrap gap-2">
          {QUICK_PROMPTS.map((prompt) => (
            <button
              key={prompt}
              type="button"
              disabled={!hasContent || isAsking}
              onClick={() => void askQuestion(prompt)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-indigo-200/80 dark:border-indigo-800/70 bg-indigo-50/60 dark:bg-indigo-950/30 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100/70 dark:hover:bg-indigo-900/40 transition-colors cursor-pointer disabled:opacity-50"
            >
              <Sparkles className="w-3 h-3 shrink-0" />
              <span>{prompt}</span>
            </button>
          ))}
        </div>

        {/* Conversation Thread */}
        <div className="space-y-3 max-h-[380px] overflow-y-auto pr-1">
          {messages.length === 0 ? (
            <div className="p-5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-dashed border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-400 text-center space-y-1">
              <p className="font-medium text-slate-800 dark:text-slate-200">
                {hasContent
                  ? "Siap membantu menganalisis rapat Anda"
                  : "Mulai rekam suara atau isi transkrip terlebih dahulu"}
              </p>
              <p>
                {hasContent
                  ? "Pilih salah satu tombol cepat di atas atau ketik pertanyaan Anda di bawah."
                  : "Notulis AI Copilot membaca transkrip, ringkasan, dan daftar tugas dari rapat aktif ini."}
              </p>
            </div>
          ) : (
            messages.map((msg) => (
              <div
                key={msg.id}
                className={`flex items-start gap-3 p-3.5 rounded-xl text-sm leading-relaxed ${
                  msg.role === "user"
                    ? "bg-sky-50/80 dark:bg-sky-950/40 border border-sky-200/70 dark:border-sky-800/60 text-slate-900 dark:text-slate-100"
                    : "bg-slate-50 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700 text-slate-800 dark:text-slate-200"
                }`}
              >
                <div
                  className={`p-1.5 rounded-lg shrink-0 mt-0.5 ${
                    msg.role === "user"
                      ? "bg-sky-600 text-white"
                      : "bg-indigo-600 text-white"
                  }`}
                >
                  {msg.role === "user" ? (
                    <User className="w-3.5 h-3.5" />
                  ) : (
                    <Bot className="w-3.5 h-3.5" />
                  )}
                </div>
                <div className="min-w-0 flex-1 whitespace-pre-wrap">{msg.text}</div>
              </div>
            ))
          )}

          {isAsking && (
            <div className="flex items-center gap-2 text-xs text-indigo-600 dark:text-indigo-400 px-2 py-1">
              <Sparkles className="w-3.5 h-3.5 animate-spin" />
              <span>Notulis AI sedang memikirkan jawaban terbaik berdasarkan rapat ini...</span>
            </div>
          )}
        </div>

        {error && (
          <p className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 rounded-lg px-3 py-2">
            {error}
          </p>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void askQuestion(input);
          }}
          className="flex items-center gap-2 pt-1"
        >
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            disabled={!hasContent || isAsking}
            placeholder={
              hasContent
                ? "Tanyakan apa saja tentang rapat ini..."
                : "Tambahkan transkrip atau ringkasan untuk bertanya..."
            }
            className="flex-1 px-3.5 py-2 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:opacity-60"
          />
          <button
            type="submit"
            disabled={!hasContent || isAsking || !input.trim()}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-xl bg-gradient-to-r from-indigo-600 to-sky-600 text-white hover:brightness-110 transition-all whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
          >
            <Send className="w-3.5 h-3.5" />
            Tanya AI
          </button>
        </form>
      </div>
    </div>
  );
}
