import type { CalendarEventItem, MeetingNoteRecord } from "../types/meeting";

function formatAuthHeaders(accessToken: string, contentType?: string): HeadersInit {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${accessToken}`,
  };
  if (contentType) {
    headers["Content-Type"] = contentType;
  }
  return headers;
}

export async function fetchUpcomingCalendarEvents(
  accessToken: string
): Promise<CalendarEventItem[]> {
  const timeMin = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const params = new URLSearchParams({
    timeMin,
    maxResults: "20",
    singleEvents: "true",
    orderBy: "startTime",
  });

  const res = await fetch(
    `https://www.googleapis.com/calendar/v3/calendars/primary/events?${params.toString()}`,
    { headers: formatAuthHeaders(accessToken) }
  );

  if (!res.ok) {
    const errBody = await res.text();
    throw new Error(`Gagal memuat Google Calendar (${res.status}): ${errBody}`);
  }

  const data = (await res.json()) as {
    items?: Array<{
      id?: string;
      summary?: string;
      description?: string;
      location?: string;
      htmlLink?: string;
      start?: { dateTime?: string; date?: string };
      end?: { dateTime?: string; date?: string };
      attendees?: Array<{ email?: string; displayName?: string }>;
    }>;
  };

  return (data.items ?? []).map((item) => ({
    id: item.id ?? crypto.randomUUID(),
    summary: item.summary || "(Tanpa Judul)",
    description: item.description,
    location: item.location,
    htmlLink: item.htmlLink,
    startIso: item.start?.dateTime || item.start?.date || new Date().toISOString(),
    endIso: item.end?.dateTime || item.end?.date || new Date().toISOString(),
    attendees: (item.attendees ?? [])
      .map((a) => a.displayName || a.email || "")
      .filter(Boolean),
  }));
}

export async function createCalendarFollowUpEvent(
  accessToken: string,
  payload: {
    summary: string;
    description: string;
    startIso: string;
    endIso: string;
    location?: string;
  }
): Promise<CalendarEventItem> {
  const res = await fetch(
    "https://www.googleapis.com/calendar/v3/calendars/primary/events",
    {
      method: "POST",
      headers: formatAuthHeaders(accessToken, "application/json"),
      body: JSON.stringify({
        summary: payload.summary,
        description: payload.description,
        location: payload.location || undefined,
        start: { dateTime: payload.startIso },
        end: { dateTime: payload.endIso },
      }),
    }
  );

  if (!res.ok) {
    const errBody = await res.text();
    throw new Error(`Gagal membuat acara Google Calendar (${res.status}): ${errBody}`);
  }

  const created = (await res.json()) as {
    id: string;
    summary?: string;
    description?: string;
    location?: string;
    htmlLink?: string;
    start?: { dateTime?: string };
    end?: { dateTime?: string };
  };

  return {
    id: created.id,
    summary: created.summary || payload.summary,
    description: created.description,
    location: created.location,
    htmlLink: created.htmlLink,
    startIso: created.start?.dateTime || payload.startIso,
    endIso: created.end?.dateTime || payload.endIso,
    attendees: [],
  };
}

export async function syncMeetingSummaryToCalendarEvent(
  accessToken: string,
  eventId: string,
  meeting: MeetingNoteRecord
): Promise<void> {
  const c = meeting.content;
  const lines = [
    `[Notulis AI — Ringkasan Rapat]`,
    ``,
    `Ringkasan:`,
    c.summary || "-",
    ``,
    `Poin Utama:`,
    ...(c.keyPoints.length > 0 ? c.keyPoints.map((p) => `- ${p}`) : ["-"]),
    ``,
    `Tindak Lanjut:`,
    ...(c.actionItems.length > 0
      ? c.actionItems.map((a) => `[${a.completed ? "x" : " "}] ${a.task} (${a.assignee}, ${a.dueDate})`)
      : ["-"]),
  ];

  const res = await fetch(
    `https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(eventId)}`,
    {
      method: "PATCH",
      headers: formatAuthHeaders(accessToken, "application/json"),
      body: JSON.stringify({
        description: lines.join("\n"),
      }),
    }
  );

  if (!res.ok) {
    const errBody = await res.text();
    throw new Error(`Gagal menyinkronkan ringkasan ke Calendar (${res.status}): ${errBody}`);
  }
}

