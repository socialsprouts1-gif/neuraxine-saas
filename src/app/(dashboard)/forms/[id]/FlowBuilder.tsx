"use client";

import { useMemo, useState, useTransition } from "react";
import CreateAtMeta from "@/components/ui/CreateAtMeta";
import { flowManagerUrl } from "@/lib/meta-links";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  AlignJustify,
  AlignLeft,
  ArrowLeft,
  Asterisk,
  CalendarDays,
  Captions,
  Check,
  ChevronDown,
  ChevronUp,
  CircleDot,
  ExternalLink,
  FileUp,
  Hash,
  Heading1,
  Heading2,
  Image as ImageIcon,
  ImageUp,
  KeyRound,
  Link2,
  ListChecks,
  Loader2,
  Mail,
  Phone,
  Plus,
  Send,
  SquareCheck,
  SquareChevronDown,
  Tags,
  TextCursorInput,
  Trash2,
  Type,
  type LucideIcon,
} from "lucide-react";
import {
  FILE_TYPES,
  FLOW_CATEGORIES,
  INPUT_TYPES,
  LIMITS,
  PALETTE,
  fieldFromPalette,
  helperLimit,
  isAnswering,
  isChoosing,
  isUpload,
  labelLimit,
  newField,
  newScreen,
  normaliseFieldName,
  optionLimit,
  stripDataPrefix,
  textLimit,
  uniqueName,
  validateFlow,
  type ComponentKind,
  type FileTypes,
  type FormField,
  type FormScreen,
  type InputType,
  type PaletteItem,
} from "@/lib/flow-json";
import { publishForm, saveForm, saveFormDelivery, sendForm, syncForm } from "../flow-actions";

/** What each component is called in the editor, in plain words. */
const KIND_LABELS: Record<ComponentKind, string> = {
  TextHeading: "Large Heading",
  TextSubheading: "Small Heading",
  TextBody: "Paragraph",
  TextCaption: "Caption",
  TextInput: "Text Input",
  TextArea: "Long Text",
  Dropdown: "Dropdown",
  RadioButtonsGroup: "Single Choice",
  CheckboxGroup: "Multiple Choice",
  DatePicker: "Date Picker",
  OptIn: "Consent Checkbox",
  ChipsSelector: "Chips",
  PhotoPicker: "Image Upload",
  DocumentPicker: "File Upload",
  Image: "Image",
  EmbeddedLink: "Link",
};

/** The glyph on each palette tile. */
const PALETTE_ICONS: Record<string, LucideIcon> = {
  heading: Heading1,
  subheading: Heading2,
  body: AlignLeft,
  caption: Captions,
  input: TextCursorInput,
  number: Hash,
  email: Mail,
  phone: Phone,
  password: Asterisk,
  passcode: KeyRound,
  textarea: AlignJustify,
  date: CalendarDays,
  dropdown: SquareChevronDown,
  radio: CircleDot,
  checkbox: ListChecks,
  chips: Tags,
  optin: SquareCheck,
  photo: ImageUp,
  document: FileUp,
  image: ImageIcon,
  link: Link2,
};

/** What a typed text box shows before anything is typed. */
const INPUT_PLACEHOLDERS: Record<InputType, string> = {
  text: "Enter text...",
  number: "Enter number",
  email: "Enter email",
  password: "••••••••",
  passcode: "Enter passcode",
  phone: "Enter phone number",
};

const FILE_TYPE_LABELS: Record<FileTypes, string> = {
  any: "Any file",
  pdf: "PDF only",
  images: "Pictures only",
  pdf_images: "PDF or pictures",
  office: "PDF, Word or Excel",
};

const TEXT_KINDS: ComponentKind[] = [
  "TextHeading",
  "TextSubheading",
  "TextBody",
  "TextCaption",
];

