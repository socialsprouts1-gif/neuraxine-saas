// Google Drive in the browser: the Google sign-in, Google's own file
// picker, and reading the picked files. Nothing here runs on the server.
//
// The sign-in is Google's token flow: a short-lived access token held in
// this page only, never stored. It opens just the files the business
// picks (drive.file), so the picker is the permission.

import {
  DRIVE_SCOPE,
  FOLDER_TYPE,
  driveContentUrl,
  driveFileRole,
  folderListUrl,
  toDriveFiles,
  type DriveConfig,
  type DriveFile,
  type DriveFileRole,
} from "./google-drive.ts";

/** How a request to Drive is allowed: the business's sign-in, or a public link with the platform key. */
export type DriveAuth = { token: string } | { key: string };

// --- Google's scripts -------------------------------------------------------

const loading = new Map<string, Promise<void>>();

function loadScript(src: string): Promise<void> {
  const existing = loading.get(src);
  if (existing) return existing;
  const promise = new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = src;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => {
      loading.delete(src);
      reject(new Error("Google could not be reached. Check the internet connection and try again."));
    };
    document.head.appendChild(script);
  });
  loading.set(src, promise);
  return promise;
}

// The two Google libraries, typed as far as this file uses them.
interface TokenResponse {
  access_token?: string;
  expires_in?: number;
  error?: string;
}
interface GoogleGlobal {
  accounts: {
    oauth2: {
      initTokenClient(config: {
        client_id: string;
        scope: string;
        callback: (response: TokenResponse) => void;
        error_callback?: (error: { type?: string }) => void;
      }): { requestAccessToken(options?: { prompt?: string }): void };
    };
  };
  picker: PickerNamespace;
}
interface PickerView {
  setIncludeFolders(on: boolean): PickerView;
  setSelectFolderEnabled(on: boolean): PickerView;
  setMimeTypes(types: string): PickerView;
  setMode(mode: unknown): PickerView;
}
interface PickerBuilder {
  addView(view: PickerView): PickerBuilder;
  enableFeature(feature: unknown): PickerBuilder;
  setOAuthToken(token: string): PickerBuilder;
  setDeveloperKey(key: string): PickerBuilder;
  setAppId(id: string): PickerBuilder;
  setTitle(title: string): PickerBuilder;
  setCallback(callback: (data: PickerData) => void): PickerBuilder;
  build(): { setVisible(visible: boolean): void };
}
interface PickerNamespace {
  DocsView: new (viewId?: unknown) => PickerView;
  PickerBuilder: new () => PickerBuilder;
  ViewId: { DOCS: unknown };
  DocsViewMode: { GRID: unknown };
  Feature: { MULTISELECT_ENABLED: unknown };
  Action: { PICKED: string; CANCEL: string };
}
interface PickerData {
  action: string;
  docs?: Array<{ id: string; name?: string; mimeType?: string; sizeBytes?: number }>;
}

function google(): GoogleGlobal {
  return (window as unknown as { google: GoogleGlobal }).google;
}

// --- signing in ---------------------------------------------------------------

let held: { token: string; until: number } | null = null;

/** A Drive access token, asking the business to sign in when there is none. */
export async function driveToken(config: DriveConfig): Promise<string> {
  if (held && held.until > Date.now() + 60_000) return held.token;
  await loadScript("https://accounts.google.com/gsi/client");

  return new Promise<string>((resolve, reject) => {
    const client = google().accounts.oauth2.initTokenClient({
      client_id: config.clientId,
      scope: DRIVE_SCOPE,
      callback: (response) => {
        if (!response.access_token) {
          reject(new Error("Google sign-in was not completed."));
          return;
        }
        held = {
          token: response.access_token,
          until: Date.now() + (response.expires_in ?? 3000) * 1000,
        };
        resolve(response.access_token);
      },
      error_callback: (error) =>
        reject(
          new Error(
            error.type === "popup_failed_to_open"
              ? "The browser blocked Google's sign-in window. Allow pop-ups for this site and try again."
              : "Google sign-in was closed before it finished."
          )
        ),
    });
    client.requestAccessToken({ prompt: held ? "" : "select_account" });
  });
}

/** Forget the sign-in, after Google refuses it. */
export function dropDriveToken() {
  held = null;
}

// --- the picker -------------------------------------------------------------------

