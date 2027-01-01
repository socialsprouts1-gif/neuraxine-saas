// The assistant's own photos and videos — a showroom tour, a price list,
// a demo — sent in the chat when a customer asks for them.
//
// Products already carry photos, but most businesses that want an
// assistant to "send the brochure" are not selling a catalogue, and
// making them invent a product to hang a video on was the problem. So
// each assistant keeps a small library of named sets, each with a line
// saying when it is wanted, and the model asks for one by name.
//
// Pure, so the prompt, the reading of the reply and the screen agree.

import { matchName } from "./human-chat.ts";

export type MediaKind = "image" | "video";

export interface MediaFile {
  url: string;
  kind: MediaKind;
}

export interface MediaSet {
  id: string;
  /** What the business calls it, and what the model asks for. */
  title: string;
  /** When to send it — read by the model, never by the customer. */
  note: string;
  /** Sent under the first file. Optional. */
  caption: string;
  files: MediaFile[];
}

/** A library past this is a catalogue; that is what Products is for. */
export const MAX_SETS = 20;
/** WhatsApp sends each file as its own message; ten is already a lot. */
export const MAX_FILES = 10;
/** WhatsApp's own limits: 5 MB for a photo, 16 MB for a video. */
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const MAX_VIDEO_BYTES = 16 * 1024 * 1024;
/** What WhatsApp accepts. A .mov or .webp is refused at send time. */
export const IMAGE_TYPES = ["image/jpeg", "image/png"] as const;
export const VIDEO_TYPES = ["video/mp4", "video/3gpp"] as const;

const CAPTION_LIMIT = 1024;

function text(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

/**
 * The saved library, whatever the column holds — including nothing, on a
 * database where the column has not been added yet. Anything malformed is
 * dropped rather than sent: a bad link is a message that fails in front
 * of a customer.
 */
export function readMediaLibrary(raw: unknown): MediaSet[] {
  if (!Array.isArray(raw)) return [];
  const sets: MediaSet[] = [];
  const seen = new Set<string>();

  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const row = entry as Record<string, unknown>;
    const title = text(row.title, 80);
    if (!title || seen.has(title.toLowerCase())) continue;

    const files = (Array.isArray(row.files) ? row.files : [])
      .map((file): MediaFile | null => {
        if (!file || typeof file !== "object") return null;
        const url = text((file as Record<string, unknown>).url, 2000);
        const kind = (file as Record<string, unknown>).kind;
        if (!/^https:\/\/\S+$/i.test(url)) return null;
        return { url, kind: kind === "video" ? "video" : "image" };
      })
      .filter((file): file is MediaFile => file !== null)
      .slice(0, MAX_FILES);
    if (files.length === 0) continue;

    seen.add(title.toLowerCase());
    sets.push({
      id: text(row.id, 64) || title.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
      title,
      note: text(row.note, 300),
      caption: text(row.caption, CAPTION_LIMIT),
      files,
    });
    if (sets.length >= MAX_SETS) break;
  }
  return sets;
}

/** "3 photos and 1 video". */
export function describeFiles(files: readonly MediaFile[]): string {
  const photos = files.filter((file) => file.kind === "image").length;
  const videos = files.length - photos;
  const part = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;
  return [photos ? part(photos, "photo") : "", videos ? part(videos, "video") : ""]
    .filter(Boolean)
    .join(" and ");
}

/** What the model is told it can send. Empty when there is nothing. */
export function mediaInstructions(sets: readonly MediaSet[]): string {
  if (sets.length === 0) return "";
  return [
    "",
    "Photos and videos you can send:",
    ...sets.map(
      (set) => `- ${set.title} (${describeFiles(set.files)})${set.note ? ` — ${set.note}` : ""}`
    ),
    "",
    "Sending them:",
    "- When the customer asks for one of these, or it clearly answers what they asked, write [[send: exact name]]. The files go out for you after your words.",
    "- Add at most one short line of your own with it. Do not describe what is in the files.",
    "- Send each one only when it is wanted, and never send one already sent in this chat unless they ask again.",
  ].join("\n");
}

const SEND_MARKER = /\[\[\s*send\s*:\s*([^\]]*?)\s*\]\]/gi;

