"use client";

import { useState } from "react";
import { RotateCcw } from "lucide-react";
import { saveAssistantRules } from "@/app/(dashboard)/portal-actions";
import type { AiAssistant } from "@/types/portal";
import {
  SaveForm,
  SectionCard,
  SliderRow,
  TextArea,
  TextInput,
  Toggle,
} from "./EditorControls";

export default function RulesTab({
  assistant,
  forms,
}: {
  assistant: AiAssistant;
  /** Forms in this workspace that exist at Meta and could be offered. */
  forms: Array<{
    id: string;
    name: string;
    description: string | null;
    status: string;
    /** Null when the form's account is not connected here. */
    numberLabel: string | null;
  }>;
}) {
  const [memoryTurns, setMemoryTurns] = useState(assistant.memory_turns);
  const [useKnowledge, setUseKnowledge] = useState(assistant.use_knowledge_base);

  const [followupOn, setFollowupOn] = useState(assistant.followup_enabled);
  const [maxFollowups, setMaxFollowups] = useState(assistant.max_followups);

  const [canBook, setCanBook] = useState(assistant.can_book);
  const [canPhotos, setCanPhotos] = useState(Boolean(assistant.can_send_photos));
  const [canSave, setCanSave] = useState(assistant.can_save_notes);
  const [noteFields, setNoteFields] = useState((assistant.note_fields ?? []).join("\n"));

  const [formIds, setFormIds] = useState<string[]>(assistant.form_ids ?? []);
  const toggleForm = (id: string) =>
    setFormIds((current) =>
      current.includes(id) ? current.filter((value) => value !== id) : [...current, id]
    );

  // What most businesses want, in one click. Only touches the controlled
  // fields — the uncontrolled ones keep whatever is typed in them.
  const applyDefaults = () => {
    setMemoryTurns(10);
    setUseKnowledge(true);
  };

  return (
    // One form across the cards that are left. Working hours and the
    // handoff moved to the Safety step — they are the two rules about
    // when to stop, and they belong with each other rather than with
    // memory and forms.
    <SaveForm action={saveAssistantRules} label="Save Assistant">
      <input type="hidden" name="id" value={assistant.id} />

      <div className="flex justify-end mb-4">
        <button
          type="button"
          onClick={applyDefaults}
          className="inline-flex items-center gap-1.5 text-xs text-white/55 hover:text-white px-3 py-2 rounded-lg border border-white/12 hover:border-white/25 transition-colors"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          Apply defaults
        </button>
      </div>

      <div className="space-y-5">
        <SectionCard
          title="Memory & Knowledge"
          description="How much of the conversation the assistant carries, and what it may draw on."
        >
          <div className="max-w-xs">
            <TextInput
              label="Conversation memory (turns)"
              name="memory_turns"
              type="number"
              min={1}
              max={100}
              value={memoryTurns}
              onChange={(event) => setMemoryTurns(Number(event.target.value))}
              hint="Number of back-and-forth messages the AI remembers"
            />
          </div>
          <p className="text-[12px] text-white/35 mt-2 leading-relaxed">
            Every remembered message is sent again with each reply, so a deeper memory costs more
            per answer. Twenty is enough for almost every support conversation.
          </p>

          <div className="mt-4 divide-y divide-white/8 border-t border-white/8">
            <Toggle
              name="use_knowledge_base"
              checked={useKnowledge}
              onChange={setUseKnowledge}
              label="Smart knowledge search"
              description="Send the entries from the Knowledge Base tab with every reply, as the assistant's only source of fact about your business."
            />
          </div>
        </SectionCard>

        {/* The two things it can do rather than say.
            Both off by default and both honest about what they need:
            booking is the workspace's own diary, and the sheet is the
            Google Sheets connection under Integrations. An assistant
            told it can do something it cannot promises it to a
            customer. */}
        {/* Off by default: an agent told it can show pictures offers to,
            and a workspace with nothing in Products would answer that
            offer with silence. */}
        <SectionCard
          title="Showing items"
          description="When a customer picks something or asks to see it, the assistant sends its photos with the details under them — like a salesperson sending the car you asked about."
        >
          <div className="divide-y divide-white/8 border-t border-white/8">
            <Toggle
              name="can_send_photos"
              checked={canPhotos}
              onChange={setCanPhotos}
              label="Let the assistant send item photos"
              description="It is told what you have in Products and may only show those. Sold-out and switched-off items are left out."
            />
          </div>

          {canPhotos && (
            <div className="mt-3 rounded-xl border border-white/10 bg-white/3 p-3.5">
              <p className="text-[12.5px] text-white/55 leading-relaxed">
                Add your items under <strong className="text-white/80">Commerce → Products</strong>{" "}
                with their photos and details. The first time a customer asks, up to four photos
                go with the details; when they ask for more photos, the rest follow.
              </p>
              <p className="text-[12.5px] text-white/40 leading-relaxed mt-2">
                Items with no photos are not offered at all.
              </p>
            </div>
          )}
        </SectionCard>

        <SectionCard
          title="Meetings and appointments"
          description="The assistant offers the times you actually have free and books one when the customer picks it."
        >
          <div className="divide-y divide-white/8 border-t border-white/8">
            <Toggle
              name="can_book"
              checked={canBook}
              onChange={setCanBook}
              label="Let the assistant book appointments"
              description="It is given your real free times from the Appointments screen and may only book one of those — never a time it invented."
            />
          </div>

          {canBook && (
            <div className="mt-3 rounded-xl border border-white/10 bg-white/3 p-3.5">
              <p className="text-[12.5px] text-white/55 leading-relaxed">
                Bookings land on the <strong className="text-white/80">Appointments</strong> screen
                like any other: the customer gets your confirmation message, your reminders fire,
                and the booking goes into Google Calendar if you have connected one under
                Integrations.
              </p>
              <p className="text-[12.5px] text-white/40 leading-relaxed mt-2">
                Set your opening hours and appointment types under Appointments first. With the
                diary switched off there, the assistant is told there is nothing free and will not
                offer a time.
              </p>
            </div>
          )}
        </SectionCard>

        <SectionCard
          title="Keeping notes"
          description="What the customer tells the assistant, saved against them — one row per customer, found by phone number."
        >
          <div className="divide-y divide-white/8 border-t border-white/8">
            <Toggle
              name="can_save_notes"
              checked={canSave}
              onChange={setCanSave}
              label="Let the assistant save what customers tell it"
              description="Their answers are written onto the contact record, and to your Google Sheet when one is connected under Integrations."
            />
          </div>

          {canSave && (
            <div className="mt-4">
              <TextArea
                label="What to collect"
                name="note_fields"
                rows={5}
                value={noteFields}
                onChange={(event) => setNoteFields(event.target.value)}
                placeholder={"name\nemail\ncity\nbudget\ninterested_in"}
                hint="One per line. Leave empty and the assistant picks its own names, which over a hundred conversations turns into three columns for the same thing."
              />
            </div>
          )}
        </SectionCard>

        <SectionCard
          title="Forms it can send"
          description="Tick a form and the assistant may open it in the chat when the customer wants that thing."
        >
          {forms.length === 0 ? (
            <p className="text-xs text-white/45 leading-relaxed">
              No forms are ready yet. Build one under Manage → WhatsApp Forms and press Update
              Flow — a form has to exist at WhatsApp before anything can open it.
            </p>
          ) : (
            <>
              <div className="space-y-1.5">
                {forms.map((form) => {
                  const on = formIds.includes(form.id);
                  return (
                    <label
                      key={form.id}
                      className={`flex items-start gap-3 p-3 rounded-xl border cursor-pointer transition-colors ${
                        on
                          ? "border-accent/35 bg-accent/8"
                          : "border-white/10 bg-white/3 hover:border-white/20"
                      }`}
                    >
                      <input
                        type="checkbox"
                        name="form_ids"
                        value={form.id}
                        checked={on}
                        onChange={() => toggleForm(form.id)}
                        className="mt-0.5 accent-[var(--accent)]"
                      />
                      <span className="min-w-0">
                        <span className="flex items-center gap-2">
                          <span className="text-sm font-medium">{form.name}</span>
                          {form.status !== "published" && (
                            <span className="text-[11px] px-1.5 py-0.5 rounded bg-[#FACC15]/12 text-[#FACC15]">
                              draft
                            </span>
                          )}
                          {form.numberLabel && (
                            <span className="text-[11px] text-white/35 tabular-nums">
                              on {form.numberLabel}
                            </span>
                          )}
                        </span>
                        <span className="block text-[12px] text-white/45 leading-relaxed mt-0.5">
                          {form.description?.trim() ||
                            "No description — the assistant only has the name to go on. Add one on the form so it knows when to offer it."}
                        </span>
                      </span>
                    </label>
                  );
                })}
              </div>
              <p className="text-[12px] text-white/35 leading-relaxed mt-3">
                The assistant decides when to send one, and can only ever send a form ticked here.
                A draft form opens for numbers on your own WhatsApp account only, so it is safe to
                tick one while you are still testing.
              </p>
            </>
          )}
        </SectionCard>

        <SectionCard
          title="Follow-up"
          description="Nudge a conversation that went quiet before the 24-hour reply window closes."
        >
          <div className="border-b border-white/8 pb-1 mb-4">
            <Toggle
              name="followup_enabled"
              checked={followupOn}
              onChange={setFollowupOn}
              label="Follow up on silent conversations"
              description="Sends your message when a customer stops replying mid-conversation."
            />
          </div>

          <fieldset disabled={!followupOn} className={followupOn ? "" : "opacity-40"}>
            <div className="grid md:grid-cols-2 gap-4">
              <TextInput
                label="Wait before following up"
                name="followup_delay_minutes"
                type="number"
                min={1}
                max={10080}
                defaultValue={String(assistant.followup_delay_minutes)}
                hint="In minutes. 60 = an hour, 1440 = a day."
              />
              <SliderRow
                name="max_followups"
                label="How many follow-ups"
                value={maxFollowups}
                onChange={setMaxFollowups}
                min={0}
                max={5}
                step={1}
                format={(value) => (value === 1 ? "once" : `${value} times`)}
                scale={["never", "five times"]}
              />
            </div>

            <div className="mt-4">
              <TextArea
                label="Follow-up message"
                name="followup_message"
                rows={3}
                defaultValue={assistant.followup_message}
                placeholder="Still there? Happy to help if you have any other questions."
              />
            </div>
          </fieldset>

          <p className="text-[12px] text-white/35 mt-4 leading-relaxed">
            Saved and ready, but not yet sending: follow-ups need the scheduled job runner, which
            is the next thing being built. Nothing goes out until then.
          </p>
        </SectionCard>
      </div>
    </SaveForm>
  );
}
