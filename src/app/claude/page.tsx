import type { Metadata } from "next";
import Link from "next/link";
import { headers } from "next/headers";
import { ArrowRight, Check } from "lucide-react";
import { loadPricing, loadSiteContent } from "@/lib/site-content-server";
import Navbar from "@/components/landing/Navbar";
import Footer from "@/components/landing/Footer";
import AddToClaude from "@/components/mcp/AddToClaude";
import ConnectGuide from "@/components/mcp/ConnectGuide";
import BrandLogo from "@/components/ui/BrandLogo";
import { mcpUrlFor } from "@/lib/mcp/connect";
import { TOOLS } from "@/lib/mcp/tools";

// neurachat.in/claude — the page to send somebody to.
//
// It exists because the connector was reachable only from inside the
// product, three clicks into Integrations, which is no use at all for the
// people most likely to want it: somebody who already uses Claude, has
// heard this works, and is not signed in yet.
//
// The address is built from the host that served this page rather than
// from a configured one. An apex that redirects to www looks right and
// fails, because Claude does not follow a redirect to another origin.

export const metadata: Metadata = {
  title: "Neura Chat for Claude — run your WhatsApp from a conversation",
  description:
    "Connect Neura Chat to Claude and run your WhatsApp business by asking: look up customers, read conversations, send messages and approved templates, build chatbots, draft templates.",
};

export default async function ClaudeConnectorPage() {
  const [content, pricing] = await Promise.all([loadSiteContent(), loadPricing()]);

  const host = (await headers()).get("host") ?? "";
  const proto = host.startsWith("localhost") ? "http" : "https";
  const mcpUrl = mcpUrlFor(host ? `${proto}://${host}` : "");

  const readOnly = TOOLS.filter((tool) => tool.annotations.readOnlyHint);
  const writes = TOOLS.filter((tool) => !tool.annotations.readOnlyHint);

  return (
    <main className="marketing marketing-canvas overflow-x-hidden">
      <Navbar
        brand={content.brand}
        trialDays={pricing.trialDays}
        nav={content.landing.nav}
        features={content.landing.features.show ? content.landing.features.items : []}
      />

      <section className="pt-[130px] pb-20 px-6">
        <div className="max-w-3xl mx-auto text-center">
          <div className="inline-flex items-center gap-2.5 px-3.5 py-1.5 rounded-full border border-white/12 bg-white/5 text-[13px] font-medium text-white/60 mb-7">
            <BrandLogo slug="claude" brand="#D97757" size={20} />
            Works with Claude, Claude Desktop and Claude Code
          </div>

          <h1 className="text-4xl sm:text-5xl md:text-6xl font-bold tracking-tight leading-[1.08]">
            Run your WhatsApp
            <br />
            <span className="text-accent-ink">from a Claude conversation</span>
          </h1>

          <p className="text-lg text-white/55 leading-relaxed mt-6 max-w-2xl mx-auto">
            Connect your Neura Chat workspace to Claude and ask for the work instead of
            clicking through screens. “Who wrote in today?” “Send Ravi the delivery update.”
            “Build a bot that answers when someone types price.”
          </p>

          <div className="flex flex-col items-center mt-9">
            <AddToClaude mcpUrl={mcpUrl} />
          </div>

          <div className="mt-8 inline-flex flex-col items-center gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-widest text-white/35">
              Remote MCP server
            </span>
            <code className="text-sm text-white/75 font-mono bg-white/5 border border-white/10 rounded-xl px-4 py-2.5 break-all">
              {mcpUrl}
            </code>
          </div>
        </div>
      </section>

      <section className="px-6 pb-20">
        <div className="max-w-5xl mx-auto grid md:grid-cols-2 gap-6">
          <div className="glass-card p-7">
            <h2 className="text-xl font-bold tracking-tight mb-1.5">What Claude can read</h2>
            <p className="text-sm text-white/45 mb-5">
              Answers straight from your workspace. Nothing changes.
            </p>
            <ul className="space-y-2.5">
              {readOnly.map((tool) => (
                <li key={tool.name} className="flex items-start gap-2.5">
                  <Check className="w-4 h-4 text-accent-ink flex-shrink-0 mt-0.5" />
                  <span className="text-sm text-white/70">{tool.title}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="glass-card p-7">
            <h2 className="text-xl font-bold tracking-tight mb-1.5">What Claude can do</h2>
            <p className="text-sm text-white/45 mb-5">
              It asks you before every one of these.
            </p>
            <ul className="space-y-2.5">
              {writes.map((tool) => (
                <li key={tool.name} className="flex items-start gap-2.5">
                  <ArrowRight className="w-4 h-4 text-white/40 flex-shrink-0 mt-0.5" />
                  <span className="text-sm text-white/70">{tool.title}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      <section id="how-to-connect" className="px-6 pb-24">
        <div className="max-w-3xl mx-auto">
          <h2 className="text-2xl sm:text-3xl font-bold tracking-tight mb-2">How to connect</h2>
          <p className="text-white/50 mb-8">
            Two minutes. You need a Neura Chat account and a Claude account on any plan.
          </p>

          <div className="glass-card p-7">
            <ConnectGuide mcpUrl={mcpUrl} />
          </div>

          <div className="flex flex-col sm:flex-row gap-3 mt-8">
            <Link href="/connect-claude" className="btn-primary justify-center">
              Get your key
              <ArrowRight className="w-4 h-4" />
            </Link>
            <Link href="/auth/register" className="btn-secondary justify-center">
              Create a Neura Chat account
            </Link>
          </div>

          <p className="text-xs text-white/35 leading-relaxed mt-6">
            Your key lets Claude message your customers and change your contacts, so make one
            just for Claude and revoke it whenever you like. Sending a message reaches a real
            customer and is charged by Meta, exactly as it is from the panel.
          </p>
        </div>
      </section>

      <Footer brand={content.brand} trialDays={pricing.trialDays} content={content.landing.footer} />
    </main>
  );
}