/**
 * Which set the model asked to send, matched against the real titles the
 * same way item names are: exact, then the one title that contains it.
 * Every marker is stripped, matched or not.
 */
export function readMediaRequest(
  reply: string,
  titles: readonly string[]
): { text: string; title: string | null } {
  let title: string | null = null;
  const stripped = reply.replace(SEND_MARKER, (_whole, wanted: string) => {
    if (!title) title = matchName(wanted, titles);
    return "";
  });
  return {
    text: stripped.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").replace(/ {2,}/g, " ").trim(),
    title,
  };
}

/**
 * The file id in a Google Drive share link, in any of the shapes Drive
 * hands out. Null for anything else — only Drive links are downloaded.
 */
export function driveFileId(link: string): string | null {
  let url: URL;
  try {
    url = new URL(link.trim());
  } catch {
    return null;
  }
  if (!/(^|\.)(drive|docs)\.google\.com$|^drive\.usercontent\.google\.com$/.test(url.hostname)) {
    return null;
  }
  const fromPath = /\/file\/d\/([A-Za-z0-9_-]{10,})/.exec(url.pathname)?.[1];
  const fromQuery = url.searchParams.get("id");
  const id = fromPath ?? (fromQuery && /^[A-Za-z0-9_-]{10,}$/.test(fromQuery) ? fromQuery : null);
  return id ?? null;
}

/** Photo or video, from a file's type; null when WhatsApp would refuse it. */
export function mediaKindFor(contentType: string): MediaKind | null {
  const type = contentType.split(";")[0].trim().toLowerCase();
  if ((IMAGE_TYPES as readonly string[]).includes(type)) return "image";
  if ((VIDEO_TYPES as readonly string[]).includes(type)) return "video";
  return null;
}

/** For a link pasted by hand: a video by its extension, otherwise a photo. */
export function kindFromLink(link: string): MediaKind {
  return /\.(mp4|3gp)(\?|#|$)/i.test(link) ? "video" : "image";
}

/** Why a file cannot be added, in words — or null when it can. */
export function fileProblem(name: string, contentType: string, bytes: number): string | null {
  const kind = mediaKindFor(contentType);
  if (!kind) {
    return contentType.startsWith("video/")
      ? `${name} is not an MP4. WhatsApp only plays MP4 videos — save or export it as MP4.`
      : `${name} cannot be sent on WhatsApp. Use a JPG or PNG photo, or an MP4 video.`;
  }
  if (kind === "image" && bytes > MAX_IMAGE_BYTES) {
    return `${name} is over 5 MB. Send it to yourself on WhatsApp and save that copy — it comes back smaller.`;
  }
  if (kind === "video" && bytes > MAX_VIDEO_BYTES) {
    return `${name} is over 16 MB, the most WhatsApp sends. Trim it or send a shorter clip.`;
  }
  return null;
}

/**
 * What to do with a photo before WhatsApp sees it. A JPG or PNG under the
 * limit goes as it is; anything else the browser can draw — a WEBP, a
 * photo that is simply too big, a HEIC in Safari — is redrawn as a JPG
 * that fits. Throwing a 9 MB phone photo back at a business owner with
 * "too big" is a job the screen can do for them.
 */
export function photoPlan(contentType: string, bytes: number): "keep" | "convert" {
  const type = contentType.split(";")[0].trim().toLowerCase();
  const sendable = (IMAGE_TYPES as readonly string[]).includes(type);
  return sendable && bytes <= MAX_IMAGE_BYTES ? "keep" : "convert";
}

/** A video WhatsApp will not take, in words — or null when it will. */
export function videoProblem(name: string, contentType: string, bytes: number): string | null {
  const type = contentType.split(";")[0].trim().toLowerCase();
  if (!(VIDEO_TYPES as readonly string[]).includes(type)) {
    return type === "video/quicktime"
      ? `${name} is an iPhone .mov video. WhatsApp only plays MP4 — on the iPhone, send it to yourself on WhatsApp and save that copy, or export it as MP4.`
      : `${name} is not an MP4 video, so WhatsApp will not play it.`;
  }
  if (bytes > MAX_VIDEO_BYTES) {
    return `${name} is over 16 MB, the most WhatsApp sends. Trim it or send a shorter clip.`;
  }
  return null;
}
