"use client";

import { useRef, useState, useTransition } from "react";
import { describeAiFailure } from "@/lib/ai-failure";
import {
  ChevronDown,
  FileText,
  FolderOpen,
  Link2,
  Loader2,
  Plus,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import {
  deleteKnowledgeEntry,
  importKnowledgeFromUrl,
  readDriveDocument,
  readStoredDocument,
  saveKnowledgeEntry,
  toggleKnowledgeEntry,
} from "@/app/(dashboard)/portal-actions";
import type { AssistantKnowledge } from "@/types/portal";
import { SaveForm, Select, TextArea, TextInput } from "./EditorControls";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { DOCUMENT_PICKER_TYPES, type DriveConfig } from "@/lib/google-drive";
import { driveToken, openFolders, pickFromDrive } from "@/lib/google-drive-client";

// Files are read in the browser and stored as text, because that is what the
// assistant actually reads. Anything the browser cannot turn into text — a
// PDF, a Word file — has to be pasted in, and the drop zone says so rather
// than accepting it and storing mojibake.
const TEXT_EXTENSIONS = [".txt", ".md", ".markdown", ".csv", ".json"];
const MAX_FILE_BYTES = 1_000_000;
// PDFs and Word files are read on the server, which turns them into text.
const DOCUMENT_EXTENSIONS = [".pdf", ".docx"];
const MAX_DOCUMENT_BYTES = 20 * 1024 * 1024;

export default function KnowledgeTab({
  assistantId,
  entries,
  enabled,
  drive,
  orgId,
}: {
  /** The workspace, for where a PDF is put while it is read. */
  orgId?: string;
  assistantId: string;
  entries: AssistantKnowledge[];
  /** Mirrors use_knowledge_base, so the tab can say when nothing is read. */
  enabled: boolean;
  /** Null until the platform's Google Drive connection is set up. */
  drive: DriveConfig | null;
}) {
  const router = useRouter();
  const [driveBusy, setDriveBusy] = useState<string | null>(null);
  const [composer, setComposer] = useState<Draft | null>(
    entries.length === 0 ? { title: "", content: "", sourceType: "text", sourceUrl: "" } : null
  );
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, startTransition] = useTransition();
  const fileInput = useRef<HTMLInputElement>(null);
  // The link box opens in place. A browser pop-up looked like an error
  // and could not be styled or explained.
  const [linkOpen, setLinkOpen] = useState(false);
  const [link, setLink] = useState("");

  const active = entries.filter((entry) => entry.is_active);
  const characters = active.reduce((total, entry) => total + entry.content.length, 0);

  const readDocument = async (file: File) => {
    if (file.size > MAX_DOCUMENT_BYTES) {
      setNotice({ ok: false, text: `${file.name} is over 20 MB. Split it, or paste the important parts in.` });
      return;
    }
    if (!orgId) return;
    setDriveBusy(`Reading ${file.name}…`);
    try {
      const supabase = createClient();
      const path = `${orgId}/knowledge-uploads/${crypto.randomUUID()}${file.name.toLowerCase().endsWith(".pdf") ? ".pdf" : ".docx"}`;
      const { error } = await supabase.storage
        .from("media")
        .upload(path, file, { contentType: file.type || undefined, upsert: false });
      if (error) {
        setNotice({ ok: false, text: `${file.name} could not be uploaded. Try again.` });
        return;
      }
      const read = await readStoredDocument(path, file.name);
      if (!read.ok || !read.content) {
        setNotice({ ok: false, text: read.error ?? `${file.name} could not be read.` });
        return;
      }
      setComposer({ title: read.title ?? file.name, content: read.content, sourceType: "file", sourceUrl: "" });
      setNotice({ ok: true, text: "Read. Check the text, then add it." });
    } finally {
      setDriveBusy(null);
    }
  };

  const readFiles = async (files: File[]) => {
    setNotice(null);
    for (const file of files) {
      const name = file.name.toLowerCase();
      if (DOCUMENT_EXTENSIONS.some((extension) => name.endsWith(extension))) {
        await readDocument(file);
        return;
      }
      if (file.type.startsWith("image/") || file.type.startsWith("video/")) {
        setNotice({
          ok: false,
          text: `${file.name} is a photo or video. Add it in “Photos & videos” further down this page — the assistant sends those in the chat.`,
        });
        showMedia();
        return;
      }
      if (!TEXT_EXTENSIONS.some((extension) => name.endsWith(extension))) {
        setNotice({
          ok: false,
          text: `${file.name} can't be read. Use a PDF, Word (.docx) or text file, or open it, copy the words, and paste them in.`,
        });
        return;
      }
      if (file.size > MAX_FILE_BYTES) {
        setNotice({ ok: false, text: `${file.name} is over 1MB. Split it into smaller entries.` });
        return;
      }
      const text = await file.text();
      setComposer({
        title: file.name.replace(/\.[^.]+$/, ""),
        content: text,
        sourceType: "file",
        sourceUrl: "",
      });
    }
  };

  // Documents picked in Google Drive go straight in as entries — a folder
  // of price lists and policies is the point, and reviewing each one
  // before it is added would be twenty clicks.
  const fromDrive = async () => {
    if (!drive) return;
    setNotice(null);
    try {
      const token = await driveToken(drive);
      const picked = await pickFromDrive(drive, token, {
        title: "Pick documents or folders for the assistant to learn",
        mimeTypes: DOCUMENT_PICKER_TYPES,
      });
      if (picked.length === 0) return;

      setDriveBusy("Opening Google Drive…");
      const { groups, empty } = await openFolders(
        picked,
        { token, key: drive.apiKey },
        (role) => role === "document"
      );
      const documents = groups.flatMap((group) => group.files).slice(0, 30);
      const problems = empty.map(
        (name) => `“${name}” showed no documents. Open the folder in Google's window and tick the files inside.`
      );
      let added = 0;
      for (const [index, file] of documents.entries()) {
        setDriveBusy(`Reading ${index + 1} of ${documents.length}: ${file.name}…`);
        const read = await readDriveDocument({ ...file, accessToken: token });
        if (!read.ok || !read.content) {
          problems.push(read.error ?? `${file.name} could not be read.`);
          continue;
        }
        const form = new FormData();
        form.set("assistant_id", assistantId);
        form.set("title", read.title ?? file.name);
        form.set("content", read.content);
        form.set("source_type", "file");
        form.set("source_url", `https://drive.google.com/file/d/${file.id}/view`);
        const saved = await saveKnowledgeEntry(form);
        if (saved.ok) added += 1;
        else problems.push(saved.error ?? `${file.name} could not be saved.`);
      }
      router.refresh();
      const head =
        added > 0
          ? `Added ${added} document${added === 1 ? "" : "s"} from Google Drive.`
          : "Nothing was added.";
      setNotice({
        ok: added > 0,
        text: problems.length ? `${head} Skipped: ${problems.slice(0, 3).join(" ")}` : head,
      });
    } catch (error) {
      setNotice({ ok: false, text: error instanceof Error ? error.message : "Google Drive did not open." });
    } finally {
      setDriveBusy(null);
    }
  };

  const showMedia = () =>
    document.getElementById("photos-videos")?.scrollIntoView({ behavior: "smooth", block: "start" });

  const importUrl = () => {
    const url = link.trim();
    if (!url) return;
    setNotice(null);
    startTransition(async () => {
      const result = await importKnowledgeFromUrl(url);
      if (!result.ok || !result.content) {
        setNotice({ ok: false, text: result.error ?? "Could not read that page." });
        return;
      }
      setLink("");
      setLinkOpen(false);
      setComposer({
        title: result.title ?? "Imported page",
        content: result.content,
        sourceType: "url",
        sourceUrl: url,
      });
      setNotice({ ok: true, text: "Fetched. Check the text, then add it." });
    });
  };

  return (
    <div className="space-y-5">
      {!enabled && (
        <div className="rounded-xl border border-[#FACC15]/25 bg-[#FACC15]/8 p-4">
          <div className="text-sm font-semibold text-[#FACC15] mb-1">
            This assistant is not reading its knowledge base
          </div>
          <p className="text-xs text-white/50 leading-relaxed">
            Entries are stored, but nothing here reaches the model. Turn on “Smart knowledge
            search” on the Agent Rules tab.
          </p>
        </div>
      )}

      <section className="glass-card p-6">
        <div className="flex flex-wrap items-start justify-between gap-4 mb-5">
          <div>
            <h2 className="font-semibold">Knowledge Base</h2>
            <p className="text-xs text-white/45 mt-1 leading-relaxed max-w-xl">
              Create and manage knowledge for your AI assistant. Every active entry is included in
              every reply. Tip: edit an existing entry instead of adding a second copy — they are
              all searched together.
            </p>
          </div>
          <button
            type="button"
            onClick={() =>
              setComposer({ title: "", content: "", sourceType: "text", sourceUrl: "" })
            }
            className="btn-primary text-sm py-2.5 px-4"
          >
            <Plus className="w-4 h-4" />
            Add rich text
          </button>
        </div>

        {/* Upload / import */}
        <input
          ref={fileInput}
          type="file"
          multiple
          accept={[...TEXT_EXTENSIONS, ...DOCUMENT_EXTENSIONS].join(",")}
          className="hidden"
          onChange={(event) => {
            // Copy out of the FileList before resetting the input: it is
            // live, and clearing value empties it in place.
            const files = Array.from(event.target.files ?? []);
            event.target.value = "";
            if (files.length > 0) void readFiles(files);
          }}
        />

        <div
          onDragOver={(event) => event.preventDefault()}
          onDrop={(event) => {
            event.preventDefault();
            void readFiles(Array.from(event.dataTransfer.files));
          }}
          className="rounded-xl border-2 border-dashed border-white/12 hover:border-accent/35 transition-colors p-8 text-center"
        >
          <Upload className="w-6 h-6 text-white/30 mx-auto mb-3" />
          <button
            type="button"
            onClick={() => fileInput.current?.click()}
            className="text-sm text-white/70 hover:text-white"
          >
            Click to upload, or drag and drop
          </button>
          <p className="text-[12px] text-white/35 mt-1.5">
            PDF, Word (.docx), .txt, .csv or .json
          </p>
          {linkOpen ? (
            <div className="mt-4 mx-auto max-w-lg text-left">
              <div className="flex flex-col sm:flex-row gap-2">
                <div className="relative flex-1 min-w-0">
                  <Link2 className="w-3.5 h-3.5 text-white/35 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    autoFocus
                    value={link}
                    onChange={(event) => setLink(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        importUrl();
                      }
                      if (event.key === "Escape") setLinkOpen(false);
                    }}
                    placeholder="Website, Google Doc or Google Sheet link"
                    className="w-full bg-white/5 border border-white/12 rounded-xl pl-9 pr-4 py-2.5 text-sm text-white placeholder-white/30 focus:outline-none focus:border-accent/50 transition-all"
                  />
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={importUrl}
                    disabled={pending || !link.trim()}
                    className="btn-primary text-sm py-2.5 px-4 flex-1 sm:flex-none disabled:opacity-50"
                  >
                    {pending && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    Fetch text
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setLinkOpen(false);
                      setLink("");
                    }}
                    className="btn-secondary text-sm py-2.5 px-4"
                  >
                    Cancel
                  </button>
                </div>
              </div>
              <p className="text-[12px] text-white/35 mt-2 leading-relaxed">
                The text is copied in once, so you can check it before adding. Google files must be
                shared as “Anyone with the link”.
              </p>
            </div>
          ) : (
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
              {drive && (
                <button
                  type="button"
                  onClick={fromDrive}
                  disabled={Boolean(driveBusy)}
                  className="btn-primary text-xs py-2 px-3.5 disabled:opacity-60"
                >
                  {driveBusy ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <FolderOpen className="w-3.5 h-3.5" />
                  )}
                  Google Drive
                </button>
              )}
              <button
                type="button"
                onClick={() => setLinkOpen(true)}
                className="btn-secondary text-xs py-2 px-3.5"
              >
                <Link2 className="w-3.5 h-3.5" />
                Import from URL
              </button>
            </div>
          )}
          {driveBusy && <p className="text-[12.5px] text-white/55 mt-3">{driveBusy}</p>}
          <p className="text-[12.5px] text-white/45 mt-4">
            Photos or videos?{" "}
            <button
              type="button"
              onClick={showMedia}
              className="font-semibold text-accent-ink hover:underline"
            >
              Add them in Photos &amp; videos ↓
            </button>
          </p>
        </div>

        {notice && (
          <div
            className={`mt-4 rounded-xl border p-3.5 flex items-start gap-2.5 ${
              notice.ok
                ? "border-accent/25 bg-accent/8"
                : "border-[#F87171]/25 bg-[#F87171]/8"
            }`}
          >
            <p className={`text-xs leading-relaxed flex-1 ${notice.ok ? "text-white/60" : "text-white/70"}`}>
              {notice.text}
            </p>
            <button
              type="button"
              onClick={() => setNotice(null)}
              aria-label="Dismiss"
              className="text-white/40 hover:text-white flex-shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {composer && (
          <div className="mt-5 rounded-xl border border-white/10 bg-white/3 p-4">
            <div className="flex items-center justify-between gap-3 mb-4">
              <h3 className="text-sm font-semibold">New knowledge entry</h3>
              <button
                type="button"
                onClick={() => setComposer(null)}
                aria-label="Discard"
                className="p-1.5 rounded-lg text-white/40 hover:text-white hover:bg-white/8 transition-colors"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <SaveForm action={saveKnowledgeEntry} label="Add to knowledge base">
              <input type="hidden" name="assistant_id" value={assistantId} />
              <input type="hidden" name="source_url" value={composer.sourceUrl} />

              <div className="grid md:grid-cols-2 gap-4">
                <TextInput
                  label="Title"
                  name="title"
                  value={composer.title}
                  onChange={(event) =>
                    setComposer({ ...composer, title: event.target.value })
                  }
                  placeholder="Refund policy"
                  required
                  hint="The assistant sees this as the heading above the content."
                />
                <Select
                  label="Type"
                  name="source_type"
                  value={composer.sourceType}
                  onChange={(event) =>
                    setComposer({ ...composer, sourceType: event.target.value })
                  }
                  options={[
                    { value: "text", label: "Note" },
                    { value: "faq", label: "Q&A" },
                    { value: "url", label: "Page" },
                    { value: "file", label: "Document" },
                  ]}
                />
              </div>

              <div className="mt-4">
                <TextArea
                  label="Content"
                  name="content"
                  rows={10}
                  required
                  value={composer.content}
                  onChange={(event) =>
                    setComposer({ ...composer, content: event.target.value })
                  }
                  placeholder="Paste the text the assistant should know. Plain sentences work better than bullet fragments."
                  hint={`${composer.content.length.toLocaleString()} characters. The assistant reads what is stored here — it never browses the web.`}
                />
              </div>
            </SaveForm>
          </div>
        )}

        {/* Existing entries */}
        <div className="mt-6">
          {entries.length === 0 ? (
            <div className="py-10 text-center">
              <div className="w-12 h-12 rounded-xl bg-accent/10 border border-accent/20 grid place-items-center mx-auto mb-3">
                <FileText className="w-5 h-5 text-accent-ink" />
              </div>
              <h3 className="font-semibold mb-1">No knowledge entries yet</h3>
              <p className="text-sm text-white/45 max-w-sm mx-auto leading-relaxed">
                Add text or upload a file so your assistant can answer from your content. Without
                it, it answers from its instructions alone and will say it needs to check anything
                specific to your business.
              </p>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-white/45 mb-3">
                <span>
                  <span className="text-white/80 font-semibold tabular-nums">{active.length}</span>{" "}
                  active
                  {entries.length !== active.length && ` of ${entries.length}`}
                </span>
                <span>
                  <span className="text-white/80 font-semibold tabular-nums">
                    {characters.toLocaleString()}
                  </span>{" "}
                  characters sent with every reply
                </span>
              </div>
              <ul className="space-y-2">
                {entries.map((entry) => (
                  <KnowledgeRow key={entry.id} entry={entry} assistantId={assistantId} />
                ))}
              </ul>
            </>
          )}
        </div>
      </section>
    </div>
  );
}

