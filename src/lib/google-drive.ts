// Google Drive, as the AI assistant uses it: the business picks files in
// Google's own file picker, photos and videos go to the assistant's
// "Photos & videos", documents become knowledge.
//
// Picked through the Google Picker with the drive.file permission, so
// Neura Chat can open only the files the business chose — never the rest
// of their Drive — and Google asks for no security review to allow it.
//
// Pure, shared by the browser and the server.

export const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";
export const DRIVE_API = "https://www.googleapis.com/drive/v3";
export const FOLDER_TYPE = "application/vnd.google-apps.folder";

/** The three values the picker needs, set once for the whole platform. */
export interface DriveConfig {
  clientId: string;
  apiKey: string;
  appId: string;
}

export function driveConfigFrom(env: Record<string, string | undefined>): DriveConfig | null {
  const clientId = env.GOOGLE_DRIVE_CLIENT_ID?.trim();
  const apiKey = env.GOOGLE_DRIVE_API_KEY?.trim();
  const appId = env.GOOGLE_DRIVE_APP_ID?.trim();
  return clientId && apiKey && appId ? { clientId, apiKey, appId } : null;
}

export interface DriveFile {
  id: string;
  name: string;
  mimeType: string;
  /** Bytes; Google files (Docs, Sheets) have none. */
  size: number;
}

/** What the picker offers for "Photos & videos". HEIC and WEBP are converted to JPG on the way in. */
export const MEDIA_PICKER_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
  "video/mp4",
  "video/3gpp",
  "video/quicktime",
];

/** Google's own files, read through their plain-text export. */
const GOOGLE_EXPORTS: Record<string, string> = {
  "application/vnd.google-apps.document": "text/plain",
  "application/vnd.google-apps.spreadsheet": "text/csv",
  "application/vnd.google-apps.presentation": "text/plain",
};

export const DOCX_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

/** What the picker offers for knowledge. */
export const DOCUMENT_PICKER_TYPES = [
  ...Object.keys(GOOGLE_EXPORTS),
  "application/pdf",
  DOCX_TYPE,
  "text/plain",
  "text/csv",
  "text/markdown",
  "application/json",
];

export type DriveFileRole = "folder" | "photo" | "video" | "document" | "unsupported";

export function driveFileRole(mimeType: string): DriveFileRole {
  const type = mimeType.toLowerCase();
  if (type === FOLDER_TYPE) return "folder";
  if (type.startsWith("image/")) return "photo";
  if (type.startsWith("video/")) return "video";
  if (DOCUMENT_PICKER_TYPES.includes(type) || type.startsWith("text/")) return "document";
  return "unsupported";
}

/**
 * Where a file's bytes (or, for a Google file, its text) come from.
 * Shared files in shared drives need supportsAllDrives, or they 404.
 */
export function driveContentUrl(file: Pick<DriveFile, "id" | "mimeType">): string {
  const id = encodeURIComponent(file.id);
  const exported = GOOGLE_EXPORTS[file.mimeType];
  return exported
    ? `${DRIVE_API}/files/${id}/export?mimeType=${encodeURIComponent(exported)}`
    : `${DRIVE_API}/files/${id}?alt=media&supportsAllDrives=true`;
}

/** Everything directly inside a folder, folders first, by name. */
export function folderListUrl(folderId: string): string {
  const query = `'${folderId.replace(/[^A-Za-z0-9_-]/g, "")}' in parents and trashed = false`;
  const params = new URLSearchParams({
    q: query,
    fields: "files(id,name,mimeType,size)",
    pageSize: "200",
    orderBy: "folder,name",
    supportsAllDrives: "true",
    includeItemsFromAllDrives: "true",
  });
  return `${DRIVE_API}/files?${params}`;
}

/** The folder id in a Drive folder link, or null. */
export function driveFolderId(link: string): string | null {
  let url: URL;
  try {
    url = new URL(link.trim());
  } catch {
    return null;
  }
  if (url.hostname !== "drive.google.com") return null;
  return /\/folders\/([A-Za-z0-9_-]{10,})/.exec(url.pathname)?.[1] ?? null;
}

export function toDriveFiles(raw: unknown): DriveFile[] {
  const list = (raw as { files?: unknown } | null)?.files;
  if (!Array.isArray(list)) return [];
  return list
    .map((entry) => entry as Record<string, unknown>)
    .filter((entry) => typeof entry.id === "string" && typeof entry.mimeType === "string")
    .map((entry) => ({
      id: entry.id as string,
      name: typeof entry.name === "string" ? entry.name : "Untitled",
      mimeType: entry.mimeType as string,
      size: Number(entry.size ?? 0) || 0,
    }));
}

/** "IMG_2201.jpg" → "IMG_2201", for titles made from file names. */
export function baseName(name: string): string {
  return name.replace(/\.[A-Za-z0-9]{1,5}$/, "").trim() || name;
}
