import {
  AtSign,
  BadgeIndianRupee,
  BellRing,
  CalendarCheck,
  Braces,
  CalendarClock,
  CircleAlert,
  CircleStop,
  ClipboardList,
  Clock,
  Code2,
  Eraser,
  FileText,
  GitBranch,
  Globe,
  Hash,
  Headset,
  ImagePlay,
  ListOrdered,
  Mail,
  Megaphone,
  MessageCircle,
  MessageCircleQuestion,
  MessageCircleReply,
  MessageSquare,
  PackageCheck,
  Reply,
  Send,
  ShoppingCart,
  Sparkles,
  Split,
  Tag,
  UserPen,
  UserPlus,
  WandSparkles,
  Webhook,
  type LucideIcon,
} from "lucide-react";
import type { StepGroup, StepKind, TriggerGroup, TriggerType } from "@/lib/workflows/catalog";

// How each trigger and step looks: one glyph and one colour per family,
// so a flow reads at a glance — green is WhatsApp, pink is Instagram.

export const TRIGGER_ICONS: Record<TriggerType, LucideIcon> = {
  wa_ad_click: Megaphone,
  wa_new_contact: UserPlus,
  wa_form_submitted: ClipboardList,
  wa_order_received: ShoppingCart,
  payment_received: BadgeIndianRupee,
  payment_failed: CircleAlert,
  ig_comment: MessageCircle,
  ig_story_reply: Reply,
  ig_story_mention: AtSign,
  inbound_webhook: Webhook,
  api_event: Code2,
  order_status_changed: PackageCheck,
  appointment: CalendarCheck,
};

export const STEP_ICONS: Record<StepKind, LucideIcon> = {
  wa_template: FileText,
  wa_text: MessageSquare,
  wa_form: ClipboardList,
  ig_dm: Send,
  ig_private_reply: MessageCircleReply,
  ig_comment_reply: Reply,
  add_tag: Tag,
  remove_tag: Eraser,
  update_contact: UserPen,
  set_variable: Braces,
  start_sequence: ListOrdered,
  handoff: Headset,
  condition: GitBranch,
  splitter: Split,
  counter: Hash,
  delay: Clock,
  working_hours: CalendarClock,
  stop: CircleStop,
  webhook: Webhook,
  http_request: Globe,
  chat_alert: BellRing,
  wa_ask: MessageCircleQuestion,
  wa_media: ImagePlay,
  ai_reply: Sparkles,
  format_value: WandSparkles,
  email_alert: Mail,
};

export const TRIGGER_COLOURS: Record<TriggerGroup, string> = {
  WhatsApp: "#25D366",
  Instagram: "#E1306C",
  "Payments & orders": "#F59E0B",
  Bookings: "#06B6D4",
  Apps: "#3B82F6",
};

export const STEP_COLOURS: Record<StepGroup, string> = {
  WhatsApp: "#25D366",
  Instagram: "#E1306C",
  AI: "#A855F7",
  Contact: "#14B8A6",
  Logic: "#8B5CF6",
  Apps: "#3B82F6",
};

/** A rounded glyph tile in the family colour. */
export function Glyph({
  icon: Icon,
  colour,
  size = "md",
}: {
  icon: LucideIcon;
  colour: string;
  size?: "sm" | "md" | "lg";
}) {
  const box = size === "lg" ? "w-11 h-11 rounded-2xl" : size === "sm" ? "w-7 h-7 rounded-lg" : "w-9 h-9 rounded-xl";
  const glyph = size === "lg" ? "w-5 h-5" : size === "sm" ? "w-3.5 h-3.5" : "w-[18px] h-[18px]";
  return (
    <span
      className={`${box} grid place-items-center shrink-0`}
      style={{ background: `color-mix(in oklab, ${colour} 16%, transparent)`, color: colour }}
    >
      <Icon className={glyph} />
    </span>
  );
}
