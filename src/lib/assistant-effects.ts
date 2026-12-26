import "server-only";

import { loadIntegration } from "@/lib/integration-store";
import { loadGoogleCalendar, upsertCalendarEvent } from "@/lib/google-calendar";
import { startAppointmentJourneys } from "@/lib/appointment-journeys";
import { notifyNewBooking } from "@/lib/appointment-notify";
import { generateSlots, readSettings, type AppointmentSettings } from "@/lib/appointments";
import type { BookableSlot, BookableType } from "@/lib/assistant-actions";
import type { RunnerClient } from "@/lib/whatsapp-send";

// Carrying out what the assistant said it would do.
//
// The assistant itself is pure: it reads the free times, writes a marker,
// and hands back a slot that was genuinely on offer. This is the half
// that writes to the database — kept apart so the decision of *whether*
// to book stays testable and the act of booking stays in one place.
//
// Everything here is best-effort after the reply has already gone out.
// The customer has been told they are booked; a calendar that will not
// answer, or a spreadsheet that has moved, must not undo that. Failures
// are logged and recorded against the booking, never thrown.

/** How far ahead to look, and how many slots are worth generating. */
const SLOT_LIMIT = 200;

export interface BookingOptions {
  slots: BookableSlot[];
  types: BookableType[];
  settings: AppointmentSettings;
}

/**
 * The times this workspace actually has free, and what can be booked
 * into them.
 *
 * Returns nothing at all when booking is switched off for the workspace
 * — an assistant allowed to book by its own toggle still must not book
 * into a diary whose owner has not opened it.
 */
export async function loadBookingOptions(
  supabase: RunnerClient,
  orgId: string
): Promise<BookingOptions | null> {
  const { data: row } = await supabase
    .from("appointment_settings")
    .select("*")
    .eq("org_id", orgId)
    .maybeSingle();

  if (!row) return null;

  // is_enabled lives on the row, not in the parsed settings: the parser
  // is about the shape of the diary, this is about whether it is open
  // for business at all.
  if ((row as { is_enabled?: boolean }).is_enabled === false) return null;

  const settings = readSettings(row as Record<string, unknown>);

  const now = new Date();
  const until = new Date(now.getTime() + settings.horizonDays * 24 * 60 * 60_000);

  const [meetings, blackouts, types] = await Promise.all([
    supabase
      .from("meetings")
      .select("starts_at, duration_minutes")
      .eq("org_id", orgId)
      .eq("status", "scheduled")
      .gte("starts_at", now.toISOString())
      .lte("starts_at", until.toISOString()),
    supabase
      .from("appointment_blackouts")
      .select("starts_at, ends_at")
      .eq("org_id", orgId)
      .gte("ends_at", now.toISOString())
      .lte("starts_at", until.toISOString()),
    supabase
      .from("appointment_types")
      .select("name, duration_minutes, location, is_active")
      .eq("org_id", orgId)
      .eq("is_active", true)
      .order("name"),
  ]);

  const slots = generateSlots({
    settings,
    now,
    booked: (meetings.data ?? []).map((entry) => ({
      startsAt: entry.starts_at,
      durationMinutes: entry.duration_minutes,
    })),
    blackouts: (blackouts.data ?? []).map((entry) => ({
      startsAt: entry.starts_at,
      endsAt: entry.ends_at,
    })),
    limit: SLOT_LIMIT,
  });

  return {
    slots: slots.map((slot) => ({
      startsAt: slot.startsAt,
      dateLabel: slot.dateLabel,
      timeLabel: slot.timeLabel,
    })),
    types: (types.data ?? []).map((type) => ({
      name: type.name,
      durationMinutes: type.duration_minutes,
    })),
    settings,
  };
}

export interface BookingRequest {
  supabase: RunnerClient;
  orgId: string;
  contactId: string | null;
  contactName?: string | null;
  contactWaId: string;
  startsAt: string;
  typeName?: string;
  options: BookingOptions;
}

/**
 * Writes the booking the assistant promised.
 *
 * Checked against the diary one more time before writing. The slots were
 * read before the model was called and the model took a few seconds to
 * answer — in a busy diary that is long enough for somebody else to take
 * the same time, and two customers at one slot is worse than an
 * apology.
 */
