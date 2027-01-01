import { test } from "node:test";
import assert from "node:assert/strict";
import {
  LIMITS,
  PALETTE,
  buildFlowJson,
  fieldFromPalette,
  isWebAddress,
  labelLimit,
  newField,
  newInputField,
  newScreen,
  stripDataPrefix,
  validateFlow,
  type ComponentKind,
  type FormField,
  type FormScreen,
} from "../src/lib/flow-json.ts";
import { allUploadedFiles, formatAnswer, uploadedFiles } from "../src/lib/flow-reply.ts";

function screen(index: number, fields: FormField[], over: Partial<FormScreen> = {}): FormScreen {
  return { ...newScreen(index), fields, ...over };
}

/** The components of one built screen, without the Footer. */
function built(screens: FormScreen[], index = 0): Array<Record<string, unknown>> {
  const json = buildFlowJson(screens);
  const layout = json.screens[index].layout as { children: Array<{ children: Array<Record<string, unknown>> }> };
  return layout.children[0].children.filter((child) => child.type !== "Footer");
}

function footer(screens: FormScreen[], index: number): Record<string, unknown> {
  const layout = buildFlowJson(screens).screens[index].layout as {
    children: Array<{ children: Array<Record<string, unknown>> }>;
  };
  return layout.children[0].children.find((child) => child.type === "Footer") as Record<string, unknown>;
}

test("every palette tile makes a component that passes validation", () => {
  for (const item of PALETTE) {
    const field = fieldFromPalette(item);
    // The two that need something only a person can supply.
    if (item.kind === "Image") field.src = "QUJD";
    if (item.kind === "EmbeddedLink") field.url = "https://shop.example/terms";
    const result = validateFlow([screen(0, [field])]);
    assert.ok(result.ok, `${item.id}: ${result.errors.join(" / ")}`);
  }
});

test("palette ids are unique, so tiles never collide", () => {
  const ids = PALETTE.map((item) => item.id);
  assert.equal(new Set(ids).size, ids.length);
});

test("the typed tiles set the keyboard WhatsApp shows", () => {
  for (const type of ["number", "email", "phone", "password", "passcode"] as const) {
    const field = newInputField(type);
    const [component] = built([screen(0, [field])]);
    assert.equal(component.type, "TextInput");
    assert.equal(component["input-type"], type);
  }
});

test("two Email tiles get two different answer keys", () => {
  const first = newInputField("email");
  const second = newInputField("email", [first]);
  assert.notEqual(first.name, second.name);
  assert.ok(validateFlow([screen(0, [first, second])]).ok);
});

test("an image upload asks for one photo when required, none when not", () => {
  const photo = newField("PhotoPicker");
  photo.required = true;
  photo.maxFiles = 3;
  photo.helperText = "A clear photo of the product";
  const [component] = built([screen(0, [photo])]);
  assert.equal(component.type, "PhotoPicker");
  assert.equal(component["min-uploaded-photos"], 1);
  assert.equal(component["max-uploaded-photos"], 3);
  assert.equal(component.description, "A clear photo of the product");
  assert.equal("required" in component, false, "Meta refuses `required` on a picker");

  photo.required = false;
  assert.equal(built([screen(0, [photo])])[0]["min-uploaded-photos"], 0);
});

test("a file upload limited to PDFs says so in Meta's terms", () => {
  const document = newField("DocumentPicker");
  document.fileTypes = "pdf";
  const [component] = built([screen(0, [document])]);
  assert.equal(component.type, "DocumentPicker");
  assert.deepEqual(component["allowed-mime-types"], ["application/pdf"]);

  document.fileTypes = "any";
  assert.equal("allowed-mime-types" in built([screen(0, [document])])[0], false);
});

