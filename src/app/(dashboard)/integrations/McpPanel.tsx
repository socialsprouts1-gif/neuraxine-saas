import { AlertTriangle, ExternalLink } from "lucide-react";
import ActionForm, { Field } from "@/components/ui/ActionForm";
import { CopyRow } from "@/components/ui/CreateAtMeta";
import AddToClaude from "@/components/mcp/AddToClaude";
import { TOOLS } from "@/lib/mcp/tools";
import { createApiKey } from "../portal-actions";

// Adding this workspace to Claude as a connector.
//
// The whole setup is two things pasted into Claude: an address and a key.
// Everything else on this panel exists because of what the key can do —
// a connector that can message customers is not something to hand out
// without saying so.

export default function McpPanel({
  mcpUrl,
  canManage,
}: {
  mcpUrl: string;
  canManage: boolean;
}) {
  return (
    <div>
      <p className="text-sm text-white/60 leading-relaxed mb-5">
        Connect this workspace to Claude and you can run it by asking: “who wrote in today?”,
        “send Ravi the delivery update”, “build a bot that answers when someone types price”.
        Claude does the work here, in this account.
      </p>

      <Step number={1} title="Copy this address" />
      <div className="mb-5">
        <CopyRow
          field={{
            label: "Remote MCP server URL",
            value: mcpUrl,
            hint: "Paste it exactly as it is here. A shortened version of your address that redirects — dropping the www, for instance — will not connect, because Claude does not follow the redirect.",
          }}
        />
      </div>

      <Step number={2} title="Add it in Claude" />
      <AddToClaude mcpUrl={mcpUrl} className="mb-4" />
      <p className="text-sm text-white/50 leading-relaxed mb-2">Then, in Claude:</p>
      <ol className="text-sm text-white/60 leading-relaxed space-y-2 mb-5 list-decimal pl-5">
        <li>
          Choose <span className="text-white/80">Add custom connector</span>, paste the address,
          and press Continue.
        </li>
        <li>
          For <span className="text-white/80">Sign-in method</span> choose{" "}
          <span className="text-white/80">API key</span>, send it as{" "}
          <span className="text-white/80">Authorization: Bearer</span>, paste the key you make
          below, and press Add.
        </li>
        <li>
          In a chat, press <span className="text-white/80">+</span> → Connectors and switch Neura
          Chat on.
        </li>
      </ol>

      <Step number={3} title="Make a key for Claude" />
      <div className="flex items-start gap-2.5 rounded-xl border border-[#FACC15]/25 bg-[#FACC15]/8 p-4 mb-4">
        <AlertTriangle className="w-4 h-4 text-[#FACC15] flex-shrink-0 mt-0.5" />
        <p className="text-xs text-white/60 leading-relaxed">
          This key lets Claude message your customers and change your contacts. Make one just for
          Claude so you can revoke it on its own, and do not paste it anywhere else. It is shown
          once.
        </p>
      </div>

      {canManage ? (
        <div className="mb-6">
          <ActionForm action={createApiKey} submitLabel="Create the key" resetOnSuccess>
            <Field label="Key name" name="name" required placeholder="Claude" />
          </ActionForm>
        </div>
      ) : (
        <p className="text-sm text-white/40 mb-6">Only owners and admins can create a key.</p>
      )}

      <h4 className="text-xs font-semibold uppercase tracking-wide text-white/40 mb-3">
        What Claude can do once it is connected
      </h4>
      <ul className="grid sm:grid-cols-2 gap-x-4 gap-y-1.5 mb-5">
        {TOOLS.map((tool) => (
          <li key={tool.name} className="text-sm text-white/60">
            {tool.title}
          </li>
        ))}
      </ul>
      <p className="text-xs text-white/40 leading-relaxed">
        Claude asks you before it uses any of these. Sending a message or a template reaches a real
        customer and is charged by Meta, exactly as it is from this panel.
      </p>

      <a
        href="/api-endpoints"
        className="inline-flex items-center gap-1.5 text-sm font-medium text-accent-ink hover:underline mt-5"
      >
        Manage and revoke keys
        <ExternalLink className="w-3.5 h-3.5" />
      </a>
    </div>
  );
}

function Step({ number, title }: { number: number; title: string }) {
  return (
    <div className="flex items-center gap-2.5 mb-3">
      <span className="w-5 h-5 rounded-full bg-accent/15 text-accent-ink text-[11px] font-bold flex items-center justify-center">
        {number}
      </span>
      <h4 className="text-sm font-semibold">{title}</h4>
    </div>
  );
}
