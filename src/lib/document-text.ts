import "server-only";
import { DOCX_TYPE } from "@/lib/google-drive";

// The words in a document, for the assistant's knowledge. The assistant
// reads text, so a PDF or Word file is turned into its text once, here,
// and the text is what is stored.

/** Past this the knowledge entry is a book; the first part is kept. */
export const KNOWLEDGE_TEXT_LIMIT = 40_000;

function tidy(text: string): string {
  return text
    .replace(/^\uFEFF/, "")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, KNOWLEDGE_TEXT_LIMIT);
}

export type DocumentText = { ok: true; text: string } | { ok: false; error: string };

export async function documentText(
  bytes: Uint8Array,
  contentType: string,
  name: string
): Promise<DocumentText> {
  const type = contentType.split(";")[0].trim().toLowerCase();
  const lower = name.toLowerCase();

  try {
    if (type === "application/pdf" || lower.endsWith(".pdf")) {
      const { extractText, getDocumentProxy } = await import("unpdf");
      const pdf = await getDocumentProxy(bytes);
      const { text } = await extractText(pdf, { mergePages: true });
      const clean = tidy(text);
      if (clean.length < 20) {
        return {
          ok: false,
          error: `${name} is a scanned PDF — pictures of pages, with no text in it to read. Type the important parts into a new entry instead.`,
        };
      }
      return { ok: true, text: clean };
    }

    if (type === DOCX_TYPE || lower.endsWith(".docx")) {
      const mammoth = await import("mammoth");
      const { value } = await mammoth.extractRawText({ buffer: Buffer.from(bytes) });
      const clean = tidy(value);
      return clean ? { ok: true, text: clean } : { ok: false, error: `${name} has no text in it.` };
    }

    if (type.startsWith("text/") || type === "application/json") {
      const clean = tidy(new TextDecoder().decode(bytes));
      return clean ? { ok: true, text: clean } : { ok: false, error: `${name} is empty.` };
    }
  } catch (error) {
    console.error("Could not read a document", name, error);
    return { ok: false, error: `${name} could not be opened. It may be damaged or password-protected.` };
  }

  return {
    ok: false,
    error: `${name} cannot be read as text. Use a PDF, Word file, Google Doc or Sheet, or paste the words in.`,
  };
}
