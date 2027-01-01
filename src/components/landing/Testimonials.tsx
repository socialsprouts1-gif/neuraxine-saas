"use client";

import { motion } from "framer-motion";
import { Star, Quote } from "lucide-react";
import {
  DEFAULT_LANDING,
  DEFAULT_PALETTE,
  initialsOf,
  paletteAt,
  type ReviewsContent,
} from "@/lib/landing-content";

// Customer quotes.
//
// Empty on purpose. This section used to carry six invented customers with
// invented numbers — a founder in Mumbai, an agency in Singapore, a broker
// in Lagos — none of whom exist. A made-up testimonial is not a placeholder
// to be filled in later; for as long as it is on the page it is a false
// statement of fact about a named person, and in India it is also a
// misleading advertisement under the Consumer Protection Act.
//
// So the section renders nothing until there is something real to put in
// it. The editor says the same to whoever fills it in: only a customer who
// actually said it and agreed to be named, and only their own numbers.

export default function Testimonials({
  content = DEFAULT_LANDING.reviews,
}: {
  content?: ReviewsContent;
}) {
  // Nothing to show yet, so the page goes straight from use cases to
  // integrations rather than displaying an empty shell.
  const testimonials = content.items
    .filter((item) => item.name.trim() && item.text.trim())
    .map((item, i) => ({
      ...item,
      avatar: initialsOf(item.name),
      color: paletteAt(DEFAULT_PALETTE, i),
      rating: 5,
      metric: item.result.trim(),
    }));
  if (!content.show || testimonials.length === 0) return null;

  return (
    <section id="testimonials" className="relative py-28 overflow-hidden">
      {/* Background */}
      <div className="absolute inset-0 bg-gradient-to-b from-transparent via-[#FFFFFF]/70 to-transparent" />
      <div className="absolute top-0 left-1/4 w-[500px] h-[500px] rounded-full soft-glow"
        style={{ ["--glow" as string]: "color-mix(in oklab, var(--accent) 4%, transparent)" }} />
      <div className="absolute bottom-0 right-1/4 w-[400px] h-[400px] rounded-full soft-glow"
        style={{ ["--glow" as string]: "color-mix(in oklab, var(--accent-2) 4%, transparent)" }} />

      <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        {/* Header */}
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
            <p className="text-lg text-white/60 max-w-xl mx-auto">{content.subtitle}</p>
          )}
        </motion.div>

        {/* Reviews grid */}
        <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-5">
          {testimonials.map((t, i) => (
            <motion.div
              key={`${i}-${t.name}`}
              initial={{ opacity: 0, y: 30 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              transition={{ duration: 0.5, delay: i * 0.08 }}
              className="glass-card p-6 hover:border-white/20 transition-all duration-300 hover:-translate-y-1 relative group"
            >
              <Quote
                className="absolute top-4 right-4 w-8 h-8 opacity-5 group-hover:opacity-10 transition-opacity"
                style={{ color: t.color }}
              />

              <div className="flex gap-0.5 mb-4">
                {Array.from({ length: t.rating }).map((_, s) => (
                  <Star key={s} className="w-4 h-4 fill-yellow-400 text-yellow-400" />
                ))}
              </div>

              <p className="text-sm text-white/70 leading-relaxed mb-6">&ldquo;{t.text}&rdquo;</p>

              {t.metric && (
                <div
                  className="inline-flex items-center px-3 py-1 rounded-full text-xs font-bold mb-4"
                  style={{
                    background: `${t.color}15`,
                    color: t.color,
                    border: `1px solid ${t.color}30`,
                  }}
                >
                  {t.metric}
                </div>
              )}

              <div className="flex items-center gap-3 pt-4 border-t border-white/8">
                <div
                  className="w-10 h-10 rounded-full flex items-center justify-center font-bold text-sm"
                  style={{
                    background: `${t.color}20`,
                    color: t.color,
                    border: `1px solid ${t.color}30`,
                  }}
                >
                  {t.avatar}
                </div>
                <div>
                  <div className="text-sm font-semibold">{t.name}</div>
                  <div className="text-xs text-white/50">{t.role}</div>
                </div>
              </div>
            </motion.div>
          ))}
        </div>

      </div>
    </section>
  );
}
