// Turning a form a person drew on screen into the Flow JSON Meta will accept.
//
// WhatsApp Flows are a JSON document, not a UI: screens hold a layout, the
// layout holds a Form, the Form holds components, and the last component is
// a Footer whose action either navigates to the next screen or completes the
// flow. Meta validates the whole document on upload and answers with line
// and column numbers, so everything checkable is checked here first — a
// round trip to find out a label is one character too long is a bad trade.
//
// Shapes verified against Meta's Flow JSON reference: component properties
// are hyphenated (`input-type`, `on-click-action`), while the four
// top-level/screen keys below keep their underscores.

/** The Flow JSON version this builder emits. */
export const FLOW_JSON_VERSION = "7.3";

/** The version field on the interactive message that opens a flow. */
export const FLOW_MESSAGE_VERSION = "3";

export const FLOW_CATEGORIES = [
  "SIGN_UP",
  "SIGN_IN",
  "APPOINTMENT_BOOKING",
  "LEAD_GENERATION",
  "CONTACT_US",
  "CUSTOMER_SUPPORT",
  "SURVEY",
  "OTHER",
] as const;
export type FlowCategory = (typeof FLOW_CATEGORIES)[number];

export const COMPONENT_KINDS = [
  "TextHeading",
  "TextSubheading",
  "TextBody",
  "TextCaption",
  "TextInput",
  "TextArea",
  "Dropdown",
  "RadioButtonsGroup",
  "CheckboxGroup",
  "DatePicker",
  "OptIn",
  "ChipsSelector",
  "PhotoPicker",
  "DocumentPicker",
  "Image",
  "EmbeddedLink",
] as const;
export type ComponentKind = (typeof COMPONENT_KINDS)[number];

/**
 * Which files a document upload accepts. A short list of presets rather
 * than Meta's twenty MIME types, because "PDF only" is the question a
 * business is actually answering.
 */
export const FILE_TYPES = ["any", "pdf", "images", "pdf_images", "office"] as const;
export type FileTypes = (typeof FILE_TYPES)[number];

