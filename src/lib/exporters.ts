import { jsPDF } from "jspdf";
import type { MeetingNoteRecord } from "../types/meeting";

function formatDurationText(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m} menit ${s} detik`;
}

function formatLanguageLabel(code: string): string {
  const map: Record<string, string> = {
    auto: "Otomatis (Multi-Bahasa)",
    id: "Bahasa Indonesia",
    en: "English",
    ja: "Bahasa Jepang",
    zh: "Bahasa Mandarin",
    ko: "Bahasa Korea",
    ar: "Bahasa Arab",
    es: "Bahasa Spanyol",
    fr: "Bahasa Prancis",
    de: "Bahasa Jerman",
  };
  return map[code] || code.toUpperCase();
}

export function exportMeetingToPdf(meeting: MeetingNoteRecord): void {
  const c = meeting.content;
  const doc = new jsPDF({ unit: "pt", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 54;
  const topMargin = 56;
  const bottomMargin = 58;
  const contentWidth = pageWidth - marginX * 2;
  let y = topMargin;

  const meetingDateObj = new Date(meeting.meetingDate);
  const formattedDayDate = meetingDateObj.toLocaleDateString("id-ID", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
  const formattedTime = meetingDateObj.toLocaleTimeString("id-ID", {
    hour: "2-digit",
    minute: "2-digit",
  });
  const yearStr = String(meetingDateObj.getFullYear());
  const monthStr = String(meetingDateObj.getMonth() + 1).padStart(2, "0");
  const shortRef = meeting.id.slice(0, 6).toUpperCase();
  const docNumber = c.documentNumber?.trim() || `NTL/${yearStr}/${monthStr}/${shortRef}`;

  const addPageWithRunningHeader = () => {
    doc.addPage();
    y = topMargin;
    doc.setFont("times", "italic");
    doc.setFontSize(8.5);
    doc.setTextColor(100, 116, 139);
    const shortTitle =
      (c.title || "Notulensi Rapat").length > 55
        ? `${(c.title || "Notulensi Rapat").slice(0, 52)}...`
        : c.title || "Notulensi Rapat";
    doc.text(shortTitle, marginX, 34);
    doc.text(`No. ${docNumber}`, pageWidth - marginX, 34, { align: "right" });
    doc.setDrawColor(148, 163, 184);
    doc.setLineWidth(0.5);
    doc.line(marginX, 40, pageWidth - marginX, 40);
  };

  const ensureSpace = (needed: number) => {
    if (y + needed > pageHeight - bottomMargin) {
      addPageWithRunningHeader();
    }
  };

  const writeSectionHeading = (roman: string, title: string) => {
    ensureSpace(34);
    y += 6;
    doc.setFont("times", "bold");
    doc.setFontSize(11);
    doc.setTextColor(15, 23, 42);
    doc.text(`${roman}. ${title}`, marginX, y);
    y += 5;
    doc.setDrawColor(51, 65, 85);
    doc.setLineWidth(0.6);
    doc.line(marginX, y, pageWidth - marginX, y);
    y += 16;
  };

  const writeBodyParagraph = (
    text: string,
    options?: { indent?: number; fontSize?: number; italic?: boolean; spaceAfter?: number }
  ) => {
    const indent = options?.indent ?? 0;
    const fontSize = options?.fontSize ?? 10.5;
    const spaceAfter = options?.spaceAfter ?? 8;

    doc.setFont("times", options?.italic ? "italic" : "normal");
    doc.setFontSize(fontSize);
    doc.setTextColor(30, 41, 59);

    const lines = doc.splitTextToSize(text || "-", contentWidth - indent) as string[];
    const lineHeight = fontSize * 1.42;

    for (const line of lines) {
      ensureSpace(lineHeight + 4);
      doc.text(line, marginX + indent, y);
      y += lineHeight;
    }
    y += spaceAfter;
  };

  const writeNumberedList = (items: string[], emptyText: string) => {
    if (items.length === 0) {
      writeBodyParagraph(emptyText, { italic: true });
      return;
    }
    const numberWidth = 20;
    const fontSize = 10.5;
    const lineHeight = fontSize * 1.42;

    items.forEach((item, idx) => {
      doc.setFont("times", "normal");
      doc.setFontSize(fontSize);
      doc.setTextColor(30, 41, 59);

      const lines = doc.splitTextToSize(item, contentWidth - numberWidth) as string[];
      ensureSpace(lineHeight + 4);
      doc.text(`${idx + 1}.`, marginX + 2, y);

      lines.forEach((line, lineIdx) => {
        if (lineIdx > 0) {
          ensureSpace(lineHeight + 4);
        }
        doc.text(line, marginX + numberWidth, y);
        y += lineHeight;
      });
      y += 4;
    });
    y += 4;
  };

  // 1. Formal Kop / Letterhead
  doc.setFont("times", "bold");
  doc.setFontSize(15);
  doc.setTextColor(15, 23, 42);
  doc.text("NOTULENSI RAPAT RESMI", pageWidth / 2, y, { align: "center" });
  y += 16;

  doc.setFont("times", "normal");
  doc.setFontSize(9.5);
  doc.setTextColor(71, 85, 105);
  doc.text(
    `Nomor Dokumen: ${docNumber}   |   Klasifikasi: Rahasia (Terenkripsi Ujung-ke-Ujung)`,
    pageWidth / 2,
    y,
    { align: "center" }
  );
  y += 10;

  // Classic Formal Double Horizontal Rule
  doc.setDrawColor(15, 23, 42);
  doc.setLineWidth(1.5);
  doc.line(marginX, y, pageWidth - marginX, y);
  doc.setLineWidth(0.5);
  doc.line(marginX, y + 3, pageWidth - marginX, y + 3);
  y += 20;

  // 2. Formal Metadata Table
  const metaRows: Array<[string, string]> = [
    ["Agenda / Perihal", c.title || "Rapat Tanpa Judul"],
    ["Hari / Tanggal", formattedDayDate],
    ["Waktu & Durasi", `Pukul ${formattedTime} (${formatDurationText(meeting.durationSeconds)})`],
    ["Lokasi / Media", c.locationLabel?.trim() || "-"],
    ["Bahasa Rapat", formatLanguageLabel(meeting.language)],
    [
      "Peserta Rapat",
      c.participants.length > 0 ? c.participants.join(", ") : "Terlampir / Sesuai Daftar Hadir",
    ],
    ...(c.chairperson?.trim() ? ([["Pimpinan Rapat", c.chairperson.trim()]] as Array<[string, string]>) : []),
    ...(c.notulisName?.trim() ? ([["Notulis Rapat", c.notulisName.trim()]] as Array<[string, string]>) : []),
  ];

  const labelColWidth = 128;
  const valColWidth = contentWidth - labelColWidth;

  doc.setFontSize(10);
  for (const [label, value] of metaRows) {
    doc.setFont("times", "bold");
    const valLines = doc.splitTextToSize(value, valColWidth - 16) as string[];
    const rowHeight = Math.max(22, valLines.length * 14 + 8);
    ensureSpace(rowHeight);

    doc.setFillColor(248, 250, 252);
    doc.rect(marginX, y, labelColWidth, rowHeight, "F");
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.5);
    doc.rect(marginX, y, labelColWidth, rowHeight, "S");
    doc.rect(marginX + labelColWidth, y, valColWidth, rowHeight, "S");

    doc.setTextColor(30, 41, 59);
    doc.text(label, marginX + 8, y + 14);

    doc.setFont("times", "normal");
    doc.setTextColor(15, 23, 42);
    valLines.forEach((line, idx) => {
      doc.text(line, marginX + labelColWidth + 8, y + 14 + idx * 14);
    });

    y += rowHeight;
  }

  y += 14;

  // 3. Section I: Executive Summary
  writeSectionHeading("I", "RINGKASAN EKSEKUTIF");
  writeBodyParagraph(
    c.summary.trim() || "Ringkasan eksekutif belum dibuat untuk rapat ini.",
    { italic: !c.summary.trim() }
  );

  // 4. Section II: Key Discussion Points
  writeSectionHeading("II", "POKOK PEMBAHASAN");
  writeNumberedList(c.keyPoints, "Tidak ada pokok pembahasan yang dicatat.");

  // 5. Section III: Decisions
  writeSectionHeading("III", "KEPUTUSAN RAPAT");
  writeNumberedList(c.decisions, "Tidak ada keputusan resmi yang dicatat.");

  // 6. Section IV: Action Items Table
  writeSectionHeading("IV", "RENCANA TINDAK LANJUT (ACTION ITEMS)");

  if (c.actionItems.length === 0) {
    writeBodyParagraph("Tidak ada tugas tindak lanjut yang ditetapkan.", { italic: true });
  } else {
    const colWidths = [28, 205, 105, 82, contentWidth - 420];
    const headers = ["No.", "Uraian Tindak Lanjut", "Penanggung Jawab", "Target", "Status"];

    const drawActionHeader = () => {
      ensureSpace(26);
      doc.setFillColor(30, 41, 59);
      doc.rect(marginX, y, contentWidth, 22, "F");
      doc.setDrawColor(30, 41, 59);
      doc.setLineWidth(0.5);
      doc.rect(marginX, y, contentWidth, 22, "S");

      doc.setFont("times", "bold");
      doc.setFontSize(9.5);
      doc.setTextColor(255, 255, 255);

      let colX = marginX;
      headers.forEach((h, idx) => {
        doc.text(h, colX + 6, y + 14);
        colX += colWidths[idx];
      });
      y += 22;
    };

    drawActionHeader();

    c.actionItems.forEach((item, idx) => {
      doc.setFont("times", "normal");
      doc.setFontSize(9.5);
      const taskLines = doc.splitTextToSize(item.task || "-", colWidths[1] - 12) as string[];
      const assigneeLines = doc.splitTextToSize(item.assignee || "-", colWidths[2] - 12) as string[];
      const dueLines = doc.splitTextToSize(item.dueDate || "-", colWidths[3] - 12) as string[];
      const maxLines = Math.max(taskLines.length, assigneeLines.length, dueLines.length, 1);
      const rowH = Math.max(22, maxLines * 13 + 9);

      if (y + rowH > pageHeight - bottomMargin) {
        addPageWithRunningHeader();
        drawActionHeader();
      }

      if (idx % 2 === 1) {
        doc.setFillColor(248, 250, 252);
        doc.rect(marginX, y, contentWidth, rowH, "F");
      }

      doc.setDrawColor(203, 213, 225);
      doc.setLineWidth(0.5);
      let cellX = marginX;
      colWidths.forEach((w) => {
        doc.rect(cellX, y, w, rowH, "S");
        cellX += w;
      });

      doc.setTextColor(30, 41, 59);
      doc.text(String(idx + 1), marginX + 8, y + 14);
      taskLines.forEach((line, i) => doc.text(line, marginX + colWidths[0] + 6, y + 14 + i * 13));
      assigneeLines.forEach((line, i) =>
        doc.text(line, marginX + colWidths[0] + colWidths[1] + 6, y + 14 + i * 13)
      );
      dueLines.forEach((line, i) =>
        doc.text(line, marginX + colWidths[0] + colWidths[1] + colWidths[2] + 6, y + 14 + i * 13)
      );
      doc.text(
        item.completed ? "Selesai" : "Berjalan",
        marginX + colWidths[0] + colWidths[1] + colWidths[2] + colWidths[3] + 6,
        y + 14
      );

      y += rowH;
    });
    y += 14;
  }

  // 7. Section V: Optional Recording Evaluation & Analysis
  let nextRoman = "V";
  const romanSeq = ["V", "VI", "VII"];
  let seqIdx = 0;

  if (c.analysis) {
    const an = c.analysis;
    writeSectionHeading(romanSeq[seqIdx++], "EVALUASI & ANALISA REKAMAN AI");
    writeBodyParagraph(
      `Efektivitas Rapat: ${an.effectivenessScore}/100  |  Kejelasan Komunikasi: ${an.clarityScore}/100  |  Ketajaman Tindak Lanjut: ${an.actionabilityScore}/100`,
      { spaceAfter: 4 }
    );
    writeBodyParagraph(
      `Sentimen: ${an.sentiment}  |  Tempo Bicara: ${an.pacingLabel} (${an.wordCount} kata, ${an.estimatedWpm} WPM)`,
      { spaceAfter: 8 }
    );
    if (an.executiveVerdict.trim()) {
      writeBodyParagraph(an.executiveVerdict);
    }
    if (an.strengths.length > 0) {
      writeBodyParagraph("Keunggulan:", { spaceAfter: 3 });
      writeNumberedList(an.strengths, "-");
    }
    if (an.improvements.length > 0) {
      writeBodyParagraph("Saran Perbaikan:", { spaceAfter: 3 });
      writeNumberedList(an.improvements, "-");
    }
    nextRoman = romanSeq[seqIdx];
  }

  // 8. Additional Notes (optional)
  if (c.personalNotes.trim()) {
    writeSectionHeading(romanSeq[seqIdx++], "CATATAN TAMBAHAN");
    writeBodyParagraph(c.personalNotes);
    nextRoman = romanSeq[seqIdx] || "VII";
  } else {
    nextRoman = romanSeq[seqIdx] || "VI";
  }

  // 9. Transcript Appendix
  writeSectionHeading(nextRoman, "LAMPIRAN: TRANSKRIP RAPAT LENGKAP");
  writeBodyParagraph(
    c.transcript.trim() || "Tidak ada transkrip suara yang tercatat.",
    { fontSize: 9.5, italic: !c.transcript.trim(), spaceAfter: 14 }
  );

  // 9. Formal Sign-Off / Pengesahan Block
  ensureSpace(115);
  y += 8;
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.5);
  doc.line(marginX, y, pageWidth - marginX, y);
  y += 18;

  const leftSignX = marginX + 20;
  const rightSignX = pageWidth - marginX - 150;

  doc.setFont("times", "normal");
  doc.setFontSize(10);
  doc.setTextColor(30, 41, 59);
  doc.text("Disusun oleh,", leftSignX, y);
  doc.text(`Disahkan pada ${formattedDayDate},`, rightSignX, y);
  y += 14;
  doc.setFont("times", "bold");
  doc.text("Notulis Rapat", leftSignX, y);
  doc.text("Pimpinan Rapat", rightSignX, y);
  y += 52;
  doc.setDrawColor(100, 116, 139);
  doc.line(leftSignX, y, leftSignX + 130, y);
  doc.line(rightSignX, y, rightSignX + 130, y);
  y += 12;
  doc.setFont("times", "normal");
  doc.setFontSize(9);
  doc.setTextColor(100, 116, 139);
  doc.text(
    c.notulisName?.trim() ? `( ${c.notulisName.trim()} )` : "( ........................................ )",
    leftSignX,
    y
  );
  doc.text(
    c.chairperson?.trim() ? `( ${c.chairperson.trim()} )` : "( ........................................ )",
    rightSignX,
    y
  );

  // 10. Add Page Footers to All Pages
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.5);
    doc.line(marginX, pageHeight - 40, pageWidth - marginX, pageHeight - 40);

    doc.setFont("times", "italic");
    doc.setFontSize(8.5);
    doc.setTextColor(100, 116, 139);
    doc.text(
      `Dokumen Notulensi Resmi · ${docNumber} · Terenkripsi AES-256-GCM`,
      marginX,
      pageHeight - 26
    );
    doc.text(`Halaman ${p} dari ${totalPages}`, pageWidth - marginX, pageHeight - 26, {
      align: "right",
    });
  }

  const validDate = Number.isNaN(meetingDateObj.getTime()) ? new Date() : meetingDateObj;
  const dateStamp = [
    validDate.getFullYear(),
    String(validDate.getMonth() + 1).padStart(2, "0"),
    String(validDate.getDate()).padStart(2, "0"),
  ].join("-");

  const safeTitle =
    (c.title || "rapat-resmi")
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 70) || "rapat-resmi";

  doc.save(`notulensi-${dateStamp}_${safeTitle}.pdf`);
}

function escapeCsvCell(value: string): string {
  const safe = value.replace(/\r\n/g, "\n").replace(/"/g, '""');
  return `"${safe}"`;
}

export function exportMeetingsToCsv(meetings: MeetingNoteRecord[], filename = "notulis-export.csv"): void {
  const headers = [
    "ID",
    "Judul Rapat",
    "Tanggal Rapat",
    "Bahasa",
    "Durasi (Detik)",
    "Ringkasan AI",
    "Poin Utama",
    "Keputusan",
    "Tindak Lanjut",
    "Transkrip",
  ];

  const rows = meetings.map((m) => {
    const c = m.content;
    return [
      m.id,
      c.title,
      new Date(m.meetingDate).toLocaleString("id-ID"),
      m.language,
      String(m.durationSeconds),
      c.summary,
      c.keyPoints.join(" | "),
      c.decisions.join(" | "),
      c.actionItems
        .map((a) => `${a.completed ? "[Selesai]" : "[Belum]"} ${a.task} (${a.assignee}, ${a.dueDate})`)
        .join(" | "),
      c.transcript,
    ]
      .map(escapeCsvCell)
      .join(",");
  });

  // Prepend UTF-8 BOM for proper Indonesian character rendering in Excel
  const csvContent = "\uFEFF" + [headers.map(escapeCsvCell).join(","), ...rows].join("\n");
  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