export default function FlowBuilder({
  id,
  initialName,
  initialCategory,
  initialScreens,
  initialDescription,
  initialInvitation,
  initialButtonText,
  status,
  previewUrl,
  metaFlowId,
  numbers = [],
  initialConnectionId,
  wabaId,
}: {
  id: string;
  initialName: string;
  initialCategory: string;
  initialScreens: FormScreen[];
  /** What the form is for, in one line. The AI assistant reads it. */
  initialDescription: string;
  /** The message sent above the form. */
  initialInvitation: string;
  /** The CTA on the message bubble. */
  initialButtonText: string;
  status: string;
  previewUrl: string | null;
  metaFlowId: string | null;
  /** The numbers this form could be created on. */
  numbers?: Array<{ id: string; label: string; wabaId: string; isDefault: boolean }>;
  /** The number already chosen, when one has been. */
  initialConnectionId?: string | null;
  /** The account Meta has the flow on, once it has one. */
  wabaId?: string | null;
}) {
  const router = useRouter();
  const [name, setName] = useState(initialName);
  const [category, setCategory] = useState(initialCategory);
  const [screens, setScreens] = useState<FormScreen[]>(
    initialScreens.length > 0 ? initialScreens : [seedScreen()]
  );
  const [activeKey, setActiveKey] = useState(
    initialScreens[0]?.key ?? screens[0]?.key ?? ""
  );
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [note, setNote] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);
  const [saving, startSaving] = useTransition();
  const [publishing, startPublishing] = useTransition();
  const [connectionId, setConnectionId] = useState(
    initialConnectionId ?? numbers.find((number) => number.isDefault)?.id ?? ""
  );

  // Once Meta has the flow it belongs to that account for good, so the
  // choice stops being a choice and becomes a fact worth stating.
  const locked = Boolean(metaFlowId);
  const liveOn = wabaId ? numbers.find((number) => number.wabaId === wabaId) : null;
  const [sendOpen, setSendOpen] = useState(false);

  const active = screens.find((screen) => screen.key === activeKey) ?? screens[0];
  const validation = useMemo(() => validateFlow(screens), [screens]);

  const patchScreen = (key: string, patch: Partial<FormScreen>) =>
    setScreens((current) =>
      current.map((screen) => (screen.key === key ? { ...screen, ...patch } : screen))
    );

  const patchField = (fieldKey: string, patch: Partial<FormField>) =>
    patchScreen(active.key, {
      fields: active.fields.map((field) =>
        field.key === fieldKey ? { ...field, ...patch } : field
      ),
    });

  const addField = (item: PaletteItem) =>
    patchScreen(active.key, {
      fields: [...active.fields, fieldFromPalette(item, allFields(screens))],
    });

  const removeField = (fieldKey: string) =>
    patchScreen(active.key, {
      fields: active.fields.filter((field) => field.key !== fieldKey),
    });

  const addScreen = () => {
    const screen = newScreen(screens.length);
    setScreens([...screens, screen]);
    setActiveKey(screen.key);
  };

  const removeScreen = (key: string) => {
    const remaining = screens.filter((screen) => screen.key !== key);
    setScreens(remaining.length > 0 ? remaining : [seedScreen()]);
    setActiveKey(remaining[0]?.key ?? "");
  };

  const toggle = (key: string) =>
    setCollapsed((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  // The account that will not take a form through the API, if we have
  // met it. Set here and read by the panel below, which replaces the
  // error rather than sitting under it.
  const [blockedWaba, setBlockedWaba] = useState<string | null>(null);

  const save = () =>
    startSaving(async () => {
      const result = await saveForm({ id, name, categories: [category], screens, connectionId });
      setBlockedWaba(result.blockedByAccount ? (result.wabaId ?? "") : null);
      if (result.blockedByAccount) {
        // No note at all: the panel says everything, and a red line
        // above it would only be the same news twice.
        router.refresh();
        return;
      }
      setNote({
        tone: result.ok ? "ok" : "bad",
        text: result.ok ? (result.message ?? "Saved.") : (result.error ?? "Could not save."),
      });
      router.refresh();
    });

  const publish = () =>
    startPublishing(async () => {
      // Save first: publishing sends whatever Meta last received, so an
      // unsaved edit would go live as the previous version.
      const saved = await saveForm({ id, name, categories: [category], screens, connectionId });
      if (!saved.ok) {
        setBlockedWaba(saved.blockedByAccount ? (saved.wabaId ?? "") : null);
        if (!saved.blockedByAccount) {
          setNote({ tone: "bad", text: saved.error ?? "Could not save." });
        }
        return;
      }
      const result = await publishForm(id);
      setNote({
        tone: result.ok ? "ok" : "bad",
        text: result.ok ? (result.message ?? "Published.") : (result.error ?? "Publish failed."),
      });
      router.refresh();
    });

  return (
    <div className="p-6 md:p-8">
      <div className="flex flex-wrap items-center justify-between gap-4 mb-7">
        <div className="flex items-center gap-4 min-w-0">
          <Link
            href="/forms"
            className="inline-flex items-center gap-1.5 text-sm text-white/50 hover:text-white transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            Back
          </Link>
          <h1 className="text-2xl font-bold tracking-tight shrink-0">Flow Builder</h1>
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            aria-label="Form name"
            className="bg-white/5 border border-white/12 rounded-xl px-3.5 py-2 text-sm min-w-0 w-56 focus:outline-none focus:border-accent/50"
          />
          <StatusPill status={status} />
        </div>

        <div className="flex items-center gap-2">
          {/* Which account this form is created on. A Flow lives on a
              WhatsApp Business Account, not on a workspace, so this is
              the single most consequential choice on the screen — and it
              used to be made silently by whichever number was default. */}
          {numbers.length > 0 && (
            locked ? (
              <span
                className="text-[12px] text-white/40 px-2.5 py-1.5 rounded-lg border border-white/10 bg-white/3"
                title="A Flow cannot move between accounts once Meta has created it."
              >
                on {liveOn?.label ?? `account ${wabaId}`}
              </span>
            ) : (
              <select
                value={connectionId}
                onChange={(event) => setConnectionId(event.target.value)}
                title="The WhatsApp account this form will be created on"
                className="bg-white/5 border border-white/12 rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-[#A855F7]/50"
              >
                <option value="" className="bg-[var(--surface-3)]">
                  Default number
                </option>
                {numbers.map((number) => (
                  <option key={number.id} value={number.id} className="bg-[var(--surface-3)]">
                    Create on {number.label}
                  </option>
                ))}
              </select>
            )
          )}

          <button
            type="button"
            onClick={() => setSendOpen(true)}
            disabled={!metaFlowId}
            title={metaFlowId ? "Send this form to a number" : "Press Update Flow first"}
            className="btn-secondary text-sm disabled:opacity-40"
          >
            <Send className="w-4 h-4" />
            Test send
          </button>
          <button type="button" onClick={save} disabled={saving} className="btn-secondary text-sm">
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
            Update Flow
          </button>
          <button
            type="button"
            onClick={publish}
            disabled={publishing || !validation.ok}
            className="btn-primary text-sm disabled:opacity-40"
          >
            {publishing ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Check className="w-4 h-4" />
            )}
            Publish
          </button>
        </div>
      </div>

      {/* The way through, when Meta will not take the form from here.
          Shown instead of the refusal: the account's token cannot manage
          its own WhatsApp Business Account, which nothing in this
          product can change, and WhatsApp Manager builds the same form
          in a browser. */}
      {blockedWaba !== null && (
        <div className="mb-5">
          <CreateAtMeta
            what="form"
            url={flowManagerUrl(blockedWaba)}
            fields={[
              {
                label: "Name",
                value: name,
                hint: "Must match exactly, or Sync will not find it.",
              },
              { label: "Category", value: category },
            ]}
          />
        </div>
      )}

      {note && blockedWaba === null && (
        <div
          className={`mb-5 rounded-xl border p-3 text-sm ${
            note.tone === "ok"
              ? "border-accent/25 bg-accent/8 text-accent-ink"
              : "border-[#F87171]/25 bg-[#F87171]/8 text-[#F87171]"
          }`}
        >
          {note.text}
        </div>
      )}

      <DeliveryCard
        id={id}
        initialDescription={initialDescription}
        initialInvitation={initialInvitation}
        initialButtonText={initialButtonText}
      />

      <div className="grid lg:grid-cols-[200px_minmax(0,1fr)_320px] gap-6 items-start">
        {/* Screens */}
        <div>
          <h2 className="text-lg font-semibold mb-3">Screens</h2>
          <div className="space-y-2">
            {screens.map((screen) => (
              <button
                key={screen.key}
                type="button"
                onClick={() => setActiveKey(screen.key)}
                className={`w-full text-left p-3.5 rounded-xl border transition-colors ${
                  screen.key === active.key
                    ? "border-accent/50 bg-accent/8"
                    : "border-white/10 bg-white/3 hover:border-white/20"
                }`}
              >
                <div className="font-medium text-sm truncate">{screen.title || "Untitled"}</div>
                <div className="text-[12px] text-white/40 mt-0.5">
                  {screen.fields.length} field{screen.fields.length === 1 ? "" : "s"}
                </div>
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={addScreen}
            className="btn-secondary text-sm w-full justify-center mt-2"
          >
            <Plus className="w-4 h-4" />
            Add Screen
          </button>
          {screens.length > 1 && (
            <button
              type="button"
              onClick={() => removeScreen(active.key)}
              className="w-full text-center text-[12px] text-white/35 hover:text-[#F87171] mt-3 transition-colors"
            >
              Remove this screen
            </button>
          )}
        </div>

        {/* Editor */}
        <div className="space-y-4">
          <Card>
            <CardHead icon={<Type className="w-4 h-4 text-white/50" />} title="Screen title" />
            <Counted value={active.title} limit={LIMITS.screenTitle}>
              <input
                value={active.title}
                onChange={(event) => patchScreen(active.key, { title: event.target.value })}
                className={input}
              />
            </Counted>
          </Card>

          {active.fields.map((field) => (
            <Card key={field.key}>
              <CardHead
                title={KIND_LABELS[field.kind]}
                collapsed={collapsed.has(field.key)}
                onToggle={() => toggle(field.key)}
                onDelete={() => removeField(field.key)}
              />
              {!collapsed.has(field.key) && (
                <FieldEditor
                  field={field}
                  screens={screens}
                  onChange={(patch) => patchField(field.key, patch)}
                />
              )}
            </Card>
          ))}

          <Card>
            <Field label="Button at the bottom of this screen">
              <Counted value={active.buttonLabel} limit={LIMITS.footerLabel}>
                <input
                  value={active.buttonLabel}
                  onChange={(event) =>
                    patchScreen(active.key, { buttonLabel: event.target.value })
                  }
                  className={input}
                />
              </Counted>
            </Field>
          </Card>

          <AddComponent onAdd={addField} isLastScreen={active.key === screens[screens.length - 1]?.key} />

          {!validation.ok && (
            <div className="rounded-xl border border-[#FACC15]/25 bg-[#FACC15]/8 p-3.5">
              <div className="flex items-center gap-1.5 text-xs font-medium text-[#FACC15] mb-1.5">
                <AlertTriangle className="w-3.5 h-3.5" />
                Fix before publishing
              </div>
              <ul className="text-[12px] text-white/60 space-y-1 list-disc list-inside">
                {validation.errors.slice(0, 5).map((error) => (
                  <li key={error}>{error}</li>
                ))}
              </ul>
            </div>
          )}
        </div>

        {/* Preview */}
        <div className="space-y-4">
          <Preview screen={active} />

          <div>
            <p className="text-xs font-medium text-white/60 mb-2">Preview Notes:</p>
            <ul className="text-[12px] text-white/40 space-y-1 list-disc list-inside leading-relaxed">
              <li>Rendering may vary on different devices</li>
              <li>Interactions are disabled in preview mode</li>
              <li>Actual WhatsApp styling may differ slightly</li>
            </ul>
          </div>

          <div>
            <span className="block text-xs font-medium text-white/70 mb-1.5">Category</span>
            <select
              value={category}
              onChange={(event) => setCategory(event.target.value)}
              className={input}
            >
              {FLOW_CATEGORIES.map((option) => (
                <option key={option} value={option} className="bg-[var(--surface-3)]">
                  {option.replace(/_/g, " ").toLowerCase()}
                </option>
              ))}
            </select>
          </div>

          <PreviewLink id={id} previewUrl={previewUrl} disabled={!metaFlowId} />
        </div>
      </div>

      {sendOpen && <SendDialog id={id} onClose={() => setSendOpen(false)} />}
    </div>
  );
}

function seedScreen(): FormScreen {
  const screen = newScreen(0);
  screen.fields = [newField("TextHeading"), newField("TextInput")];
  return screen;
}

function allFields(screens: FormScreen[]): FormField[] {
  return screens.flatMap((screen) => screen.fields);
}

// --- the editor for one component ----------------------------------------

function FieldEditor({
  field,
  screens,
  onChange,
}: {
  field: FormField;
  screens: FormScreen[];
  onChange: (patch: Partial<FormField>) => void;
}) {
  if (field.kind === "Image") return <ImageEditor field={field} onChange={onChange} />;
  if (field.kind === "EmbeddedLink") return <LinkEditor field={field} onChange={onChange} />;

  if (!isAnswering(field.kind)) {
    return (
      <div className="space-y-4">
        <Field label="Text Type">
          <select
            value={field.kind}
            onChange={(event) => onChange({ kind: event.target.value as ComponentKind })}
            className={input}
          >
            {TEXT_KINDS.map((kind) => (
              <option key={kind} value={kind} className="bg-[var(--surface-3)]">
                {KIND_LABELS[kind]}
              </option>
            ))}
          </select>
        </Field>

        <Field label="Text Content">
          <Counted value={field.text} limit={textLimit(field.kind)}>
            <textarea
              value={field.text}
              onChange={(event) => onChange({ text: event.target.value })}
              rows={field.kind === "TextBody" || field.kind === "TextCaption" ? 3 : 1}
              className={input}
            />
          </Counted>
        </Field>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {field.kind === "TextInput" && (
        <Field label="Input Type" hint="Sets the keyboard and what WhatsApp will accept.">
          <select
            value={field.inputType}
            onChange={(event) => onChange({ inputType: event.target.value as InputType })}
            className={input}
          >
            {INPUT_TYPES.map((type) => (
              <option key={type} value={type} className="bg-[var(--surface-3)]">
                {type[0].toUpperCase() + type.slice(1)}
              </option>
            ))}
          </select>
        </Field>
      )}

      <Field label="Label">
        <Counted value={field.label} limit={labelLimit(field.kind)}>
          <input
            value={field.label}
            onChange={(event) => onChange({ label: event.target.value })}
            // The answer key follows the label until someone edits it
            // directly, which is what makes a readable submission the
            // default rather than something you have to remember to set.
            onBlur={() => {
              if (!field.name || field.name.startsWith("field")) {
                onChange({
                  name: uniqueName(
                    normaliseFieldName(field.label),
                    allFields(screens).filter((other) => other.key !== field.key)
                  ),
                });
              }
            }}
            className={input}
          />
        </Counted>
      </Field>

      {field.kind !== "OptIn" && field.kind !== "ChipsSelector" && (
        <Field label={isUpload(field.kind) ? "Description (Optional)" : "Instructions (Optional)"}>
          <Counted value={field.helperText} limit={helperLimit(field.kind)}>
            <input
              value={field.helperText}
              onChange={(event) => onChange({ helperText: event.target.value })}
              placeholder="Shown in small text under the field"
              className={input}
            />
          </Counted>
        </Field>
      )}

      {isUpload(field.kind) && (
        <div className="grid sm:grid-cols-2 gap-4">
          <Field label="Most files one person can send">
            <select
              value={field.maxFiles ?? 1}
              onChange={(event) => onChange({ maxFiles: Number(event.target.value) })}
              className={input}
            >
              {Array.from({ length: LIMITS.maxFiles }, (_, index) => index + 1).map((count) => (
                <option key={count} value={count} className="bg-[var(--surface-3)]">
                  {count}
                </option>
              ))}
            </select>
          </Field>
          {field.kind === "DocumentPicker" && (
            <Field label="Accepts">
              <select
                value={field.fileTypes ?? "any"}
                onChange={(event) => onChange({ fileTypes: event.target.value as FileTypes })}
                className={input}
              >
                {FILE_TYPES.map((type) => (
                  <option key={type} value={type} className="bg-[var(--surface-3)]">
                    {FILE_TYPE_LABELS[type]}
                  </option>
                ))}
              </select>
            </Field>
          )}
        </div>
      )}

      {isChoosing(field.kind) && (
        <Field label="Options">
          <div className="space-y-2">
            {field.options.map((option, index) => (
              <div key={option.id} className="flex items-center gap-2">
                <input
                  value={option.title}
                  onChange={(event) =>
                    onChange({
                      options: field.options.map((entry, position) =>
                        position === index ? { ...entry, title: event.target.value } : entry
                      ),
                    })
                  }
                  maxLength={LIMITS.optionTitle}
                  className={input}
                />
                <button
                  type="button"
                  onClick={() =>
                    onChange({
                      options: field.options.filter((_, position) => position !== index),
                    })
                  }
                  aria-label={`Remove option ${index + 1}`}
                  className="p-2 rounded-lg text-white/30 hover:text-[#F87171] hover:bg-white/8 shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
          <button
            type="button"
            disabled={field.options.length >= optionLimit(field.kind)}
            onClick={() =>
              onChange({
                options: [
                  ...field.options,
                  {
                    // Ids must be stable and unique: they are what the
                    // answer contains, not the visible title.
                    id: String(
                      Math.max(0, ...field.options.map((o) => Number(o.id) || 0)) + 1
                    ),
                    title: `Option ${field.options.length + 1}`,
                  },
                ],
              })
            }
            className="btn-secondary text-xs mt-2 disabled:opacity-40"
          >
            <Plus className="w-3.5 h-3.5" />
            {field.kind === "ChipsSelector" ? "Add chip" : "Add option"}
          </button>
        </Field>
      )}

      <div className="flex flex-wrap items-center gap-4">
        <label className="flex items-center gap-2 text-xs text-white/70 cursor-pointer">
          <input
            type="checkbox"
            checked={field.required}
            onChange={(event) => onChange({ required: event.target.checked })}
            className="accent-[#22C55E]"
          />
          Required
        </label>

        <div className="flex items-center gap-2 text-[12px] text-white/35">
          <span>Answer key</span>
          <input
            value={field.name}
            onChange={(event) => onChange({ name: event.target.value })}
            onBlur={(event) => onChange({ name: normaliseFieldName(event.target.value) })}
            className="bg-white/5 border border-white/10 rounded-lg px-2 py-1 font-mono text-[12px] w-40 focus:outline-none focus:border-accent/40"
          />
        </div>
      </div>
    </div>
  );
}

const PALETTE_GROUPS: PaletteItem["group"][] = ["Text", "Questions", "Choices", "Uploads", "Media"];

/** The tiles a component is picked from, grouped the way people look for them. */
function AddComponent({
  onAdd,
  isLastScreen,
}: {
  onAdd: (item: PaletteItem) => void;
  isLastScreen: boolean;
}) {
  return (
    <div className="glass-card p-4">
      <p className="text-xs font-medium text-white/60 mb-3">Add a component</p>
      <div className="space-y-3.5">
        {PALETTE_GROUPS.map((group) => (
          <div key={group}>
            <p className="text-[11px] font-bold uppercase tracking-widest text-white/35 mb-1.5">
              {group}
            </p>
            <div className="grid grid-cols-3 sm:grid-cols-4 xl:grid-cols-5 gap-1.5">
              {PALETTE.filter((item) => item.group === group).map((item) => {
                const Icon = PALETTE_ICONS[item.id] ?? Type;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onAdd(item)}
                    className="flex flex-col items-center justify-center gap-1.5 rounded-xl border border-white/10 bg-white/3 hover:border-accent/40 hover:bg-accent/8 px-2 py-3 text-[12px] font-medium text-center transition-colors min-w-0"
                  >
                    <Icon className="w-[18px] h-[18px] text-accent-ink shrink-0" />
                    <span className="leading-tight break-words">{item.label}</span>
                  </button>
                );
              })}
            </div>
            {group === "Uploads" && !isLastScreen && (
              <p className="text-[11.5px] text-white/40 mt-1.5 leading-relaxed">
                Uploads only work on the last screen — WhatsApp sends files with the final submit.
              </p>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

/** Choose a picture; it is shrunk in the browser to what WhatsApp accepts. */
function ImageEditor({
  field,
  onChange,
}: {
  field: FormField;
  onChange: (patch: Partial<FormField>) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const choose = async (file: File | undefined) => {
    if (!file) return;
    setProblem(null);
    if (!/^image\/(jpeg|png|webp|gif)$/.test(file.type)) {
      setProblem("Choose a JPG, PNG or WebP picture.");
      return;
    }
    setBusy(true);
    try {
      const shrunk = await shrinkImage(file, LIMITS.imageChars);
      if (!shrunk) {
        setProblem("That picture could not be made small enough. Try a simpler one.");
        return;
      }
      onChange({ src: shrunk.base64, aspectRatio: shrunk.ratio });
    } catch {
      setProblem("That picture could not be read. Try another one.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <Field label="Picture" hint="JPG, PNG or WebP. Large pictures are shrunk automatically.">
        <div className="flex flex-wrap items-center gap-3">
          {field.src && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={`data:image/jpeg;base64,${stripDataPrefix(field.src)}`}
              alt=""
              className="h-16 w-auto max-w-[8rem] rounded-lg object-contain border border-white/10 bg-white"
            />
          )}
          <label className="btn-secondary text-xs cursor-pointer">
            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ImageUp className="w-3.5 h-3.5" />}
            {field.src ? "Change picture" : "Choose picture"}
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif"
              className="sr-only"
              onChange={(event) => {
                void choose(event.target.files?.[0]);
                event.target.value = "";
              }}
            />
          </label>
        </div>
        {problem && <p className="text-[12px] text-[#F87171] mt-1.5">{problem}</p>}
      </Field>
      <Field label="Description for screen readers (Optional)">
        <input
          value={field.text}
          onChange={(event) => onChange({ text: event.target.value })}
          placeholder="e.g. Our shop front"
          className={input}
        />
      </Field>
    </div>
  );
}

/** A tappable line of text that opens a web page. */
function LinkEditor({
  field,
  onChange,
}: {
  field: FormField;
  onChange: (patch: Partial<FormField>) => void;
}) {
  return (
    <div className="space-y-4">
      <Field label="Link text">
        <Counted value={field.text} limit={LIMITS.linkText}>
          <input
            value={field.text}
            onChange={(event) => onChange({ text: event.target.value })}
            className={input}
          />
        </Counted>
      </Field>
      <Field label="Opens" hint="A full web address starting with https://">
        <input
          value={field.url ?? ""}
          onChange={(event) => onChange({ url: event.target.value })}
          placeholder="https://yourshop.com/terms"
          inputMode="url"
          className={input}
        />
      </Field>
    </div>
  );
}

/**
 * Shrinks a picture until its base64 fits the limit: narrower first, then
 * lower JPEG quality. Drawn on white, because a transparent PNG turned
 * into a JPEG otherwise goes black behind the logo.
 */
async function shrinkImage(
  file: File,
  maxChars: number
): Promise<{ base64: string; ratio: number } | null> {
  const bitmap = await createImageBitmap(file);
  const ratio = bitmap.width / Math.max(1, bitmap.height);
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");
  if (!context) return null;

  for (const width of [1000, 800, 640, 480, 360]) {
    const scale = Math.min(1, width / bitmap.width);
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    context.fillStyle = "#FFFFFF";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.85, 0.72, 0.6, 0.5]) {
      const base64 = stripDataPrefix(canvas.toDataURL("image/jpeg", quality));
      if (base64.length <= maxChars) return { base64, ratio };
    }
  }
  return null;
}

// --- preview --------------------------------------------------------------

/**
 * What the screen will look like inside WhatsApp, in a phone.
 *
 * Colours are written as hex on purpose: the light theme redefines
 * "white" as ink so the rest of the app reads on paper, and a preview
 * built from `bg-white` came out black with black text on it.
 */
function Preview({ screen }: { screen: FormScreen }) {
  return (
    <div className="mx-auto w-full max-w-[300px] rounded-[2.4rem] bg-[#0D110D] p-2.5 shadow-xl">
      <div className="relative rounded-[1.9rem] bg-[#FFFFFF] text-[#111B21] overflow-hidden">
        <div className="absolute left-1/2 top-1.5 -translate-x-1/2 h-4 w-20 rounded-full bg-[#0D110D]" />
        <div className="flex items-center gap-2 px-4 pt-8 pb-3 border-b border-[#000000]/8">
          <span className="grid place-items-center w-6 h-6 rounded-full bg-[#128C7E] text-[#FFFFFF] text-[12px] font-semibold">
            ×
          </span>
          <span className="flex-1 text-center text-sm font-semibold truncate">
            {screen.title || "Untitled"}
          </span>
          <span className="text-[#000000]/40 text-sm">···</span>
        </div>

        <div className="p-4 space-y-3.5 min-h-[22rem] max-h-[34rem] overflow-y-auto">
          {screen.fields.map((field) => (
            <PreviewField key={field.key} field={field} />
          ))}

          <button
            type="button"
            disabled
            className="w-full rounded-full bg-[#008069] text-[#FFFFFF] text-sm font-medium py-3 mt-2"
          >
            {screen.buttonLabel || "Continue"}
          </button>

          <p className="text-[12px] text-[#000000]/45 text-center pt-1">
            Managed by the business. <span className="underline">Learn more</span>
          </p>
        </div>
      </div>
    </div>
  );
}

function PreviewField({ field }: { field: FormField }) {
  const star = field.required ? " *" : "";

  switch (field.kind) {
    case "TextHeading":
      return <h3 className="text-xl font-bold leading-snug">{field.text}</h3>;
    case "TextSubheading":
      return <h4 className="text-base font-semibold">{field.text}</h4>;
    case "TextBody":
      return <p className="text-sm text-black/75 whitespace-pre-wrap">{field.text}</p>;
    case "TextCaption":
      return <p className="text-[12px] text-black/50 whitespace-pre-wrap">{field.text}</p>;

    case "TextInput":
    case "TextArea":
    case "DatePicker":
      return (
        <div>
          <div className="text-xs text-black/60 mb-1">
            {field.label}
            {star}
          </div>
          <div
            className={`rounded-lg border border-black/15 px-3 py-2.5 text-sm text-black/30 ${
              field.kind === "TextArea" ? "h-16" : ""
            }`}
          >
            {field.kind === "DatePicker"
              ? "Select a date"
              : field.kind === "TextInput" && field.inputType !== "text"
                ? INPUT_PLACEHOLDERS[field.inputType]
                : "Enter text..."}
          </div>
          {field.helperText && (
            <div className="text-[12px] text-black/45 mt-1">{field.helperText}</div>
          )}
        </div>
      );

    case "Dropdown":
      return (
        <div>
          <div className="text-xs text-black/60 mb-1">
            {field.label}
            {star}
          </div>
          <div className="rounded-lg border border-black/15 px-3 py-2.5 text-sm text-black/30 flex items-center justify-between">
            <span>Select</span>
            <ChevronDown className="w-4 h-4" />
          </div>
        </div>
      );

    case "RadioButtonsGroup":
    case "CheckboxGroup":
      return (
        <div>
          <div className="text-xs text-black/60 mb-1.5">
            {field.label}
            {star}
          </div>
          <div className="space-y-1.5">
            {field.options.map((option) => (
              <div key={option.id} className="flex items-center gap-2.5 text-sm">
                <span
                  className={`w-4 h-4 border border-black/30 shrink-0 ${
                    field.kind === "RadioButtonsGroup" ? "rounded-full" : "rounded"
                  }`}
                />
                {option.title}
              </div>
            ))}
          </div>
        </div>
      );

    case "OptIn":
      return (
        <div className="flex items-start gap-2.5 text-sm">
          <span className="w-4 h-4 rounded border border-black/30 shrink-0 mt-0.5" />
          <span className="text-black/75">
            {field.label}
            {star}
          </span>
        </div>
      );

    case "ChipsSelector":
      return (
        <div>
          <div className="text-xs text-black/60 mb-1.5">
            {field.label}
            {star}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {field.options.map((option) => (
              <span
                key={option.id}
                className="rounded-full border border-black/20 px-3 py-1 text-[12.5px] text-black/75"
              >
                {option.title}
              </span>
            ))}
          </div>
        </div>
      );

    case "PhotoPicker":
    case "DocumentPicker":
      return (
        <div>
          <div className="text-xs text-black/60 mb-1">
            {field.label}
            {star}
          </div>
          {field.helperText && (
            <div className="text-[12px] text-black/45 mb-1.5">{field.helperText}</div>
          )}
          <div className="rounded-lg border border-dashed border-black/25 px-3 py-3 text-sm text-[#008069] flex items-center gap-2">
            {field.kind === "PhotoPicker" ? (
              <ImageUp className="w-4 h-4" />
            ) : (
              <FileUp className="w-4 h-4" />
            )}
            {field.kind === "PhotoPicker" ? "Take photo or choose from gallery" : "Upload document"}
          </div>
          <div className="text-[11px] text-black/40 mt-1">
            Up to {field.maxFiles ?? 1} file{(field.maxFiles ?? 1) === 1 ? "" : "s"}
          </div>
        </div>
      );

    case "Image":
      return field.src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={`data:image/jpeg;base64,${stripDataPrefix(field.src)}`}
          alt={field.text}
          className="w-full rounded-lg object-contain"
        />
      ) : (
        <div className="rounded-lg bg-black/5 aspect-video grid place-items-center text-black/30">
          <ImageIcon className="w-6 h-6" />
        </div>
      );

    case "EmbeddedLink":
      return (
        <p className="text-sm text-[#008069] font-medium">{field.text || "Link"}</p>
      );
  }
}

function PreviewLink({
  id,
  previewUrl,
  disabled,
}: {
  id: string;
  previewUrl: string | null;
  disabled: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [url, setUrl] = useState(previewUrl);
  const [problem, setProblem] = useState<string | null>(null);

  if (disabled) return null;

  return (
    <div>
      {url ? (
        <a
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          className="btn-secondary text-sm w-full justify-center"
        >
          <ExternalLink className="w-4 h-4" />
          Open on WhatsApp
        </a>
      ) : (
        <button
          type="button"
          disabled={pending}
          onClick={() =>
            startTransition(async () => {
              const result = await syncForm(id);
              if (result.ok) setUrl(result.previewUrl ?? null);
              else setProblem(result.error ?? "Could not reach WhatsApp.");
              router.refresh();
            })
          }
          className="btn-secondary text-sm w-full justify-center"
        >
          {pending ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
          Get preview link
        </button>
      )}
      {problem && <p className="text-[12px] text-[#F87171] mt-2">{problem}</p>}
    </div>
  );
}

function SendDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const [waId, setWaId] = useState("");
  const [cta, setCta] = useState("Open form");
  const [body, setBody] = useState("Tap below to fill in the form.");
  const [note, setNote] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 grid place-items-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Send form"
      onClick={(event) => {
        if (event.target === event.currentTarget && !pending) onClose();
      }}
    >
      <div className="glass-card w-full max-w-md p-6 space-y-4">
        <h3 className="font-semibold">Send this form</h3>
        <p className="text-xs text-white/45 leading-relaxed">
          While the form is a draft, only numbers on your WhatsApp account can open it — which
          is exactly what you want for a test.
        </p>

        <Field
          label="WhatsApp number"
          hint="Country code first, no + and no spaces — an Indian number is 91 then the ten digits, like 919876543210."
        >
          <input
            value={waId}
            onChange={(event) => setWaId(event.target.value)}
            placeholder="919876543210"
            className={input}
          />
        </Field>
        <Field label="Message">
          <input value={body} onChange={(event) => setBody(event.target.value)} className={input} />
        </Field>
        <Field label="Button text">
          <input
            value={cta}
            onChange={(event) => setCta(event.target.value)}
            maxLength={20}
            className={input}
          />
        </Field>

        {note && <p className="text-xs text-white/60">{note}</p>}

        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className="btn-secondary text-sm">
            Close
          </button>
          <button
            type="button"
            disabled={pending || !waId.trim()}
            onClick={() =>
              startTransition(async () => {
                const result = await sendForm({ id, waId, cta, body });
                setNote(result.ok ? (result.message ?? "Sent.") : (result.error ?? "Failed."));
              })
            }
            className="btn-primary text-sm disabled:opacity-40"
          >
            {pending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
            Send
          </button>
        </div>
      </div>
    </div>
  );
}

// --- small shared pieces --------------------------------------------------

const input =
  "w-full bg-white/5 border border-white/12 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-white/30 focus:outline-none focus:border-accent/50 transition-all";

function Card({ children }: { children: React.ReactNode }) {
  return <div className="glass-card p-5">{children}</div>;
}

function CardHead({
  title,
  icon,
  collapsed,
  onToggle,
  onDelete,
}: {
  title: string;
  icon?: React.ReactNode;
  collapsed?: boolean;
  onToggle?: () => void;
  onDelete?: () => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3 mb-4">
      <div className="flex items-center gap-2 min-w-0">
        {icon}
        <h3 className="font-medium truncate">{title}</h3>
      </div>
      <div className="flex items-center gap-1 shrink-0">
        {onToggle && (
          <button
            type="button"
            onClick={onToggle}
            aria-label={collapsed ? `Expand ${title}` : `Collapse ${title}`}
            className="p-1.5 rounded-lg text-white/40 hover:text-white hover:bg-white/8"
          >
            {collapsed ? (
              <ChevronDown className="w-4 h-4" />
            ) : (
              <ChevronUp className="w-4 h-4" />
            )}
          </button>
        )}
        {onDelete && (
          <button
            type="button"
            onClick={onDelete}
            aria-label={`Delete ${title}`}
            className="p-1.5 rounded-lg text-white/30 hover:text-[#F87171] hover:bg-white/8"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        )}
      </div>
    </div>
  );
}

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <span className="block text-xs font-medium text-white/70 mb-1.5">{label}</span>
      {children}
      {hint && <span className="block text-[12px] text-white/35 mt-1">{hint}</span>}
    </div>
  );
}

/** A character counter that turns red before Meta refuses the document. */
function Counted({
  value,
  limit,
  children,
}: {
  value: string;
  limit: number;
  children: React.ReactNode;
}) {
  return (
    <div>
      {children}
      <span
        className={`block text-[12px] mt-1 ${
          value.length > limit ? "text-[#F87171]" : "text-white/35"
        }`}
      >
        {value.length}/{limit}
      </span>
    </div>
  );
}

function StatusPill({ status }: { status: string }) {
  const tone =
    status === "published"
      ? "bg-accent/10 text-accent-ink border-accent/20"
      : status === "draft"
        ? "bg-[#FACC15]/10 text-[#FACC15] border-[#FACC15]/20"
        : "bg-white/5 text-white/50 border-white/10";

  return (
    <span className={`px-2.5 py-0.5 rounded-lg text-[12px] font-medium border ${tone}`}>
      {status}
    </span>
  );
}


/**
 * How this form introduces itself when something sends it.
 *
 * Saved apart from the screens, and saved to the database rather than to
 * Meta — none of it is part of the Flow JSON. Keeping it on the form means
 * the inbox, a chatbot node and the AI assistant all send the same message
 * above the same button without anyone typing it three times.
 */
function DeliveryCard({
  id,
  initialDescription,
  initialInvitation,
  initialButtonText,
}: {
  id: string;
  initialDescription: string;
  initialInvitation: string;
  initialButtonText: string;
}) {
  const [description, setDescription] = useState(initialDescription);
  const [invitation, setInvitation] = useState(initialInvitation);
  const [buttonText, setButtonText] = useState(initialButtonText);
  const [note, setNote] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const dirty =
    description !== initialDescription ||
    invitation !== initialInvitation ||
    buttonText !== initialButtonText;

  return (
    <div className="glass-card p-5 mb-6">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div>
          <h2 className="font-semibold">How it is sent</h2>
          <p className="text-xs text-white/45 mt-1 leading-relaxed max-w-2xl">
            What the customer sees above the form, and what the AI assistant is told about it.
            None of this goes to WhatsApp with the form itself, so changing it needs no
            republishing.
          </p>
        </div>
        <div className="flex items-center gap-3">
          {note && <span className="text-xs text-white/50">{note}</span>}
          <button
            type="button"
            disabled={pending || !dirty}
            onClick={() =>
              startTransition(async () => {
                const data = new FormData();
                data.set("id", id);
                data.set("description", description);
                data.set("invitation", invitation);
                data.set("button_text", buttonText);
                const result = await saveFormDelivery(data);
                setNote(result.ok ? "Saved." : (result.error ?? "Could not save."));
              })
            }
            className="btn-secondary text-sm disabled:opacity-40"
          >
            {pending ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
            Save
          </button>
        </div>
      </div>

      <div className="grid md:grid-cols-3 gap-4">
        <div className="md:col-span-2">
          <span className="block text-xs font-medium text-white/70 mb-1.5">
            Message sent above the form
          </span>
          <input
            value={invitation}
            onChange={(event) => setInvitation(event.target.value)}
            placeholder="Tap below to fill this in — it only takes a moment."
            className={input}
          />
        </div>
        <div>
          <span className="block text-xs font-medium text-white/70 mb-1.5">Button label</span>
          <input
            value={buttonText}
            onChange={(event) => setButtonText(event.target.value)}
            maxLength={20}
            placeholder="Open form"
            className={input}
          />
        </div>
        <div className="md:col-span-3">
          <span className="block text-xs font-medium text-white/70 mb-1.5">
            When should the AI assistant send this?
          </span>
          <input
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder="When the customer wants to book a time with us."
            className={input}
          />
          <p className="text-[12px] text-white/35 mt-1.5 leading-relaxed">
            One line. The assistant sees this next to the form&rsquo;s name and uses it to decide
            when the form is the right answer — without it, it only has the name to go on.
          </p>
        </div>
      </div>
    </div>
  );
}