interface Draft {
  title: string;
  content: string;
  sourceType: string;
  sourceUrl: string;
}

function KnowledgeRow({
  entry,
  assistantId,
}: {
  entry: AssistantKnowledge;
  assistantId: string;
}) {
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const run = (action: (data: FormData) => Promise<{ ok: boolean; error?: string }>) => {
    const data = new FormData();
    data.set("id", entry.id);
    data.set("assistant_id", assistantId);
    data.set("is_active", String(entry.is_active));
    setError(null);
    startTransition(async () => {
      const result = await action(data);
      if (!result.ok) setError(describeAiFailure(result.error, "that").message);
    });
  };

  return (
    <li
      className={`rounded-xl border transition-colors ${
        entry.is_active ? "border-white/10 bg-white/3" : "border-white/8 bg-white/[0.015] opacity-60"
      }`}
    >
      <div className="flex items-start gap-3 p-3.5">
        <div className="w-8 h-8 rounded-lg bg-white/5 grid place-items-center flex-shrink-0 text-white/50">
          <FileText className="w-4 h-4" />
        </div>

        <button
          type="button"
          onClick={() => setOpen((current) => !current)}
          className="min-w-0 flex-1 text-left"
        >
          <div className="flex items-center gap-2">
            <span className="text-sm font-medium truncate">{entry.title}</span>
            <ChevronDown
              className={`w-3.5 h-3.5 text-white/30 transition-transform ${open ? "rotate-180" : ""}`}
            />
          </div>
          <div className="text-[12px] text-white/40 mt-0.5">
            {entry.content.length.toLocaleString()} characters
            {entry.assistant_id === null && " · shared with every assistant"}
          </div>
          {!open && <p className="text-[12px] text-white/35 mt-1 line-clamp-1">{entry.content}</p>}
        </button>

        <div className="flex items-center gap-1 flex-shrink-0">
          {pending && <Loader2 className="w-3.5 h-3.5 animate-spin text-white/40" />}
          <button
            type="button"
            onClick={() => run(toggleKnowledgeEntry)}
            disabled={pending}
            className="text-[12px] px-2.5 py-1 rounded-lg border border-white/12 text-white/55 hover:text-white hover:border-white/25 transition-colors disabled:opacity-50"
          >
            {entry.is_active ? "Disable" : "Enable"}
          </button>
          <button
            type="button"
            onClick={() => run(deleteKnowledgeEntry)}
            disabled={pending}
            aria-label={`Delete ${entry.title}`}
            className="p-1.5 rounded-lg text-white/35 hover:text-red-400 hover:bg-red-400/10 transition-colors disabled:opacity-50"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {open && (
        <div className="px-3.5 pb-3.5 -mt-1">
          <pre className="text-[12px] text-white/60 whitespace-pre-wrap leading-relaxed bg-white/3 border border-white/8 rounded-lg p-3 max-h-72 overflow-y-auto font-sans">
            {entry.content}
          </pre>
          {entry.source_url && (
            <a
              href={entry.source_url}
              target="_blank"
              rel="noreferrer"
              className="text-[12px] text-accent2-ink hover:underline inline-flex items-center gap-1 mt-2"
            >
              {entry.source_url}
            </a>
          )}
        </div>
      )}

      {error && (
        <p className="text-xs text-red-400 px-3.5 pb-3" role="alert">
          {error}
        </p>
      )}
    </li>
  );
}
