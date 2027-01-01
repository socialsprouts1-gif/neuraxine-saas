"use client";

import { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { ChevronDown } from "lucide-react";
import { DEFAULT_LANDING, type FaqContent } from "@/lib/landing-content";
import { whatsappHref } from "@/lib/whatsapp-link";

export default function FAQ({
  content = DEFAULT_LANDING.faq,
  supportNumber = "",
  productName = "Neura Chat",
}: {
  content?: FaqContent;
  /** Where "Chat with support" goes. Empty hides the button. */
  supportNumber?: string;
  productName?: string;
}) {
  const [open, setOpen] = useState<number | null>(0);
  if (!content.show) return null;
  const faqs = content.items.filter((item) => item.q.trim());
  const supportHref = whatsappHref(supportNumber, `Hi! I have a question about ${productName}.`);

  return (
    <section id="faq" className="relative py-28">
      <div className="relative max-w-3xl mx-auto px-4 sm:px-6">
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
          {content.subtitle && <p className="text-white/60">{content.subtitle}</p>}
        </motion.div>

        {/* FAQ items */}
        <div className="space-y-3">
          {faqs.map((faq, i) => (
            <motion.div
              key={i}
              initial={{ opacity: 0, y: 16 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              transition={{ duration: 0.4, delay: i * 0.04 }}
            >
              <button
                className="w-full glass-card p-5 text-left hover:border-white/20 transition-all duration-200 group"
                onClick={() => setOpen(open === i ? null : i)}
              >
                <div className="flex items-center justify-between gap-4">
                  <span className="font-semibold text-sm sm:text-base pr-4 group-hover:text-accent-ink transition-colors">
                    {faq.q}
                  </span>
                  <ChevronDown
                    className={`w-5 h-5 text-white/40 flex-shrink-0 transition-transform duration-300 ${
                      open === i ? "rotate-180 text-accent-ink" : ""
                    }`}
                  />
                </div>

                <AnimatePresence>
                  {open === i && (
                    <motion.div
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: "auto", opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      transition={{ duration: 0.25 }}
                      className="overflow-hidden"
                    >
                      <p className="pt-4 text-sm text-white/60 leading-relaxed border-t border-white/8 mt-4">
                        {faq.a}
                      </p>
                    </motion.div>
                  )}
                </AnimatePresence>
              </button>
            </motion.div>
          ))}
        </div>

        {/* Still have questions? */}
        {content.helpTitle.trim() && (
          <motion.div
            initial={{ opacity: 0 }}
            whileInView={{ opacity: 1 }}
            viewport={{ once: true }}
            transition={{ duration: 0.6, delay: 0.2 }}
            className="mt-12 text-center glass-card p-8"
          >
            <h3 className="text-xl font-bold mb-2">{content.helpTitle}</h3>
            {content.helpText && <p className="text-white/60 mb-6 text-sm">{content.helpText}</p>}
            {/* WhatsApp, the one channel this business is certain to
                answer on. No number, no button: a button that goes
                nowhere is worse than none. */}
            {supportHref && content.helpButton.trim() && (
              <div className="flex flex-wrap gap-3 justify-center">
                <a
                  href={supportHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn-primary text-sm py-2.5 px-5"
                >
                  {content.helpButton}
                </a>
              </div>
            )}
          </motion.div>
        )}
      </div>
    </section>
  );
}
