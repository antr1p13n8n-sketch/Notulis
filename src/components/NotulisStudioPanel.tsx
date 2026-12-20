import { useEffect, useState } from "react";
import {
  CalendarPlus,
  Check,
  Copy,
  FileSignature,
  Globe,
  Languages,
  Mail,
  MessageSquareText,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import type {
  ConfirmDialogRequest,
  MeetingDecryptedContent,
  MeetingNoteRecord,
  NotulisKitData,
} from "../types/meeting";
import { SUPPORTED_LANGUAGES } from "../types/meeting";
import { safeParseJsonResponse } from "../lib/safeFetchJson";

interface TranslatedMinutesResult {
  targetLanguage: string;
  targetLanguageName: string;
  title: string;
  summary: string;
  keyPoints: string[];
  decisions: string[];
  actionItems: Array<{ task: string; assignee: string; dueDate: string }>;
}

interface NotulisStudioPanelProps {
  meeting: MeetingNoteRecord;
  onUpdateMeeting: (updated: MeetingNoteRecord) => void;
  onCreateFollowUpMeeting: (
    overrides: Partial<MeetingDecryptedContent> & { meetingDate?: string },
    language?: string
  ) => Promise<void>;
  onRequestConfirm?: (req: ConfirmDialogRequest) => void;
}

type KitFormatTab = "email" | "whatsapp" | "memo" | "followup";

export function NotulisStudioPanel({
  meeting,
  onUpdateMeeting,
  onCreateFollowUpMeeting,
  onRequestConfirm,
}: NotulisStudioPanelProps) {
  const c = meeting.content;
  const kit = c.notulisKit;

  const [participantInput, setParticipantInput] = useState("");
  const [editingParticipantIdx, setEditingParticipantIdx] = useState<number | null>(null);
  const [participantDraft, setParticipantDraft] = useState("");
  const [editingAgendaIdx, setEditingAgendaIdx] = useState<number | null>(null);
  const [agendaDraft, setAgendaDraft] = useState("");
  const [newAgendaInput, setNewAgendaInput] = useState("");
  const [formatTab, setFormatTab] = useState<KitFormatTab>("email");
  const [isGeneratingKit, setIsGeneratingKit] = useState(false);
  const [kitError, setKitError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const [targetLang, setTargetLang] = useState<string>(
    meeting.language === "en" ? "id" : "en"
  );
  const [isTranslating, setIsTranslating] = useState(false);
  const [translateError, setTranslateError] = useState<string | null>(null);
  const [translated, setTranslated] = useState<TranslatedMinutesResult | null>(null);

  useEffect(() => {
    setParticipantInput("");
    setEditingParticipantIdx(null);
    setParticipantDraft("");
    setEditingAgendaIdx(null);
    setAgendaDraft("");
    setNewAgendaInput("");
    setKitError(null);
    setTranslateError(null);
    setTranslated(null);
    setTargetLang(meeting.language === "en" ? "id" : "en");
  }, [meeting.id]);

  const updateContent = (patch: Partial<MeetingDecryptedContent>) => {
    onUpdateMeeting({
      ...meeting,
      updatedAtIso: new Date().toISOString(),
      content: {
        ...meeting.content,
        ...patch,
      },
    });
  };

  const handleCopy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 2000);
    } catch {
      // clipboard blocked
    }
  };

  const handleAddParticipant = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = participantInput.trim();
    if (!cleaned) return;
    if (c.participants.some((p) => p.toLowerCase() === cleaned.toLowerCase())) {
      setParticipantInput("");
      return;
    }
    updateContent({ participants: [...c.participants, cleaned] });
    setParticipantInput("");
  };

  const handleRemoveParticipant = (idx: number) => {
    updateContent({
      participants: c.participants.filter((_, i) => i !== idx),
    });
    if (editingParticipantIdx === idx) {
      setEditingParticipantIdx(null);
      setParticipantDraft("");
    }
  };

  const handleCommitParticipantEdit = () => {
    if (editingParticipantIdx === null) return;
    const cleaned = participantDraft.trim();
    if (cleaned) {
      updateContent({
        participants: c.participants.map((p, i) =>
          i === editingParticipantIdx ? cleaned : p
        ),
      });
    }
    setEditingParticipantIdx(null);
    setParticipantDraft("");
  };

  const handleDeleteKit = () => {
    const execute = () => {
      updateContent({ notulisKit: undefined });
      setEditingAgendaIdx(null);
      setAgendaDraft("");
    };
    if (onRequestConfirm) {
      onRequestConfirm({
        title: "Hapus Paket Notula Resmi?",
        description:
          "Draf Email, ringkasan WhatsApp, Berita Acara, dan Agenda Rapat Lanjutan yang sudah dibuat akan dihapus.",
        confirmLabel: "Hapus Paket",
        variant: "danger",
        onConfirm: execute,
      });
    } else {
      execute();
    }
  };

  const handleAddAgendaItem = (e: React.FormEvent) => {
    e.preventDefault();
    if (!kit || !newAgendaInput.trim()) return;
    updateContent({
      notulisKit: {
        ...kit,
        followUpAgenda: [...kit.followUpAgenda, newAgendaInput.trim()],
      },
    });
    setNewAgendaInput("");
  };

  const handleCommitAgendaEdit = () => {
    if (!kit || editingAgendaIdx === null) return;
    const cleaned = agendaDraft.trim();
    if (cleaned) {
      updateContent({
        notulisKit: {
          ...kit,
          followUpAgenda: kit.followUpAgenda.map((ag, i) =>
            i === editingAgendaIdx ? cleaned : ag
          ),
        },
      });
    }
    setEditingAgendaIdx(null);
    setAgendaDraft("");
  };

  const handleDeleteAgendaItem = (idx: number) => {
    if (!kit) return;
    updateContent({
      notulisKit: {
        ...kit,
        followUpAgenda: kit.followUpAgenda.filter((_, i) => i !== idx),
      },
    });
    if (editingAgendaIdx === idx) {
      setEditingAgendaIdx(null);
      setAgendaDraft("");
    }
  };

  const hasEnoughContent =
    `${c.summary}${c.transcript}${c.keyPoints.join("")}${c.decisions.join("")}`.trim()
      .length >= 15;

  const handleGenerateKit = async () => {
    if (isGeneratingKit) return;
    setIsGeneratingKit(true);
    setKitError(null);
    try {
      const resp = await fetch("/api/notulis-kit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: c.title,
          meetingDate: meeting.meetingDate,
          locationLabel: c.locationLabel,
          documentNumber: c.documentNumber,
          chairperson: c.chairperson,
          notulisName: c.notulisName,
          participants: c.participants,
          summary: c.summary,
          keyPoints: c.keyPoints,
          decisions: c.decisions,
          actionItems: c.actionItems,
          transcript: c.transcript,
          language: meeting.language === "en" ? "en" : "id",
        }),
      });
      const data = await safeParseJsonResponse<NotulisKitData & { error?: string }>(
        resp,
        "Gagal membuat paket notula resmi AI."
      );
      if (!resp.ok) {
        throw new Error(data.error || "Gagal membuat paket notula resmi AI.");
      }
      updateContent({ notulisKit: data });
    } catch (err) {
      setKitError(
        err instanceof Error ? err.message : "Gagal membuat paket notula resmi AI."
      );
    } finally {
      setIsGeneratingKit(false);
    }
  };

  const handleTranslateMinutes = async () => {
    if (isTranslating) return;
    setIsTranslating(true);
    setTranslateError(null);
    try {
      const resp = await fetch("/api/translate-minutes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: c.title,
          summary: c.summary,
          keyPoints: c.keyPoints,
          decisions: c.decisions,
          actionItems: c.actionItems,
          targetLanguage: targetLang,
        }),
      });
      const data = await safeParseJsonResponse<
        TranslatedMinutesResult & { error?: string }
      >(resp, "Gagal menerjemahkan notulensi.");
      if (!resp.ok) {
        throw new Error(data.error || "Gagal menerjemahkan notulensi.");
      }
      setTranslated(data);
    } catch (err) {
      setTranslateError(
        err instanceof Error ? err.message : "Gagal menerjemahkan notulensi."
      );
    } finally {
      setIsTranslating(false);
    }
  };

  const handleCreateFollowUp = async () => {
    if (!kit) return;
    const agendaText = kit.followUpAgenda
      .map((item, i) => `${i + 1}. ${item}`)
      .join("\n");
    const openTasks = c.actionItems.filter((a) => !a.completed);
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 7);
    await onCreateFollowUpMeeting({
      title: kit.followUpTitle || `Tindak Lanjut: ${c.title || "Rapat"}`,
      meetingDate: tomorrow.toISOString(),
      locationLabel: c.locationLabel,
      chairperson: c.chairperson,
      notulisName: c.notulisName,
      participants: c.participants,
      personalNotes: `Agenda Rapat Lanjutan:\n${agendaText}\n\n(Dibuat otomatis dari rapat "${c.title || "Rapat Sebelumnya"}")`,
      actionItems: openTasks.map((t) => ({
        ...t,
        id: crypto.randomUUID(),
      })),
    });
  };

  const handleSaveTranslatedCopy = async () => {
    if (!translated) return;
    await onCreateFollowUpMeeting(
      {
        title: translated.title,
        summary: translated.summary,
        keyPoints: translated.keyPoints,
        decisions: translated.decisions,
        actionItems: translated.actionItems.map((a) => ({
          id: crypto.randomUUID(),
          task: a.task,
          assignee: a.assignee,
          dueDate: a.dueDate,
          completed: false,
        })),
        locationLabel: c.locationLabel,
        chairperson: c.chairperson,
        notulisName: c.notulisName,
        participants: c.participants,
        personalNotes: `Terjemahan resmi (${translated.targetLanguageName}) dari "${c.title || "Rapat Tanpa Judul"}".`,
      },
      translated.targetLanguage
    );
  };

  const formatTranslatedText = (tr: TranslatedMinutesResult) => {
    return [
      tr.title,
      "",
      tr.summary,
      tr.keyPoints.length ? `\n• ${tr.keyPoints.join("\n• ")}` : "",
      tr.decisions.length ? `\nDecisions / Keputusan:\n- ${tr.decisions.join("\n- ")}` : "",
      tr.actionItems.length
        ? `\nAction Items:\n${tr.actionItems
            .map((a) => `[ ] ${a.task} (${a.assignee} — ${a.dueDate})`)
            .join("\n")}`
        : "",
    ]
      .filter((s) => s !== "")
      .join("\n");
  };

  const translationLanguages = SUPPORTED_LANGUAGES.filter((l) => l.code !== "auto");

  const mailtoHref = kit
    ? `mailto:?subject=${encodeURIComponent(kit.emailSubject)}&body=${encodeURIComponent(
        kit.emailBody
      )}`
    : "#";

  return (
    <div className="space-y-5">
      {/* Section A: Official Metadata & Attendance */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-2xl overflow-hidden">
        <div className="h-1 bg-gradient-to-r from-emerald-500 via-teal-500 to-sky-500" />
        <div className="p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                <Users className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                Identitas Notula &amp; Daftar Hadir Peserta
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Otomatis terintegrasi ke kop &amp; blok pengesahan PDF Formal, Email Tindak Lanjut, dan Berita Acara Resmi.
              </p>
            </div>
            <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400 tabular-nums">
              {c.participants.length} peserta tercatat
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <label className="space-y-1 text-xs">
              <span className="font-medium text-slate-600 dark:text-slate-300">
                Nomor Dokumen
              </span>
              <input
                type="text"
                value={c.documentNumber ?? ""}
                onChange={(e) => updateContent({ documentNumber: e.target.value })}
                placeholder="Contoh: NTL/2026/12/DIR-01"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </label>

            <label className="space-y-1 text-xs">
              <span className="font-medium text-slate-600 dark:text-slate-300">
                Lokasi / Tautan Rapat
              </span>
              <input
                type="text"
                value={c.locationLabel ?? ""}
                onChange={(e) => updateContent({ locationLabel: e.target.value })}
                placeholder="Ruang A / Zoom / Meet"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </label>

            <label className="space-y-1 text-xs">
              <span className="font-medium text-slate-600 dark:text-slate-300">
                Pimpinan Rapat
              </span>
              <input
                type="text"
                value={c.chairperson ?? ""}
                onChange={(e) => updateContent({ chairperson: e.target.value })}
                placeholder="Nama pimpinan rapat"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </label>

            <label className="space-y-1 text-xs">
              <span className="font-medium text-slate-600 dark:text-slate-300">
                Nama Notulis
              </span>
              <input
                type="text"
                value={c.notulisName ?? ""}
                onChange={(e) => updateContent({ notulisName: e.target.value })}
                placeholder="Nama penyusun notula"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </label>
          </div>

          <div className="space-y-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
            <form onSubmit={handleAddParticipant} className="flex flex-wrap gap-2">
              <input
                type="text"
                value={participantInput}
                onChange={(e) => setParticipantInput(e.target.value)}
                placeholder="Tambah nama peserta rapat (tekan Enter)..."
                className="flex-1 min-w-[220px] px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 transition-colors cursor-pointer"
              >
                <UserPlus className="w-3.5 h-3.5" />
                Tambah Peserta
              </button>
            </form>

            {c.participants.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                {c.participants.map((name, idx) =>
                  editingParticipantIdx === idx ? (
                    <form
                      key={`edit-${idx}`}
                      onSubmit={(e) => {
                        e.preventDefault();
                        handleCommitParticipantEdit();
                      }}
                      className="inline-flex items-center gap-1"
                    >
                      <input
                        type="text"
                        value={participantDraft}
                        onChange={(e) => setParticipantDraft(e.target.value)}
                        autoFocus
                        className="w-36 px-2 py-0.5 text-xs rounded-md border border-emerald-400 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                      />
                      <button
                        type="submit"
                        aria-label="Simpan nama peserta"
                        className="p-1 rounded bg-emerald-600 text-white hover:bg-emerald-700 cursor-pointer"
                      >
                        <Check className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingParticipantIdx(null);
                          setParticipantDraft("");
                        }}
                        aria-label="Batal ubah peserta"
                        className="p-1 rounded bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </form>
                  ) : (
                    <span
                      key={`${name}-${idx}`}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-100 dark:bg-slate-800 text-xs text-slate-800 dark:text-slate-200"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setEditingParticipantIdx(idx);
                          setParticipantDraft(name);
                        }}
                        title={`Edit nama ${name}`}
                        className="hover:underline cursor-pointer"
                      >
                        {name}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingParticipantIdx(idx);
                          setParticipantDraft(name);
                        }}
                        aria-label={`Edit ${name}`}
                        className="text-slate-400 hover:text-sky-600 dark:hover:text-sky-400 cursor-pointer"
                      >
                        <Pencil className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRemoveParticipant(idx)}
                        aria-label={`Hapus ${name}`}
                        className="text-slate-400 hover:text-red-500 cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  )
                )}
              </div>
            ) : (
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Belum ada peserta ditambahkan. Tambahkan nama peserta agar otomatis tercantum di PDF Formal &amp; Email Tindak Lanjut.
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Section B: Multi-Format Official Minutes Kit AI */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-2xl overflow-hidden">
        <div className="h-1 bg-gradient-to-r from-sky-500 via-indigo-500 to-rose-500" />
        <div className="p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                <FileSignature className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                Paket Notula Resmi Multi-Format AI
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Buat Email Tindak Lanjut, Ringkasan WhatsApp Tim, Berita Acara Resmi, dan Agenda Rapat Lanjutan dalam satu klik.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => void handleGenerateKit()}
                disabled={isGeneratingKit || !hasEnoughContent}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-xl bg-gradient-to-r from-sky-600 via-indigo-600 to-violet-600 text-white hover:brightness-110 transition-all cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Sparkles className="w-3.5 h-3.5" />
                {isGeneratingKit
                  ? "Menyusun Paket..."
                  : kit
                    ? "Perbarui Paket Notula"
                    : "Buat Paket Notula AI"}
              </button>
              {kit && (
                <button
                  type="button"
                  onClick={handleDeleteKit}
                  aria-label="Hapus paket notula resmi"
                  title="Hapus paket notula resmi"
                  className="p-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>

          {kitError && (
            <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-xs text-red-700 dark:text-red-300">
              {kitError}
            </div>
          )}

          {!kit ? (
            <div className="p-6 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-dashed border-slate-200 dark:border-slate-700 text-center space-y-1.5">
              <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Belum ada draf distribusi untuk rapat ini.
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {hasEnoughContent
                  ? "Klik tombol \"Buat Paket Notula AI\" di kanan atas untuk menghasilkan 4 format siap kirim."
                  : "Rekam suara atau tempel catatan rapat (minimal 15 karakter) terlebih dahulu."}
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800/80">
                  {(
                    [
                      { id: "email", label: "Email Tindak Lanjut", Icon: Mail },
                      { id: "whatsapp", label: "WhatsApp / Chat", Icon: MessageSquareText },
                      { id: "memo", label: "Berita Acara Resmi", Icon: FileSignature },
                      { id: "followup", label: "Rapat Lanjutan", Icon: CalendarPlus },
                    ] as const
                  ).map(({ id, label, Icon }) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setFormatTab(id)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                        formatTab === id
                          ? "bg-white dark:bg-slate-900 text-indigo-700 dark:text-indigo-300 shadow-xs"
                          : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200"
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      {label}
                    </button>
                  ))}
                </div>

                <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                  Disusun{" "}
                  {new Date(kit.generatedAtIso).toLocaleTimeString("id-ID", {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </span>
              </div>

              {formatTab === "email" && (
                <div className="space-y-3">
                  <div className="space-y-1">
                    <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                      Subjek Email
                    </span>
                    <input
                      type="text"
                      value={kit.emailSubject}
                      onChange={(e) =>
                        updateContent({
                          notulisKit: { ...kit, emailSubject: e.target.value },
                        })
                      }
                      className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                  <textarea
                    value={kit.emailBody}
                    onChange={(e) =>
                      updateContent({
                        notulisKit: { ...kit, emailBody: e.target.value },
                      })
                    }
                    rows={10}
                    className="w-full p-3.5 text-xs leading-relaxed rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500 resize-y"
                  />
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        void handleCopy(
                          "email",
                          `Subjek: ${kit.emailSubject}\n\n${kit.emailBody}`
                        )
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-slate-900 dark:bg-slate-700 text-white hover:bg-slate-800 dark:hover:bg-slate-600 cursor-pointer"
                    >
                      {copiedKey === "email" ? (
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      {copiedKey === "email" ? "Disalin!" : "Salin Email"}
                    </button>
                    <a
                      href={mailtoHref}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-sky-200 dark:border-sky-800 text-sky-700 dark:text-sky-300 hover:bg-sky-50 dark:hover:bg-sky-950/40"
                    >
                      <Mail className="w-3.5 h-3.5" />
                      Buka di Aplikasi Email
                    </a>
                  </div>
                </div>
              )}

              {formatTab === "whatsapp" && (
                <div className="space-y-3">
                  <textarea
                    value={kit.whatsappSummary}
                    onChange={(e) =>
                      updateContent({
                        notulisKit: { ...kit, whatsappSummary: e.target.value },
                      })
                    }
                    rows={10}
                    className="w-full p-3.5 text-xs font-mono leading-relaxed rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500 resize-y"
                  />
                  <button
                    type="button"
                    onClick={() => void handleCopy("whatsapp", kit.whatsappSummary)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 cursor-pointer"
                  >
                    {copiedKey === "whatsapp" ? (
                      <Check className="w-3.5 h-3.5" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    {copiedKey === "whatsapp"
                      ? "Tersalin untuk WhatsApp!"
                      : "Salin untuk WhatsApp / Chat"}
                  </button>
                </div>
              )}

              {formatTab === "memo" && (
                <div className="space-y-3">
                  <textarea
                    value={kit.formalMemo}
                    onChange={(e) =>
                      updateContent({
                        notulisKit: { ...kit, formalMemo: e.target.value },
                      })
                    }
                    rows={12}
                    className="w-full p-3.5 text-xs leading-relaxed rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500 resize-y"
                  />
                  <button
                    type="button"
                    onClick={() => void handleCopy("memo", kit.formalMemo)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-slate-900 dark:bg-slate-700 text-white hover:bg-slate-800 dark:hover:bg-slate-600 cursor-pointer"
                  >
                    {copiedKey === "memo" ? (
                      <Check className="w-3.5 h-3.5 text-emerald-400" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    {copiedKey === "memo" ? "Berita Acara Disalin!" : "Salin Berita Acara"}
                  </button>
                </div>
              )}

              {formatTab === "followup" && (
                <div className="space-y-4">
                  <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-700/80 space-y-3">
                    <label className="block space-y-1 text-xs">
                      <span className="font-semibold text-slate-700 dark:text-slate-300">
                        Judul Rapat Lanjutan
                      </span>
                      <input
                        type="text"
                        value={kit.followUpTitle}
                        onChange={(e) =>
                          updateContent({
                            notulisKit: { ...kit, followUpTitle: e.target.value },
                          })
                        }
                        className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                      />
                    </label>
                    <ol className="space-y-1.5 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                      {kit.followUpAgenda.map((ag, i) => (
                        <li
                          key={i}
                          className="flex items-start gap-2 rounded-lg p-1.5 hover:bg-white/70 dark:hover:bg-slate-900/50"
                        >
                          <span className="font-semibold text-slate-500 tabular-nums mt-0.5 shrink-0">
                            {i + 1}.
                          </span>
                          {editingAgendaIdx === i ? (
                            <form
                              onSubmit={(e) => {
                                e.preventDefault();
                                handleCommitAgendaEdit();
                              }}
                              className="flex-1 flex items-center gap-1.5"
                            >
                              <input
                                type="text"
                                value={agendaDraft}
                                onChange={(e) => setAgendaDraft(e.target.value)}
                                autoFocus
                                className="flex-1 px-2.5 py-1 text-xs rounded-md border border-indigo-400 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
                              />
                              <button
                                type="submit"
                                aria-label="Simpan agenda"
                                className="p-1 rounded bg-emerald-600 text-white hover:bg-emerald-700 cursor-pointer"
                              >
                                <Check className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingAgendaIdx(null);
                                  setAgendaDraft("");
                                }}
                                aria-label="Batal edit agenda"
                                className="p-1 rounded bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 cursor-pointer"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            </form>
                          ) : (
                            <>
                              <span className="flex-1 pt-0.5">{ag}</span>
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingAgendaIdx(i);
                                  setAgendaDraft(ag);
                                }}
                                aria-label="Edit agenda"
                                className="p-1 rounded text-slate-400 hover:text-sky-600 dark:hover:text-sky-400 cursor-pointer"
                              >
                                <Pencil className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteAgendaItem(i)}
                                aria-label="Hapus agenda"
                                className="p-1 rounded text-slate-400 hover:text-red-500 cursor-pointer"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </>
                          )}
                        </li>
                      ))}
                    </ol>
                    <form onSubmit={handleAddAgendaItem} className="flex items-center gap-2 pt-1">
                      <input
                        type="text"
                        value={newAgendaInput}
                        onChange={(e) => setNewAgendaInput(e.target.value)}
                        placeholder="Tambah poin agenda lanjutan..."
                        className="flex-1 px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                      />
                      <button
                        type="submit"
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg bg-slate-900 dark:bg-slate-700 text-white hover:bg-slate-800 cursor-pointer"
                      >
                        <Plus className="w-3 h-3" />
                        Tambah
                      </button>
                    </form>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleCreateFollowUp()}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 text-white hover:brightness-110 transition-all cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Buat Catatan Rapat Lanjutan
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void handleCopy(
                          "followup",
                          `${kit.followUpTitle}\n\n${kit.followUpAgenda
                            .map((a, i) => `${i + 1}. ${a}`)
                            .join("\n")}`
                        )
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      {copiedKey === "followup" ? (
                        <Check className="w-3.5 h-3.5 text-emerald-500" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      {copiedKey === "followup" ? "Disalin!" : "Salin Agenda"}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Section C: Multi-Language Minutes Translator */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-2xl overflow-hidden">
        <div className="h-1 bg-gradient-to-r from-amber-500 via-rose-500 to-violet-500" />
        <div className="p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                <Languages className="w-4 h-4 text-rose-600 dark:text-rose-400" />
                Terjemahan Notulensi Multi-Bahasa AI
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Terjemahkan judul, ringkasan, poin pembahasan, keputusan, dan tindak lanjut ke bahasa lain untuk laporan lintas tim.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex items-center">
                <Globe className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 pointer-events-none" />
                <select
                  value={targetLang}
                  onChange={(e) => setTargetLang(e.target.value)}
                  aria-label="Bahasa tujuan terjemahan"
                  className="pl-8 pr-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-rose-500 cursor-pointer"
                >
                  {translationLanguages.map((lang) => (
                    <option key={lang.code} value={lang.code}>
                      {lang.label}
                    </option>
                  ))}
                </select>
              </div>
              <button
                type="button"
                onClick={() => void handleTranslateMinutes()}
                disabled={isTranslating}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-gradient-to-r from-amber-500 via-rose-500 to-violet-600 text-white hover:brightness-110 transition-all cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Languages className="w-3.5 h-3.5" />
                {isTranslating ? "Menerjemahkan..." : "Terjemahkan Notulensi"}
              </button>
            </div>
          </div>

          {translateError && (
            <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-xs text-red-700 dark:text-red-300">
              {translateError}
            </div>
          )}

          {translated && (
            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="text-[11px] font-medium text-rose-600 dark:text-rose-400">
                    Hasil Terjemahan · {translated.targetLanguageName}
                  </span>
                  <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                    {translated.title}
                  </h4>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      void handleCopy("translated", formatTranslatedText(translated))
                    }
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    {copiedKey === "translated" ? (
                      <Check className="w-3.5 h-3.5 text-emerald-500" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    {copiedKey === "translated" ? "Disalin!" : "Salin"}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSaveTranslatedCopy()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-sky-600 text-white hover:bg-sky-700 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Simpan sebagai Catatan Baru
                  </button>
                  <button
                    type="button"
                    onClick={() => setTranslated(null)}
                    aria-label="Hapus hasil terjemahan"
                    title="Tutup & hapus hasil terjemahan"
                    className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-400 hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {translated.summary && (
                <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-wrap">
                  {translated.summary}
                </p>
              )}

              {translated.keyPoints.length > 0 && (
                <ul className="list-disc list-inside text-xs text-slate-700 dark:text-slate-300 space-y-1">
                  {translated.keyPoints.map((pt, i) => (
                    <li key={i}>{pt}</li>
                  ))}
                </ul>
              )}

              {translated.decisions.length > 0 && (
                <div className="pt-2 border-t border-slate-200 dark:border-slate-700 space-y-1">
                  <div className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                    Keputusan / Decisions
                  </div>
                  <ul className="list-disc list-inside text-xs text-slate-700 dark:text-slate-300 space-y-1">
                    {translated.decisions.map((d, i) => (
                      <li key={i}>{d}</li>
                    ))}
                  </ul>
                </div>
              )}

              {translated.actionItems.length > 0 && (
                <div className="pt-2 border-t border-slate-200 dark:border-slate-700 space-y-1">
                  <div className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                    Tindak Lanjut / Action Items
                  </div>
                  <ul className="space-y-1 text-xs text-slate-700 dark:text-slate-300">
                    {translated.actionItems.map((a, i) => (
                      <li key={i}>
                        • {a.task} <span className="text-slate-500">({a.assignee} · {a.dueDate})</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
