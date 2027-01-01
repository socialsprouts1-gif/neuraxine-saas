"use client";

import { motion } from "framer-motion";
import { Link2, GitBranch, TrendingUp, ArrowRight } from "lucide-react";
import { DEFAULT_LANDING, splitTags, type StepsContent } from "@/lib/landing-content";

const LOOKS = [
  {
    icon: Link2,
    color: "#7C3AED",
    bgColor: "rgba(124,58,237,0.1)",
  },
  {
    icon: GitBranch,
    color: "#2563EB",
    bgColor: "rgba(37,99,235,0.1)",
  },
  {
    icon: TrendingUp,
    color: "#C026D3",
    bgColor: "rgba(192,38,211,0.1)",
  },
];

export default function HowItWorks({
  content = DEFAULT_LANDING.how,
}: {
  content?: StepsContent;
}) {
  if (!content.show || content.items.length === 0) return null;
  const steps = content.items;
  return (
    <section id="how-it-works" className="relative py-28 overflow-hidden">
      {/* Background */}
      <div className="absolute inset-0 bg-gradient-to-b from-transparent via-[#FFFFFF]/70 to-transparent" />
      <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[600px] h-[600px] rounded-full pointer-events-none soft-glow"
        style={{ ["--glow" as string]: "color-mix(in oklab, var(--accent) 4%, transparent)" }} />

      <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        {/* Header */}
        <motion.div
          initial={{ opacity: 0, y: 24 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          transition={{ duration: 0.6 }}
          className="text-center space-y-4 mb-20"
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

        {/* Steps */}
        <div className="relative">
          {/* Connecting line */}
          <div className="absolute top-16 left-1/2 -translate-x-1/2 w-[70%] h-px bg-gradient-to-r from-transparent via-white/10 to-transparent hidden lg:block" />

          <div className="grid lg:grid-cols-3 gap-10">
            {steps.map((item, i) => {
              const step = LOOKS[i % LOOKS.length];
              const number = String(i + 1).padStart(2, "0");
              return (
              <motion.div
                key={`${i}-${item.title}`}
                initial={{ opacity: 0, y: 40 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }}
                transition={{ duration: 0.6, delay: i * 0.15 }}
                className="relative text-center space-y-5"
              >
                {/* Step number + icon */}
                <div className="flex flex-col items-center gap-4">
                  <div className="relative">
                    <div
                      className="w-20 h-20 rounded-2xl flex items-center justify-center border"
                      style={{
                        background: step.bgColor,
                        borderColor: `${step.color}30`,
                        boxShadow: `0 10px 26px ${step.color}22`,
                      }}
                    >
                      <step.icon className="w-9 h-9" style={{ color: step.color }} />
                    </div>
                    <span
                      className="absolute -top-2 -right-2 w-7 h-7 rounded-full flex items-center justify-center text-xs font-black border"
                      style={{
                        background: step.color,
                        color: "#FFFFFF",
                        borderColor: "#FFFFFF",
                      }}
                    >
                      {i + 1}
                    </span>
                  </div>

                  {/* Step num label */}
                  <div className="text-6xl font-black" style={{ color: `${step.color}1F` }}>
                    {number}
                  </div>
                </div>

                <div className="space-y-3">
                  <h3 className="text-2xl font-bold">{item.title}</h3>
                  <p className="text-white/60 leading-relaxed">{item.text}</p>

                  {/* Highlights */}
                  <div className="flex flex-wrap gap-2 justify-center mt-4">
                    {splitTags(item.tags).map((h) => (
                      <span
                        key={h}
                        className="px-3 py-1 rounded-full text-xs font-medium"
                        style={{
                          background: step.bgColor,
                          color: step.color,
                          border: `1px solid ${step.color}30`,
                        }}
                      >
                        {h}
                      </span>
                    ))}
                  </div>
                </div>

                {/* Arrow connector */}
                {i < steps.length - 1 && (
                  <div className="lg:hidden flex justify-center mt-4">
                    <ArrowRight className="w-6 h-6 text-white/20 rotate-90" />
                  </div>
                )}
              </motion.div>
              );
            })}
          </div>
        </div>

        {/* CTA */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          transition={{ duration: 0.6, delay: 0.4 }}
          className="text-center mt-16"
        >
          <a href="/auth/register" className="btn-primary text-base px-8 py-4">
            {content.buttonLabel || "Get Started Free"}
            <ArrowRight className="w-5 h-5" />
          </a>
        </motion.div>
      </div>
    </section>
  );
}