export async function exportMeetingToGoogleDocs(
  accessToken: string,
  meeting: MeetingNoteRecord
): Promise<{ documentId: string; url: string }> {
  const c = meeting.content;
  const createRes = await fetch("https://docs.googleapis.com/v1/documents", {
    method: "POST",
    headers: formatAuthHeaders(accessToken, "application/json"),
    body: JSON.stringify({
      title: `Notulis — ${c.title || "Catatan Rapat"}`,
    }),
  });

  if (!createRes.ok) {
    const errBody = await createRes.text();
    throw new Error(`Gagal membuat Google Docs (${createRes.status}): ${errBody}`);
  }

  const docObj = (await createRes.json()) as { documentId: string };
  const documentId = docObj.documentId;

  const formattedDate = new Date(meeting.meetingDate).toLocaleString("id-ID", {
    dateStyle: "full",
    timeStyle: "short",
  });

  const sections = [
    `${c.title || "Catatan Rapat"}\n`,
    `Tanggal: ${formattedDate} | Bahasa: ${meeting.language.toUpperCase()} | Durasi: ${Math.floor(meeting.durationSeconds / 60)}m ${meeting.durationSeconds % 60}d\n\n`,
    `RINGKASAN EKSEKUTIF (AI)\n`,
    `${c.summary || "Belum ada ringkasan AI."}\n\n`,
    `POIN PEMBAHASAN UTAMA\n`,
    `${c.keyPoints.length > 0 ? c.keyPoints.map((p) => `• ${p}`).join("\n") : "• -"}\n\n`,
    `KEPUTUSAN RAPAT\n`,
    `${c.decisions.length > 0 ? c.decisions.map((d) => `• ${d}`).join("\n") : "• -"}\n\n`,
    `DAFTAR TINDAK LANJUT (ACTION ITEMS)\n`,
    `${
      c.actionItems.length > 0
        ? c.actionItems
            .map(
              (a) =>
                `[${a.completed ? "Selesai" : "Belum"}] ${a.task} — PJ: ${a.assignee} (Target: ${a.dueDate})`
            )
            .join("\n")
        : "• -"
    }\n\n`,
    `CATATAN TAMBAHAN\n`,
    `${c.personalNotes || "-"}\n\n`,
    `TRANSKRIP LENGKAP\n`,
    `${c.transcript || "-"}\n`,
  ].join("");

  const batchRes = await fetch(
    `https://docs.googleapis.com/v1/documents/${documentId}:batchUpdate`,
    {
      method: "POST",
      headers: formatAuthHeaders(accessToken, "application/json"),
      body: JSON.stringify({
        requests: [
          {
            insertText: {
              location: { index: 1 },
              text: sections,
            },
          },
          {
            updateParagraphStyle: {
              range: { startIndex: 1, endIndex: 1 + (c.title || "Catatan Rapat").length + 1 },
              paragraphStyle: { namedStyleType: "HEADING_1" },
              fields: "namedStyleType",
            },
          },
        ],
      }),
    }
  );

  if (!batchRes.ok) {
    const errBody = await batchRes.text();
    throw new Error(`Dokumen dibuat tetapi gagal menulis isi (${batchRes.status}): ${errBody}`);
  }

  return {
    documentId,
    url: `https://docs.google.com/document/d/${documentId}/edit`,
  };
}

