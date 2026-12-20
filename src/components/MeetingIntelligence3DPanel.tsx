import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Check,
  HelpCircle,
  Loader2,
  Orbit,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
  UserCheck,
  X,
} from "lucide-react";
import type {
  ConfirmDialogRequest,
  DecisionGraphNode,
  DecisionNodeType,
  MeetingDecisionGraph,
  MeetingNoteRecord,
} from "../types/meeting";
import { Meeting3DGraph } from "./Meeting3DGraph";
import { safeParseJsonResponse } from "../lib/safeFetchJson";

interface MeetingIntelligence3DPanelProps {
  meeting: MeetingNoteRecord;
  onUpdateMeeting: (updated: MeetingNoteRecord) => void;
  onRequestConfirm?: (req: ConfirmDialogRequest) => void;
}

const NODE_TYPE_META: Record<
  DecisionNodeType,
  { label: string; colorClass: string; borderClass: string }
> = {
  topic: {
    label: "Topik Bahasan",
    colorClass: "text-sky-700 dark:text-sky-300",
    borderClass: "border-sky-200 dark:border-sky-800/80 bg-sky-50/70 dark:bg-sky-950/30",
  },
  decision: {
    label: "Keputusan Strategis",
    colorClass: "text-emerald-700 dark:text-emerald-300",
    borderClass: "border-emerald-200 dark:border-emerald-800/80 bg-emerald-50/70 dark:bg-emerald-950/30",
  },
  action: {
    label: "Tindak Lanjut",
    colorClass: "text-indigo-700 dark:text-indigo-300",
    borderClass: "border-indigo-200 dark:border-indigo-800/80 bg-indigo-50/70 dark:bg-indigo-950/30",
  },
  risk: {
    label: "Risiko & Hambatan",
    colorClass: "text-rose-700 dark:text-rose-300",
    borderClass: "border-rose-200 dark:border-rose-800/80 bg-rose-50/70 dark:bg-rose-950/30",
  },
  speaker: {
    label: "Pembicara / PJ",
    colorClass: "text-amber-700 dark:text-amber-300",
    borderClass: "border-amber-200 dark:border-amber-800/80 bg-amber-50/70 dark:bg-amber-950/30",
  },
};

