/**
 * Turns an error from the API helpers into a sentence for people.
 *
 * Some helpers throw text such as:  Failed to create remote session: 403 {"detail": "Your role (Viewer) cannot do this."}
 * This picks out the "detail" sentence. Any other text is returned as it is.
 */
export function friendlyError(error: unknown, fallback: string): string {
  if (!(error instanceof Error) || !error.message) {
    return fallback;
  }

  const message = error.message;
  const start = message.indexOf("{");

  if (start >= 0) {
    try {
      const body = JSON.parse(message.slice(start)) as { detail?: unknown };

      if (typeof body.detail === "string" && body.detail.trim()) {
        return body.detail.trim();
      }
    } catch {
      // Not JSON: fall through and show the text as it is.
    }
  }

  return message;
}