const MIME_TYPES: Record<Exclude<FileTypes, "any">, string[]> = {
  pdf: ["application/pdf"],
  images: ["image/jpeg", "image/png", "image/webp", "image/heic"],
  pdf_images: ["application/pdf", "image/jpeg", "image/png", "image/webp", "image/heic"],
  office: [
    "application/pdf",
    "application/msword",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/vnd.ms-excel",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ],
};

export const INPUT_TYPES = ["text", "number", "email", "password", "passcode", "phone"] as const;
export type InputType = (typeof INPUT_TYPES)[number];

/** Components that collect an answer, as opposed to just displaying words. */
const ANSWERING: ReadonlySet<ComponentKind> = new Set([
  "TextInput",
  "TextArea",
  "Dropdown",
  "RadioButtonsGroup",
  "CheckboxGroup",
  "DatePicker",
  "OptIn",
  "ChipsSelector",
  "PhotoPicker",
  "DocumentPicker",
]);

/** Components that offer a list of choices. */
const CHOOSING: ReadonlySet<ComponentKind> = new Set([
  "Dropdown",
  "RadioButtonsGroup",
  "CheckboxGroup",
  "ChipsSelector",
]);

/** Components the customer attaches files through. */
const UPLOADING: ReadonlySet<ComponentKind> = new Set(["PhotoPicker", "DocumentPicker"]);

export function isAnswering(kind: ComponentKind): boolean {
  return ANSWERING.has(kind);
}

export function isChoosing(kind: ComponentKind): boolean {
  return CHOOSING.has(kind);
}

export function isUpload(kind: ComponentKind): boolean {
  return UPLOADING.has(kind);
}

/** Answers that arrive as a list rather than one value. */
function isListAnswer(kind: ComponentKind): boolean {
  return kind === "CheckboxGroup" || kind === "ChipsSelector";
}

// Meta's own limits. Exceeding any of them is a rejected upload, so the
// editor counts against these rather than discovering them later.
export const LIMITS = {
  screenTitle: 80,
  heading: 80,
  body: 4096,
  label: { TextInput: 20, TextArea: 20, DatePicker: 40, OptIn: 120, wide: 80, default: 30 },
  helperText: 80,
  /** An upload's description line, which Meta allows to run longer. */
  uploadDescription: 300,
  footerLabel: 35,
  optionTitle: 30,
  childrenPerScreen: 50,
  options: 200,
  /** Radio buttons, checkboxes and chips stop at twenty. */
  shortOptions: 20,
  /** Chips are a choice between several, so one chip is refused. */
  chipsMinimum: 2,
  linkText: 25,
  linksPerScreen: 2,
  imagesPerScreen: 3,
  /** Base64 characters for one picture — about 150 KB of image. */
  imageChars: 200_000,
  /** All the pictures in one form together, so saving it stays quick. */
  formImageChars: 1_200_000,
  /** WhatsApp sends at most ten files back with a submission. */
  maxFiles: 10,
} as const;

export function labelLimit(kind: ComponentKind): number {
  if (kind === "TextInput" || kind === "TextArea") return LIMITS.label.TextInput;
  if (kind === "DatePicker") return LIMITS.label.DatePicker;
  if (kind === "OptIn") return LIMITS.label.OptIn;
  if (kind === "ChipsSelector" || isUpload(kind)) return LIMITS.label.wide;
  return LIMITS.label.default;
}

/** The most options a choice component can carry. */
export function optionLimit(kind: ComponentKind): number {
  return kind === "Dropdown" ? LIMITS.options : LIMITS.shortOptions;
}

/** How long an upload's instructions may be. */
export function helperLimit(kind: ComponentKind): number {
  return isUpload(kind) ? LIMITS.uploadDescription : LIMITS.helperText;
}

export function textLimit(kind: ComponentKind): number {
  return kind === "TextHeading" || kind === "TextSubheading" ? LIMITS.heading : LIMITS.body;
}

export interface FieldOption {
  id: string;
  title: string;
}

/** One component as the editor holds it — flat, so every kind uses one shape. */
export interface FormField {
  /** Editor-local, for React keys and reordering. Never reaches Meta. */
  key: string;
  kind: ComponentKind;
  /** Display components: the words shown. */
  text: string;
  /** Answering components: the key the answer arrives under. */
  name: string;
  label: string;
  inputType: InputType;
  required: boolean;
  helperText: string;
  options: FieldOption[];
  /** EmbeddedLink: the web address it opens. */
  url?: string;
  /** Image: the picture, as base64 JPEG or PNG without a data: prefix. */
  src?: string;
  /** Image: width over height, so the picture keeps its shape. */
  aspectRatio?: number;
  /** Uploads: the most files one person may attach. */
  maxFiles?: number;
  /** DocumentPicker: which files it accepts. */
  fileTypes?: FileTypes;
}

export interface FormScreen {
  key: string;
  /** The id Meta routes by. Uppercase, unique, never "SUCCESS". */
  screenId: string;
  title: string;
  /** The Footer's label — the button at the bottom of the screen. */
  buttonLabel: string;
  fields: FormField[];
}

// --- defaults -------------------------------------------------------------

let counter = 0;
/** Editor-local ids. Not persisted as anything Meta sees. */
function localKey(prefix: string): string {
  counter += 1;
  return `${prefix}_${counter}_${Math.random().toString(36).slice(2, 8)}`;
}

export function newField(kind: ComponentKind, existing: FormField[] = []): FormField {
  const field: FormField = {
    key: localKey("f"),
    kind,
    text: STARTER_TEXT[kind] ?? "",
    name: uniqueName(defaultName(kind), existing),
    label: defaultLabel(kind),
    inputType: "text",
    required: false,
    helperText: "",
    options: isChoosing(kind)
      ? [
          { id: "1", title: "Option 1" },
          { id: "2", title: "Option 2" },
        ]
      : [],
  };
  if (kind === "EmbeddedLink") field.url = "https://";
  if (isUpload(kind)) field.maxFiles = 1;
  if (kind === "DocumentPicker") field.fileTypes = "any";
  return field;
}

/** Words a new text component starts with, so it is never added empty. */
const STARTER_TEXT: Partial<Record<ComponentKind, string>> = {
  TextHeading: "Welcome to our form",
  TextSubheading: "A few quick details",
  TextBody: "Fill this in and we'll get back to you shortly.",
  TextCaption: "Takes less than a minute.",
  EmbeddedLink: "Read our terms",
};

/** A text box preset for one kind of answer — the palette's Number, Email, Phone… */
export function newInputField(inputType: InputType, existing: FormField[] = []): FormField {
  const field = newField("TextInput", existing);
  const preset = INPUT_PRESETS[inputType];
  field.inputType = inputType;
  field.label = preset.label;
  field.name = uniqueName(preset.name, existing);
  return field;
}

const INPUT_PRESETS: Record<InputType, { label: string; name: string }> = {
  text: { label: "Your Name", name: "text_field" },
  number: { label: "Number", name: "number" },
  email: { label: "Email", name: "email" },
  password: { label: "Password", name: "password" },
  passcode: { label: "Passcode", name: "passcode" },
  phone: { label: "Phone Number", name: "phone" },
};

/** One tile in the builder's palette. */
export interface PaletteItem {
  id: string;
  label: string;
  group: "Text" | "Questions" | "Choices" | "Uploads" | "Media";
  kind: ComponentKind;
  inputType?: InputType;
}

/** Everything the builder offers, grouped the way a person looks for it. */
export const PALETTE: PaletteItem[] = [
  { id: "heading", label: "Heading", group: "Text", kind: "TextHeading" },
  { id: "subheading", label: "Subheading", group: "Text", kind: "TextSubheading" },
  { id: "body", label: "Paragraph", group: "Text", kind: "TextBody" },
  { id: "caption", label: "Caption", group: "Text", kind: "TextCaption" },
  { id: "input", label: "Input", group: "Questions", kind: "TextInput", inputType: "text" },
  { id: "number", label: "Number", group: "Questions", kind: "TextInput", inputType: "number" },
  { id: "email", label: "Email", group: "Questions", kind: "TextInput", inputType: "email" },
  { id: "phone", label: "Phone", group: "Questions", kind: "TextInput", inputType: "phone" },
  { id: "password", label: "Password", group: "Questions", kind: "TextInput", inputType: "password" },
  { id: "passcode", label: "Passcode", group: "Questions", kind: "TextInput", inputType: "passcode" },
  { id: "textarea", label: "Long text", group: "Questions", kind: "TextArea" },
  { id: "date", label: "Date", group: "Questions", kind: "DatePicker" },
  { id: "dropdown", label: "Dropdown", group: "Choices", kind: "Dropdown" },
  { id: "radio", label: "Single choice", group: "Choices", kind: "RadioButtonsGroup" },
  { id: "checkbox", label: "Checkboxes", group: "Choices", kind: "CheckboxGroup" },
  { id: "chips", label: "Chips", group: "Choices", kind: "ChipsSelector" },
  { id: "optin", label: "Opt-in", group: "Choices", kind: "OptIn" },
  { id: "photo", label: "Image upload", group: "Uploads", kind: "PhotoPicker" },
  { id: "document", label: "File upload", group: "Uploads", kind: "DocumentPicker" },
  { id: "image", label: "Image", group: "Media", kind: "Image" },
  { id: "link", label: "Link", group: "Media", kind: "EmbeddedLink" },
];

/** Makes the component a palette tile stands for. */
export function fieldFromPalette(item: PaletteItem, existing: FormField[] = []): FormField {
  return item.kind === "TextInput" && item.inputType
    ? newInputField(item.inputType, existing)
    : newField(item.kind, existing);
}

export function newScreen(index: number): FormScreen {
  return {
    key: localKey("s"),
    screenId: normaliseScreenId(`SCREEN_${index + 1}`),
    title: index === 0 ? "Basic" : `Screen ${index + 1}`,
    buttonLabel: "Continue",
    fields: [],
  };
}

function defaultName(kind: ComponentKind): string {
  switch (kind) {
    case "TextInput":
      return "text_field";
    case "TextArea":
      return "long_text";
    case "Dropdown":
      return "choice";
    case "RadioButtonsGroup":
      return "option";
    case "CheckboxGroup":
      return "options";
    case "DatePicker":
      return "date";
    case "OptIn":
      return "consent";
    case "ChipsSelector":
      return "interests";
    case "PhotoPicker":
      return "photos";
    case "DocumentPicker":
      return "documents";
    default:
      return "field";
  }
}

function defaultLabel(kind: ComponentKind): string {
  switch (kind) {
    case "TextInput":
      return "Your Name";
    case "TextArea":
      return "Message";
    case "Dropdown":
      return "Choose one";
    case "RadioButtonsGroup":
      return "Pick one";
    case "CheckboxGroup":
      return "Select any";
    case "DatePicker":
      return "Pick a date";
    case "OptIn":
      return "I agree to be contacted";
    case "ChipsSelector":
      return "Pick what interests you";
    case "PhotoPicker":
      return "Upload a photo";
    case "DocumentPicker":
      return "Upload a document";
    default:
      return "";
  }
}

/**
 * Answers are keyed by name, so a repeat would silently overwrite.
 *
 * The suffix goes through normaliseFieldName so it comes out as a word —
 * "email_two", not "email_2", which Meta refuses.
 */
export function uniqueName(base: string, existing: FormField[]): string {
  const taken = new Set(existing.filter((field) => isAnswering(field.kind)).map((f) => f.name));
  if (!taken.has(base)) return base;
  for (let suffix = 2; suffix < 500; suffix += 1) {
    const candidate = normaliseFieldName(`${base}_${suffix}`);
    if (!taken.has(candidate)) return candidate;
  }
  return normaliseFieldName(`${base}_${Date.now()}`);
}

/**
 * "Your Name" -> "your_name". Meta requires a JSON-safe identifier.
 *
 * Component names carry the same restriction as screen ids: letters and
 * underscores only, no digits. Digits are spelled out rather than dropped
 * so two fields that differ only by a number stay distinct.
 */
export function normaliseFieldName(input: string): string {
  const cleaned = input
    .trim()
    .toLowerCase()
    .replace(/\d/g, (digit) => DIGIT_WORDS[Number(digit)].toLowerCase())
    .replace(/[^a-z]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40)
    .replace(/_+$/, "");
  return cleaned && /^[a-z]/.test(cleaned) ? cleaned : `field_${cleaned}`.replace(/_+$/, "");
}

const DIGIT_WORDS = [
  "ZERO",
  "ONE",
  "TWO",
  "THREE",
  "FOUR",
  "FIVE",
  "SIX",
  "SEVEN",
  "EIGHT",
  "NINE",
] as const;

/**
 * "Contact us" -> "CONTACT_US". Screen ids route the flow.
 *
 * Meta allows letters and underscores only — a digit anywhere in a screen
 * id is rejected outright with "Property 'id' should only consist of
 * alphabets and underscores". Digits are spelled out rather than dropped,
 * so "SCREEN_2" and "SCREEN_3" stay distinct instead of collapsing into
 * one id and silently merging two screens.
 */
export function normaliseScreenId(input: string): string {
  const cleaned = input
    .trim()
    .toUpperCase()
    .replace(/\d/g, (digit) => DIGIT_WORDS[Number(digit)])
    .replace(/[^A-Z]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40)
    // A trailing underscore can survive the slice above.
    .replace(/_+$/, "");
  return cleaned && /^[A-Z]/.test(cleaned) ? cleaned : `SCREEN_${cleaned}`.replace(/_+$/, "");
}

/**
 * Brings a stored form back within Meta's rules.
 *
 * Forms saved before screen ids were known to reject digits carry ids like
 * SCREEN_1, which Meta refuses on every upload. Repairing on load fixes
 * them in place rather than leaving the author with a form that can never
 * be published and no way to see why. Navigation is derived from screen
 * order, not from stored references, so renaming an id breaks nothing.
 */
export function repairScreens(screens: FormScreen[]): FormScreen[] {
  const taken = new Set<string>();

  return repairNames(screens).map((screen) => {
    let id = normaliseScreenId(screen.screenId || "SCREEN");
    // SUCCESS is Meta's own end state and cannot be claimed by a screen.
    if (id === "SUCCESS") id = "SUCCESS_SCREEN";

    if (taken.has(id)) {
      let suffix = 2;
      while (taken.has(normaliseScreenId(`${id}_${suffix}`))) suffix += 1;
      id = normaliseScreenId(`${id}_${suffix}`);
    }
    taken.add(id);

    return { ...screen, screenId: id, fields: screen.fields };
  });
}

/**
 * Brings stored field names back within Meta's rules, keeping them unique
 * across the whole form — answers land in one object keyed by name, so a
 * repeat anywhere loses one of the two.
 */
function repairNames(screens: FormScreen[]): FormScreen[] {
  const taken = new Set<string>();

  return screens.map((screen) => ({
    ...screen,
    fields: screen.fields.map((field) => {
      if (!isAnswering(field.kind)) return field;

      let name = normaliseFieldName(field.name || defaultName(field.kind));
      if (taken.has(name)) {
        for (let suffix = 2; suffix < 500; suffix += 1) {
          const candidate = normaliseFieldName(`${name}_${suffix}`);
          if (!taken.has(candidate)) {
            name = candidate;
            break;
          }
        }
      }
      taken.add(name);

      return name === field.name ? field : { ...field, name };
    }),
  }));
}

// --- validation -----------------------------------------------------------

export interface Validation {
  ok: boolean;
  errors: string[];
}

export function validateFlow(screens: FormScreen[]): Validation {
  const errors: string[] = [];

  if (screens.length === 0) {
    return { ok: false, errors: ["A form needs at least one screen."] };
  }

  const seenScreenIds = new Set<string>();
  const seenNames = new Set<string>();

  // Files only travel with the final submission: WhatsApp refuses an
  // upload in the hand-over between screens, and takes one upload box per
  // submission. Said here in words, because Meta's refusal is a JSON path.
  const uploads = screens.flatMap((screen, index) =>
    screen.fields.filter((field) => isUpload(field.kind)).map(() => index)
  );
  if (uploads.length > 1) {
    errors.push("A form can have only one upload box — WhatsApp sends one set of files per form.");
  }
  if (uploads.some((index) => index !== screens.length - 1)) {
    errors.push(
      "Uploads have to go on the last screen — WhatsApp only sends files when the form is submitted."
    );
  }

  const pictureChars = screens
    .flatMap((screen) => screen.fields)
    .reduce((sum, field) => sum + (field.kind === "Image" ? (field.src?.length ?? 0) : 0), 0);
  if (pictureChars > LIMITS.formImageChars) {
    errors.push("The pictures in this form add up to too much — remove one or use smaller ones.");
  }

  for (const [index, screen] of screens.entries()) {
    const where = screen.title || `Screen ${index + 1}`;

    const images = screen.fields.filter((field) => field.kind === "Image").length;
    if (images > LIMITS.imagesPerScreen) {
      errors.push(`${where} has more than ${LIMITS.imagesPerScreen} images.`);
    }
    const links = screen.fields.filter((field) => field.kind === "EmbeddedLink").length;
    if (links > LIMITS.linksPerScreen) {
      errors.push(`${where} has more than ${LIMITS.linksPerScreen} links.`);
    }

    if (!screen.screenId) {
      errors.push(`${where} has no screen id.`);
    } else if (!/^[A-Z_]+$/i.test(screen.screenId)) {
      // Meta's rule, and its error names only a JSON path, so it is worth
      // saying plainly here instead.
      errors.push(
        `${where}: the screen id "${screen.screenId}" must be letters and underscores only — no numbers.`
      );
    }
    // SUCCESS is reserved by Meta as the implicit end state.
    if (screen.screenId === "SUCCESS") {
      errors.push(`"SUCCESS" is reserved by WhatsApp and can't be a screen id.`);
    }
    if (seenScreenIds.has(screen.screenId)) {
      errors.push(`Two screens share the id ${screen.screenId}.`);
    }
    seenScreenIds.add(screen.screenId);

    if (screen.title.length > LIMITS.screenTitle) {
      errors.push(`${where}: the title is over ${LIMITS.screenTitle} characters.`);
    }
    if (!screen.buttonLabel.trim()) {
      errors.push(`${where} needs a button label.`);
    }
    if (screen.buttonLabel.length > LIMITS.footerLabel) {
      errors.push(`${where}: the button label is over ${LIMITS.footerLabel} characters.`);
    }
    // The Footer counts towards the total, hence the -1.
    if (screen.fields.length > LIMITS.childrenPerScreen - 1) {
      errors.push(`${where} has more than ${LIMITS.childrenPerScreen - 1} components.`);
    }
    if (screen.fields.length === 0) {
      errors.push(`${where} is empty — add a heading or a question.`);
    }

    for (const field of screen.fields) {
      errors.push(...validateField(field, where, seenNames));
    }
  }

  return { ok: errors.length === 0, errors };
}

function validateField(field: FormField, where: string, seenNames: Set<string>): string[] {
  const errors: string[] = [];

  if (field.kind === "Image") {
    if (!field.src) errors.push(`${where}: an image has no picture chosen.`);
    else if (field.src.length > LIMITS.imageChars) {
      errors.push(`${where}: an image is too large — choose a smaller picture.`);
    }
    return errors;
  }

  if (field.kind === "EmbeddedLink") {
    if (!field.text.trim()) errors.push(`${where}: a link has no text.`);
    else if (field.text.length > LIMITS.linkText) {
      errors.push(`${where}: link text is over ${LIMITS.linkText} characters.`);
    }
    if (!isWebAddress(field.url)) {
      errors.push(`${where}: the link "${field.text || "Link"}" needs a full https:// address.`);
    }
    return errors;
  }

  if (!isAnswering(field.kind)) {
    if (!field.text.trim()) {
      errors.push(`${where}: a ${field.kind} has no text.`);
    } else if (field.text.length > textLimit(field.kind)) {
      errors.push(`${where}: that ${field.kind} is over ${textLimit(field.kind)} characters.`);
    }
    return errors;
  }

  if (!field.name) {
    errors.push(`${where}: a question has no field name.`);
  } else if (!/^[a-z][a-z_]*$/.test(field.name)) {
    // Same rule as screen ids: WhatsApp allows letters and underscores only.
    errors.push(
      `${where}: the field name "${field.name}" must be lowercase letters and underscores only — no numbers.`
    );
  } else if (seenNames.has(field.name)) {
    // Answers are collected into one object keyed by name, so a repeat
    // anywhere in the flow loses one of the two.
    errors.push(`${where}: two questions are both named "${field.name}".`);
  }
  seenNames.add(field.name);

  if (!field.label.trim()) {
    errors.push(`${where}: "${field.name}" has no label.`);
  } else if (field.label.length > labelLimit(field.kind)) {
    errors.push(`${where}: the label for "${field.name}" is over ${labelLimit(field.kind)} characters.`);
  }

  if (field.helperText.length > helperLimit(field.kind)) {
    errors.push(
      `${where}: the instructions for "${field.name}" are over ${helperLimit(field.kind)} characters.`
    );
  }

  if (isUpload(field.kind)) {
    const most = field.maxFiles ?? 1;
    if (!Number.isInteger(most) || most < 1 || most > LIMITS.maxFiles) {
      errors.push(`${where}: "${field.name}" can take between 1 and ${LIMITS.maxFiles} files.`);
    }
  }

  if (isChoosing(field.kind)) {
    if (field.options.length === 0) {
      errors.push(`${where}: "${field.name}" has no options.`);
    } else if (field.kind === "ChipsSelector" && field.options.length < LIMITS.chipsMinimum) {
      errors.push(`${where}: "${field.name}" needs at least ${LIMITS.chipsMinimum} chips.`);
    }
    if (field.options.length > optionLimit(field.kind)) {
      errors.push(`${where}: "${field.name}" has more than ${optionLimit(field.kind)} options.`);
    }
    const ids = new Set<string>();
    for (const option of field.options) {
      if (!option.title.trim()) errors.push(`${where}: an option under "${field.name}" is blank.`);
      if (option.title.length > LIMITS.optionTitle) {
        errors.push(`${where}: an option under "${field.name}" is over ${LIMITS.optionTitle} characters.`);
      }
      if (ids.has(option.id)) {
        errors.push(`${where}: two options under "${field.name}" share an id.`);
      }
      ids.add(option.id);
    }
  }

  return errors;
}

/** A web address a customer's phone can open: https, with a real host. */
export function isWebAddress(value: string | undefined): boolean {
  if (!value) return false;
  try {
    const url = new URL(value.trim());
    return url.protocol === "https:" && url.hostname.includes(".");
  } catch {
    return false;
  }
}

// --- the document Meta reads ---------------------------------------------

type Json = Record<string, unknown>;

export interface FlowJson {
  version: string;
  screens: Json[];
}

/**
 * Builds the Flow JSON.
 *
 * Screens hand their answers forward: a screen's Footer navigates with a
 * payload of everything gathered so far, and the next screen declares those
 * keys in `data` so it can pass them on again. Without that relay the final
 * `complete` payload would only ever hold the last screen's answers.
 */
export function buildFlowJson(screens: FormScreen[]): FlowJson {
  return {
    version: FLOW_JSON_VERSION,
    screens: screens.map((screen, index) => {
      const isLast = index === screens.length - 1;
      // Uploads are left out of the hand-over: WhatsApp refuses files in a
      // navigate payload, and validation keeps them on the last screen.
      const inherited = screens
        .slice(0, index)
        .flatMap(answeringFields)
        .filter((field) => !isUpload(field.kind));
      const own = answeringFields(screen);

      // Everything the next screen (or the completion) should receive:
      // this screen's own answers plus everything relayed into it.
      const payload: Json = {};
      for (const field of inherited) payload[field.name] = `\${data.${field.name}}`;
      for (const field of own) payload[field.name] = `\${form.${field.name}}`;

      const children = screen.fields.map(toComponent);
      children.push({
        type: "Footer",
        label: screen.buttonLabel,
        "on-click-action": isLast
          ? { name: "complete", payload }
          : {
              name: "navigate",
              next: { type: "screen", name: screens[index + 1].screenId },
              payload,
            },
      });

      const document: Json = {
        id: screen.screenId,
        title: screen.title,
        layout: {
          type: "SingleColumnLayout",
          children: [{ type: "Form", name: "form", children }],
        },
      };

      // Only screens after the first receive anything, and `data` must
      // carry an example so Meta can type-check the references.
      if (inherited.length > 0) {
        const data: Json = {};
        for (const field of inherited) data[field.name] = dataSchema(field);
        document.data = data;
      }

      // A flow has to be able to end. The last screen is where it does.
      if (isLast) {
        document.terminal = true;
        document.success = true;
      }

      return document;
    }),
  };
}

function answeringFields(screen: FormScreen): FormField[] {
  return screen.fields.filter((field) => isAnswering(field.kind));
}

/** The declared type of a relayed answer, with the example Meta requires. */
function dataSchema(field: FormField): Json {
  if (field.kind === "OptIn") return { type: "boolean", __example__: false };
  if (isListAnswer(field.kind)) {
    return { type: "array", items: { type: "string" }, __example__: [] };
  }
  return { type: "string", __example__: "" };
}

function toComponent(field: FormField): Json {
  const trimmedHelper = field.helperText.trim();

  switch (field.kind) {
    case "TextHeading":
    case "TextSubheading":
    case "TextBody":
    case "TextCaption":
      return { type: field.kind, text: field.text };

    case "TextInput":
      return {
        type: "TextInput",
        name: field.name,
        label: field.label,
        "input-type": field.inputType,
        required: field.required,
        ...(trimmedHelper ? { "helper-text": trimmedHelper } : {}),
      };

    case "TextArea":
      return {
        type: "TextArea",
        name: field.name,
        label: field.label,
        required: field.required,
        ...(trimmedHelper ? { "helper-text": trimmedHelper } : {}),
      };

    case "DatePicker":
      return {
        type: "DatePicker",
        name: field.name,
        label: field.label,
        required: field.required,
        ...(trimmedHelper ? { "helper-text": trimmedHelper } : {}),
      };

    case "OptIn":
      // OptIn takes no helper text and no label limit beyond 30; it is a
      // checkbox with a sentence beside it.
      return {
        type: "OptIn",
        name: field.name,
        label: field.label,
        required: field.required,
      };

    case "Dropdown":
    case "RadioButtonsGroup":
    case "CheckboxGroup":
      return {
        type: field.kind,
        name: field.name,
        label: field.label,
        required: field.required,
        "data-source": field.options.map((option) => ({
          id: option.id,
          title: option.title,
        })),
      };

    case "ChipsSelector":
      // No `required` on chips: Meta asks for a minimum count instead.
      return {
        type: "ChipsSelector",
        name: field.name,
        label: field.label,
        "data-source": field.options.map((option) => ({
          id: option.id,
          title: option.title,
        })),
        ...(field.required ? { "min-selected-items": 1 } : {}),
      };

    case "PhotoPicker":
      // Neither picker takes `required` either: one upload is the minimum.
      return {
        type: "PhotoPicker",
        name: field.name,
        label: field.label,
        ...(trimmedHelper ? { description: trimmedHelper } : {}),
        "photo-source": "camera_gallery",
        "min-uploaded-photos": field.required ? 1 : 0,
        "max-uploaded-photos": clampFiles(field.maxFiles),
      };

    case "DocumentPicker": {
      const types = field.fileTypes && field.fileTypes !== "any" ? MIME_TYPES[field.fileTypes] : null;
      return {
        type: "DocumentPicker",
        name: field.name,
        label: field.label,
        ...(trimmedHelper ? { description: trimmedHelper } : {}),
        "min-uploaded-documents": field.required ? 1 : 0,
        "max-uploaded-documents": clampFiles(field.maxFiles),
        ...(types ? { "allowed-mime-types": types } : {}),
      };
    }

    case "Image":
      return {
        type: "Image",
        src: stripDataPrefix(field.src ?? ""),
        "scale-type": "contain",
        "aspect-ratio": imageRatio(field.aspectRatio),
        ...(field.text.trim() ? { "alt-text": field.text.trim() } : {}),
      };

    case "EmbeddedLink":
      return {
        type: "EmbeddedLink",
        text: field.text,
        "on-click-action": { name: "open_url", url: (field.url ?? "").trim() },
      };
  }
}

function clampFiles(value: number | undefined): number {
  const most = Math.round(value ?? 1);
  return Number.isFinite(most) ? Math.min(LIMITS.maxFiles, Math.max(1, most)) : 1;
}

/** A picture's shape, kept sensible: a broken ratio becomes a square. */
function imageRatio(value: number | undefined): number {
  if (!value || !Number.isFinite(value) || value <= 0) return 1;
  return Math.round(Math.min(4, Math.max(0.25, value)) * 100) / 100;
}

/** Meta takes the bare base64, not a data: URL. */
export function stripDataPrefix(src: string): string {
  return src.replace(/^data:[^;,]+;base64,/, "");
}

/**
 * The answers a completed flow will hand back, in order.
 *
 * Used to show the author what the submission will look like, and to render
 * a response once one arrives.
 */
export function answerKeys(screens: FormScreen[]): Array<{ name: string; label: string }> {
  return screens.flatMap((screen) =>
    answeringFields(screen).map((field) => ({ name: field.name, label: field.label }))
  );
}