function buildPreviewGraph(meeting: MeetingNoteRecord): MeetingDecisionGraph {
  const nodes: DecisionGraphNode[] = [];
  const links: MeetingDecisionGraph["links"] = [];
  const c = meeting.content;

  c.keyPoints.slice(0, 4).forEach((kp, idx) => {
    nodes.push({
      id: `topic-${idx}`,
      label: kp.length > 34 ? `${kp.slice(0, 33).trimEnd()}…` : kp,
      type: "topic",
      detail: kp,
      priority: idx === 0 ? "Tinggi" : "Sedang",
    });
  });

  c.decisions.slice(0, 4).forEach((dec, idx) => {
    const id = `decision-${idx}`;
    nodes.push({
      id,
      label: dec.length > 34 ? `${dec.slice(0, 33).trimEnd()}…` : dec,
      type: "decision",
      detail: dec,
      priority: "Tinggi",
    });
    if (nodes.some((n) => n.id === `topic-${idx % Math.max(1, c.keyPoints.length)}`)) {
      links.push({
        source: `topic-${idx % Math.max(1, Math.min(4, c.keyPoints.length))}`,
        target: id,
        relation: "menghasilkan",
      });
    }
  });

  c.actionItems.slice(0, 4).forEach((ai, idx) => {
    const id = `action-${idx}`;
    nodes.push({
      id,
      label: ai.task.length > 34 ? `${ai.task.slice(0, 33).trimEnd()}…` : ai.task,
      type: "action",
      detail: ai.task,
      owner: ai.assignee || "Tim",
      priority: ai.completed ? "Rendah" : "Tinggi",
    });
    const decisionTarget = nodes.find((n) => n.type === "decision");
    if (decisionTarget) {
      links.push({ source: decisionTarget.id, target: id, relation: "ditindaklanjuti" });
    }
  });

  c.participants.slice(0, 3).forEach((p, idx) => {
    const id = `speaker-${idx}`;
    nodes.push({
      id,
      label: p,
      type: "speaker",
      detail: `Peserta rapat: ${p}`,
      owner: p,
      priority: "Sedang",
    });
    const actionMatch = nodes.find((n) => n.type === "action");
    if (actionMatch) {
      links.push({ source: id, target: actionMatch.id, relation: "menangani" });
    }
  });

  // Minimal starter constellation when meeting is brand new so 3D scene still shines
  if (nodes.length === 0) {
    nodes.push(
      {
        id: "demo-topic-1",
        label: c.title || "Agenda Utama Rapat",
        type: "topic",
        detail: "Tambahkan transkrip atau ringkasan untuk memetakan argumen dan keputusan secara otomatis.",
        priority: "Tinggi",
      },
      {
        id: "demo-dec-1",
        label: "Keputusan Strategis",
        type: "decision",
        detail: "AI akan mengekstrak setiap kesepakatan resmi rapat dan menghubungkannya dengan tugas.",
        priority: "Tinggi",
      },
      {
        id: "demo-act-1",
        label: "Tindak Lanjut Tim",
        type: "action",
        detail: "Seluruh komitmen kerja dan penanggung jawab divisualisasikan sebagai simpul 3D.",
        owner: "Tim",
        priority: "Sedang",
      },
      {
        id: "demo-risk-1",
        label: "Radar Risiko & Celah",
        type: "risk",
        detail: "Kontradiksi argumen, tenggat yang kabur, serta risiko eksekusi akan terdeteksi otomatis.",
        priority: "Tinggi",
      },
      {
        id: "demo-spk-1",
        label: c.chairperson || "Pimpinan Rapat",
        type: "speaker",
        detail: "Peran pembicara dan distribusi kontribusi terhadap keputusan akhir.",
        owner: c.chairperson || "Pimpinan Rapat",
        priority: "Sedang",
      }
    );
    links.push(
      { source: "demo-topic-1", target: "demo-dec-1", relation: "melahirkan" },
      { source: "demo-dec-1", target: "demo-act-1", relation: "menugaskan" },
      { source: "demo-dec-1", target: "demo-risk-1", relation: "berpotensi" },
      { source: "demo-spk-1", target: "demo-topic-1", relation: "memimpin" }
    );
  }

  return {
    generatedAtIso: new Date().toISOString(),
    alignmentScore: c.analysis?.effectivenessScore ?? 72,
    urgencyLevel: "Sedang",
    executiveInsight:
      "Ini adalah pratinjau cepat dari data rapat Anda. Jalankan Pindai Peta Keputusan 3D AI untuk mengekstrak hubungan kausal, audit kontradiksi, dan pertanyaan strategis.",
    nodes,
    links,
    contradictionsAndGaps: [],
    strategicQuestions: [],
  };
}