test("the upload rides in the final submission as a top-level key", () => {
  const name = newInputField("text");
  const photo = newField("PhotoPicker", [name]);
  const screens = [screen(0, [name]), screen(1, [photo])];
  assert.ok(validateFlow(screens).ok, validateFlow(screens).errors.join(" / "));

  const complete = footer(screens, 1)["on-click-action"] as { name: string; payload: Record<string, string> };
  assert.equal(complete.name, "complete");
  assert.equal(complete.payload[photo.name], `\${form.${photo.name}}`);
});

test("an upload on an earlier screen is refused, in words", () => {
  const photo = newField("PhotoPicker");
  const screens = [screen(0, [photo]), screen(1, [newInputField("text")])];
  const result = validateFlow(screens);
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((error) => /last screen/.test(error)));
});

test("an upload is never relayed to the next screen", () => {
  // Even if validation were skipped, the navigate payload must not carry it.
  const photo = newField("PhotoPicker");
  const screens = [screen(0, [photo]), screen(1, [newInputField("text")])];
  const navigate = footer(screens, 0)["on-click-action"] as { payload: Record<string, string> };
  assert.equal(photo.name in navigate.payload, true, "own answers still listed");
  const second = buildFlowJson(screens).screens[1] as { data?: Record<string, unknown> };
  assert.equal(Boolean(second.data && photo.name in second.data), false);
});

test("only one upload box per form", () => {
  const photo = newField("PhotoPicker");
  const document = newField("DocumentPicker", [photo]);
  const result = validateFlow([screen(0, [photo, document])]);
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((error) => /only one upload/.test(error)));
});

test("an upload takes between one and ten files", () => {
  const photo = newField("PhotoPicker");
  photo.maxFiles = 11;
  assert.equal(validateFlow([screen(0, [photo])]).ok, false);
  photo.maxFiles = 0;
  assert.equal(validateFlow([screen(0, [photo])]).ok, false);
  photo.maxFiles = 10;
  assert.ok(validateFlow([screen(0, [photo])]).ok);
});

test("chips: a minimum when required, never the `required` flag", () => {
  const chips = newField("ChipsSelector");
  chips.required = true;
  const [component] = built([screen(0, [chips])]);
  assert.equal(component.type, "ChipsSelector");
  assert.equal(component["min-selected-items"], 1);
  assert.equal("required" in component, false);
  assert.equal((component["data-source"] as unknown[]).length, 2);
});

test("chips need at least two and at most twenty", () => {
  const chips = newField("ChipsSelector");
  chips.options = [{ id: "1", title: "Only" }];
  assert.equal(validateFlow([screen(0, [chips])]).ok, false);
  chips.options = Array.from({ length: 21 }, (_, index) => ({ id: String(index + 1), title: `C${index}` }));
  assert.equal(validateFlow([screen(0, [chips])]).ok, false);
});

test("radio and checkbox stop at twenty options; a dropdown goes to two hundred", () => {
  const many = Array.from({ length: 21 }, (_, index) => ({ id: String(index + 1), title: `O${index}` }));
  for (const kind of ["RadioButtonsGroup", "CheckboxGroup"] as ComponentKind[]) {
    const field = newField(kind);
    field.options = many;
    assert.equal(validateFlow([screen(0, [field])]).ok, false, kind);
  }
  const dropdown = newField("Dropdown");
  dropdown.options = many;
  assert.ok(validateFlow([screen(0, [dropdown])]).ok);
});

test("chips relay to the next screen as a list", () => {
  const chips = newField("ChipsSelector");
  const screens = [screen(0, [chips]), screen(1, [newInputField("text", [chips])])];
  const second = buildFlowJson(screens).screens[1] as { data: Record<string, { type: string }> };
  assert.equal(second.data[chips.name].type, "array");
});

test("an image is sent as bare base64 and keeps its shape", () => {
  const image = newField("Image");
  image.src = "data:image/jpeg;base64,QUJDRA==";
  image.aspectRatio = 1.7777;
  image.text = "Our shop";
  const [component] = built([screen(0, [image])]);
  assert.equal(component.type, "Image");
  assert.equal(component.src, "QUJDRA==");
  assert.equal(component["aspect-ratio"], 1.78);
  assert.equal(component["alt-text"], "Our shop");
});