/**
 * Google's own file picker. Resolves with what was picked — files and
 * whole folders — or an empty list when it was closed.
 */
export async function pickFromDrive(
  config: DriveConfig,
  token: string,
  options: { title: string; mimeTypes: string[] }
): Promise<DriveFile[]> {
  await loadScript("https://apis.google.com/js/api.js");
  await new Promise<void>((resolve) =>
    (window as unknown as { gapi: { load(name: string, done: () => void): void } }).gapi.load(
      "picker",
      resolve
    )
  );
  const picker = google().picker;

  return new Promise<DriveFile[]>((resolve) => {
    const view = new picker.DocsView(picker.ViewId.DOCS)
      .setIncludeFolders(true)
      .setSelectFolderEnabled(true)
      .setMimeTypes([...options.mimeTypes, FOLDER_TYPE].join(","))
      .setMode(picker.DocsViewMode.GRID);

    new picker.PickerBuilder()
      .addView(view)
      .enableFeature(picker.Feature.MULTISELECT_ENABLED)
      .setOAuthToken(token)
      .setDeveloperKey(config.apiKey)
      .setAppId(config.appId)
      .setTitle(options.title)
      .setCallback((data) => {
        if (data.action === picker.Action.PICKED) {
          resolve(
            (data.docs ?? []).map((doc) => ({
              id: doc.id,
              name: doc.name ?? "Untitled",
              mimeType: doc.mimeType ?? "",
              size: Number(doc.sizeBytes ?? 0) || 0,
            }))
          );
        } else if (data.action === picker.Action.CANCEL) {
          resolve([]);
        }
      })
      .build()
      .setVisible(true);
  });
}

// --- reading -------------------------------------------------------------------------

function withAuth(url: string, auth: DriveAuth): [string, RequestInit] {
  if ("token" in auth) return [url, { headers: { authorization: `Bearer ${auth.token}` } }];
  return [`${url}${url.includes("?") ? "&" : "?"}key=${encodeURIComponent(auth.key)}`, {}];
}

export async function listFolder(folderId: string, auth: DriveAuth): Promise<DriveFile[]> {
  const [url, init] = withAuth(folderListUrl(folderId), auth);
  const response = await fetch(url, init);
  if (!response.ok) return [];
  return toDriveFiles(await response.json());
}

export async function downloadDriveFile(
  file: Pick<DriveFile, "id" | "mimeType">,
  auth: DriveAuth
): Promise<Blob> {
  const [url, init] = withAuth(driveContentUrl(file), auth);
  const response = await fetch(url, init);
  if (response.status === 401) {
    dropDriveToken();
    throw new Error("The Google sign-in ran out. Press Google Drive again.");
  }
  if (!response.ok) throw new Error("Google Drive would not hand over the file.");
  const blob = await response.blob();
  // Drive sometimes answers application/octet-stream; the file's own type is the truth.
  return blob.type && blob.type !== "application/octet-stream"
    ? blob
    : new Blob([blob], { type: file.mimeType });
}

/**
 * What was picked, with folders opened up: one group per folder (named
 * after it) and one for the loose files. Sub-folders are left alone —
 * one level is what a business means by "this folder".
 *
 * With the drive.file permission Google may hand over a folder without
 * the files in it; a public folder is then read with the platform key,
 * and an empty folder is reported rather than silently skipped.
 */
export async function openFolders(
  picked: DriveFile[],
  auths: { token: string; key: string },
  keep: (role: DriveFileRole) => boolean
): Promise<{ groups: Array<{ title: string | null; files: DriveFile[] }>; empty: string[] }> {
  const loose = picked.filter((file) => file.mimeType !== FOLDER_TYPE && keep(driveFileRole(file.mimeType)));
  const groups: Array<{ title: string | null; files: DriveFile[] }> = [];
  const empty: string[] = [];

  for (const folder of picked.filter((file) => file.mimeType === FOLDER_TYPE)) {
    let inside = await listFolder(folder.id, { token: auths.token });
    if (inside.length === 0) inside = await listFolder(folder.id, { key: auths.key });
    const usable = inside.filter((file) => keep(driveFileRole(file.mimeType)));
    if (usable.length === 0) empty.push(folder.name);
    else groups.push({ title: folder.name, files: usable });
  }
  if (loose.length > 0) groups.push({ title: null, files: loose });
  return { groups, empty };
}
