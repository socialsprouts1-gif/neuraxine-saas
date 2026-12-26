"use client";

import { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  ShoppingCart,
  GraduationCap,
  Home,
  Building2,
  Stethoscope,
} from "lucide-react";
import Link from "next/link";
import { DEFAULT_TRIAL_DAYS } from "@/lib/trial";
import {
  DEFAULT_LANDING,
  splitLines,
  splitNumbers,
  withDays,
  type UseCasesContent,
} from "@/lib/landing-content";

const LOOKS = [
  {
    id: "ecommerce",
    icon: ShoppingCart,
    color: "#7C3AED",
  },
  {
    id: "coaching",
    icon: GraduationCap,
    color: "#2563EB",
  },
  {
    id: "healthcare",
    icon: Stethoscope,
    color: "#C026D3",
  },
  {
    id: "realestate",
    icon: Home,
    color: "#B45309",
  },
  {
    id: "agencies",
    icon: Building2,
    color: "#DB2777",
  },
  {
    id: "education",
    icon: GraduationCap,
    color: "#7C3AED",
  },
];

// The icon and colour by what the tab is called, so a tab renamed or
// removed does not hand its look to the one after it.
const KEYWORDS: Array<[RegExp, string]> = [
  [/shop|store|commerce|retail|cloth|fashion/i, "ecommerce"],
  [/coach|course|trainer|consult/i, "coaching"],
  [/health|clinic|doctor|hospital|dental|care/i, "healthcare"],
  [/real.?estate|property|home|builder/i, "realestate"],
  [/agenc|reseller|partner/i, "agencies"],
  [/educat|school|college|student|class/i, "education"],
];

function lookFor(tab: string, index: number) {
  const match = KEYWORDS.find(([pattern]) => pattern.test(tab));
  return (match && LOOKS.find((look) => look.id === match[1])) || LOOKS[index % LOOKS.length];
}

export default function UseCases({
  trialDays = DEFAULT_TRIAL_DAYS,
  content = DEFAULT_LANDING.useCases,
}: {
  trialDays?: number;
  content?: UseCasesContent;
}) {
  const [activeIndex, setActiveIndex] = useState(0);
  if (!content.show || content.items.length === 0) return null;

  const cases = content.items.map((item, i) => ({ ...item, ...lookFor(item.tab, i), key: i }));
  const active = cases[Math.min(activeIndex, cases.length - 1)];

  return (
    <section id="use-cases" className="relative py-28">
      <div className="absolute inset-0 grid-pattern opacity-20" />

      <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        {/* Header */}
        <motion.div
          initial={{ opacity: 0, y: 24 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          transition={{ duration: 0.6 }}
          className="text-center space-y-4 mb-14"
        >
          {content.badge && <span className="section-badge">{content.badge}</span>}
          <h2 className="text-4xl md:text-5xl font-bold">
            {content.title}{" "}
            <span className="gradient-text-green">{content.titleAccent}</span>
          </h2>
          {content.subtitle && (
            <p className="text-lg text-white/60 max-w-xl mx-auto">{content.subtitle}</p>
          )}
        </motion.div>

        {/* Tabs */}
        <div className="flex flex-wrap justify-center gap-2 mb-12">
          {cases.map((uc) => (
            <motion.button
              key={uc.key}
              whileHover={{ scale: 1.02 }}
              whileTap={{ scale: 0.98 }}
              onClick={() => setActiveIndex(uc.key)}
              className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-medium transition-all duration-200 ${
                active.key === uc.key
                  ? "border"
                  : "bg-white/5 border border-white/10 text-white/60 hover:text-white hover:bg-white/8"
              }`}
              style={
                active.key === uc.key
                  ? {
                      background: `${uc.color}15`,
                      color: uc.color,
                      borderColor: `${uc.color}40`,
                      boxShadow: `0 0 20px ${uc.color}20`,
                    }
                  : {}
              }
            >
              <uc.icon className="w-4 h-4" />
              {uc.tab}
            </motion.button>
          ))}
        </div>

        {/* Active content */}
        <AnimatePresence mode="wait">
          <motion.div
            key={active.key}
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -16 }}
            transition={{ duration: 0.3 }}
            className="grid lg:grid-cols-2 gap-10 items-center"
          >
            {/* Left */}
            <div className="space-y-6">
              <h3 className="text-3xl font-bold">{active.title}</h3>
              <p className="text-white/60 leading-relaxed">{active.text}</p>

              {/* Metrics */}
              <div className="grid grid-cols-3 gap-4">
                {splitNumbers(active.numbers).slice(0, 3).map((m, i) => (
                  <div
                    key={`${i}-${m.label}`}
                    className="glass-card p-4 text-center"
                    style={{ borderColor: `${active.color}20` }}
                  >
                    <div
                      className="text-2xl font-black mb-1"
                      style={{ color: active.color }}
                    >
                      {m.value}
                    </div>
                    <div className="text-xs text-white/50">{m.label}</div>
                  </div>
                ))}
              </div>

              <Link href="/auth/register" data-track="usecases:trial" className="btn-primary inline-flex">
                {withDays(content.buttonLabel, trialDays)}
              </Link>
            </div>

            {/* Right — flows */}
            <div className="glass-card p-6 space-y-3">
              <div className="text-sm text-white/50 mb-4 font-medium uppercase tracking-wider">
                {content.listTitle}
              </div>
              {splitLines(active.steps).map((flow, i) => (
                <motion.div
                  key={`${i}-${flow}`}
                  initial={{ opacity: 0, x: 20 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ delay: i * 0.06 }}
                  className="flex items-center gap-3 p-3 rounded-xl hover:bg-white/5 transition-colors cursor-pointer group"
                >
                  <div
                    className="w-8 h-8 rounded-lg flex items-center justify-center text-lg font-black text-xs"
                    style={{ background: `${active.color}15`, color: active.color, border: `1px solid ${active.color}25` }}
                  >
                    {i + 1}
                  </div>
                  <span className="text-sm font-medium group-hover:text-white transition-colors">
                    {flow}
                  </span>
                  <div className="ml-auto">
                    <span
                      className="text-xs px-2 py-0.5 rounded-full"
                      style={{ background: `${active.color}10`, color: active.color }}
                    >
                      Ready
                    </span>
                  </div>
                </motion.div>
              ))}
            </div>
          </motion.div>
        </AnimatePresence>
      </div>
    </section>
  );
}