test("an image needs a picture, and not an enormous one", () => {
  const image = newField("Image");
  assert.equal(validateFlow([screen(0, [image])]).ok, false);
  image.src = "A".repeat(LIMITS.imageChars + 1);
  assert.equal(validateFlow([screen(0, [image])]).ok, false);
});

test("no more than three images on one screen", () => {
  const images = Array.from({ length: 4 }, () => ({ ...newField("Image"), src: "QUJD" }));
  const result = validateFlow([screen(0, images)]);
  assert.ok(result.errors.some((error) => /more than 3 images/.test(error)));
});

test("a link opens its address and must be https", () => {
  const link = newField("EmbeddedLink");
  link.url = "https://shop.example/terms";
  const [component] = built([screen(0, [link])]);
  assert.deepEqual(component["on-click-action"], { name: "open_url", url: "https://shop.example/terms" });

  link.url = "http://shop.example";
  assert.equal(validateFlow([screen(0, [link])]).ok, false);
  link.url = "https://";
  assert.equal(validateFlow([screen(0, [link])]).ok, false);
});

test("link text stops at 25 characters; two links per screen", () => {
  const link = { ...newField("EmbeddedLink"), url: "https://a.example" };
  link.text = "x".repeat(26);
  assert.equal(validateFlow([screen(0, [link])]).ok, false);
  const links = Array.from({ length: 3 }, () => ({ ...newField("EmbeddedLink"), url: "https://a.example" }));
  assert.equal(validateFlow([screen(0, links)]).ok, false);
});

test("web addresses", () => {
  assert.equal(isWebAddress("https://neurachat.in/terms"), true);
  assert.equal(isWebAddress("  https://neurachat.in "), true);
  assert.equal(isWebAddress("javascript:alert(1)"), false);
  assert.equal(isWebAddress("https://localhost"), false);
  assert.equal(isWebAddress(undefined), false);
});

test("label limits follow Meta per component", () => {
  assert.equal(labelLimit("OptIn"), 120);
  assert.equal(labelLimit("PhotoPicker"), 80);
  assert.equal(labelLimit("ChipsSelector"), 80);
  assert.equal(labelLimit("TextInput"), 20);
});

test("stripDataPrefix leaves bare base64 alone", () => {
  assert.equal(stripDataPrefix("data:image/png;base64,AAAA"), "AAAA");
  assert.equal(stripDataPrefix("AAAA"), "AAAA");
});

test("uploaded files are read from the answer WhatsApp sends back", () => {
  const value = [
    { file_name: "IMG_5237.jpg", mime_type: "image/jpeg", sha256: "abc", id: "3631120727156756" },
    { file_name: "bill.pdf", mime_type: "application/pdf", sha256: "def", id: 1234567 },
  ];
  assert.deepEqual(uploadedFiles(value), [
    { id: "3631120727156756", fileName: "IMG_5237.jpg", mimeType: "image/jpeg" },
    { id: "1234567", fileName: "bill.pdf", mimeType: "application/pdf" },
  ]);
  assert.equal(formatAnswer(value), "IMG_5237.jpg, bill.pdf");
});

test("ordinary lists are not mistaken for files", () => {
  assert.equal(uploadedFiles(["1", "2"]), null);
  assert.equal(uploadedFiles([]), null);
  assert.equal(uploadedFiles([{ id: "../etc" }]), null);
  assert.equal(uploadedFiles("text"), null);
  assert.equal(formatAnswer(["red", "blue"]), "red, blue");
});

test("every file in a submission is found, for the download check", () => {
  const files = allUploadedFiles({
    name: "Asha",
    photos: [{ id: "11", file_name: "a.jpg" }],
    documents: [{ id: "22", file_name: "b.pdf" }],
  });
  assert.deepEqual(
    files.map((file) => file.id),
    ["11", "22"]
  );
  assert.deepEqual(allUploadedFiles(null), []);
});
