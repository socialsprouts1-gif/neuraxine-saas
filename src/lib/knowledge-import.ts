// Where to fetch a pasted link's text from.
//
// A Google Doc's share link opens the editor — a page that is almost
// entirely JavaScript, so importing it as a web page stores nothing
// useful. Google serves the plain text of the same document at an
// export address, so a Docs, Sheets or Slides link is turned into that.
// A Drive file link is the file itself, which is only text when it is
// a text file; photos and videos belong in the assistant's media.
//
// Pure, so the cases are tested without a network.

export type KnowledgeSource =
  | { kind: "page"; url: string }
  | { kind: "google-doc"; url: string; label: string }
  | { kind: "drive-file"; url: string };

const GOOGLE_EXPORTS: Record<string, { path: string; label: string }> = {
  document: { path: "export?format=txt", label: "Google Doc" },
  spreadsheets: { path: "export?format=csv", label: "Google Sheet" },
  presentation: { path: "export/txt", label: "Google Slides" },
};

export function knowledgeSource(link: string): KnowledgeSource | null {
  let url: URL;
  try {
    url = new URL(link.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;

  if (url.hostname === "docs.google.com") {
    const match = /^\/(document|spreadsheets|presentation)\/d\/([A-Za-z0-9_-]{10,})/.exec(url.pathname);
    if (match) {
      const exported = GOOGLE_EXPORTS[match[1]];
      // A Sheet's tab is in the link as gid; without it the first tab is exported.
      const gid = match[1] === "spreadsheets" ? (/gid=(\d+)/.exec(url.hash + url.search)?.[1] ?? null) : null;
      return {
        kind: "google-doc",
        url: `https://docs.google.com/${match[1]}/d/${match[2]}/${exported.path}${gid ? `&gid=${gid}` : ""}`,
        label: exported.label,
      };
    }
  }

  if (url.hostname === "drive.google.com") {
    const id =
      /\/file\/d\/([A-Za-z0-9_-]{10,})/.exec(url.pathname)?.[1] ??
      (/^[A-Za-z0-9_-]{10,}$/.test(url.searchParams.get("id") ?? "") ? url.searchParams.get("id") : null);
    if (id) return { kind: "drive-file", url: `https://drive.google.com/uc?export=download&id=${id}` };
  }

  return { kind: "page", url: url.toString() };
}

/** What a fetched link turned out to be, from its content type. */
export function fetchedKind(contentType: string): "html" | "text" | "media" | "pdf" | "other" {
  const type = contentType.split(";")[0].trim().toLowerCase();
  if (type === "text/html" || type === "application/xhtml+xml") return "html";
  if (type.startsWith("text/") || type === "application/json") return "text";
  if (type.startsWith("image/") || type.startsWith("video/")) return "media";
  if (type === "application/pdf") return "pdf";
  return "other";
}
