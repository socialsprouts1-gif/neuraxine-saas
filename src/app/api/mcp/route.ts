import { NextResponse, type NextRequest } from "next/server";
import { authenticate, isAuthed, type ApiCaller } from "@/lib/api-auth";
import {
  LATEST_VERSION,
  RPC_ERROR,
  discoverResult,
  headerProblem,
  initializeResult,
  isModernVersion,
  isSupportedVersion,
  negotiateInitialize,
  parseRpc,
  rpcFailure,
  rpcResult,
  statusForError,
  unsupportedVersion,
  versionOf,
  type RpcId,
} from "@/lib/mcp/protocol";
import { TOOLS, toolByName } from "@/lib/mcp/tools";
import { runTool } from "@/lib/mcp/execute";

// The MCP endpoint: Neura Chat as a connector inside Claude.
//
//   POST https://neurachat.in/api/mcp
//   Authorization: Bearer nc_live_…
//
// Added in Claude as a custom connector with the sign-in method "API
// key", which is why there is no OAuth here: the workspace already has
// scoped, revocable API keys, and Claude stores one encrypted and sends
// it as a bearer token on every request. Authorization is optional in the
// MCP specification; what is not optional is that every request proves
// which workspace it belongs to, and the key does that.
//
// Both eras of the protocol are served from this one handler — see
// lib/mcp/protocol.ts for what that means and why.
//
// The handshake is answered without a key. Claude probes the address the
// moment it is pasted in, before it has asked which sign-in method to
// use, so a server that demands a key for every single message reports
// itself as "couldn't find an MCP server at this URL" and can never be
// added at all. What the probe can see — that this is an MCP server, and
// the list of tools, which is the same for every workspace — is already
// published on the Integrations screen. Everything that touches a
// workspace's own data needs the key.

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** A model that loops can post a lot. One message is never this big. */
const MAX_BODY = 256 * 1024;

/**
 * Browsers that may talk to this endpoint.
 *
 * The transport requires the Origin header to be validated against DNS
 * rebinding. Claude reaches this from Anthropic's servers and sends no
 * Origin at all, so in practice this only ever rejects a page in
 * somebody's browser — which is the attack it is there for. No CORS
 * headers are sent either, so a browser could not read the answer anyway.
 */
function originAllowed(origin: string | null, appUrl: string): boolean {
  if (!origin) return true;
  const allowed = new Set([appUrl, "https://claude.ai", "https://claude.com"]);
  return allowed.has(origin.replace(/\/+$/, ""));
}

function appOrigin(request: NextRequest): string {
  const configured = (process.env.NEXT_PUBLIC_APP_URL ?? "").trim().replace(/\/+$/, "");
  if (configured) return configured;
  const host = request.headers.get("host") ?? "localhost:3000";
  return `${host.startsWith("localhost") ? "http" : "https"}://${host}`;
}

