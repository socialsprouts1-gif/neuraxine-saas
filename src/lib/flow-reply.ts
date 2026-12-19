// Reading the answers a customer submitted through a WhatsApp Flow.
//
// The payload arrives on the ordinary messages webhook as an interactive
// message, and the answers are nested two levels down as a JSON *string*.
// Treating that string as an already-parsed object is the easy mistake: it
// stringifies to "[object Object]" and the submission is lost with no error
// anywhere.

export interface FlowReply {
  /** The token we generated when sending, identifying who this is from. */
  token: string | null;
  answers: Record<string, unknown>;
}

export function readFlowReply(content: unknown): FlowReply | null {
  const reply = (content as { nfm_reply?: { response_json?: unknown } } | null)?.nfm_reply;
  if (!reply || typeof reply.response_json !== "string") return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(reply.response_json);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;

  const answers = { ...(parsed as Record<string, unknown>) };
  const token = typeof answers.flow_token === "string" ? answers.flow_token : null;
  // The token is routing, not an answer — keeping it would show up as a
  // field in the response summary.
  delete answers.flow_token;

  return { token, answers };
}

/**
 * A flow answer as a line of text.
 *
 * Checkbox groups arrive as arrays and opt-ins as booleans, so a plain
 * String() would render "true" and "a,b" — neither of which reads as an
 * answer to a person looking at the inbox.
 */
export function formatAnswer(value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  const files = uploadedFiles(value);
  if (files) return files.map((file) => file.fileName).join(", ");
  if (Array.isArray(value)) {
    return value.length > 0 ? value.map((entry) => String(entry)).join(", ") : "—";
  }
  const text = String(value).trim();
  return text || "—";
}

/** One file a customer attached through a form's upload box. */
export interface UploadedFile {
  /** WhatsApp's media id: what the file is fetched by. */
  id: string;
  fileName: string;
  mimeType: string | null;
}

/**
 * The files in an upload answer, or null when the answer is not one.
 *
 * WhatsApp hands an upload back as a list of descriptions — file name,
 * type and a media id — not the file itself. Recognised by shape rather
 * than by field name, so a form renamed after it was sent still reads.
 */
export function uploadedFiles(value: unknown): UploadedFile[] | null {
  if (!Array.isArray(value) || value.length === 0) return null;
  const files: UploadedFile[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== "object") return null;
    const record = entry as Record<string, unknown>;
    const id = typeof record.id === "string" || typeof record.id === "number" ? String(record.id) : "";
    if (!/^\d+$/.test(id)) return null;
    files.push({
      id,
      fileName:
        typeof record.file_name === "string" && record.file_name.trim()
          ? record.file_name.trim()
          : "file",
      mimeType: typeof record.mime_type === "string" ? record.mime_type : null,
    });
  }
  return files;
}

/** Every file across a submission's answers, for checking a download is one of them. */
export function allUploadedFiles(answers: Record<string, unknown> | null | undefined): UploadedFile[] {
  return Object.values(answers ?? {}).flatMap((value) => uploadedFiles(value) ?? []);
}
