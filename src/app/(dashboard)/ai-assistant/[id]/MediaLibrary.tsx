"use client";

import { useRef, useState, useTransition } from "react";
import { Film, FolderOpen, ImagePlus, Link2, Loader2, Plus, Trash2, X } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { plainStorageError, storageFaultFor } from "@/lib/data-error";
import { importDriveMedia, saveAssistantMedia } from "@/app/(dashboard)/portal-actions";
import {
  MAX_FILES,
  MAX_SETS,
  driveFileId,
  kindFromLink,
  readMediaLibrary,
  type MediaFile,
} from "@/lib/assistant-media";
import {
  MEDIA_PICKER_TYPES,
  driveFileRole,
  driveFolderId,
  type DriveConfig,
  type DriveFile,
} from "@/lib/google-drive";
import {
  downloadDriveFile,
  driveToken,
  listFolder,
  openFolders,
  pickFromDrive,
  type DriveAuth,
} from "@/lib/google-drive-client";
import { prepareMedia } from "@/lib/media-prep-client";
import { SectionCard } from "./EditorControls";

interface DraftSet {
  key: string;
  title: string;
  note: string;
  caption: string;
  files: MediaFile[];
}

const fieldClass =
  "w-full bg-white/5 border border-white/12 rounded-xl px-4 py-2.5 text-sm text-white placeholder-white/30 focus:outline-none focus:border-accent/50 transition-all";

const isMedia = (role: string) => role === "photo" || role === "video";

// --- getting files in ---------------------------------------------------------

/** Puts a ready file in this workspace's media and returns its public link. */
async function upload(orgId: string, blob: Blob, name: string, contentType: string): Promise<string> {
  const supabase = createClient();
  const safe = name.replace(/\.[^.]+$/, "").replace(/[^\w.-]+/g, "-").slice(-50) || "file";
  const extension = contentType === "image/png" ? "png" : contentType === "video/3gpp" ? "3gp" : contentType.startsWith("video/") ? "mp4" : "jpg";
  const path = `${orgId}/assistant-media/${crypto.randomUUID()}-${safe}.${extension}`;
  const { error } = await supabase.storage
    .from("media")
    .upload(path, blob, { contentType, upsert: false });
  if (error) throw new Error(plainStorageError(storageFaultFor(error.message)));
  return supabase.storage.from("media").getPublicUrl(path).data.publicUrl;
}

/** Shrinks or converts what it can, uploads it, and says what it could not take. */
async function takeIn(
  orgId: string,
  blob: Blob,
  name: string
): Promise<{ file: MediaFile | null; problem: string | null }> {
  const ready = await prepareMedia(blob, name);
  if (!ready.ok) return { file: null, problem: ready.error };
  const url = await upload(orgId, ready.blob, name, ready.contentType);
  return { file: { url, kind: ready.kind }, problem: null };
}

/** Each Drive file in turn: download, make WhatsApp-ready, upload. */
async function bringInFromDrive(
  orgId: string,
  files: DriveFile[],
  auth: DriveAuth,
  onProgress: (done: number, total: number) => void
): Promise<{ files: MediaFile[]; problems: string[] }> {
  const added: MediaFile[] = [];
  const problems: string[] = [];
  for (const [index, file] of files.entries()) {
    onProgress(index + 1, files.length);
    try {
      const blob = await downloadDriveFile(file, auth);
      const taken = await takeIn(orgId, blob, file.name);
      if (taken.file) added.push(taken.file);
      if (taken.problem) problems.push(taken.problem);
    } catch (error) {
      problems.push(error instanceof Error ? error.message : `${file.name} did not come in.`);
      // A refused sign-in fails every file after it the same way.
      if (error instanceof Error && error.message.includes("sign-in")) break;
    }
  }
  return { files: added, problems };
}

function uniqueTitle(wanted: string, taken: DraftSet[]): string {
  const used = new Set(taken.map((set) => set.title.trim().toLowerCase()));
  if (!used.has(wanted.toLowerCase())) return wanted;
  let number = 2;
  while (used.has(`${wanted} ${number}`.toLowerCase())) number += 1;
  return `${wanted} ${number}`;
}

