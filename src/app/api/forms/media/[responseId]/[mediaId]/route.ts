import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { requireOrg } from "@/lib/org";
import { resolveConnection } from "@/lib/connections";
import { getMediaUrl } from "@/lib/meta-whatsapp";
import { allUploadedFiles } from "@/lib/flow-reply";

// A file a customer attached through a WhatsApp form.
//
// WhatsApp keeps the file and hands back only its media id, which can be
// fetched with the number's own access token. This fetches it on the
// business's behalf so the file opens from the submissions list — and
// only when the id belongs to a submission in this workspace, so a guessed
// id cannot be used to pull another business's media.

export const dynamic = "force-dynamic";

/** A name safe to put in a download header. */
function safeName(name: string): string {
  return name.replace(/[^\w.\- ()]+/g, "_").slice(0, 120) || "file";
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ responseId: string; mediaId: string }> }
) {
  const { responseId, mediaId } = await params;
  const { orgId } = await requireOrg();
  const supabase = await createClient();

  const { data: response } = await supabase
    .from("flow_responses")
    .select("id, answers, conversation_id")
    .eq("id", responseId)
    .eq("org_id", orgId)
    .maybeSingle();

  const file = response
    ? allUploadedFiles(response.answers as Record<string, unknown> | null).find(
        (entry) => entry.id === mediaId
      )
    : undefined;

  if (!response || !file) {
    return NextResponse.json({ error: "That file is not in this workspace." }, { status: 404 });
  }

  const connection = await resolveConnection(supabase, orgId, {
    conversationId: response.conversation_id,
  });
  if ("error" in connection) {
    return NextResponse.json({ error: connection.error }, { status: 409 });
  }

  let download: Response;
  try {
    const url = await getMediaUrl(file.id, connection.accessToken);
    download = await fetch(url, {
      headers: { Authorization: `Bearer ${connection.accessToken}` },
      cache: "no-store",
    });
    if (!download.ok || !download.body) throw new Error(`status ${download.status}`);
  } catch {
    return NextResponse.json(
      {
        error:
          "WhatsApp no longer has this file. Files sent through a form are kept for about 20 days.",
      },
      { status: 410 }
    );
  }

  const type = download.headers.get("content-type") ?? file.mimeType ?? "application/octet-stream";
  // Pictures and PDFs open in the browser; anything else downloads.
  const inline = /^(image\/|application\/pdf)/.test(type);

  return new NextResponse(download.body, {
    headers: {
      "Content-Type": type,
      "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${safeName(file.fileName)}"`,
      "Cache-Control": "private, max-age=300",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
