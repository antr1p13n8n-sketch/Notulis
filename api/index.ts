import type { IncomingMessage, ServerResponse } from "node:http";
import type { Express } from "express";
import { createApiApp } from "../server/createApiApp.js";

let appInstance: Express | null = null;
let initError: string | null = null;

function getApp(): Express | null {
  if (appInstance) return appInstance;
  try {
    appInstance = createApiApp({ serverless: true });
    initError = null;
    return appInstance;
  } catch (err) {
    initError =
      err instanceof Error ? err.message : "Gagal menginisialisasi server API.";
    console.error("[/api/index] Init error:", initError, err);
    return null;
  }
}

function sendJsonError(res: ServerResponse, statusCode: number, message: string) {
  if (res.headersSent || res.writableEnded) return;
  res.statusCode = statusCode;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(JSON.stringify({ error: message }));
}

export default function handler(req: IncomingMessage, res: ServerResponse) {
  const app = getApp();
  if (!app) {
    sendJsonError(
      res,
      500,
      initError || "Server API gagal dimulai. Periksa konfigurasi environment di Vercel."
    );
    return;
  }

  try {
    return app(req as Parameters<Express>[0], res as Parameters<Express>[1], (err?: unknown) => {
      if (err) {
        const message =
          err instanceof Error
            ? err.message
            : "Terjadi kesalahan internal pada server API.";
        console.error("[/api/index] Express error:", message, err);
        sendJsonError(res, 500, message);
        return;
      }
      if (!res.headersSent && !res.writableEnded) {
        sendJsonError(res, 404, "Endpoint API tidak ditemukan.");
      }
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Terjadi kesalahan internal pada server API.";
    console.error("[/api/index] Handler exception:", message, err);
    sendJsonError(res, 500, message);
  }
}
