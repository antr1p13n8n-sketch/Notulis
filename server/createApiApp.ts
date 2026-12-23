import express, { type Express } from "express";
import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";

export interface CreateApiAppOptions {
  serverless?: boolean;
}

let cachedAi: GoogleGenAI | null = null;
let cachedAudioAi: GoogleGenAI | null = null;
let cachedLiveAi: GoogleGenAI | null = null;

function resolveGeminiApiKey(): string | null {
  const key = process.env.GEMINI_API_KEY?.trim() || process.env.GOOGLE_API_KEY?.trim() || "";
  return key || null;
}

function requireGeminiApiKey(): string {
  const apiKey = resolveGeminiApiKey();
  if (!apiKey) {
    throw new Error(
      "GEMINI_API_KEY tidak ditemukan di konfigurasi server. Pastikan variabel GEMINI_API_KEY sudah ditambahkan di Vercel (Environment: Production) lalu lakukan Redeploy."
    );
  }
  return apiKey;
}

function createGeminiClient(): GoogleGenAI {
  if (!cachedAi) {
    cachedAi = new GoogleGenAI({
      apiKey: requireGeminiApiKey(),
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });
  }
  return cachedAi;
}

// Audio transcription (gemini-3.5-transcribe) & TTS (gemini-3.8-flash-lite-tts) require v1beta on SDK >= 3.0.0.
function createAudioGeminiClient(): GoogleGenAI {
  if (!cachedAudioAi) {
    cachedAudioAi = new GoogleGenAI({
      apiKey: requireGeminiApiKey(),
      apiVersion: "v1beta",
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });
  }
  return cachedAudioAi;
}

// Live API (BidiGenerateContent) requires v1beta on SDK >= 3.0.0.
function createLiveGeminiClient(): GoogleGenAI {
  if (!cachedLiveAi) {
    cachedLiveAi = new GoogleGenAI({
      apiKey: requireGeminiApiKey(),
      apiVersion: "v1beta",
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });
  }
  return cachedLiveAi;
}

function normalizeAudioMimeType(mimeType?: string): string {
  const base = (mimeType || "audio/webm").split(";")[0].trim().toLowerCase();
  if (base === "audio/x-wav" || base === "audio/wave") return "audio/wav";
  if (base === "audio/x-m4a") return "audio/m4a";
  if (base === "audio/mpeg") return "audio/mp3";
  if (!base.startsWith("audio/") && !base.startsWith("video/")) return "audio/webm";
  return base;
}

function safeParseAiJson<T = Record<string, unknown>>(rawText?: string | null): T {
  const trimmed = (rawText ?? "").trim();
  if (!trimmed) {
    return {} as T;
  }

  // Direct parse first (fast path)
  try {
    return JSON.parse(trimmed) as T;
  } catch {
    // Strip markdown code fences (```json ... ```)
    const unfenced = trimmed
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/i, "")
      .trim();
    try {
      return JSON.parse(unfenced) as T;
    } catch {
      // Extract outermost JSON object or array if model added leading/trailing prose
      const firstBrace = unfenced.indexOf("{");
      const lastBrace = unfenced.lastIndexOf("}");
      if (firstBrace >= 0 && lastBrace > firstBrace) {
        try {
          return JSON.parse(unfenced.slice(firstBrace, lastBrace + 1)) as T;
        } catch {
          // fall through
        }
      }
      const firstBracket = unfenced.indexOf("[");
      const lastBracket = unfenced.lastIndexOf("]");
      if (firstBracket >= 0 && lastBracket > firstBracket) {
        try {
          return JSON.parse(unfenced.slice(firstBracket, lastBracket + 1)) as T;
        } catch {
          // fall through
        }
      }
      throw new Error(
        "Format respons AI tidak terbaca sebagai JSON yang valid. Silakan coba ulangi prosesnya."
      );
    }
  }
}

function formatGeminiError(err: unknown, fallback: string): string {
  const raw = err instanceof Error ? err.message : String(err || "");
  if (!raw) return fallback;
  try {
    const parsed = JSON.parse(raw) as { error?: { message?: string; status?: string } };
    if (parsed?.error?.message) {
      return parsed.error.message;
    }
  } catch {
    // raw text
  }
  return raw;
}

export { createGeminiClient, createAudioGeminiClient, createLiveGeminiClient };