export async function POST(request: NextRequest) {
  const appUrl = appOrigin(request);

  if (!originAllowed(request.headers.get("origin"), appUrl)) {
    return NextResponse.json(
      rpcFailure(null, { code: RPC_ERROR.invalidRequest, message: "Origin not allowed." }),
      { status: 403 }
    );
  }

  const raw = await request.text();
  if (raw.length > MAX_BODY) {
    return NextResponse.json(
      rpcFailure(null, { code: RPC_ERROR.invalidRequest, message: "That request is too large." }),
      { status: 413 }
    );
  }

  let body: unknown;
  try {
    body = JSON.parse(raw || "null");
  } catch {
    return NextResponse.json(
      rpcFailure(null, { code: RPC_ERROR.parse, message: "That is not valid JSON." }),
      { status: 400 }
    );
  }

  const parsed = parseRpc(body);
  if (!parsed.ok) {
    return NextResponse.json(rpcFailure(null, parsed.error), { status: 400 });
  }
  const { request: rpc } = parsed;

  // The methods that describe the server rather than read from it. A
  // client has to be able to reach these before anybody has configured a
  // credential, or there is no way to configure one.
  const describesItself =
    rpc.method === "initialize" ||
    rpc.method === "server/discover" ||
    rpc.method === "ping" ||
    rpc.method === "tools/list";

  let caller: ApiCaller | null = null;
  if (!describesItself && !rpc.isNotification) {
    const auth = await authenticate(request);
    if (!isAuthed(auth)) {
      return NextResponse.json(
        rpcFailure(rpc.id, {
          code: RPC_ERROR.invalidRequest,
          message:
            `${auth.error} In Claude, open Settings \u2192 Connectors \u2192 Neura Chat, ` +
            "set the sign-in method to API key, and paste a key from the Integrations screen.",
        }),
        {
          status: auth.status,
          headers: {
            // No resource_metadata parameter: this server does not run an
            // OAuth authorization server, and pointing a client at one that
            // does not exist sends it round a discovery loop that can only
            // fail. The key goes in Claude's own connector settings.
            "WWW-Authenticate": 'Bearer realm="Neura Chat"',
          },
        }
      );
    }
    caller = auth;
  }

  const version = versionOf(rpc, request.headers.get("mcp-protocol-version"));
  const modern = isModernVersion(version);

  if (modern) {
    const problem = headerProblem(
      rpc,
      {
        protocolVersion: request.headers.get("mcp-protocol-version"),
        method: request.headers.get("mcp-method"),
        name: request.headers.get("mcp-name"),
      },
      version
    );
    if (problem) {
      return NextResponse.json(
        rpcFailure(rpc.id, { code: RPC_ERROR.headerMismatch, message: problem }),
        { status: 400 }
      );
    }
  }

  // A notification is never answered. `notifications/initialized` is the
  // only one a legacy client sends, and it wants 202 with nothing in it.
  if (rpc.isNotification) {
    return new NextResponse(null, { status: 202 });
  }

  if (rpc.method !== "initialize" && !isSupportedVersion(version)) {
    return NextResponse.json(unsupportedVersion(rpc.id, version), { status: 400 });
  }

  const fail = (id: RpcId, code: number, message: string) =>
    NextResponse.json(rpcFailure(id, { code, message }), {
      // A legacy client reads a 404 as "this endpoint is gone" and starts
      // probing for the retired transport, so the status only carries the
      // meaning the modern era gives it.
      status: modern ? statusForError(code) : code === RPC_ERROR.methodNotFound ? 200 : statusForError(code),
    });

  switch (rpc.method) {
    case "initialize": {
      const settled = negotiateInitialize(version);
      return NextResponse.json(rpcResult(rpc.id, initializeResult(settled), false));
    }

    case "server/discover":
      return NextResponse.json(rpcResult(rpc.id, discoverResult(), modern));

    case "ping":
      return NextResponse.json(rpcResult(rpc.id, {}, modern));

    case "tools/list":
      return NextResponse.json(rpcResult(rpc.id, { tools: TOOLS }, modern));

    case "tools/call": {
      const name = typeof rpc.params.name === "string" ? rpc.params.name : "";
      const tool = toolByName(name);
      if (!tool) {
        return fail(rpc.id, RPC_ERROR.invalidParams, `Unknown tool: ${name || "(none given)"}`);
      }

      const args =
        typeof rpc.params.arguments === "object" &&
        rpc.params.arguments !== null &&
        !Array.isArray(rpc.params.arguments)
          ? (rpc.params.arguments as Record<string, unknown>)
          : {};

      // Non-null by construction: tools/call is not one of the methods
      // served without a key.
      const outcome = await runTool(name, args, { orgId: caller!.orgId, appUrl });
      return NextResponse.json(
        rpcResult(
          rpc.id,
          {
            content: [{ type: "text", text: outcome.text }],
            isError: outcome.isError === true,
          },
          modern
        )
      );
    }

    default:
      return fail(rpc.id, RPC_ERROR.methodNotFound, `Method not found: ${rpc.method}`);
  }
}

/**
 * The retired halves of the transport.
 *
 * GET opened the standalone SSE stream and DELETE ended a session; both
 * were removed in 2026-07-28, and a server that never had sessions
 * answers 405 to each. Spelled out rather than left to the framework so
 * the Allow header names what this endpoint does take.
 */
export function GET() {
  return methodNotAllowed();
}

export function DELETE() {
  return methodNotAllowed();
}

function methodNotAllowed() {
  return NextResponse.json(
    rpcFailure(null, {
      code: RPC_ERROR.invalidRequest,
      message: `This MCP endpoint takes POST only. Protocol version ${LATEST_VERSION}.`,
    }),
    { status: 405, headers: { Allow: "POST" } }
  );
}
