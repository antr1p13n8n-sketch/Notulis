export class ApiResponseError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiResponseError";
    this.status = status;
  }
}

/**
 * Safely parses a fetch Response as JSON, converting non-JSON server errors
 * (e.g., 413 Payload Too Large plain text, 502/504 HTML gateway timeouts, empty bodies)
 * into clear Indonesian Error messages instead of raw SyntaxError JSON crashes.
 */
export async function safeParseJsonResponse<T = Record<string, unknown>>(
  response: Response,
  fallbackError = "Server mengembalikan respons yang tidak valid."
): Promise<T> {
  const rawText = await response.text();
  const trimmed = rawText.trim();

  if (!trimmed) {
    if (!response.ok) {
      throw new ApiResponseError(
        response.status === 413
          ? "Ukuran rekaman audio terlalu besar untuk diproses sekaligus. Coba rekam lebih singkat atau unggah file audio yang lebih kecil."
          : response.status === 504 || response.status === 502
            ? "Server AI membutuhkan waktu terlalu lama merespons. Silakan coba lagi."
            : `${fallbackError} (HTTP ${response.status})`,
        response.status
      );
    }
    return {} as T;
  }

  try {
    return JSON.parse(trimmed) as T;
  } catch {
    if (response.status === 413 || /request entity too large|payload too large/i.test(trimmed)) {
      throw new ApiResponseError(
        "Ukuran rekaman audio terlalu besar (melebihi batas server). Gunakan transkripsi langsung atau rekam dalam bagian yang lebih pendek.",
        413
      );
    }
    if (response.status === 504 || /gateway timeout|function_invocation_timeout/i.test(trimmed)) {
      throw new ApiResponseError(
        "Proses AI melebihi batas waktu server (timeout). Silakan coba ulangi beberapa saat lagi.",
        response.status
      );
    }
    if (
      response.status === 500 &&
      /a server error has occurred|function_invocation_failed/i.test(trimmed)
    ) {
      throw new ApiResponseError(
        "Server API sedang mengalami gangguan (HTTP 500). Pastikan aplikasi sudah di-deploy ulang dan GEMINI_API_KEY aktif di environment Vercel.",
        500
      );
    }
    if (/a server error has occurred|function_invocation_failed/i.test(trimmed)) {
      throw new ApiResponseError(
        "Server API mengalami gangguan saat memproses rekaman. Silakan coba lagi atau periksa log deployment.",
        response.status || 500
      );
    }
    if (response.status === 502 || response.status === 503) {
      throw new ApiResponseError(
        "Layanan server sedang sibuk atau memulai ulang. Silakan coba lagi.",
        response.status
      );
    }
    throw new ApiResponseError(
      `${fallbackError} (HTTP ${response.status})`,
      response.status
    );
  }
}

export function extractBaseMimeType(mimeType: string): string {
  const clean = (mimeType || "audio/webm").split(";")[0].trim().toLowerCase();
  if (!clean) return "audio/webm";
  return clean;
}