function summary(added: string, problems: string[]): string {
  if (problems.length === 0) return added;
  const shown = problems.slice(0, 3).join(" ");
  const more = problems.length > 3 ? ` (and ${problems.length - 3} more)` : "";
  return `${added} Skipped: ${shown}${more}`;
}

/**
 * "Send them the showroom video." The assistant's own photos and videos,
 * in named sets, from the gallery, a link, or straight from Google Drive
 * — no product needed.
 */
export default function MediaLibrary({
  assistantId,
  orgId,
  saved,
  drive,
}: {
  assistantId: string;
  orgId: string;
  saved: unknown;
  /** Null until the platform's Google Drive connection is set up. */
  drive: DriveConfig | null;
}) {
  const [sets, setSets] = useState<DraftSet[]>(() =>
    readMediaLibrary(saved).map((set) => ({ ...set, key: set.id }))
  );
  const [pending, startTransition] = useTransition();
  const [progress, setProgress] = useState<string | null>(null);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  const update = (key: string, change: Partial<DraftSet>) =>
    setSets((current) => current.map((set) => (set.key === key ? { ...set, ...change } : set)));

  // From the latest state, not the one an import started with: the set
  // may have been edited while files were coming in.
  const addFilesTo = (key: string, files: MediaFile[]) =>
    setSets((current) =>
      current.map((set) =>
        set.key === key ? { ...set, files: [...set.files, ...files].slice(0, MAX_FILES) } : set
      )
    );

  const addSet = () =>
    setSets((current) => [
      ...current,
      { key: crypto.randomUUID(), title: "", note: "", caption: "", files: [] },
    ]);

  const persist = async (library: DraftSet[]) => {
    const outcome = await saveAssistantMedia(
      assistantId,
      library
        .filter((set) => set.title.trim() || set.files.length > 0)
        .map(({ key, ...set }) => ({ id: key, ...set }))
    );
    return {
      ok: outcome.ok,
      text: outcome.ok ? (outcome.message ?? "Saved.") : (outcome.error ?? "Could not save."),
    };
  };

  const save = () => startTransition(async () => setResult(await persist(sets)));

  // Whole folders become sets, named after the folder; loose files become
  // one set. Saved straight away — bringing twenty photos in and losing
  // them to a forgotten Save button is the worst outcome here.
  const fromDrive = async () => {
    if (!drive) return;
    setResult(null);
    try {
      const token = await driveToken(drive);
      const picked = await pickFromDrive(drive, token, {
        title: "Pick folders, photos or videos",
        mimeTypes: MEDIA_PICKER_TYPES,
      });
      if (picked.length === 0) return;

      setProgress("Opening Google Drive…");
      const { groups, empty } = await openFolders(picked, { token, key: drive.apiKey }, isMedia);
      const problems = empty.map(
        (name) =>
          `“${name}” showed no photos or videos. Press Google Drive again, open that folder in Google's window and tick the files inside.`
      );

      const made: DraftSet[] = [];
      const room = MAX_SETS - sets.length;
      for (const group of groups.slice(0, room)) {
        const label = group.title ?? "From Google Drive";
        const brought = await bringInFromDrive(orgId, group.files.slice(0, MAX_FILES), { token }, (done, total) =>
          setProgress(`Bringing in “${label}”: ${done} of ${total}…`)
        );
        problems.push(...brought.problems);
        if (group.files.length > MAX_FILES) {
          problems.push(`“${label}” has ${group.files.length} files; the first ${MAX_FILES} were added.`);
        }
        if (brought.files.length > 0) {
          made.push({
            key: crypto.randomUUID(),
            title: uniqueTitle(label, [...sets, ...made]),
            note: "",
            caption: "",
            files: brought.files,
          });
        }
      }
      if (groups.length > room) problems.push(`Only ${MAX_SETS} sets fit, so some folders were left out.`);

      if (made.length === 0) {
        setResult({ ok: false, text: summary("Nothing came in.", problems) });
        return;
      }
      const next = [...sets, ...made];
      setSets(next);
      setProgress("Saving…");
      const stored = await persist(next);
      const count = made.reduce((total, set) => total + set.files.length, 0);
      setResult(
        stored.ok
          ? {
              ok: true,
              text: summary(
                `Added ${count} file${count === 1 ? "" : "s"} in ${made.length === 1 ? "a new set" : `${made.length} new sets`} and saved. Give each set a line on when to send it, then save again.`,
                problems
              ),
            }
          : stored
      );
    } catch (error) {
      setResult({ ok: false, text: error instanceof Error ? error.message : "Google Drive did not open." });
    } finally {
      setProgress(null);
    }
  };

  return (
    <div id="photos-videos" className="scroll-mt-24">
      <SectionCard
        title="Photos & videos"
        icon={<Film className="w-4 h-4" />}
        description="Things the assistant can send in the chat when a customer asks: a showroom tour, a price list, a demo video. Bring them in from Google Drive, your gallery, or a link."
      >
        <div className="space-y-4">
          {drive && (
            <div className="rounded-2xl border border-accent/25 bg-accent/[0.06] p-4 flex flex-col sm:flex-row sm:items-center gap-3">
              <div className="flex-1 min-w-0">
                <div className="text-sm font-semibold">Bring in from Google Drive</div>
                <p className="text-[12.5px] text-white/50 leading-relaxed mt-0.5">
                  Pick whole folders and each one becomes a set, named after the folder. Big photos
                  are made WhatsApp-ready for you.
                </p>
              </div>
              <button
                type="button"
                onClick={fromDrive}
                disabled={Boolean(progress)}
                className="btn-primary text-sm shrink-0 disabled:opacity-60"
              >
                {progress ? <Loader2 className="w-4 h-4 animate-spin" /> : <FolderOpen className="w-4 h-4" />}
                Google Drive
              </button>
            </div>
          )}
          {progress && <p className="text-[13px] text-white/60">{progress}</p>}

          {sets.length === 0 && (
            <p className="text-[13px] text-white/50 leading-relaxed">
              Nothing yet. {drive ? "Bring in a folder from Google Drive, or add" : "Add"} a set, give
              it a name like “Showroom video” and a line saying when to send it, then add the files.
            </p>
          )}

          {sets.map((set) => (
            <SetEditor
              key={set.key}
              set={set}
              orgId={orgId}
              drive={drive}
              onChange={(change) => update(set.key, change)}
              onAddFiles={(files) => addFilesTo(set.key, files)}
              onRemove={() => setSets((current) => current.filter((row) => row.key !== set.key))}
            />
          ))}

          <div className="flex flex-wrap items-center gap-3 pt-1">
            {sets.length < MAX_SETS && (
              <button
                type="button"
                onClick={addSet}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-white/15 text-sm font-semibold text-white/75 hover:text-white hover:border-white/30 transition-colors"
              >
                <Plus className="w-4 h-4" />
                Add a set
              </button>
            )}
            <button
              type="button"
              onClick={save}
              disabled={pending || Boolean(progress)}
              className="btn-primary text-sm ml-auto disabled:opacity-60"
            >
              {pending && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Save photos & videos
            </button>
          </div>
          {result && (
            <p
              role="status"
              className={`text-[13px] leading-relaxed ${result.ok ? "text-accent-ink" : "text-[#F87171]"}`}
            >
              {result.text}
            </p>
          )}
        </div>
      </SectionCard>
    </div>
  );
}

function SetEditor({
  set,
  orgId,
  drive,
  onChange,
  onAddFiles,
  onRemove,
}: {
  set: DraftSet;
  orgId: string;
  drive: DriveConfig | null;
  onChange: (change: Partial<DraftSet>) => void;
  onAddFiles: (files: MediaFile[]) => void;
  onRemove: () => void;
}) {
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement | null>(null);
  const room = MAX_FILES - set.files.length;

  const addFiles = onAddFiles;

  const full = () => {
    setProblem(`Up to ${MAX_FILES} files per set. Start another set for the rest.`);
    return false;
  };

  const upload = async (list: FileList) => {
    setProblem(null);
    if (room <= 0) return full();
    const chosen = Array.from(list).slice(0, room);
    const added: MediaFile[] = [];
    const problems: string[] = [];
    try {
      for (const [index, file] of chosen.entries()) {
        setBusy(`Adding ${index + 1} of ${chosen.length}…`);
        const taken = await takeIn(orgId, file, file.name);
        if (taken.file) added.push(taken.file);
        if (taken.problem) problems.push(taken.problem);
      }
    } catch (error) {
      problems.push(error instanceof Error ? error.message : "The upload stopped.");
    } finally {
      if (added.length > 0) addFiles(added);
      if (problems.length > 0) setProblem(problems.slice(0, 3).join(" "));
      setBusy(null);
      if (picker.current) picker.current.value = "";
    }
  };

  const fromDriveFiles = async (files: DriveFile[], auth: DriveAuth) => {
    const wanted = files.filter((file) => isMedia(driveFileRole(file.mimeType)));
    if (wanted.length === 0) {
      setProblem("There were no photos or videos in what you picked.");
      return;
    }
    const brought = await bringInFromDrive(orgId, wanted.slice(0, room), auth, (done, total) =>
      setBusy(`Bringing in ${done} of ${total}…`)
    );
    if (brought.files.length > 0) addFiles(brought.files);
    const notes = [...brought.problems];
    if (wanted.length > room) notes.push(`Only ${room} more fit in this set.`);
    if (notes.length > 0) setProblem(notes.slice(0, 3).join(" "));
  };

  const pickDrive = async () => {
    if (!drive) return;
    setProblem(null);
    if (room <= 0) return full();
    try {
      const token = await driveToken(drive);
      const picked = await pickFromDrive(drive, token, {
        title: `Pick photos or videos for “${set.title || "this set"}”`,
        mimeTypes: MEDIA_PICKER_TYPES,
      });
      if (picked.length === 0) return;
      setBusy("Opening Google Drive…");
      const { groups, empty } = await openFolders(picked, { token, key: drive.apiKey }, isMedia);
      await fromDriveFiles(groups.flatMap((group) => group.files), { token });
      if (empty.length > 0 && groups.length === 0) {
        setProblem(`“${empty[0]}” showed no photos or videos. Open the folder in Google's window and tick the files inside.`);
      }
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "Google Drive did not open.");
    } finally {
      setBusy(null);
    }
  };

  const addLink = async () => {
    const url = link.trim();
    if (!url) return;
    setProblem(null);
    if (room <= 0) return full();

    try {
      const folderId = driveFolderId(url);
      if (folderId) {
        if (!drive) {
          setProblem("Folder links are not supported yet. Open the folder and paste each file's link instead.");
          return;
        }
        setBusy("Opening the folder…");
        const inside = await listFolder(folderId, { key: drive.apiKey });
        if (inside.length === 0) {
          setProblem(
            "That folder is private or empty. In Google Drive, share it as “Anyone with the link”, or press Google Drive and pick it there."
          );
          return;
        }
        await fromDriveFiles(inside, { key: drive.apiKey });
        setLink("");
        return;
      }

      const fileId = driveFileId(url);
      if (fileId) {
        setBusy("Bringing it in…");
        // In the browser first, with the platform key — reliable for any
        // file shared by link. The server's copy is the fallback.
        if (drive) {
          try {
            const blob = await downloadDriveFile(
              { id: fileId, mimeType: "application/octet-stream" },
              { key: drive.apiKey }
            );
            const taken = await takeIn(orgId, blob, "Drive file");
            if (taken.file) {
              addFiles([taken.file]);
              setLink("");
              return;
            }
            if (taken.problem) {
              setProblem(taken.problem);
              return;
            }
          } catch {
            // fall through to the server
          }
        }
        const outcome = await importDriveMedia(url);
        if (!outcome.ok || !outcome.file) {
          setProblem(outcome.error ?? "Could not bring that file in from Drive.");
          return;
        }
        addFiles([outcome.file]);
        setLink("");
        return;
      }

      if (/^https:\/\/\S+$/i.test(url)) {
        addFiles([{ url, kind: kindFromLink(url) }]);
        setLink("");
      } else {
        setProblem("Paste a Google Drive link, or a link that starts with https://");
      }
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "That link did not work.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4 space-y-3">
      <div className="flex items-start gap-2">
        <div className="grid sm:grid-cols-2 gap-3 flex-1 min-w-0">
          <label className="block">
            <span className="block text-xs font-medium text-white/70 mb-1.5">Name</span>
            <input
              value={set.title}
              onChange={(event) => onChange({ title: event.target.value })}
              placeholder="Showroom video"
              maxLength={80}
              className={fieldClass}
            />
          </label>
          <label className="block">
            <span className="block text-xs font-medium text-white/70 mb-1.5">When to send it</span>
            <input
              value={set.note}
              onChange={(event) => onChange({ note: event.target.value })}
              placeholder="When they ask where we are or want to see the showroom"
              maxLength={300}
              className={fieldClass}
            />
          </label>
        </div>
        <button
          type="button"
          onClick={onRemove}
          aria-label={`Remove ${set.title || "this set"}`}
          className="mt-6 w-9 h-9 shrink-0 rounded-full grid place-items-center border border-white/12 text-white/45 hover:text-[#F87171] hover:border-[#F87171]/40 transition-colors"
        >
          <Trash2 className="w-3.5 h-3.5" />
        </button>
      </div>

      <label className="block">
        <span className="block text-xs font-medium text-white/70 mb-1.5">
          Message under the first file <span className="text-white/35">(optional)</span>
        </span>
        <input
          value={set.caption}
          onChange={(event) => onChange({ caption: event.target.value })}
          placeholder="Open Mon–Sat, 10am to 8pm 📍"
          maxLength={1024}
          className={fieldClass}
        />
      </label>

      {set.files.length > 0 && (
        <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
          {set.files.map((file, index) => (
            <div
              key={`${file.url}-${index}`}
              className="relative aspect-square rounded-xl overflow-hidden border border-white/10 bg-black/20"
            >
              {file.kind === "video" ? (
                <video src={file.url} muted preload="metadata" className="w-full h-full object-cover" />
              ) : (
                // eslint-disable-next-line @next/next/no-img-element -- user uploads on any host
                <img src={file.url} alt="" className="w-full h-full object-cover" />
              )}
              {file.kind === "video" && (
                <span className="absolute left-1.5 bottom-1.5 rounded-full bg-black/60 px-2 py-0.5 text-[10.5px] font-semibold text-white">
                  Video
                </span>
              )}
              <button
                type="button"
                onClick={() => onChange({ files: set.files.filter((_, at) => at !== index) })}
                aria-label="Remove this file"
                className="absolute right-1 top-1 w-6 h-6 rounded-full grid place-items-center bg-black/60 text-white hover:bg-[#F87171]"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          ))}
        </div>
      )}

      {room > 0 && (
        <div className="space-y-2">
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => picker.current?.click()}
              disabled={Boolean(busy)}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-accent/12 border border-accent/30 text-sm font-semibold text-accent-ink hover:bg-accent/20 transition-colors disabled:opacity-60"
            >
              <ImagePlus className="w-4 h-4" />
              From gallery
            </button>
            {drive && (
              <button
                type="button"
                onClick={pickDrive}
                disabled={Boolean(busy)}
                className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-accent/12 border border-accent/30 text-sm font-semibold text-accent-ink hover:bg-accent/20 transition-colors disabled:opacity-60"
              >
                <FolderOpen className="w-4 h-4" />
                Google Drive
              </button>
            )}
            {busy && (
              <span className="inline-flex items-center gap-2 text-[13px] text-white/60">
                <Loader2 className="w-4 h-4 animate-spin" />
                {busy}
              </span>
            )}
          </div>
          <input
            ref={picker}
            type="file"
            accept="image/*,video/mp4,video/3gpp,video/quicktime"
            multiple
            hidden
            onChange={(event) => event.target.files && upload(event.target.files)}
          />
          <div className="flex gap-2">
            <div className="relative flex-1 min-w-0">
              <Link2 className="w-3.5 h-3.5 text-white/35 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={link}
                onChange={(event) => setLink(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    addLink();
                  }
                }}
                placeholder="Or paste a Google Drive file or folder link"
                className={`${fieldClass} pl-9`}
              />
            </div>
            <button
              type="button"
              onClick={addLink}
              disabled={Boolean(busy) || !link.trim()}
              className="px-4 py-2.5 rounded-xl border border-white/15 text-sm font-semibold text-white/75 hover:text-white hover:border-white/30 transition-colors disabled:opacity-50"
            >
              Add
            </button>
          </div>
        </div>
      )}
      <p className="text-[12px] text-white/35 leading-relaxed">
        Photos are made WhatsApp-ready automatically. Videos must be MP4, up to 16 MB. Links must be
        shared as “Anyone with the link”.
      </p>
      {problem && <p className="text-[12.5px] text-[#F87171] leading-relaxed">{problem}</p>}
    </div>
  );
}
