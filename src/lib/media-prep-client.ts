// Getting a photo or video into a shape WhatsApp accepts, in the browser,
// before it is uploaded. Photos that are too big, or in a format WhatsApp
// refuses (WEBP, HEIC), are redrawn as a JPG; videos cannot be fixed here,
// so they are explained instead.

import { MAX_IMAGE_BYTES, photoPlan, videoProblem, type MediaKind } from "./assistant-media.ts";

export type PreparedMedia =
  | { ok: true; blob: Blob; contentType: string; kind: MediaKind }
  | { ok: false; error: string };

const BY_EXTENSION: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  heic: "image/heic",
  heif: "image/heif",
  mp4: "video/mp4",
  "3gp": "video/3gpp",
  mov: "video/quicktime",
};

function typeOf(blob: Blob, name: string): string {
  const declared = blob.type.toLowerCase();
  if (declared && declared !== "application/octet-stream") return declared;
  return BY_EXTENSION[name.split(".").pop()?.toLowerCase() ?? ""] ?? "";
}

function drawable(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("unreadable"));
    };
    image.src = url;
  });
}

function asJpeg(image: HTMLImageElement, longest: number, quality: number): Promise<Blob | null> {
  const scale = Math.min(1, longest / Math.max(image.naturalWidth, image.naturalHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const context = canvas.getContext("2d");
  if (!context) return Promise.resolve(null);
  // A transparent PNG turned JPG goes black where it was clear; white is what people expect.
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
}

export async function prepareMedia(blob: Blob, name: string): Promise<PreparedMedia> {
  const type = typeOf(blob, name);

  if (type.startsWith("video/")) {
    const problem = videoProblem(name, type, blob.size);
    return problem ? { ok: false, error: problem } : { ok: true, blob, contentType: type, kind: "video" };
  }

  if (!type.startsWith("image/")) {
    return { ok: false, error: `${name} is not a photo or a video.` };
  }
  if (photoPlan(type, blob.size) === "keep") {
    return { ok: true, blob, contentType: type, kind: "image" };
  }

  let image: HTMLImageElement;
  try {
    image = await drawable(blob);
  } catch {
    return {
      ok: false,
      error: type.includes("hei")
        ? `${name} is an iPhone HEIC photo, which this browser cannot open. Open this page in Safari, or on the iPhone set Settings → Camera → Formats → Most Compatible.`
        : `${name} could not be opened as a photo.`,
    };
  }

  for (const [longest, quality] of [
    [2560, 0.86],
    [2048, 0.78],
    [1600, 0.72],
  ] as const) {
    const jpeg = await asJpeg(image, longest, quality);
    if (jpeg && jpeg.size <= MAX_IMAGE_BYTES) {
      return { ok: true, blob: jpeg, contentType: "image/jpeg", kind: "image" };
    }
  }
  return { ok: false, error: `${name} could not be made small enough for WhatsApp.` };
}
