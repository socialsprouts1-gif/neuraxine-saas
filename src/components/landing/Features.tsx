"use client";

import { motion } from "framer-motion";
import FeatureMark from "./FeatureMark";
import { DEFAULT_LANDING, splitTags, type FeaturesContent } from "@/lib/landing-content";
import {
  Bot,
  GitBranch,
  Megaphone,
  Users,
  Brain,
  BarChart3,
  ShoppingCart,
  Wand2,
  Plug,
  Globe,
  Mic,
  Calendar,
} from "lucide-react";

const LOOKS = [
  {
    icon: Bot,
    color: "#7C3AED",
    bgColor: "rgba(124,58,237,0.1)",
    borderColor: "rgba(124,58,237,0.2)",
    mark: "chatbot" as const,
  },
  {
    icon: GitBranch,
    color: "#2563EB",
    bgColor: "rgba(37,99,235,0.1)",
    borderColor: "rgba(37,99,235,0.2)",
    mark: "workflow" as const,
  },
  {
    icon: Megaphone,
    color: "#C026D3",
    bgColor: "rgba(192,38,211,0.1)",
    borderColor: "rgba(192,38,211,0.2)",
    mark: "campaigns" as const,
  },
  {
    icon: Users,
    color: "#B45309",
    bgColor: "rgba(180,83,9,0.1)",
    borderColor: "rgba(180,83,9,0.2)",
    mark: "crm" as const,
  },
  {
    icon: Brain,
    color: "#DB2777",
    bgColor: "rgba(219,39,119,0.1)",
    borderColor: "rgba(219,39,119,0.2)",
    mark: "assistant" as const,
  },
  {
    icon: BarChart3,
    color: "#2563EB",
    bgColor: "rgba(37,99,235,0.1)",
    borderColor: "rgba(37,99,235,0.2)",
    mark: "analytics" as const,
  },
  {
    icon: ShoppingCart,
    color: "#7C3AED",
    bgColor: "rgba(124,58,237,0.1)",
    borderColor: "rgba(124,58,237,0.2)",
    mark: "commerce" as const,
  },
  {
    icon: Wand2,
    color: "#C026D3",
    bgColor: "rgba(192,38,211,0.1)",
    borderColor: "rgba(192,38,211,0.2)",
    mark: "content" as const,
  },
  {
    icon: Plug,
    color: "#B45309",
    bgColor: "rgba(180,83,9,0.1)",
    borderColor: "rgba(180,83,9,0.2)",
    mark: "integrations" as const,
  },
  {
    icon: Globe,
    color: "#2563EB",
    bgColor: "rgba(37,99,235,0.1)",
    borderColor: "rgba(37,99,235,0.2)",
    mark: "whitelabel" as const,
  },
  {
    icon: Mic,
    color: "#DB2777",
    bgColor: "rgba(219,39,119,0.1)",
    borderColor: "rgba(219,39,119,0.2)",
    mark: "voice" as const,
  },
  {
    icon: Calendar,
    color: "#7C3AED",
    bgColor: "rgba(124,58,237,0.1)",
    borderColor: "rgba(124,58,237,0.2)",
    mark: "booking" as const,
  },
];

type Look = (typeof LOOKS)[number];

// Which look a feature gets, by what it is about rather than where it sits:
// delete the third card and the fourth must not inherit the third's icon.
const KEYWORDS: Array<[RegExp, Look["mark"]]> = [
  [/white.?label|brand|resell/i, "whitelabel"],
  [/voice|call/i, "voice"],
  [/appoint|book|calendar|schedul/i, "booking"],
  [/chat.?bot|bot\b/i, "chatbot"],
  [/workflow|flow|automat/i, "workflow"],
  [/campaign|broadcast|bulk/i, "campaigns"],
  [/crm|lead|pipeline|contact/i, "crm"],
  [/assistant|sales|agent/i, "assistant"],
  [/analytic|report|insight|dashboard/i, "analytics"],
  [/commerce|shop|store|catalog|order|payment/i, "commerce"],
  [/content|copy|writ|generat/i, "content"],
  [/integrat|connect|api/i, "integrations"],
];

function lookFor(title: string, index: number): Look {
  const match = KEYWORDS.find(([pattern]) => pattern.test(title));
  const found = match ? LOOKS.find((look) => look.mark === match[1]) : undefined;
  return found ?? LOOKS[index % LOOKS.length];
}

export default function Features({
  content = DEFAULT_LANDING.features,
}: {
  content?: FeaturesContent;
}) {
  if (!content.show || content.items.length === 0) return null;
  return (
    <section id="features" className="relative py-28 overflow-hidden">
      <div className="absolute inset-0 dot-pattern opacity-30" />

      <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        {/* Section header */}
        <motion.div
          initial={{ opacity: 0, y: 24 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          transition={{ duration: 0.6 }}
          className="text-center space-y-4 mb-16"
        >
          {content.badge && <span className="section-badge">{content.badge}</span>}
          <h2 className="text-4xl md:text-5xl font-bold">
            {content.title}{" "}
            <span className="gradient-text-green">{content.titleAccent}</span>
          </h2>
          {content.subtitle && (
            <p className="text-lg text-white/60 max-w-2xl mx-auto">{content.subtitle}</p>
          )}
        </motion.div>

        {/* Features grid */}
        <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-5">
          {content.items.map((item, i) => {
            const feat = lookFor(item.title, i);
            return (
            <motion.div
              key={`${i}-${item.title}`}
              initial={{ opacity: 0, y: 30 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              transition={{ duration: 0.5, delay: i * 0.05 }}
              whileHover={{ y: -4, transition: { duration: 0.2 } }}
              className="group relative glass-card p-6 hover:border-white/20 transition-all duration-300 hover:shadow-[0_18px_44px_rgba(23,18,38,0.13)] cursor-pointer"
            >
              {/* Hover glow */}
              <div
                className="absolute inset-0 rounded-2xl opacity-0 group-hover:opacity-100 transition-opacity duration-500"
                style={{
                  background: `radial-gradient(ellipse at top left, ${feat.bgColor}, transparent 60%)`,
                }}
              />

              <div className="relative">
                {/* A real mark, not a thin outline on a 10%-alpha square.
                    Twelve of those read as one icon set with the colour
                    turned down; these are shaped around what they name. */}
                <FeatureMark name={feat.mark} size={52} className="mb-5" />

                {/* Title & desc */}
                <h3 className="text-lg font-semibold mb-2 group-hover:text-white transition-colors">
                  {item.title}
                </h3>
                <p className="text-sm text-white/65 leading-relaxed mb-4">{item.text}</p>

                {/* Tags */}
                <div className="flex flex-wrap gap-1.5">
                  {splitTags(item.tags).map((tag) => (
                    <span
                      key={tag}
                      className="px-2 py-0.5 rounded-md text-xs font-medium border"
                      style={{
                        background: feat.bgColor,
                        color: feat.color,
                        borderColor: feat.borderColor,
                      }}
                    >
                      {tag}
                    </span>
                  ))}
                </div>
              </div>
            </motion.div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
