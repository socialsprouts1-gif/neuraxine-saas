"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ImagePlus, Link2, Loader2, X } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { plainStorageError, storageFaultFor } from "@/lib/data-error";

/** A phone photo is 2–4 MB. Past this it is a file nobody meant to send. */
const MAX_BYTES = 5 * 1024 * 1024;
/** Enough for every angle of a car. WhatsApp sends them one at a time. */
const MAX_PHOTOS = 14;

/**
 * Every photo of a product, the first being the main one.
 *
 * Upload from the phone or computer, or paste a link. Uploads go to the
 * same "media" bucket as the gallery. Writes two hidden inputs the
 * surrounding form submits: image_url (the first photo, which the product
 * card and the catalogue already use) and photo_urls (the rest, in order),
 * which the AI agent sends when a customer asks to see more.
 */
export default function ProductPhotosField({
  orgId,
  mainUrl,
  extraUrls,
}: {
  orgId: string;
  mainUrl?: string | null;
  extraUrls?: string[] | null;
}) {
  const initial = [mainUrl ?? "", ...(extraUrls ?? [])].filter(Boolean);
  const [photos, setPhotos] = useState<string[]>(initial);
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement | null>(null);
  const anchor = useRef<HTMLInputElement | null>(null);

  // The add form clears itself after a save. Hidden inputs bound to state
  // do not, so listen for the form's reset and start again with it —
  // otherwise the next product is added with the last one's photos.
  const initialKey = initial.join("\n");
  useEffect(() => {
    const form = anchor.current?.form;
    if (!form) return;
    const reset = () => {
      setPhotos(initialKey ? initialKey.split("\n") : []);
      setLink("");
      setProblem(null);
    };
    form.addEventListener("reset", reset);
    return () => form.removeEventListener("reset", reset);
  }, [initialKey]);

  const add = (urls: string[]) =>
    setPhotos((current) => [...new Set([...current, ...urls])].slice(0, MAX_PHOTOS));

  const upload = async (files: FileList) => {
    setProblem(null);
    const room = MAX_PHOTOS - photos.length;
    if (room <= 0) {
      setProblem(`Up to ${MAX_PHOTOS} photos per item.`);
      return;
    }

    const chosen = Array.from(files).slice(0, room);
    const notImages = chosen.filter((file) => !file.type.startsWith("image/"));
    if (notImages.length > 0) {
      setProblem(`${notImages[0].name} is not a photo.`);
      return;
    }
    const tooBig = chosen.find((file) => file.size > MAX_BYTES);
    if (tooBig) {
      setProblem(`${tooBig.name} is over 5 MB. Send it to yourself on WhatsApp and save that copy — it comes back smaller.`);
      return;
    }

    setBusy(true);
    const supabase = createClient();
    const uploaded: string[] = [];
    try {
      for (const file of chosen) {
        const safe = file.name.replace(/[^\w.-]+/g, "-").slice(-60);
        const path = `${orgId}/products/${crypto.randomUUID()}-${safe}`;
        const { error } = await supabase.storage
          .from("media")
          .upload(path, file, { contentType: file.type || undefined, upsert: false });
        if (error) {
          setProblem(plainStorageError(storageFaultFor(error.message)));
          break;
        }
        uploaded.push(supabase.storage.from("media").getPublicUrl(path).data.publicUrl);
      }
    } finally {
      if (uploaded.length > 0) add(uploaded);
      setBusy(false);
      if (picker.current) picker.current.value = "";
    }
  };

  const addLink = () => {
    const url = link.trim();
    if (!url) return;
    if (!/^https?:\/\/\S+$/i.test(url)) {
      setProblem("That is not a web link. It should start with https://");
      return;
    }
    setProblem(null);
    add([url]);
    setLink("");
  };

  const makeMain = (index: number) =>
    setPhotos((current) => [current[index], ...current.filter((_, at) => at !== index)]);

  const remove = (index: number) =>
    setPhotos((current) => current.filter((_, at) => at !== index));

  return (
    <div>
      <span className="block text-xs font-medium text-white/70 mb-1.5">Photos</span>
      <input ref={anchor} type="hidden" name="image_url" value={photos[0] ?? ""} />
      <input type="hidden" name="photo_urls" value={JSON.stringify(photos.slice(1))} />

      {photos.length > 0 && (
        <div className="grid grid-cols-4 gap-2 mb-2">
          {photos.map((url, index) => (
            <div key={url} className="relative group aspect-square rounded-lg overflow-hidden bg-white/5 border border-white/10">
              {/* Not next/image: uploads and pasted links can be on any host. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={url} alt="" className="w-full h-full object-cover" />
              {index === 0 ? (
                <span className="absolute left-1 bottom-1 text-[10px] font-semibold rounded bg-accent text-[#050508] px-1.5 py-0.5">
                  Main
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => makeMain(index)}
                  title="Make this the main photo"
                  aria-label="Make this the main photo"
                  className="absolute left-1 bottom-1 rounded bg-black/60 p-1 text-white/80 hover:text-white"
                >
                  <ArrowLeft className="w-3 h-3" />
                </button>
              )}
              <button
                type="button"
                onClick={() => remove(index)}
                aria-label="Remove this photo"
                className="absolute right-1 top-1 rounded-full bg-black/60 p-1 text-white/80 hover:text-white"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          ))}
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => picker.current?.click()}
          disabled={busy || photos.length >= MAX_PHOTOS}
          className="btn-quiet btn-compact disabled:opacity-50"
        >
          {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ImagePlus className="w-3.5 h-3.5" />}
          {busy ? "Uploading…" : "Upload photos"}
        </button>
        <input
          ref={picker}
          type="file"
          accept="image/*"
          multiple
          className="hidden"
          onChange={(event) => event.target.files && upload(event.target.files)}
        />
      </div>

      <div className="flex gap-2 mt-2">
        <div className="relative flex-1">
          <Link2 className="w-3.5 h-3.5 text-white/30 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="url"
            value={link}
            onChange={(event) => setLink(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                addLink();
              }
            }}
            placeholder="Or paste a photo link"
            className="w-full bg-white/5 border border-white/12 rounded-xl pl-8 pr-3 py-2 text-sm text-white placeholder-white/30 focus:outline-none focus:border-accent/50"
          />
        </div>
        <button type="button" onClick={addLink} className="btn-quiet btn-compact">
          Add
        </button>
      </div>

      <p className="text-[11.5px] text-white/40 mt-1.5 leading-relaxed">
        {problem ? (
          <span className="text-red-400">{problem}</span>
        ) : (
          `The first is the main photo. Up to ${MAX_PHOTOS}; the AI agent sends four first and the rest when a customer asks for more.`
        )}
      </p>
    </div>
  );
}
