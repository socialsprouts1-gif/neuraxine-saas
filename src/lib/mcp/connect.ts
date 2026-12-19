// Where to send somebody who wants this workspace inside Claude.
//
// One source for the address, the steps and the terminal command, because
// they appear in three places — the public page, the panel's Claude card
// and its own dashboard screen — and a set of instructions that disagrees
// with itself across two screens is worse than one that is merely terse.
//
// Pure: no fetching, no environment. The origin is passed in, because the
// only address that can be trusted is the one that answered the request
// being served. An apex domain that redirects to www looks right and
// fails — Claude does not follow a redirect to another origin.

/** Where a person on a Free, Pro or Max plan adds a connector. */
export const CLAUDE_CONNECTORS_URL = "https://claude.ai/customize/connectors";

/** Where an owner adds one for a Team or Enterprise organisation. */
export const CLAUDE_ORG_CONNECTORS_URL = "https://claude.ai/admin-settings/connectors";

/** The placeholder shown in place of a real key, which is never printed. */
export const KEY_PLACEHOLDER = "nc_live_YOUR_KEY";

/**
 * The MCP endpoint for a given origin.
 *
 * Takes whatever shape the caller has — with or without a trailing slash,
 * with or without a scheme — and returns the one address to paste.
 */
export function mcpUrlFor(origin: string): string {
  const trimmed = origin.trim().replace(/\/+$/, "");
  if (!trimmed) return "";
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  return `${withScheme}/api/mcp`;
}

/** The one-liner for somebody who lives in a terminal. */
export function claudeCodeCommand(mcpUrl: string, key = KEY_PLACEHOLDER): string {
  return `claude mcp add --transport http neura-chat ${mcpUrl} --header "Authorization: Bearer ${key}"`;
}

export interface ConnectStep {
  title: string;
  detail: string;
}

/** Adding it in Claude on the web, the desktop app or the phone. */
export function claudeSteps(mcpUrl: string): ConnectStep[] {
  return [
    {
      title: "Create a key",
      detail:
        "In Neura Chat, open Integrations → Claude and press Create the key. It is shown once, so copy it before leaving the screen.",
    },
    {
      title: "Open Claude's connector settings",
      detail:
        "Settings → Connectors → Add custom connector. On a Team or Enterprise plan an owner does this once for everybody, under Organization settings.",
    },
    {
      title: "Paste the address",
      detail: `${mcpUrl} — exactly as it is, then press Continue.`,
    },
    {
      title: "Choose API key",
      detail:
        "Under Sign-in method pick API key, send it as Authorization: Bearer, paste your key, and press Add.",
    },
    {
      title: "Switch it on in a chat",
      detail:
        "Press + → Connectors and turn Neura Chat on. Then ask it something — “what's my workspace summary?” is a good first test.",
    },
  ];
}

/** Adding it to Claude Code, where one command does the whole thing. */
export function claudeCodeSteps(mcpUrl: string): ConnectStep[] {
  return [
    {
      title: "Create a key",
      detail: "Integrations → Claude → Create the key.",
    },
    {
      title: "Run one command",
      detail: `${claudeCodeCommand(mcpUrl)} — with your own key in place of the placeholder.`,
    },
    {
      title: "Check it",
      detail: "Run /mcp in Claude Code. Neura Chat should be listed with its tools.",
    },
  ];
}
