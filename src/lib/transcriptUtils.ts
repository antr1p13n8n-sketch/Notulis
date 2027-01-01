import type { MeetingNoteRecord } from "../types/meeting";

/**
 * Splits long transcripts (e.g., 3-hour meetings) into safe segments
 * at newline/space boundaries before sending to `/api/refine-transcript`.
 */
export function splitTranscriptForRefine(text: string): string[] {
  const MAX_REFINE_CHARS = 15_000;
  if (text.length <= 18_000) return [text];
  const parts: string[] = [];
  let cursor = 0;
  while (cursor < text.length) {
    let end = Math.min(text.length, cursor + MAX_REFINE_CHARS);
    if (end < text.length) {
      const nlIdx = text.lastIndexOf("\n", end);
      if (nlIdx > cursor + MAX_REFINE_CHARS * 0.5) {
        end = nlIdx;
      } else {
        const spIdx = text.lastIndexOf(" ", end);
        if (spIdx > cursor + MAX_REFINE_CHARS * 0.5) end = spIdx;
      }
    }
    const part = text.slice(cursor, end).trim();
    if (part) parts.push(part);
    cursor = end;
  }
  return parts;
}

/**
 * Generates a friendly Indonesian default meeting title with date & time,
 * e.g. "Rapat 31 Des · 22.29", so users never have to type before recording.
 */
export function formatQuickMeetingTitle(date: Date = new Date()): string {
  const dayMonth = date.toLocaleDateString("id-ID", {
    day: "numeric",
    month: "short",
  });
  const timeStr = date
    .toLocaleTimeString("id-ID", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    })
    .replace(":", ".");
  return `Rapat ${dayMonth} · ${timeStr}`;
}

/**
 * Formats a concise plain-text summary ready to copy/share on WhatsApp, email, or chat.
 */
export function buildShareableSummaryText(meeting: MeetingNoteRecord): string {
  const lines: string[] = [];
  const title = meeting.content.title.trim() || "Ringkasan Rapat";
  const dateStr = new Date(meeting.meetingDate).toLocaleString("id-ID", {
    dateStyle: "medium",
    timeStyle: "short",
  });

  lines.push(`*${title}*`);
  lines.push(dateStr);
  lines.push("");

  if (meeting.content.summary.trim()) {
    lines.push("*Ringkasan:*");
    lines.push(meeting.content.summary.trim());
    lines.push("");
  }

  if (meeting.content.keyPoints.length > 0) {
    lines.push("*Poin Penting:*");
    for (const pt of meeting.content.keyPoints) {
      lines.push(`- ${pt}`);
    }
    lines.push("");
  }

  if (meeting.content.decisions.length > 0) {
    lines.push("*Keputusan:*");
    for (const dec of meeting.content.decisions) {
      lines.push(`- ${dec}`);
    }
    lines.push("");
  }

  if (meeting.content.actionItems.length > 0) {
    lines.push("*Tindak Lanjut:*");
    for (const item of meeting.content.actionItems) {
      const doneMark = item.completed ? "[x]" : "[ ]";
      const meta = [item.assignee, item.dueDate !== "-" ? item.dueDate : ""]
        .filter(Boolean)
        .join(" · ");
      lines.push(`${doneMark} ${item.task}${meta ? ` (${meta})` : ""}`);
    }
    lines.push("");
  }

  if (!meeting.content.summary.trim() && meeting.content.transcript.trim()) {
    lines.push("*Transkrip:*");
    lines.push(meeting.content.transcript.trim());
  }

  return lines.join("\n").trim();
}
