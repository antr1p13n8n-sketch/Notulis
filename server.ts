import "dotenv/config";
import express from "express";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocketServer, WebSocket } from "ws";
import { GoogleGenAI, Modality, type LiveServerMessage } from "@google/genai";
import { createApiApp, createLiveGeminiClient } from "./server/createApiApp.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PRODUCTION = process.env.NODE_ENV === "production";

async function startServer() {
  const app = createApiApp({ serverless: false });
  const server = http.createServer(app);

  // WebSocket Server for Real-Time Voice Transcription via gemini-3.5-transcribe-live
  const wss = new WebSocketServer({ noServer: true });

  server.on("upgrade", (request, socket, head) => {
    const reqUrl = new URL(request.url ?? "/", `http://${request.headers.host || "localhost"}`);
    if (reqUrl.pathname === "/api/transcribe-live") {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit("connection", ws, request);
      });
    }
  });

  const BCP47_LANGUAGE_MAP: Record<string, string> = {
    id: "id-ID",
    en: "en-US",
    ja: "ja-JP",
    zh: "zh-CN",
    ko: "ko-KR",
    ar: "ar-SA",
    es: "es-ES",
    fr: "fr-FR",
    de: "de-DE",
  };

  function extractWsErrorDetail(err: unknown): string {
    if (!err) return "Koneksi transkripsi real-time terputus.";
    if (err instanceof Error) return err.message || "Koneksi transkripsi real-time terputus.";
    if (typeof err === "object") {
      const obj = err as {
        message?: string;
        reason?: string;
        error?: { message?: string };
      };
      if (obj.error?.message) return obj.error.message;
      if (obj.message) return obj.message;
      if (obj.reason) return obj.reason;
    }
    return String(err);
  }

  wss.on("connection", (clientWs: WebSocket, request: http.IncomingMessage) => {
    const reqUrl = new URL(request.url ?? "/", `http://${request.headers.host || "localhost"}`);
    const langParam = reqUrl.searchParams.get("lang") || "auto";
    const mappedLang = BCP47_LANGUAGE_MAP[langParam] || langParam;
    const languageCodes = langParam !== "auto" && mappedLang ? [mappedLang] : undefined;

    let liveSession: Awaited<ReturnType<GoogleGenAI["live"]["connect"]>> | null = null;
    let isClosed = false;
    let readySent = false;
    const pendingFrames: string[] = [];

    const sendJsonSafe = (payload: Record<string, unknown>) => {
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(JSON.stringify(payload));
      }
    };

    const emitReadyOnce = () => {
      if (!readySent && !isClosed) {
        readySent = true;
        sendJsonSafe({ type: "ready", language: langParam });
      }
    };

    // Keep client WebSocket alive through reverse proxies during silent pauses
    const heartbeatTimer = setInterval(() => {
      if (clientWs.readyState === WebSocket.OPEN) {
        try {
          clientWs.ping();
        } catch {
          // ignore
        }
      }
    }, 20_000);

    // Attach client handlers immediately so zero audio frames are dropped while Live session initializes
    clientWs.on("message", (raw) => {
      if (isClosed) return;
      try {
        const parsed = JSON.parse(raw.toString()) as { audio?: string; type?: string };
        if (parsed.type === "ping") {
          sendJsonSafe({ type: "pong" });
          return;
        }
        if (parsed.audio) {
          if (liveSession) {
            liveSession.sendRealtimeInput({
              audio: {
                data: parsed.audio,
                mimeType: "audio/pcm;rate=16000",
              },
            });
          } else {
            if (pendingFrames.length > 40) pendingFrames.shift();
            pendingFrames.push(parsed.audio);
          }
        }
      } catch (e) {
        console.error("[Live Transcribe] Invalid client frame:", e);
      }
    });

    clientWs.on("close", () => {
      isClosed = true;
      clearInterval(heartbeatTimer);
      pendingFrames.length = 0;
      if (liveSession) {
        try {
          liveSession.close();
        } catch {
          // ignore close errors
        }
        liveSession = null;
      }
    });

    const connectLive = async (useAutoLangFallback = false) => {
      const liveAi = createLiveGeminiClient();
      const transcriptionConfig =
        !useAutoLangFallback && languageCodes?.length
          ? { languageCodes }
          : {};

      return liveAi.live.connect({
        model: "gemini-3.5-transcribe-live",
        config: {
          responseModalities: [Modality.TEXT],
          inputAudioTranscription: transcriptionConfig,
        },
        callbacks: {
          onopen: () => {
            emitReadyOnce();
          },
          onmessage: (message: LiveServerMessage) => {
            if (clientWs.readyState !== WebSocket.OPEN || isClosed) return;
            const content = message.serverContent;
            if (content?.interimInputTranscription?.text) {
              sendJsonSafe({
                type: "interim",
                text: content.interimInputTranscription.text,
              });
            }
            if (content?.inputTranscription?.text) {
              sendJsonSafe({
                type: "final",
                text: content.inputTranscription.text,
              });
            }
          },
          onerror: (err: unknown) => {
            const detail = extractWsErrorDetail(err);
            console.error("[Live Transcribe] Gemini session error:", detail, err);
            if (!isClosed) {
              sendJsonSafe({
                type: "error",
                error: detail,
              });
            }
          },
          onclose: (ev?: unknown) => {
            const closeInfo = ev as { code?: number; reason?: string } | undefined;
            console.log(
              "[Live Transcribe] Gemini session closed:",
              closeInfo?.code ?? "",
              closeInfo?.reason ?? ""
            );
            if (!isClosed) {
              sendJsonSafe({
                type: "closed",
                code: closeInfo?.code,
                reason: closeInfo?.reason || "",
              });
            }
          },
        },
      });
    };

    void (async () => {
      try {
        try {
          liveSession = await connectLive(false);
        } catch (firstErr) {
          if (languageCodes?.length) {
            console.warn(
              "[Live Transcribe] Retrying with automatic language detection after error:",
              extractWsErrorDetail(firstErr)
            );
            liveSession = await connectLive(true);
          } else {
            throw firstErr;
          }
        }

        if (isClosed) {
          try {
            liveSession.close();
          } catch {
            // ignore
          }
          liveSession = null;
          return;
        }

        emitReadyOnce();
        while (pendingFrames.length > 0 && liveSession && !isClosed) {
          const audio = pendingFrames.shift();
          if (audio) {
            liveSession.sendRealtimeInput({
              audio: {
                data: audio,
                mimeType: "audio/pcm;rate=16000",
              },
            });
          }
        }
      } catch (err) {
        const msg = extractWsErrorDetail(err);
        console.error("[Live Transcribe] Init error:", msg);
        if (!isClosed) {
          sendJsonSafe({ type: "error", error: msg });
          clientWs.close();
        }
      }
    })();
  });

  // Mount Vite middleware in dev, or serve static dist in production
  if (!IS_PRODUCTION) {
    const { createServer: createViteServer } = await import("vite");
    const hmrEnabled = process.env.DISABLE_HMR !== "true";
    const vite = await createViteServer({
      plugins: !hmrEnabled
        ? [
            {
              name: "notulis-disable-hmr-ws",
              enforce: "post",
              transform(code, id) {
                if (
                  id.includes("vite/dist/client/client.mjs") ||
                  id.endsWith("/@vite/client")
                ) {
                  return code
                    .replace("await wsTransport.connect(handlers);", "return;")
                    .replace("await wsTransport.disconnect();", "return;")
                    .replace("wsTransport.send(data);", "return;");
                }
              },
            },
          ]
        : [],
      server: {
        middlewareMode: true,
        hmr: hmrEnabled,
        ws: hmrEnabled ? { server } : false,
        allowedHosts: true,
      },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, "dist");
    app.use(express.static(distDir));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distDir, "index.html"));
    });
  }

  server.listen(PORT, "0.0.0.0", () => {
    console.log(`Notulis server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
