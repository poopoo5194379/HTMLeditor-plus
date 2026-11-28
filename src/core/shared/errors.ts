export class HtmlStudioError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly details?: unknown
  ) {
    super(message);
    this.name = "HtmlStudioError";
  }
}

export const asErrorMessage = (error: unknown): string => {
  const raw = error instanceof Error ? error.message : String(error);
  const readable = raw.replace(
    /data:image\/[^\s]+/gi,
    "[embedded image data omitted]"
  );
  return readable.length > 800
    ? `${readable.slice(0, 800)}…`
    : readable;
};