export function MeetingIntelligence3DPanel({
  meeting,
  onUpdateMeeting,
  onRequestConfirm,
}: MeetingIntelligence3DPanelProps) {
  const [isScanning, setIsScanning] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [selectedNode, setSelectedNode] = useState<DecisionGraphNode | null>(null);

  const [isEditingNode, setIsEditingNode] = useState(false);
  const [nodeLabelDraft, setNodeLabelDraft] = useState("");
  const [nodeDetailDraft, setNodeDetailDraft] = useState("");
  const [nodeOwnerDraft, setNodeOwnerDraft] = useState("");
  const [nodePriorityDraft, setNodePriorityDraft] =
    useState<DecisionGraphNode["priority"]>("Sedang");

  const [editingGapIdx, setEditingGapIdx] = useState<number | null>(null);
  const [gapTitleDraft, setGapTitleDraft] = useState("");
  const [gapSeverityDraft, setGapSeverityDraft] = useState<"Kritis" | "Sedang" | "Rendah">("Sedang");
  const [gapEvidenceDraft, setGapEvidenceDraft] = useState("");
  const [gapRecDraft, setGapRecDraft] = useState("");

  const [editingQuestionIdx, setEditingQuestionIdx] = useState<number | null>(null);
  const [questionDraft, setQuestionDraft] = useState("");
  const [newQuestionInput, setNewQuestionInput] = useState("");

  useEffect(() => {
    setSelectedNode(null);
    setIsEditingNode(false);
    setEditingGapIdx(null);
    setEditingQuestionIdx(null);
    setNewQuestionInput("");
    setErrorMsg(null);
  }, [meeting.id]);

  const savedGraph = meeting.content.decisionGraph ?? null;
  const activeGraph = useMemo(
    () => savedGraph ?? buildPreviewGraph(meeting),
    [savedGraph, meeting]
  );

  const canScan =
    meeting.content.transcript.trim().length >= 20 ||
    meeting.content.summary.trim().length >= 20 ||
    meeting.content.keyPoints.length > 0;

  const connectedLinks = useMemo(() => {
    if (!selectedNode) return [];
    return activeGraph.links
      .filter((l) => l.source === selectedNode.id || l.target === selectedNode.id)
      .map((l) => {
        const isOutgoing = l.source === selectedNode.id;
        const otherId = isOutgoing ? l.target : l.source;
        const otherNode = activeGraph.nodes.find((n) => n.id === otherId);
        return {
          relation: l.relation,
          isOutgoing,
          otherLabel: otherNode?.label ?? otherId,
          otherNode: otherNode ?? null,
        };
      });
  }, [activeGraph, selectedNode]);

  const handleScanDecisionGraph = async () => {
    if (!canScan || isScanning) return;
    setIsScanning(true);
    setErrorMsg(null);
    try {
      const resp = await fetch("/api/decision-graph", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: meeting.content.title,
          transcript: meeting.content.transcript,
          summary: meeting.content.summary,
          keyPoints: meeting.content.keyPoints,
          decisions: meeting.content.decisions,
          actionItems: meeting.content.actionItems,
          participants: meeting.content.participants,
          language: meeting.language,
        }),
      });
      const data = await safeParseJsonResponse<{
        decisionGraph?: MeetingDecisionGraph;
        error?: string;
      }>(resp, "Gagal memindai peta keputusan 3D.");
      if (!resp.ok || !data.decisionGraph) {
        throw new Error(data.error || "Gagal memindai peta keputusan 3D.");
      }
      setSelectedNode(null);
      onUpdateMeeting({
        ...meeting,
        updatedAtIso: new Date().toISOString(),
        content: {
          ...meeting.content,
          decisionGraph: data.decisionGraph,
        },
      });
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Terjadi kesalahan saat memindai rapat."
      );
    } finally {
      setIsScanning(false);
    }
  };

  const commitGraph = (nextGraph: MeetingDecisionGraph | undefined) => {
    onUpdateMeeting({
      ...meeting,
      updatedAtIso: new Date().toISOString(),
      content: {
        ...meeting.content,
        decisionGraph: nextGraph,
      },
    });
  };

  const handleDeleteSavedGraph = () => {
    const execute = () => {
      setSelectedNode(null);
      setIsEditingNode(false);
      setEditingGapIdx(null);
      setEditingQuestionIdx(null);
      commitGraph(undefined);
    };
    if (onRequestConfirm) {
      onRequestConfirm({
        title: "Hapus Peta Keputusan 3D?",
        description:
          "Hasil pemetaan 3D, temuan kontradiksi, dan pertanyaan strategis AI untuk rapat ini akan dihapus.",
        confirmLabel: "Hapus Peta 3D",
        variant: "danger",
        onConfirm: execute,
      });
    } else {
      execute();
    }
  };

  const handleStartEditNode = (node: DecisionGraphNode) => {
    setNodeLabelDraft(node.label);
    setNodeDetailDraft(node.detail);
    setNodeOwnerDraft(node.owner ?? "");
    setNodePriorityDraft(node.priority);
    setIsEditingNode(true);
  };

  const handleSaveNodeEdit = () => {
    if (!selectedNode || !nodeLabelDraft.trim()) return;
    const updatedNode: DecisionGraphNode = {
      ...selectedNode,
      label: nodeLabelDraft.trim(),
      detail: nodeDetailDraft.trim() || selectedNode.detail,
      owner: nodeOwnerDraft.trim() || undefined,
      priority: nodePriorityDraft,
    };
    const nextGraph: MeetingDecisionGraph = {
      ...activeGraph,
      nodes: activeGraph.nodes.map((n) => (n.id === selectedNode.id ? updatedNode : n)),
    };
    commitGraph(nextGraph);
    setSelectedNode(updatedNode);
    setIsEditingNode(false);
  };

  const handleDeleteNode = (node: DecisionGraphNode) => {
    const execute = () => {
      const nextGraph: MeetingDecisionGraph = {
        ...activeGraph,
        nodes: activeGraph.nodes.filter((n) => n.id !== node.id),
        links: activeGraph.links.filter(
          (l) => l.source !== node.id && l.target !== node.id
        ),
      };
      commitGraph(nextGraph);
      setSelectedNode(null);
      setIsEditingNode(false);
    };
    if (onRequestConfirm) {
      onRequestConfirm({
        title: "Hapus Simpul Peta 3D?",
        description: `Simpul "${node.label}" dan seluruh jalur relasi yang terhubung akan dihapus.`,
        confirmLabel: "Hapus Simpul",
        variant: "danger",
        onConfirm: execute,
      });
    } else {
      execute();
    }
  };

  const handleStartEditGap = (idx: number) => {
    const g = activeGraph.contradictionsAndGaps[idx];
    if (!g) return;
    setEditingGapIdx(idx);
    setGapTitleDraft(g.title);
    setGapSeverityDraft(g.severity);
    setGapEvidenceDraft(g.evidence);
    setGapRecDraft(g.recommendation);
  };

  const handleSaveGapEdit = () => {
    if (editingGapIdx === null || !gapTitleDraft.trim()) return;
    const nextGaps = activeGraph.contradictionsAndGaps.map((g, idx) =>
      idx === editingGapIdx
        ? {
            title: gapTitleDraft.trim(),
            severity: gapSeverityDraft,
            evidence: gapEvidenceDraft.trim(),
            recommendation: gapRecDraft.trim(),
          }
        : g
    );
    commitGraph({ ...activeGraph, contradictionsAndGaps: nextGaps });
    setEditingGapIdx(null);
  };

  const handleDeleteGap = (idx: number) => {
    const target = activeGraph.contradictionsAndGaps[idx];
    const execute = () => {
      commitGraph({
        ...activeGraph,
        contradictionsAndGaps: activeGraph.contradictionsAndGaps.filter((_, i) => i !== idx),
      });
      if (editingGapIdx === idx) setEditingGapIdx(null);
    };
    if (onRequestConfirm && target) {
      onRequestConfirm({
        title: "Hapus Temuan Audit?",
        description: `Temuan "${target.title}" akan dihapus dari audit rapat.`,
        confirmLabel: "Hapus",
        variant: "danger",
        onConfirm: execute,
      });
    } else {
      execute();
    }
  };

  const handleAddQuestion = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newQuestionInput.trim()) return;
    commitGraph({
      ...activeGraph,
      strategicQuestions: [...activeGraph.strategicQuestions, newQuestionInput.trim()],
    });
    setNewQuestionInput("");
  };

  const handleSaveQuestionEdit = () => {
    if (editingQuestionIdx === null || !questionDraft.trim()) return;
    commitGraph({
      ...activeGraph,
      strategicQuestions: activeGraph.strategicQuestions.map((q, idx) =>
        idx === editingQuestionIdx ? questionDraft.trim() : q
      ),
    });
    setEditingQuestionIdx(null);
    setQuestionDraft("");
  };

  const handleDeleteQuestion = (idx: number) => {
    commitGraph({
      ...activeGraph,
      strategicQuestions: activeGraph.strategicQuestions.filter((_, i) => i !== idx),
    });
    if (editingQuestionIdx === idx) {
      setEditingQuestionIdx(null);
      setQuestionDraft("");
    }
  };

  const urgencyColor =
    activeGraph.urgencyLevel === "Kritis"
      ? "text-rose-600 dark:text-rose-400"
      : activeGraph.urgencyLevel === "Tinggi"
        ? "text-amber-600 dark:text-amber-400"
        : activeGraph.urgencyLevel === "Sedang"
          ? "text-sky-600 dark:text-sky-400"
          : "text-emerald-600 dark:text-emerald-400";

  return (
    <div className="space-y-5">
      {/* Header & Action */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1 max-w-2xl">
            <div className="flex items-center gap-2">
              <Orbit className="w-5 h-5 text-sky-600 dark:text-sky-400" />
              <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                Peta Keputusan 3D &amp; Audit Kontradiksi AI
              </h3>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              {activeGraph.executiveInsight}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void handleScanDecisionGraph()}
              disabled={!canScan || isScanning}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold rounded-xl bg-gradient-to-r from-cyan-500 via-blue-600 to-violet-600 text-white hover:brightness-110 transition-all cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {isScanning ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Memindai Peta 3D...
                </>
              ) : (
                <>
                  <Sparkles className="w-4 h-4" />
                  {savedGraph ? "Pindai Ulang Peta 3D AI" : "Pindai Peta Keputusan 3D AI"}
                </>
              )}
            </button>
            {savedGraph && (
              <button
                type="button"
                onClick={handleDeleteSavedGraph}
                disabled={isScanning}
                aria-label="Hapus peta keputusan 3D"
                title="Hapus peta keputusan 3D tersimpan"
                className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors cursor-pointer disabled:opacity-50"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {errorMsg && (
          <div className="px-3.5 py-2.5 rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-700 dark:text-rose-300">
            {errorMsg}
          </div>
        )}

        {/* Crisp Metrics Strip (Zero Pills, Tabular Nums) */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50">
            <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Skor Keselarasan
            </p>
            <p className="text-xl font-bold text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
              {activeGraph.alignmentScore}
              <span className="text-xs font-normal text-slate-400">/100</span>
            </p>
          </div>
          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50">
            <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Tingkat Urgensi
            </p>
            <p className={`text-xl font-bold mt-0.5 ${urgencyColor}`}>
              {activeGraph.urgencyLevel}
            </p>
          </div>
          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50">
            <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Simpul &amp; Relasi
            </p>
            <p className="text-xl font-bold text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
              {activeGraph.nodes.length}
              <span className="text-xs font-normal text-slate-400">
                {" "}
                · {activeGraph.links.length} jalur
              </span>
            </p>
          </div>
          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50">
            <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Temuan Risiko / Celah
            </p>
            <p className="text-xl font-bold text-rose-600 dark:text-rose-400 tabular-nums mt-0.5">
              {activeGraph.contradictionsAndGaps.length}
            </p>
          </div>
        </div>
      </div>

      {/* Main Unobstructed 3D Constellation Viewport */}
      <Meeting3DGraph
        graph={activeGraph}
        isPreviewMode={!savedGraph}
        selectedNodeId={selectedNode?.id ?? null}
        onSelectNode={(node) => {
          setSelectedNode(node);
          setIsEditingNode(false);
        }}
      />

      {/* Below-Viewport Inspector for Selected Node */}
      {selectedNode && (
        <div
          className={`rounded-2xl border p-5 space-y-3 ${NODE_TYPE_META[selectedNode.type].borderClass}`}
        >
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="space-y-0.5 flex-1 min-w-[200px]">
              <p className={`text-xs font-semibold ${NODE_TYPE_META[selectedNode.type].colorClass}`}>
                {NODE_TYPE_META[selectedNode.type].label} · Prioritas {selectedNode.priority}
              </p>
              {!isEditingNode && (
                <h4 className="text-base font-bold text-slate-900 dark:text-slate-100">
                  {selectedNode.label}
                </h4>
              )}
            </div>
            <div className="flex items-center gap-2">
              {!isEditingNode && selectedNode.owner && (
                <div className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300">
                  <UserCheck className="w-3.5 h-3.5" />
                  {selectedNode.owner}
                </div>
              )}
              {!isEditingNode && (
                <>
                  <button
                    type="button"
                    onClick={() => handleStartEditNode(selectedNode)}
                    aria-label="Edit simpul"
                    title="Edit simpul"
                    className="p-1.5 rounded-lg bg-white/70 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-sky-600 dark:hover:text-sky-400 cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteNode(selectedNode)}
                    aria-label="Hapus simpul"
                    title="Hapus simpul"
                    className="p-1.5 rounded-lg bg-white/70 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </>
              )}
            </div>
          </div>

          {isEditingNode ? (
            <div className="space-y-2.5">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <input
                  type="text"
                  value={nodeLabelDraft}
                  onChange={(e) => setNodeLabelDraft(e.target.value)}
                  placeholder="Label simpul..."
                  className="sm:col-span-1 px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500"
                />
                <input
                  type="text"
                  value={nodeOwnerDraft}
                  onChange={(e) => setNodeOwnerDraft(e.target.value)}
                  placeholder="PJ / Pemilik (opsional)"
                  className="px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500"
                />
                <select
                  value={nodePriorityDraft}
                  onChange={(e) =>
                    setNodePriorityDraft(e.target.value as DecisionGraphNode["priority"])
                  }
                  className="px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500"
                >
                  <option value="Tinggi">Prioritas Tinggi</option>
                  <option value="Sedang">Prioritas Sedang</option>
                  <option value="Rendah">Prioritas Rendah</option>
                </select>
              </div>
              <textarea
                value={nodeDetailDraft}
                onChange={(e) => setNodeDetailDraft(e.target.value)}
                rows={3}
                placeholder="Detail simpul..."
                className="w-full p-2.5 text-xs rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500 resize-y"
              />
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsEditingNode(false)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  <X className="w-3 h-3" />
                  Batal
                </button>
                <button
                  type="button"
                  onClick={handleSaveNodeEdit}
                  disabled={!nodeLabelDraft.trim()}
                  className="inline-flex items-center gap-1 px-3 py-1 text-xs font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                >
                  <Check className="w-3 h-3" />
                  Simpan Simpul
                </button>
              </div>
            </div>
          ) : (
            <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
              {selectedNode.detail}
            </p>
          )}
          {connectedLinks.length > 0 && (
            <div className="pt-2 border-t border-slate-200/70 dark:border-slate-700/60 space-y-1.5">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                Relasi Terhubung
              </p>
              <div className="flex flex-wrap gap-2">
                {connectedLinks.map((cl, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => cl.otherNode && setSelectedNode(cl.otherNode)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/80 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-200 hover:border-sky-400 transition-colors cursor-pointer"
                  >
                    {cl.isOutgoing ? (
                      <>
                        <span className="text-slate-500 dark:text-slate-400">{cl.relation}</span>
                        <ArrowRight className="w-3 h-3 text-sky-500" />
                        <span className="font-medium">{cl.otherLabel}</span>
                      </>
                    ) : (
                      <>
                        <span className="font-medium">{cl.otherLabel}</span>
                        <ArrowRight className="w-3 h-3 text-sky-500" />
                        <span className="text-slate-500 dark:text-slate-400">{cl.relation}</span>
                      </>
                    )}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Below-Viewport Deep AI Audit: Contradictions & Strategic Questions */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-2xl p-5 space-y-3">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-500" />
            <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Audit Kontradiksi &amp; Komitmen Tersembunyi
            </h4>
          </div>

          {activeGraph.contradictionsAndGaps.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              {savedGraph
                ? "Tidak ditemukan kontradiksi atau celah komitmen signifikan pada rapat ini."
                : "Klik tombol Pindai Peta Keputusan 3D AI di atas agar AI menelusuri pernyataan yang bertentangan, risiko tersembunyi, dan tugas tanpa pemilik."}
            </p>
          ) : (
            <div className="space-y-3">
              {activeGraph.contradictionsAndGaps.map((item, idx) => (
                <div
                  key={idx}
                  className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-700/70 space-y-1.5"
                >
                  {editingGapIdx === idx ? (
                    <div className="space-y-2">
                      <div className="flex flex-wrap gap-2">
                        <input
                          type="text"
                          value={gapTitleDraft}
                          onChange={(e) => setGapTitleDraft(e.target.value)}
                          placeholder="Judul temuan..."
                          className="flex-1 min-w-[160px] px-2.5 py-1 text-xs rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                        />
                        <select
                          value={gapSeverityDraft}
                          onChange={(e) =>
                            setGapSeverityDraft(
                              e.target.value as "Kritis" | "Sedang" | "Rendah"
                            )
                          }
                          className="px-2.5 py-1 text-xs rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                        >
                          <option value="Kritis">Kritis</option>
                          <option value="Sedang">Sedang</option>
                          <option value="Rendah">Rendah</option>
                        </select>
                      </div>
                      <textarea
                        value={gapEvidenceDraft}
                        onChange={(e) => setGapEvidenceDraft(e.target.value)}
                        rows={2}
                        placeholder="Bukti..."
                        className="w-full p-2 text-xs rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 resize-y"
                      />
                      <textarea
                        value={gapRecDraft}
                        onChange={(e) => setGapRecDraft(e.target.value)}
                        rows={2}
                        placeholder="Saran tindak lanjut..."
                        className="w-full p-2 text-xs rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 resize-y"
                      />
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => setEditingGapIdx(null)}
                          className="px-2.5 py-1 text-xs rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 cursor-pointer"
                        >
                          Batal
                        </button>
                        <button
                          type="button"
                          onClick={handleSaveGapEdit}
                          disabled={!gapTitleDraft.trim()}
                          className="px-2.5 py-1 text-xs font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                        >
                          Simpan
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 flex-1">
                          {item.title}
                        </span>
                        <span
                          className={`text-[11px] font-semibold shrink-0 ${
                            item.severity === "Kritis"
                              ? "text-rose-600 dark:text-rose-400"
                              : item.severity === "Sedang"
                                ? "text-amber-600 dark:text-amber-400"
                                : "text-sky-600 dark:text-sky-400"
                          }`}
                        >
                          {item.severity}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleStartEditGap(idx)}
                          aria-label="Edit temuan audit"
                          className="p-1 rounded text-slate-400 hover:text-sky-600 dark:hover:text-sky-400 cursor-pointer"
                        >
                          <Pencil className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteGap(idx)}
                          aria-label="Hapus temuan audit"
                          className="p-1 rounded text-slate-400 hover:text-red-500 cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                        <span className="font-medium text-slate-700 dark:text-slate-300">
                          Bukti:
                        </span>{" "}
                        {item.evidence}
                      </p>
                      <p className="text-xs text-emerald-700 dark:text-emerald-300 leading-relaxed">
                        <span className="font-medium">Saran:</span> {item.recommendation}
                      </p>
                    </>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-2xl p-5 space-y-3">
          <div className="flex items-center gap-2">
            <HelpCircle className="w-4 h-4 text-indigo-500" />
            <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Pertanyaan Strategis Lanjutan
            </h4>
          </div>

          {activeGraph.strategicQuestions.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              {savedGraph
                ? "Belum ada pertanyaan strategis lanjutan untuk rapat ini."
                : "Setelah pemindaian AI selesai, daftar pertanyaan tajam untuk rapat berikutnya akan ditampilkan di sini."}
            </p>
          ) : (
            <ol className="space-y-2.5 text-xs text-slate-700 dark:text-slate-300">
              {activeGraph.strategicQuestions.map((q, idx) => (
                <li
                  key={idx}
                  className="flex items-start gap-2.5 p-3 rounded-xl bg-indigo-50/50 dark:bg-indigo-950/30 border border-indigo-100 dark:border-indigo-900/50"
                >
                  <span className="font-bold text-indigo-600 dark:text-indigo-400 tabular-nums shrink-0 mt-0.5">
                    {idx + 1}.
                  </span>
                  {editingQuestionIdx === idx ? (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        handleSaveQuestionEdit();
                      }}
                      className="flex-1 flex items-center gap-1.5"
                    >
                      <input
                        type="text"
                        value={questionDraft}
                        onChange={(e) => setQuestionDraft(e.target.value)}
                        autoFocus
                        className="flex-1 px-2.5 py-1 text-xs rounded-lg border border-indigo-300 dark:border-indigo-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                      />
                      <button
                        type="submit"
                        aria-label="Simpan pertanyaan"
                        className="p-1 rounded bg-emerald-600 text-white hover:bg-emerald-700 cursor-pointer"
                      >
                        <Check className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingQuestionIdx(null);
                          setQuestionDraft("");
                        }}
                        aria-label="Batal edit pertanyaan"
                        className="p-1 rounded bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </form>
                  ) : (
                    <>
                      <span className="leading-relaxed flex-1">{q}</span>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingQuestionIdx(idx);
                          setQuestionDraft(q);
                        }}
                        aria-label="Edit pertanyaan"
                        className="p-1 rounded text-slate-400 hover:text-sky-600 dark:hover:text-sky-400 cursor-pointer"
                      >
                        <Pencil className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteQuestion(idx)}
                        aria-label="Hapus pertanyaan"
                        className="p-1 rounded text-slate-400 hover:text-red-500 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </>
                  )}
                </li>
              ))}
            </ol>
          )}

          <form onSubmit={handleAddQuestion} className="flex items-center gap-2 pt-1">
            <input
              type="text"
              value={newQuestionInput}
              onChange={(e) => setNewQuestionInput(e.target.value)}
              placeholder="Tambah pertanyaan strategis..."
              className="flex-1 px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
            <button
              type="submit"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 cursor-pointer"
            >
              <Plus className="w-3 h-3" />
              Tambah
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