export async function backupEncryptedVaultToDrive(
  accessToken: string,
  existingFileId: string | undefined,
  encryptedBackupPayload: {
    version: number;
    exportedAt: string;
    totalNotes: number;
    encryptedNotes: Array<{
      id: string;
      meetingDate: string;
      language: string;
      durationSeconds: number;
      encryptedPayload: string;
      encryptionIv: string;
      updatedAtIso: string;
    }>;
  }
): Promise<{ fileId: string; webViewLink: string }> {
  const metadata = {
    name: "Notulis-E2EE-Backup.json",
    mimeType: "application/json",
    description: "Cadangan otomatis terenkripsi ujung-ke-ujung dari aplikasi Notulis.",
  };

  const boundary = "notula_drive_boundary_" + Date.now();
  const body =
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: application/json\r\n\r\n` +
    `${JSON.stringify(encryptedBackupPayload, null, 2)}\r\n` +
    `--${boundary}--`;

  const url = existingFileId
    ? `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(existingFileId)}?uploadType=multipart&fields=id,webViewLink`
    : `https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,webViewLink`;

  const method = existingFileId ? "PATCH" : "POST";

  let res = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": `multipart/related; boundary=${boundary}`,
    },
    body,
  });

  // If old fileId was deleted by user in Drive, create a fresh file
  if (res.status === 404 && existingFileId) {
    res = await fetch(
      `https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,webViewLink`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": `multipart/related; boundary=${boundary}`,
        },
        body,
      }
    );
  }

  if (!res.ok) {
    const errBody = await res.text();
    throw new Error(`Gagal mencadangkan ke Google Drive (${res.status}): ${errBody}`);
  }

  const file = (await res.json()) as { id: string; webViewLink?: string };
  return {
    fileId: file.id,
    webViewLink: file.webViewLink || `https://drive.google.com/file/d/${file.id}/view`,
  };
}

const DRIVE_UPLOAD_CHUNK_BYTES = 5 * 1024 * 1024; // 5 MB (multiple of 256 KB required by Google Drive)

/**
 * Resumable direct browser-to-Google-Drive upload for large (3+ hour) meeting recordings.
 * Completely bypasses Vercel's 4.5 MB serverless body limit.
 */