export function createApiApp(options: CreateApiAppOptions = {}): Express {
  const isServerless = Boolean(options.serverless);
  const app = express();
  const jsonParser = express.json({ limit: "25mb" });
  app.use((req, res, next) => {
    const rawReq = req as express.Request & { _body?: boolean; readableEnded?: boolean };
    if (
      rawReq._body ||
      (rawReq.readableEnded && req.body !== undefined && req.body !== null)
    ) {
      next();
      return;
    }
    jsonParser(req, res, next);
  });

  // Health check
  app.get("/api/health", (_req, res) => {
    res.json({
      ok: true,
      runtime: isServerless ? "vercel-serverless" : "node-server",
      hasGeminiKey: Boolean(resolveGeminiApiKey()),
      vercelEnv: isServerless ? process.env.VERCEL_ENV || "unknown" : "local",
      timestamp: new Date().toISOString(),
    });
  });

  // Pre-recorded / quick voice note audio transcription using gemini-3.5-transcribe
  app.post("/api/transcribe-audio", async (req, res) => {
    try {
      const { audioBase64, mimeType, language } = req.body as {
        audioBase64?: string;
        mimeType?: string;
        language?: string;
      };

      if (!audioBase64 || !mimeType) {
        res.status(400).json({ error: "Data audio dan tipe MIME wajib disertakan." });
        return;
      }

      const audioAi = createAudioGeminiClient();
      const cleanMime = normalizeAudioMimeType(mimeType);
      const langInstruction =
        language && language !== "auto"
          ? `Transkripsikan rekaman suara rapat ini secara akurat dalam bahasa dengan kode "${language}". Sertakan tanda baca yang rapi dan pemisahan paragraf alami jika ada jeda pembicara. Hanya kembalikan teks transkripsi tanpa komentar pembuka.`
          : "Deteksi bahasa yang digunakan secara otomatis (mendukung multi-bahasa termasuk Bahasa Indonesia, Inggris, dan bahasa global lainnya) lalu transkripsikan rekaman suara rapat ini secara akurat dengan tanda baca yang rapi. Hanya kembalikan teks transkripsi tanpa komentar pembuka.";

      const interaction = await audioAi.interactions.create({
        model: "gemini-3.5-transcribe",
        input: [
          {
            type: "audio",
            data: audioBase64,
            mime_type: cleanMime,
          },
          {
            type: "text",
            text: langInstruction,
          },
        ],
        store: false,
      });

      res.json({
        transcript: (interaction.output_text ?? "").trim(),
      });
    } catch (err) {
      const message = formatGeminiError(err, "Gagal mentranskripsi audio.");
      console.error("[/api/transcribe-audio] Error:", message);
      res.status(500).json({ error: message });
    }
  });

  async function runSummarize(params: {
    transcript: string;
    title?: string;
    outputLanguage?: string;
  }) {
    const ai = createGeminiClient();
    const targetLang = params.outputLanguage === "en" ? "English" : "Bahasa Indonesia";

    const response = await ai.models.generateContent({
      model: "gemini-4-hydrogen",
      contents: `Judul sementara: ${params.title || "Rapat Tanpa Judul"}\n\nTranskrip & Catatan Rapat:\n${params.transcript}`,
      config: {
        systemInstruction: `Anda adalah asisten notulensi rapat profesional. Analisis transkrip rapat yang diberikan (yang mungkin berisi beberapa bahasa) dan buat ringkasan terstruktur yang sangat jelas, padat, dan akurat dalam ${targetLang}. Jika ada tugas/tindak lanjut yang disebutkan, ekstrak dengan penanggung jawab dan tenggat waktu bila ada (atau isi "-" bila tidak disebutkan).`,
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            suggestedTitle: {
              type: Type.STRING,
              description: "Judul rapat yang ringkas, jelas, dan profesional.",
            },
            summary: {
              type: Type.STRING,
              description: "Ringkasan eksekutif rapat dalam 3 sampai 5 kalimat yang jelas.",
            },
            keyPoints: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description: "Daftar poin pembahasan utama selama rapat.",
            },
            decisions: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description: "Daftar keputusan penting yang disepakati dalam rapat.",
            },
            actionItems: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  task: { type: Type.STRING, description: "Deskripsi tugas tindak lanjut." },
                  assignee: { type: Type.STRING, description: "Nama penanggung jawab atau Tim." },
                  dueDate: { type: Type.STRING, description: "Tenggat waktu jika disebutkan, atau '-'." },
                },
              },
              description: "Daftar tindak lanjut (action items) beserta penanggung jawab.",
            },
          },
        },
      },
    });

    return safeParseAiJson(response.text);
  }

  // Automatic AI Meeting Summarization using gemini-4-hydrogen
  app.post("/api/summarize", async (req, res) => {
    try {
      const { transcript, title, outputLanguage } = req.body as {
        transcript?: string;
        title?: string;
        outputLanguage?: string;
      };

      if (!transcript || transcript.trim().length < 10) {
        res.status(400).json({
          error: "Transkrip atau catatan rapat terlalu singkat untuk diringkas (minimal 10 karakter).",
        });
        return;
      }

      const parsed = await runSummarize({ transcript, title, outputLanguage });
      res.json(parsed);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Gagal membuat ringkasan AI.";
      console.error("[/api/summarize] Error:", message);
      res.status(500).json({ error: message });
    }
  });

  // Smart AI Transcript Refiner & Speaker Turn Formatter using gemini-4-hydrogen
  app.post("/api/refine-transcript", async (req, res) => {
    try {
      const { transcript, language } = req.body as {
        transcript?: string;
        language?: string;
      };

      if (!transcript || transcript.trim().length < 15) {
        res.status(400).json({
          error: "Transkrip terlalu singkat untuk dirapikan AI (minimal 15 karakter).",
        });
        return;
      }

      const ai = createGeminiClient();
      const langHint =
        language && language !== "auto"
          ? `Pertahankan bahasa asli sesuai kode bahasa "${language}".`
          : "Pertahankan bahasa asli dari transkrip (mendukung campuran bahasa Indonesia/Inggris/dll).";

      const response = await ai.models.generateContent({
        model: "gemini-4-hydrogen",
        contents: `Rapikan transkrip rapat berikut:\n\n${transcript}`,
        config: {
          systemInstruction: `Anda adalah editor notulensi profesional. ${langHint} Tugas Anda: perbaiki ejaan, kapitalisasi, tanda baca, hilangkan kata pengisi (filler seperti eee, anu, hmm) tanpa menghilangkan fakta atau makna, dan kelompokkan menjadi giliran bicara/paragraf yang bersih (gunakan label seperti "Pembicara 1:", "Pembicara 2:", atau nama pembicara jika terdengar jelas di konteks). Hanya kembalikan teks transkrip yang sudah rapi tanpa kata pengantar.`,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      });

      res.json({
        refinedTranscript: (response.text ?? transcript).trim(),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Gagal merapikan transkrip AI.";
      console.error("[/api/refine-transcript] Error:", message);
      res.status(500).json({ error: message });
    }
  });

  // Smart AI Meeting Copilot Q&A using gemini-4-hydrogen
  app.post("/api/ask-meeting", async (req, res) => {
    try {
      const { question, title, summary, keyPoints, decisions, actionItems, transcript, history } =
        req.body as {
          question?: string;
          title?: string;
          summary?: string;
          keyPoints?: string[];
          decisions?: string[];
          actionItems?: Array<{ task?: string; assignee?: string; dueDate?: string; completed?: boolean }>;
          transcript?: string;
          history?: Array<{ role: "user" | "assistant"; text: string }>;
        };

      if (!question || !question.trim()) {
        res.status(400).json({ error: "Pertanyaan untuk Asisten AI tidak boleh kosong." });
        return;
      }

      const contextParts = [
        `Judul Rapat: ${title || "Rapat Tanpa Judul"}`,
        summary ? `Ringkasan: ${summary}` : "",
        keyPoints?.length ? `Poin Utama:\n- ${keyPoints.join("\n- ")}` : "",
        decisions?.length ? `Keputusan:\n- ${decisions.join("\n- ")}` : "",
        actionItems?.length
          ? `Tindak Lanjut:\n${actionItems
              .map(
                (a) =>
                  `- [${a.completed ? "Selesai" : "Belum"}] ${a.task} (PJ: ${a.assignee || "-"}, Target: ${a.dueDate || "-"})`
              )
              .join("\n")}`
          : "",
        transcript ? `Transkrip Rapat:\n${transcript.slice(0, 24000)}` : "",
      ]
        .filter(Boolean)
        .join("\n\n");

      if (contextParts.length < 25) {
        res.status(400).json({
          error: "Catatan atau transkrip rapat masih kosong. Rekam atau tulis catatan terlebih dahulu.",
        });
        return;
      }

      const historyBlock =
        Array.isArray(history) && history.length > 0
          ? `\nRiwayat Percakapan Sebelumnya:\n${history
              .slice(-6)
              .map((h) => `${h.role === "user" ? "Pengguna" : "Notulis AI"}: ${h.text}`)
              .join("\n")}\n`
          : "";

      const ai = createGeminiClient();
      const response = await ai.models.generateContent({
        model: "gemini-4-hydrogen",
        contents: `${contextParts}\n${historyBlock}\nPertanyaan Pengguna:\n${question.trim()}`,
        config: {
          systemInstruction:
            "Anda adalah Notulis AI Copilot, asisten eksekutif cerdas untuk catatan rapat. Jawab pertanyaan pengguna secara langsung, akurat, terstruktur (gunakan poin jika membantu), dan hanya berdasar pada data rapat yang diberikan. Jika informasi tidak disebutkan di rapat, nyatakan dengan jujur. Gunakan Bahasa Indonesia yang profesional kecuali pengguna bertanya dalam bahasa lain.",
          thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
        },
      });

      res.json({
        answer: (response.text ?? "Maaf, tidak ada jawaban yang dihasilkan.").trim(),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Gagal memproses pertanyaan AI.";
      console.error("[/api/ask-meeting] Error:", message);
      res.status(500).json({ error: message });
    }
  });

  // Spoken AI Meeting Briefing (TTS) using gemini-3.8-flash-lite-tts
  app.post("/api/tts-briefing", async (req, res) => {
    try {
      const { text, title, language } = req.body as {
        text?: string;
        title?: string;
        language?: string;
      };

      const sourceText = (text ?? "").trim();
      if (sourceText.length < 10) {
        res.status(400).json({
          error: "Ringkasan atau catatan masih terlalu singkat untuk dibacakan oleh AI.",
        });
        return;
      }

      const speechScript = `${title ? `Briefing rapat ${title}. ` : ""}${sourceText.slice(0, 2200)}`;
      const styleHint =
        language === "en"
          ? "Clear, warm, concise executive briefing voice"
          : "Jelas, hangat, dan profesional dalam Bahasa Indonesia seperti penyaji ringkasan eksekutif";

      const audioAi = createAudioGeminiClient();
      const voiceLang = language === "en" ? "en-US" : "id-ID";
      const interaction = await audioAi.interactions.create({
        model: "gemini-3.8-flash-lite-tts",
        input: [
          {
            type: "text",
            text: speechScript,
            annotations: [
              {
                type: "speech_metadata",
                style: styleHint,
              },
            ],
          },
        ],
        response_format: { type: "audio" },
        generation_config: {
          speech_config: [
            {
              language: voiceLang,
              voice: "Kore",
            },
          ],
        },
        store: false,
      });

      const base64Audio = interaction.output_audio?.data;
      if (!base64Audio) {
        throw new Error("Model suara AI tidak mengembalikan audio.");
      }

      res.json({
        audioBase64: base64Audio,
        mimeType: interaction.output_audio?.mime_type || "audio/wav",
      });
    } catch (err) {
      const message = formatGeminiError(err, "Gagal membuat briefing suara AI.");
      console.error("[/api/tts-briefing] Error:", message);
      res.status(500).json({ error: message });
    }
  });

  // Studio Notulis AI: Multi-format official minutes kit via Interactions API (gemini-helium)
  app.post("/api/notulis-kit", async (req, res) => {
    try {
      const {
        title,
        meetingDate,
        locationLabel,
        documentNumber,
        chairperson,
        notulisName,
        participants,
        summary,
        keyPoints,
        decisions,
        actionItems,
        transcript,
        language,
      } = req.body as {
        title?: string;
        meetingDate?: string;
        locationLabel?: string;
        documentNumber?: string;
        chairperson?: string;
        notulisName?: string;
        participants?: string[];
        summary?: string;
        keyPoints?: string[];
        decisions?: string[];
        actionItems?: Array<{
          task?: string;
          assignee?: string;
          dueDate?: string;
          completed?: boolean;
        }>;
        transcript?: string;
        language?: string;
      };

      const contextParts = [
        `Judul Rapat: ${title || "Rapat Tanpa Judul"}`,
        documentNumber ? `Nomor Dokumen: ${documentNumber}` : "",
        meetingDate
          ? `Tanggal & Waktu: ${new Date(meetingDate).toLocaleString("id-ID", {
              dateStyle: "full",
              timeStyle: "short",
            })}`
          : "",
        locationLabel ? `Lokasi / Media: ${locationLabel}` : "",
        chairperson ? `Pimpinan Rapat: ${chairperson}` : "",
        notulisName ? `Notulis: ${notulisName}` : "",
        participants?.length ? `Peserta Hadir: ${participants.join(", ")}` : "",
        summary ? `Ringkasan:\n${summary}` : "",
        keyPoints?.length ? `Pokok Pembahasan:\n- ${keyPoints.join("\n- ")}` : "",
        decisions?.length ? `Keputusan:\n- ${decisions.join("\n- ")}` : "",
        actionItems?.length
          ? `Tindak Lanjut:\n${actionItems
              .map(
                (a) =>
                  `- [${a.completed ? "Selesai" : "Berjalan"}] ${a.task || "-"} (PJ: ${a.assignee || "Tim"}, Target: ${a.dueDate || "-"})`
              )
              .join("\n")}`
          : "",
        transcript ? `Transkrip / Catatan:\n${transcript.slice(0, 18000)}` : "",
      ]
        .filter(Boolean)
        .join("\n\n");

      const contentCheck = `${summary || ""}${transcript || ""}${(keyPoints || []).join("")}${(decisions || []).join("")}`.trim();
      if (contentCheck.length < 15) {
        res.status(400).json({
          error: "Catatan atau transkrip rapat terlalu singkat untuk dibuatkan paket notula (minimal 15 karakter).",
        });
        return;
      }

      const targetLang = language === "en" ? "English" : "Bahasa Indonesia";
      const ai = createGeminiClient();
      const interaction = await ai.interactions.create({
        model: "gemini-helium",
        input: `Buatkan paket notula resmi lengkap multi-format dari data rapat berikut:\n\n${contextParts}`,
        system_instruction: `Anda adalah sekretaris eksekutif dan notulis profesional berpengalaman. Susun 4 keluaran siap pakai dalam ${targetLang} berdasarkan fakta rapat yang diberikan (jangan mengarang angka atau nama fiktif):
1. emailSubject: subjek email tindak lanjut yang jelas dan ringkas.
2. emailBody: badan email profesional siap kirim (salam, ringkasan singkat, keputusan utama, daftar tindak lanjut beserta PJ & target, penutup).
3. whatsappSummary: ringkasan rapi untuk grup WhatsApp/Slack menggunakan penekanan *tebal* secukupnya dan poin singkat yang mudah dipindai di layar HP.
4. formalMemo: draf berita acara / memo resmi notulensi rapat bergaya surat instansi/perusahaan yang tertib (identitas rapat, pokok pembahasan, keputusan rapat, rencana tindak lanjut, penutup).
5. followUpTitle: judul rapat lanjutan yang disarankan.
6. followUpAgenda: 3 sampai 5 poin agenda rapat berikutnya berdasarkan tindak lanjut dan hal yang masih terbuka.`,
        generation_config: { thinking_level: "low" },
        store: false,
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: {
            type: "object",
            properties: {
              emailSubject: { type: "string" },
              emailBody: { type: "string" },
              whatsappSummary: { type: "string" },
              formalMemo: { type: "string" },
              followUpTitle: { type: "string" },
              followUpAgenda: {
                type: "array",
                items: { type: "string" },
              },
            },
            required: [
              "emailSubject",
              "emailBody",
              "whatsappSummary",
              "formalMemo",
              "followUpTitle",
              "followUpAgenda",
            ],
          },
        },
      });

      const parsed = safeParseAiJson<Record<string, unknown>>(interaction.output_text);
      res.json({
        generatedAtIso: new Date().toISOString(),
        emailSubject: String(parsed.emailSubject || ""),
        emailBody: String(parsed.emailBody || ""),
        whatsappSummary: String(parsed.whatsappSummary || ""),
        formalMemo: String(parsed.formalMemo || ""),
        followUpTitle: String(parsed.followUpTitle || `Tindak Lanjut: ${title || "Rapat"}`),
        followUpAgenda: Array.isArray(parsed.followUpAgenda)
          ? parsed.followUpAgenda.map(String).filter(Boolean)
          : [],
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Gagal membuat paket notula resmi AI.";
      console.error("[/api/notulis-kit] Error:", message);
      res.status(500).json({ error: message });
    }
  });

  // Multi-language official minutes translator via Interactions API (gemini-helium)
  app.post("/api/translate-minutes", async (req, res) => {
    try {
      const { title, summary, keyPoints, decisions, actionItems, targetLanguage } =
        req.body as {
          title?: string;
          summary?: string;
          keyPoints?: string[];
          decisions?: string[];
          actionItems?: Array<{ task?: string; assignee?: string; dueDate?: string }>;
          targetLanguage?: string;
        };

      const langNameMap: Record<string, string> = {
        id: "Bahasa Indonesia",
        en: "English",
        ja: "Japanese (日本語)",
        zh: "Simplified Chinese (中文)",
        ko: "Korean (한국어)",
        ar: "Arabic (العربية)",
        es: "Spanish (Español)",
        fr: "French (Français)",
        de: "German (Deutsch)",
      };
      const targetCode = targetLanguage && langNameMap[targetLanguage] ? targetLanguage : "en";
      const targetName = langNameMap[targetCode];

      const hasSource = Boolean(
        (summary && summary.trim().length > 5) ||
          (keyPoints && keyPoints.length > 0) ||
          (decisions && decisions.length > 0) ||
          (actionItems && actionItems.length > 0)
      );
      if (!hasSource) {
        res.status(400).json({
          error: "Buat Ringkasan AI atau isi poin/keputusan terlebih dahulu sebelum menerjemahkan notulensi.",
        });
        return;
      }

      const ai = createGeminiClient();
      const interaction = await ai.interactions.create({
        model: "gemini-helium",
        input: JSON.stringify({
          title: title || "Meeting Minutes",
          summary: summary || "",
          keyPoints: keyPoints || [],
          decisions: decisions || [],
          actionItems: (actionItems || []).map((a) => ({
            task: a.task || "",
            assignee: a.assignee || "Tim",
            dueDate: a.dueDate || "-",
          })),
        }),
        system_instruction: `Terjemahkan objek JSON notulensi rapat ini secara akurat, formal, dan alami ke dalam ${targetName}. Pertahankan nama orang/penanggung jawab dan tanggal/angka asli, tetapi terjemahkan judul, ringkasan, poin pembahasan, keputusan, dan deskripsi tugas.`,
        generation_config: { thinking_level: "low" },
        store: false,
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: {
            type: "object",
            properties: {
              title: { type: "string" },
              summary: { type: "string" },
              keyPoints: { type: "array", items: { type: "string" } },
              decisions: { type: "array", items: { type: "string" } },
              actionItems: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    task: { type: "string" },
                    assignee: { type: "string" },
                    dueDate: { type: "string" },
                  },
                  required: ["task", "assignee", "dueDate"],
                },
              },
            },
            required: ["title", "summary", "keyPoints", "decisions", "actionItems"],
          },
        },
      });

      const parsed = safeParseAiJson<Record<string, unknown>>(interaction.output_text);
      res.json({
        targetLanguage: targetCode,
        targetLanguageName: targetName,
        title: String(parsed.title || title || ""),
        summary: String(parsed.summary || ""),
        keyPoints: Array.isArray(parsed.keyPoints) ? parsed.keyPoints.map(String) : [],
        decisions: Array.isArray(parsed.decisions) ? parsed.decisions.map(String) : [],
        actionItems: Array.isArray(parsed.actionItems)
          ? (parsed.actionItems as Array<Record<string, unknown>>).map((a) => ({
              task: String(a.task || ""),
              assignee: String(a.assignee || "-"),
              dueDate: String(a.dueDate || "-"),
            }))
          : [],
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Gagal menerjemahkan notulensi rapat.";
      console.error("[/api/translate-minutes] Error:", message);
      res.status(500).json({ error: message });
    }
  });

  // Advanced 3D Decision Graph & Contradiction/Commitment Audit via Interactions API (gemini-4-hydrogen)
  app.post("/api/decision-graph", async (req, res) => {
    try {
      const {
        title,
        summary,
        keyPoints,
        decisions,
        actionItems,
        participants,
        transcript,
        language,
      } = req.body as {
        title?: string;
        summary?: string;
        keyPoints?: string[];
        decisions?: string[];
        actionItems?: Array<{
          task?: string;
          assignee?: string;
          dueDate?: string;
          completed?: boolean;
        }>;
        participants?: string[];
        transcript?: string;
        language?: string;
      };

      const contextParts = [
        `Judul Rapat: ${title || "Rapat Tanpa Judul"}`,
        participants?.length ? `Peserta: ${participants.join(", ")}` : "",
        summary ? `Ringkasan:\n${summary}` : "",
        keyPoints?.length ? `Poin Utama:\n- ${keyPoints.join("\n- ")}` : "",
        decisions?.length ? `Keputusan:\n- ${decisions.join("\n- ")}` : "",
        actionItems?.length
          ? `Tindak Lanjut:\n${actionItems
              .map(
                (a) =>
                  `- [${a.completed ? "Selesai" : "Belum"}] ${a.task || "-"} (PJ: ${a.assignee || "-"}, Tenggat: ${a.dueDate || "-"})`
              )
              .join("\n")}`
          : "",
        transcript ? `Transkrip Rapat:\n${transcript.slice(0, 22000)}` : "",
      ]
        .filter(Boolean)
        .join("\n\n");

      const contentCheck = `${summary || ""}${transcript || ""}${(keyPoints || []).join("")}${(decisions || []).join("")}`.trim();
      if (contentCheck.length < 15) {
        res.status(400).json({
          error: "Catatan atau transkrip minimal 15 karakter diperlukan untuk memindai Peta Keputusan 3D.",
        });
        return;
      }

      const targetLang = language === "en" ? "English" : "Bahasa Indonesia";
      const ai = createGeminiClient();
      const interaction = await ai.interactions.create({
        model: "gemini-4-hydrogen",
        input: `Lakukan audit mendalam dan bangun struktur Peta Keputusan 3D dari rapat berikut:\n\n${contextParts}`,
        system_instruction: `Anda adalah arsitek inteligensi rapat tingkat eksekutif. Analisis bukti dari rapat dan hasilkan JSON dalam ${targetLang}:
1. alignmentScore (0-100): seberapa selaras keputusan, pemilik tugas, dan tenggat waktu.
2. urgencyLevel: salah satu dari "Rendah", "Sedang", "Tinggi", "Kritis".
3. executiveInsight: 2 kalimat ringkasan strategis paling tajam tentang arah dan risiko rapat ini.
4. nodes (6 sampai 14 simpul): gunakan id unik singkat ("n1", "n2", ...), label maksimal 34 karakter, type salah satu dari "topic" | "decision" | "action" | "risk" | "speaker", detail penjelasan singkat berbasis fakta rapat, owner (jika ada), priority ("Tinggi" | "Sedang" | "Rendah").
5. links: minimal 5 hubungan bermakna antar id simpul (source, target, relation singkat 1-3 kata seperti "memicu", "memutuskan", "menghambat", "ditugaskan ke", "mendukung"). Pastikan source dan target cocok persis dengan id yang ada di nodes.
6. contradictionsAndGaps (1 sampai 5 item): deteksi komitmen kabur (tanpa tenggat/PJ), potensi konflik/kontradiksi antar poin, atau risiko tersembunyi. Masing-masing punya severity ("Kritis" | "Sedang" | "Rendah"), title, evidence, recommendation.
7. strategicQuestions (2 sampai 4 pertanyaan lanjutan tajam untuk pimpinan rapat).`,
        generation_config: { thinking_level: "medium" },
        store: false,
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: {
            type: "object",
            properties: {
              alignmentScore: { type: "integer" },
              urgencyLevel: { type: "string" },
              executiveInsight: { type: "string" },
              nodes: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    id: { type: "string" },
                    label: { type: "string" },
                    type: { type: "string" },
                    detail: { type: "string" },
                    owner: { type: "string" },
                    priority: { type: "string" },
                  },
                  required: ["id", "label", "type", "detail", "priority"],
                },
              },
              links: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    source: { type: "string" },
                    target: { type: "string" },
                    relation: { type: "string" },
                  },
                  required: ["source", "target", "relation"],
                },
              },
              contradictionsAndGaps: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    severity: { type: "string" },
                    title: { type: "string" },
                    evidence: { type: "string" },
                    recommendation: { type: "string" },
                  },
                  required: ["severity", "title", "evidence", "recommendation"],
                },
              },
              strategicQuestions: {
                type: "array",
                items: { type: "string" },
              },
            },
            required: [
              "alignmentScore",
              "urgencyLevel",
              "executiveInsight",
              "nodes",
              "links",
              "contradictionsAndGaps",
              "strategicQuestions",
            ],
          },
        },
      });

      const parsed = safeParseAiJson<Record<string, unknown>>(interaction.output_text);
      const validTypes = new Set(["topic", "decision", "action", "risk", "speaker"]);
      const validPriorities = new Set(["Tinggi", "Sedang", "Rendah"]);
      const validUrgency = new Set(["Rendah", "Sedang", "Tinggi", "Kritis"]);
      const validSeverity = new Set(["Kritis", "Sedang", "Rendah"]);

      const rawNodes = Array.isArray(parsed.nodes)
        ? (parsed.nodes as Array<Record<string, unknown>>)
        : [];
      const nodes = rawNodes.slice(0, 16).map((n, idx) => ({
        id: String(n.id || `n${idx + 1}`),
        label: String(n.label || `Simpul ${idx + 1}`).slice(0, 40),
        type: (validTypes.has(String(n.type)) ? String(n.type) : "topic") as
          | "topic"
          | "decision"
          | "action"
          | "risk"
          | "speaker",
        detail: String(n.detail || ""),
        owner: n.owner ? String(n.owner) : undefined,
        priority: (validPriorities.has(String(n.priority)) ? String(n.priority) : "Sedang") as
          | "Tinggi"
          | "Sedang"
          | "Rendah",
      }));

      const nodeIds = new Set(nodes.map((n) => n.id));
      const rawLinks = Array.isArray(parsed.links)
        ? (parsed.links as Array<Record<string, unknown>>)
        : [];
      const links = rawLinks
        .filter((l) => nodeIds.has(String(l.source)) && nodeIds.has(String(l.target)) && l.source !== l.target)
        .map((l) => ({
          source: String(l.source),
          target: String(l.target),
          relation: String(l.relation || "terkait").slice(0, 28),
        }));

      const scoreNum = Number(parsed.alignmentScore);
      const alignmentScore = Number.isFinite(scoreNum)
        ? Math.max(0, Math.min(100, Math.round(scoreNum)))
        : 72;

      const rawGaps = Array.isArray(parsed.contradictionsAndGaps)
        ? (parsed.contradictionsAndGaps as Array<Record<string, unknown>>)
        : [];
      const contradictionsAndGaps = rawGaps.map((g) => ({
        severity: (validSeverity.has(String(g.severity)) ? String(g.severity) : "Sedang") as
          | "Kritis"
          | "Sedang"
          | "Rendah",
        title: String(g.title || "Catatan Evaluasi"),
        evidence: String(g.evidence || ""),
        recommendation: String(g.recommendation || ""),
      }));

      res.json({
        generatedAtIso: new Date().toISOString(),
        alignmentScore,
        urgencyLevel: validUrgency.has(String(parsed.urgencyLevel))
          ? String(parsed.urgencyLevel)
          : "Sedang",
        executiveInsight: String(parsed.executiveInsight || ""),
        nodes,
        links,
        contradictionsAndGaps,
        strategicQuestions: Array.isArray(parsed.strategicQuestions)
          ? parsed.strategicQuestions.map(String).filter(Boolean)
          : [],
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Gagal memindai Peta Keputusan 3D AI.";
      console.error("[/api/decision-graph] Error:", message);
      res.status(500).json({ error: message });
    }
  });

  // Live periodic mini-summary while a conversation is actively being recorded
  app.post("/api/live-mini-summary", async (req, res) => {
    try {
      const { transcript, title, language } = req.body as {
        transcript?: string;
        title?: string;
        language?: string;
      };
      const cleaned = (transcript ?? "").trim();
      if (cleaned.length < 30) {
        res.status(400).json({
          error: "Transkrip percakapan minimal 30 karakter untuk membuat ringkasan sementara.",
        });
        return;
      }

      const targetLang = language === "en" ? "English" : "Bahasa Indonesia";
      const ai = createGeminiClient();
      const interaction = await ai.interactions.create({
        model: "gemini-helium",
        input: `Judul: ${title || "Percakapan Rapat"}\n\nPotongan Transkrip Sejauh Ini:\n${cleaned.slice(-10000)}`,
        system_instruction: `Anda adalah pencatat cepat percakapan langsung. Buat ringkasan sementara yang sangat padat dan mudah dipindai dalam ${targetLang}:
- headline: 1 kalimat pendek inti pembicaraan saat ini.
- bullets: 2 sampai 4 poin penting terbaru (fakta/keputusan sementara).
- openQuestion: 1 hal yang masih terbuka atau perlu diperjelas (kosongkan string "" jika tidak ada).`,
        generation_config: { thinking_level: "low" },
        store: false,
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: {
            type: "object",
            properties: {
              headline: { type: "string" },
              bullets: { type: "array", items: { type: "string" } },
              openQuestion: { type: "string" },
            },
            required: ["headline", "bullets", "openQuestion"],
          },
        },
      });

      const parsed = safeParseAiJson<Record<string, unknown>>(interaction.output_text);
      res.json({
        generatedAtIso: new Date().toISOString(),
        headline: String(parsed.headline || ""),
        bullets: Array.isArray(parsed.bullets)
          ? parsed.bullets.map(String).filter(Boolean).slice(0, 4)
          : [],
        openQuestion: String(parsed.openQuestion || ""),
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Gagal memperbarui ringkasan sementara AI.";
      console.error("[/api/live-mini-summary] Error:", message);
      res.status(500).json({ error: message });
    }
  });

  // Server-side background job runner (continues running even if user closes app window on Node host)
  const backgroundJobs = new Map<
    string,
    {
      jobId: string;
      meetingId: string;
      kind?: "summarize" | "analyze";
      status: "running" | "done" | "error";
      result?: unknown;
      error?: string;
      createdAt: number;
    }
  >();

  async function runRecordingAnalysis(params: {
    transcript?: string;
    title?: string;
    durationSeconds?: number;
    language?: string;
    audioBase64?: string;
    mimeType?: string;
  }) {
    const ai = createGeminiClient();
    let workingTranscript = (params.transcript ?? "").trim();
    const hasAudio = Boolean(params.audioBase64 && params.mimeType);

    const cleanMime = normalizeAudioMimeType(params.mimeType);

    if (hasAudio && workingTranscript.length < 20) {
      const audioAi = createAudioGeminiClient();
      const transcribeInteraction = await audioAi.interactions.create({
        model: "gemini-3.5-transcribe",
        input: [
          {
            type: "audio",
            data: params.audioBase64 as string,
            mime_type: cleanMime,
          },
          {
            type: "text",
            text: "Transkripsikan rekaman rapat ini secara akurat dalam bahasa aslinya dengan tanda baca yang rapi dan pemisahan pembicara bila terdengar.",
          },
        ],
        store: false,
      });
      const transcribed = (transcribeInteraction.output_text ?? "").trim();
      if (transcribed) {
        workingTranscript = transcribed;
      }
    }

    if (workingTranscript.length < 10 && !hasAudio) {
      throw new Error("Rekaman audio atau transkrip minimal 10 karakter diperlukan untuk evaluasi.");
    }

    const words = workingTranscript ? workingTranscript.split(/\s+/).filter(Boolean).length : 0;
    const durationMin = Math.max(0.25, (params.durationSeconds ?? 0) / 60);
    const computedWpm = words > 0 ? Math.min(260, Math.max(40, Math.round(words / durationMin))) : 120;
    const targetLang = params.language === "en" ? "English" : "Bahasa Indonesia";

    const analysisPrompt = `Evaluasi dan analisa rekaman rapat berikut secara mendalam dan objektif dalam ${targetLang}.
Judul rapat: ${params.title || "Rapat Tanpa Judul"}
Durasi tercatat: ${Math.round(params.durationSeconds ?? 0)} detik
Jumlah kata terdeteksi: ${words} kata (estimasi tempo ${computedWpm} kata/menit)

Transkrip / Catatan:
${workingTranscript || "(Gunakan audio terlampir sebagai sumber utama evaluasi.)"}

Tugas Anda:
1. Nilai efektivitas rapat (effectivenessScore 0-100), kejelasan komunikasi & artikulasi (clarityScore 0-100), serta ketajaman rencana tindak lanjut (actionabilityScore 0-100).
2. Tentukan sentimen dominan rapat (misalnya "Positif & Produktif", "Netral & Informatif", "Kritis / Perlu Perhatian", atau "Tegang / Konflik") serta label kecepatan bicara (pacingLabel).
3. Berikan executiveVerdict (2-3 kalimat evaluasi tajam), strengths (poin keunggulan), improvements (saran perbaikan konkret), dan risksAndBlockers (hambatan, pertanyaan belum terjawab, atau risiko yang terdeteksi).
4. Pecah distribusi topik utama (topicBreakdown dengan persentase sharePercent yang totalnya mendekati 100 dan tone per topik) serta kontribusi pembicara/peran (speakerHighlights).`;

    const analysisConfig = {
      systemInstruction: `Anda adalah analis kualitas rapat & komunikasi eksekutif berbasis AI. Berikan evaluasi jujur, berbasis bukti dari rekaman/transkrip, tidak mengada-ada, dan menggunakan ${targetLang}.`,
      thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
      responseMimeType: "application/json" as const,
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          effectivenessScore: { type: Type.INTEGER },
          clarityScore: { type: Type.INTEGER },
          actionabilityScore: { type: Type.INTEGER },
          sentiment: { type: Type.STRING },
          pacingLabel: { type: Type.STRING },
          executiveVerdict: { type: Type.STRING },
          strengths: { type: Type.ARRAY, items: { type: Type.STRING } },
          improvements: { type: Type.ARRAY, items: { type: Type.STRING } },
          risksAndBlockers: { type: Type.ARRAY, items: { type: Type.STRING } },
          topicBreakdown: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                topic: { type: Type.STRING },
                sharePercent: { type: Type.INTEGER },
                tone: { type: Type.STRING },
              },
            },
          },
          speakerHighlights: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                label: { type: Type.STRING },
                contributionFocus: { type: Type.STRING },
                sharePercent: { type: Type.INTEGER },
              },
            },
          },
        },
      },
    };

    let response;
    if (hasAudio) {
      try {
        response = await ai.models.generateContent({
          model: "gemini-4-hydrogen",
          contents: {
            parts: [
              {
                inlineData: {
                  mimeType: cleanMime,
                  data: params.audioBase64 as string,
                },
              },
              { text: analysisPrompt },
            ],
          },
          config: analysisConfig,
        });
      } catch (audioErr) {
        if (workingTranscript.length >= 10) {
          response = await ai.models.generateContent({
            model: "gemini-4-hydrogen",
            contents: analysisPrompt,
            config: analysisConfig,
          });
        } else {
          throw audioErr;
        }
      }
    } else {
      response = await ai.models.generateContent({
        model: "gemini-4-hydrogen",
        contents: analysisPrompt,
        config: analysisConfig,
      });
    }

    const parsed = safeParseAiJson<Record<string, unknown>>(response.text);
    const clampScore = (val: unknown) => {
      const n = Number(val);
      if (Number.isNaN(n)) return 70;
      return Math.max(0, Math.min(100, Math.round(n)));
    };

    const analysis = {
      analyzedAtIso: new Date().toISOString(),
      sourceType: hasAudio ? ("audio+transcript" as const) : ("transcript" as const),
      effectivenessScore: clampScore(parsed.effectivenessScore),
      clarityScore: clampScore(parsed.clarityScore),
      actionabilityScore: clampScore(parsed.actionabilityScore),
      sentiment: String(parsed.sentiment || "Netral & Informatif"),
      pacingLabel: String(parsed.pacingLabel || `Seimbang (${computedWpm} kata/menit)`),
      wordCount: words,
      estimatedWpm: computedWpm,
      executiveVerdict: String(parsed.executiveVerdict || ""),
      strengths: Array.isArray(parsed.strengths) ? parsed.strengths.map(String) : [],
      improvements: Array.isArray(parsed.improvements) ? parsed.improvements.map(String) : [],
      risksAndBlockers: Array.isArray(parsed.risksAndBlockers)
        ? parsed.risksAndBlockers.map(String)
        : [],
      topicBreakdown: Array.isArray(parsed.topicBreakdown)
        ? (parsed.topicBreakdown as Array<Record<string, unknown>>).map((t) => ({
            topic: String(t.topic || "Topik Umum"),
            sharePercent: Math.max(1, Math.min(100, Math.round(Number(t.sharePercent) || 25))),
            tone: String(t.tone || "Informatif"),
          }))
        : [],
      speakerHighlights: Array.isArray(parsed.speakerHighlights)
        ? (parsed.speakerHighlights as Array<Record<string, unknown>>).map((s) => ({
            label: String(s.label || "Pembicara"),
            contributionFocus: String(s.contributionFocus || "Pembahasan utama"),
            sharePercent: Math.max(1, Math.min(100, Math.round(Number(s.sharePercent) || 50))),
          }))
        : [],
    };

    return {
      analysis,
      transcribedText:
        hasAudio && workingTranscript !== (params.transcript ?? "").trim()
          ? workingTranscript
          : undefined,
    };
  }

  app.post("/api/analyze-recording", async (req, res) => {
    try {
      const body = req.body as {
        transcript?: string;
        title?: string;
        durationSeconds?: number;
        language?: string;
        audioBase64?: string;
        mimeType?: string;
      };
      const result = await runRecordingAnalysis(body);
      res.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Gagal mengevaluasi rekaman.";
      console.error("[/api/analyze-recording] Error:", message);
      res.status(400).json({ error: message });
    }
  });

  app.post("/api/background/analyze-job", async (req, res) => {
    const body = req.body as {
      meetingId?: string;
      transcript?: string;
      title?: string;
      durationSeconds?: number;
      language?: string;
      audioBase64?: string;
      mimeType?: string;
    };

    if (
      !body.meetingId ||
      ((!body.transcript || body.transcript.trim().length < 10) &&
        !(body.audioBase64 && body.mimeType))
    ) {
      res.status(400).json({
        error: "Sertakan rekaman audio atau transkrip minimal 10 karakter untuk dianalisa.",
      });
      return;
    }

    const jobId = `job_an_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

    if (isServerless) {
      try {
        const result = await runRecordingAnalysis(body);
        res.json({ jobId, meetingId: body.meetingId, kind: "analyze", status: "done", result });
      } catch (err) {
        const message = err instanceof Error ? err.message : "Gagal mengevaluasi rekaman.";
        res.status(500).json({ jobId, meetingId: body.meetingId, kind: "analyze", status: "error", error: message });
      }
      return;
    }

    backgroundJobs.set(jobId, {
      jobId,
      meetingId: body.meetingId,
      kind: "analyze",
      status: "running",
      createdAt: Date.now(),
    });

    void (async () => {
      try {
        const result = await runRecordingAnalysis(body);
        backgroundJobs.set(jobId, {
          jobId,
          meetingId: body.meetingId as string,
          kind: "analyze",
          status: "done",
          result,
          createdAt: Date.now(),
        });
      } catch (err) {
        backgroundJobs.set(jobId, {
          jobId,
          meetingId: body.meetingId as string,
          kind: "analyze",
          status: "error",
          error: err instanceof Error ? err.message : "Gagal mengevaluasi rekaman.",
          createdAt: Date.now(),
        });
      }
    })();

    res.status(202).json({ jobId, meetingId: body.meetingId, kind: "analyze", status: "running" });
  });

  app.post("/api/background/summarize-job", async (req, res) => {
    const { meetingId, transcript, title, outputLanguage } = req.body as {
      meetingId?: string;
      transcript?: string;
      title?: string;
      outputLanguage?: string;
    };

    if (!meetingId || !transcript || transcript.trim().length < 10) {
      res.status(400).json({
        error: "Transkrip atau catatan rapat terlalu singkat untuk diringkas (minimal 10 karakter).",
      });
      return;
    }

    const jobId = `job_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

    if (isServerless) {
      try {
        const parsed = await runSummarize({ transcript, title, outputLanguage });
        res.json({ jobId, meetingId, kind: "summarize", status: "done", result: parsed });
      } catch (err) {
        const message = err instanceof Error ? err.message : "Gagal membuat ringkasan AI.";
        res.status(500).json({ jobId, meetingId, kind: "summarize", status: "error", error: message });
      }
      return;
    }

    backgroundJobs.set(jobId, {
      jobId,
      meetingId,
      kind: "summarize",
      status: "running",
      createdAt: Date.now(),
    });

    void (async () => {
      try {
        const parsed = await runSummarize({ transcript, title, outputLanguage });
        backgroundJobs.set(jobId, {
          jobId,
          meetingId,
          kind: "summarize",
          status: "done",
          result: parsed,
          createdAt: Date.now(),
        });
      } catch (err) {
        backgroundJobs.set(jobId, {
          jobId,
          meetingId,
          kind: "summarize",
          status: "error",
          error: err instanceof Error ? err.message : "Gagal membuat ringkasan AI.",
          createdAt: Date.now(),
        });
      }
    })();

    res.status(202).json({ jobId, meetingId, kind: "summarize", status: "running" });
  });

  app.get("/api/background/jobs/:jobId", (req, res) => {
    const job = backgroundJobs.get(req.params.jobId);
    if (!job) {
      res.status(404).json({ error: "Pekerjaan latar belakang tidak ditemukan." });
      return;
    }
    res.json(job);
  });

  // Ensure body-parser & unexpected API errors always return JSON (never HTML)
  app.use(
    (
      err: unknown,
      req: express.Request,
      res: express.Response,
      next: express.NextFunction
    ) => {
      if (!req.path.startsWith("/api/")) {
        next(err);
        return;
      }
      if (res.headersSent) {
        next(err);
        return;
      }
      const obj = err as { type?: string; status?: number; message?: string };
      if (obj?.type === "entity.too.large" || obj?.status === 413) {
        res.status(413).json({
          error:
            "Ukuran data audio terlalu besar untuk dikirim sekaligus. Rekam dalam bagian yang lebih pendek atau gunakan file audio lebih kecil.",
        });
        return;
      }
      if (err instanceof SyntaxError && "body" in (err as object)) {
        res.status(400).json({
          error: "Format data permintaan JSON tidak valid.",
        });
        return;
      }
      const message = formatGeminiError(err, "Terjadi kesalahan internal pada server API.");
      console.error("[API Error Middleware]", req.path, message);
      res.status(obj?.status && obj.status >= 400 && obj.status < 600 ? obj.status : 500).json({
        error: message,
      });
    }
  );

  return app;
}
