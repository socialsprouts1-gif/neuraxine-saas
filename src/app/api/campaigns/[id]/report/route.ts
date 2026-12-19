import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { requireOrg } from "@/lib/org";
import { describeFailure, plainFailure, type FailureKind } from "@/lib/delivery-outcome";

// The campaign report, as a spreadsheet.
//
// A business that has just messaged two thousand students wants the list
// back: who got it, who read it, who answered, and which numbers were
// wrong so the list can be corrected before the next one. On screen that
// is two thousand rows nobody scrolls; in a spreadsheet it is a filter
// and a sort.
//
// Nothing technical goes in it. The `error` column on a recipient holds
// Meta's sentence with its codes, and that is deliberately not what this
// writes — the reason column says "No WhatsApp on this number", which is
// what the person reading it can act on.

export const dynamic = "force-dynamic";

/** CSV needs quotes doubled and the field wrapped when it holds a comma. */
function cell(value: string | null | undefined): string {
  const text = (value ?? "").replace(/\r?\n/g, " ").trim();
  if (text === "") return "";
  // A leading =, + or - makes a spreadsheet treat the cell as a formula.
  // A phone number starting + is the common case, and "+919876543210"
  // becoming a broken formula is the kind of thing that gets blamed on
  // the export rather than on Excel.
  const safe = /^[=+\-@]/.test(text) ? `'${text}` : text;
  return /[",;]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** A time a person can read, in the business's own words rather than ISO. */
function when(value: string | null): string {
  if (!value) return "";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  // Written as UTC on purpose: a spreadsheet opened in another timezone
  // would otherwise silently shift every timestamp, and a report whose
  // times disagree with the panel is worse than one that names its zone.
  return `${date.toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const { orgId } = await requireOrg();

  const supabase = await createClient();

  const { data: campaign } = await supabase
    .from("campaigns")
    .select("id, name, created_at")
    .eq("id", id)
    .eq("org_id", orgId)
    .maybeSingle();

  if (!campaign) {
    return NextResponse.json({ error: "That campaign is not in this workspace." }, { status: 404 });
  }

  // Contacts fetched alongside rather than embedded: an embed depends on
  // PostgREST spotting the foreign key, and a report that fails to
  // download because of a relationship hint is a report nobody can get.
  const { data: recipients } = await supabase
    .from("campaign_recipients")
    .select("wa_id, contact_id, status, sent_at, delivered_at, read_at, replied_at, error, failure_kind")
    .eq("campaign_id", id)
    .eq("org_id", orgId)
    .order("sent_at", { ascending: true, nullsFirst: false })
    .limit(20000);

  const rows = recipients ?? [];

  const contactIds = [...new Set(rows.map((row) => row.contact_id).filter(Boolean))] as string[];
  const names = new Map<string, string>();

  for (let start = 0; start < contactIds.length; start += 500) {
    const { data: contacts } = await supabase
      .from("contacts")
      .select("id, name")
      .eq("org_id", orgId)
      .in("id", contactIds.slice(start, start + 500));
    for (const contact of contacts ?? []) {
      if (contact.name) names.set(contact.id, contact.name);
    }
  }

  const header = [
    "Name",
    "WhatsApp number",
    "Outcome",
    "Sent",
    "Delivered",
    "Read",
    "Replied",
    "Why it did not arrive",
  ];

  const lines = [header.join(",")];

  for (const row of rows) {
    // One word for the row, so the spreadsheet can be filtered on it.
    // Ordered by how far the message got: replied beats read beats
    // delivered, because that is the question being asked of the column.
    const outcome = row.replied_at
      ? "Replied"
      : row.read_at
        ? "Read"
        : row.delivered_at
          ? "Delivered"
          : row.status === "failed"
            ? "Not delivered"
            : row.status === "pending"
              ? "Still queued"
              : "Sent";

    const reason =
      row.status === "failed"
        ? row.failure_kind
          ? plainFailure(row.failure_kind as FailureKind)
          : describeFailure(row.error).message
        : "";

    lines.push(
      [
        cell(row.contact_id ? names.get(row.contact_id) : null),
        cell(row.wa_id),
        cell(outcome),
        cell(when(row.sent_at)),
        cell(when(row.delivered_at)),
        cell(when(row.read_at)),
        cell(when(row.replied_at)),
        cell(reason),
      ].join(",")
    );
  }

  // A BOM, so Excel opens it as UTF-8. Without it a name in Hindi or a
  // Marathi name arrives as mojibake, which reads as the product
  // mangling somebody's customers.
  const body = `﻿${lines.join("\r\n")}\r\n`;

  const slug =
    campaign.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 48) || "campaign";

  return new NextResponse(body, {
    status: 200,
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${slug}-report.csv"`,
      // Never cached: the numbers move as receipts arrive.
      "cache-control": "no-store",
    },
  });
}