export async function uploadAudioToDriveResumable(
  accessToken: string,
  blob: Blob,
  fileName: string,
  mimeType: string,
  existingFileId?: string,
  onProgress?: (percent: number) => void
): Promise<{
  fileId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  webViewLink: string;
}> {
  const safeMime = (mimeType || blob.type || "audio/webm").split(";")[0].trim() || "audio/webm";
  const safeName = fileName.trim() || `Notulis-Rekaman-${Date.now()}.webm`;

  const initUrl = existingFileId
    ? `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(existingFileId)}?uploadType=resumable&fields=id,name,mimeType,size,webViewLink`
    : `https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name,mimeType,size,webViewLink`;

  const initMethod = existingFileId ? "PATCH" : "POST";

  let initRes = await fetch(initUrl, {
    method: initMethod,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json; charset=UTF-8",
      "X-Upload-Content-Type": safeMime,
      "X-Upload-Content-Length": String(blob.size),
    },
    body: JSON.stringify({
      name: safeName,
      mimeType: safeMime,
      description: "Rekaman audio rapat dari aplikasi Notulis (sinkronisasi antarperangkat).",
    }),
  });

  // If old Drive file was deleted manually, create a new one cleanly
  if (initRes.status === 404 && existingFileId) {
    initRes = await fetch(
      "https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name,mimeType,size,webViewLink",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json; charset=UTF-8",
          "X-Upload-Content-Type": safeMime,
          "X-Upload-Content-Length": String(blob.size),
        },
        body: JSON.stringify({
          name: safeName,
          mimeType: safeMime,
          description: "Rekaman audio rapat dari aplikasi Notulis (sinkronisasi antarperangkat).",
        }),
      }
    );
  }

  if (!initRes.ok) {
    if (initRes.status === 401) {
      throw new Error("Sesi Google Drive berakhir. Klik ulang Hubungkan Google Drive lalu coba lagi.");
    }
    if (initRes.status === 403) {
      throw new Error(
        "Akses Google Drive belum diizinkan atau Google Drive API belum aktif di proyek Google Cloud Anda."
      );
    }
    const errText = await initRes.text().catch(() => "");
    throw new Error(`Gagal memulai unggah audio ke Google Drive (${initRes.status}): ${errText}`);
  }

  const sessionUri = initRes.headers.get("Location");
  if (!sessionUri) {
    throw new Error("Google Drive tidak mengembalikan tautan sesi unggah.");
  }

  const totalSize = blob.size;
  let offset = 0;
  let uploadedFile: { id?: string; name?: string; mimeType?: string; webViewLink?: string } | null = null;

  onProgress?.(0);
  while (offset < totalSize) {
    const end = Math.min(totalSize, offset + DRIVE_UPLOAD_CHUNK_BYTES);
    const chunk = blob.slice(offset, end);
    const contentRange = `bytes ${offset}-${end - 1}/${totalSize}`;

    const putRes = await fetch(sessionUri, {
      method: "PUT",
      headers: {
        "Content-Type": safeMime,
        "Content-Range": contentRange,
      },
      body: chunk,
    });

    if (putRes.status === 308) {
      const rangeHeader = putRes.headers.get("Range");
      if (rangeHeader) {
        const match = rangeHeader.match(/bytes=0-(\d+)/);
        offset = match ? Number(match[1]) + 1 : end;
      } else {
        offset = end;
      }
      onProgress?.(Math.min(99, Math.round((offset / totalSize) * 100)));
      continue;
    }

    if (putRes.ok) {
      uploadedFile = (await putRes.json()) as {
        id?: string;
        name?: string;
        mimeType?: string;
        webViewLink?: string;
      };
      onProgress?.(100);
      break;
    }

    const errText = await putRes.text().catch(() => "");
    throw new Error(`Gagal mengunggah bagian audio ke Google Drive (${putRes.status}): ${errText}`);
  }

  if (!uploadedFile?.id) {
    throw new Error("Unggah audio selesai tetapi ID berkas Google Drive tidak diterima.");
  }

  return {
    fileId: uploadedFile.id,
    fileName: uploadedFile.name || safeName,
    mimeType: uploadedFile.mimeType || safeMime,
    sizeBytes: totalSize,
    webViewLink:
      uploadedFile.webViewLink || `https://drive.google.com/file/d/${uploadedFile.id}/view`,
  };
}

export async function downloadAudioFromDrive(
  accessToken: string,
  fileId: string,
  mimeType?: string,
  onProgress?: (percent: number) => void
): Promise<Blob> {
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`,
    {
      headers: formatAuthHeaders(accessToken),
    }
  );

  if (!res.ok) {
    if (res.status === 401) {
      throw new Error("Sesi Google Drive berakhir. Hubungkan ulang Google Drive lalu coba lagi.");
    }
    if (res.status === 404) {
      throw new Error("File rekaman tidak ditemukan di Google Drive (mungkin sudah dihapus).");
    }
    const errText = await res.text().catch(() => "");
    throw new Error(`Gagal mengunduh audio dari Google Drive (${res.status}): ${errText}`);
  }

  const totalBytes = Number(res.headers.get("content-length") || 0);
  if (!res.body || !totalBytes) {
    const blob = await res.blob();
    onProgress?.(100);
    return mimeType ? new Blob([blob], { type: mimeType }) : blob;
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let loaded = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      loaded += value.byteLength;
      onProgress?.(Math.min(99, Math.round((loaded / totalBytes) * 100)));
    }
  }

  onProgress?.(100);
  const parts = chunks.map((c) => c.slice().buffer as ArrayBuffer);
  return new Blob(parts, { type: mimeType || "audio/webm" });
}

export async function deleteAudioFromDrive(
  accessToken: string,
  fileId: string
): Promise<void> {
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`,
    {
      method: "DELETE",
      headers: formatAuthHeaders(accessToken),
    }
  );
  if (!res.ok && res.status !== 404) {
    throw new Error(`Gagal menghapus rekaman dari Google Drive (${res.status}).`);
  }
}
