import { headers } from "next/headers";
import { requireFeature } from "@/lib/org";
import { HeroHeader } from "@/components/ui/primitives";
import McpPanel from "../integrations/McpPanel";

// Its own screen, in the sidebar, because this is a thing a business sets
// up once and then tells other people about — and nobody finds a feature
// they have never heard of by opening Integrations and reading thirty
// cards. The Integrations entry stays where it is; this is the same panel
// with a door of its own.

export default async function ConnectClaudePage() {
  const { role } = await requireFeature("integrations");
  const canManage = role === "owner" || role === "admin";

  // The host that served this page, not a configured one: an address that
  // redirects (an apex to www) is refused by Claude without explanation.
  const host = (await headers()).get("host") ?? "your-domain";
  const proto = host.startsWith("localhost") ? "http" : "https";

  return (
    <div className="p-6 md:p-8">
      <HeroHeader
        title="Connect to Claude"
        subtitle="Run this workspace from a Claude conversation — look up customers, send messages, build chatbots."
      />
      <div className="glass-card p-6 md:p-7 max-w-3xl">
        <McpPanel mcpUrl={`${proto}://${host}/api/mcp`} canManage={canManage} />
      </div>
    </div>
  );
}