export async function bookFromAssistant(
  request: BookingRequest
): Promise<{ ok: true; meetingId: string } | { ok: false; error: string }> {
  const { supabase, orgId, options } = request;

  const type = request.typeName
    ? options.types.find((entry) => entry.name === request.typeName)
    : undefined;
  const duration = type?.durationMinutes ?? options.settings.slotMinutes;

  const wanted = Date.parse(request.startsAt);
  if (!Number.isFinite(wanted)) return { ok: false, error: "That time could not be read." };

  // Re-read, rather than trusting the list the model was given.
  const fresh = await loadBookingOptions(supabase, orgId);
  const stillFree = (fresh?.slots ?? []).some(
    (slot) => Date.parse(slot.startsAt) === wanted
  );
  if (!stillFree) {
    return { ok: false, error: "That time was taken while the assistant was replying." };
  }

  const title = type ? `${type.name} — ${request.contactName ?? request.contactWaId}` : `Appointment — ${request.contactName ?? request.contactWaId}`;

  const { data: meeting, error } = await supabase
    .from("meetings")
    .insert({
      org_id: orgId,
      contact_id: request.contactId,
      title,
      starts_at: new Date(wanted).toISOString(),
      duration_minutes: duration,
      status: "scheduled",
      source: "whatsapp",
      notes: "Booked by the AI assistant on WhatsApp.",
    })
    .select("id")
    .single();

  if (error || !meeting) {
    return { ok: false, error: error?.message ?? "The booking could not be saved." };
  }

  // Everything a booking made on the form would also do, so an
  // assistant booking is not a second-class one: the confirmation
  // sequence, the alert to the business, and the business's calendar.
  await startAppointmentJourneys({ orgId, meetingId: meeting.id, event: "booked" });
  await notifyNewBooking({ orgId, meetingId: meeting.id });

  await pushToCalendar(supabase, orgId, meeting.id, {
    summary: title,
    startsAt: new Date(wanted).toISOString(),
    durationMinutes: duration,
    timezone: options.settings.timezone,
    description: `Booked by ${request.contactName ?? request.contactWaId} through the AI assistant on WhatsApp.`,
  });

  return { ok: true, meetingId: meeting.id };
}

async function pushToCalendar(
  supabase: RunnerClient,
  orgId: string,
  meetingId: string,
  event: Parameters<typeof upsertCalendarEvent>[1]
): Promise<void> {
  try {
    const credentials = await loadGoogleCalendar(supabase, orgId);
    if (!credentials) return;

    const result = await upsertCalendarEvent(credentials, event);
    await supabase
      .from("meetings")
      .update(
        result.ok
          ? {
              calendar_event_id: result.eventId,
              calendar_synced_at: new Date().toISOString(),
              calendar_error: null,
            }
          : { calendar_error: result.error.slice(0, 500) }
      )
      .eq("id", meetingId);
  } catch (error) {
    console.error("Calendar push failed", error);
  }
}

// ---------------------------------------------------------------------
// Notes.

export interface NoteRequest {
  supabase: RunnerClient;
  orgId: string;
  assistantId: string;
  contactId: string | null;
  contactWaId: string;
  contactName?: string | null;
  fields: Record<string, string>;
}

/**
 * Keeps what the customer told the assistant.
 *
 * Three places, because they answer different questions. The contact's
 * custom fields hold the current value, which is what every other screen
 * reads. assistant_notes holds how it got there, which is what somebody
 * checks when a value looks wrong. The Google Sheet, when one is
 * connected, is the copy the business works in.
 *
 * Merged into the contact rather than replacing it: a second
 * conversation that mentions only a city must not wipe the email from
 * the first.
 */
export async function saveAssistantNotes(request: NoteRequest): Promise<void> {
  const { supabase, orgId, fields } = request;
  if (Object.keys(fields).length === 0) return;

  if (request.contactId) {
    const { data: contact } = await supabase
      .from("contacts")
      .select("custom_fields")
      .eq("id", request.contactId)
      .eq("org_id", orgId)
      .maybeSingle();

    const existing = (contact?.custom_fields ?? {}) as Record<string, string>;
    await supabase
      .from("contacts")
      .update({ custom_fields: { ...existing, ...fields } })
      .eq("id", request.contactId)
      .eq("org_id", orgId);
  }

  await supabase.from("assistant_notes").insert({
    org_id: orgId,
    assistant_id: request.assistantId,
    contact_id: request.contactId,
    wa_id: request.contactWaId,
    fields,
  });

  await pushToSheet(request);
}

/**
 * One row per customer, found by phone number.
 *
 * The Google Sheets integration in this app is an Apps Script web app
 * URL, so this posts to it and lets the script decide where the row
 * goes. The phone number is sent as the key for exactly that reason: a
 * script that appends blindly produces one row per message, which after
 * a week is unreadable.
 */
async function pushToSheet(request: NoteRequest): Promise<void> {
  try {
    const stored = await loadIntegration(request.supabase, request.orgId, "google-sheets");
    const url = stored?.values.target_url?.trim();
    if (!url) return;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    try {
      await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: "assistant_note",
          wa_id: request.contactWaId,
          name: request.contactName ?? null,
          recorded_at: new Date().toISOString(),
          fields: request.fields,
        }),
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
  } catch (error) {
    // The note is already on the contact. A sheet that will not answer
    // is worth a line in the log and nothing more.
    console.error("Could not write the note to the sheet", error);
  }
}
