// The Model Context Protocol, spoken over one HTTP endpoint.
//
// Everything here is pure: parsing a JSON-RPC message, deciding which era
// of the protocol the caller speaks, and building the envelope to answer
// with. Nothing touches the database or the network, so all of it is
// testable without one.
//
// Two eras, one endpoint. Revision 2026-07-28 dropped the `initialize`
// handshake, the GET stream and the session id: every request now carries
// its own protocol version, in a header and in `_meta`, and the server
// answers each one statelessly. Everything up to 2025-11-25 opens with
// `initialize` instead. Claude's own clients are spread across both, so
// this server implements both — the spec calls that "dual-era" — and
// picks per request from how the caller opened.

/** Newest revision we implement. */
export const LATEST_VERSION = "2026-07-28";

/**
 * What we answer `server/discover` and an unsupported-version error with,
 * newest first. A client picks from this list.
 */
export const SUPPORTED_VERSIONS = [
  "2026-07-28",
  "2025-11-25",
  "2025-06-18",
  "2025-03-26",
] as const;

/** The era boundary: this revision and later carry per-request metadata. */
export const FIRST_MODERN_VERSION = "2026-07-28";

/**
 * What a request with no version at all is taken to mean.
 *
 * The protocol version header only arrived in 2025-06-18, so a request
 * without one is either a client older than that or a hand-rolled curl.
 * The spec allows reading it as 2025-03-26, which is the generous answer
 * and costs nothing.
 */
export const ASSUMED_VERSION = "2025-03-26";

/** What `initialize` settles on when the caller asks for something we do not have. */
export const PREFERRED_LEGACY_VERSION = "2025-06-18";

export const SERVER_INFO = {
  name: "neura-chat",
  title: "Neura Chat",
  version: "1.0.0",
} as const;

export const INSTRUCTIONS =
  "Neura Chat runs this business's WhatsApp. Use it to look up customers and " +
  "conversations, send a WhatsApp message or an approved template, create " +
  "chatbots, and draft message templates. Sending a message reaches a real " +
  "customer and is charged by Meta, so confirm the recipient and the wording " +
  "with the user before calling a tool that sends anything.";

/** JSON-RPC and MCP error codes. */
export const RPC_ERROR = {
  parse: -32700,
  invalidRequest: -32600,
  methodNotFound: -32601,
  invalidParams: -32602,
  internal: -32603,
  /** The mirrored HTTP headers disagree with the body. */
  headerMismatch: -32020,
  /** We do not speak the revision the caller asked for. */
  unsupportedVersion: -32022,
} as const;

const META_VERSION = "io.modelcontextprotocol/protocolVersion";
const META_SERVER_INFO = "io.modelcontextprotocol/serverInfo";

export type RpcId = string | number | null;

export interface RpcRequest {
  id: RpcId;
  method: string;
  params: Record<string, unknown>;
  /** A JSON-RPC notification carries no id and is never answered. */
  isNotification: boolean;
}

export interface RpcFailure {
  code: number;
  message: string;
  data?: unknown;
}

/** A parsed message, or why it is not one. */
export type ParsedRpc = { ok: true; request: RpcRequest } | { ok: false; error: RpcFailure };

export function parseRpc(raw: unknown): ParsedRpc {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    // Batches were removed from the protocol, and an array here is far
    // more likely to be one than anything we could usefully answer.
    return {
      ok: false,
      error: { code: RPC_ERROR.invalidRequest, message: "Expected a single JSON-RPC request object." },
    };
  }

  const body = raw as Record<string, unknown>;
  if (body.jsonrpc !== "2.0") {
    return {
      ok: false,
      error: { code: RPC_ERROR.invalidRequest, message: 'Missing "jsonrpc": "2.0".' },
    };
  }

  const method = body.method;
  if (typeof method !== "string" || !method) {
    return {
      ok: false,
      error: { code: RPC_ERROR.invalidRequest, message: "A request needs a method." },
    };
  }

  const params =
    typeof body.params === "object" && body.params !== null && !Array.isArray(body.params)
      ? (body.params as Record<string, unknown>)
      : {};

  // An id of null is a real id in JSON-RPC 2.0; only its absence makes a
  // notification. `"id" in body` is the distinction, not a falsy check.
  const hasId = Object.prototype.hasOwnProperty.call(body, "id");
  const id = hasId ? (body.id as RpcId) : null;

  if (hasId && typeof id !== "string" && typeof id !== "number" && id !== null) {
    return {
      ok: false,
      error: { code: RPC_ERROR.invalidRequest, message: "An id must be a string or a number." },
    };
  }

  return { ok: true, request: { id, method, params, isNotification: !hasId } };
}

/** The `_meta` block a modern request carries inside params. */
function metaOf(request: RpcRequest): Record<string, unknown> {
  const meta = request.params._meta;
  return typeof meta === "object" && meta !== null && !Array.isArray(meta)
    ? (meta as Record<string, unknown>)
    : {};
}

/**
 * Which revision this request is speaking.
 *
 * The header is the transport's mirror of the body, and the body is the
 * source of truth — but either alone is enough to tell the era, and
 * `initialize` carries its own in params instead.
 */
export function versionOf(request: RpcRequest, header: string | null): string {
  const fromMeta = metaOf(request)[META_VERSION];
  if (typeof fromMeta === "string" && fromMeta) return fromMeta;
  if (header) return header;
  if (request.method === "initialize") {
    const asked = request.params.protocolVersion;
    if (typeof asked === "string" && asked) return asked;
  }
  return ASSUMED_VERSION;
}

export function isModernVersion(version: string): boolean {
  // Revisions are dates, so they sort as strings.
  return version >= FIRST_MODERN_VERSION;
}

export function isSupportedVersion(version: string): boolean {
  return (SUPPORTED_VERSIONS as readonly string[]).includes(version);
}

/**
 * The version `initialize` settles on.
 *
 * A legacy client has no way to recover from an error here, so an
 * unknown request is answered with a version we do have rather than a
 * refusal — which is exactly what the 2025-06-18 handshake asks for.
 */
export function negotiateInitialize(requested: string): string {
  if (isSupportedVersion(requested) && !isModernVersion(requested)) return requested;
  if (isSupportedVersion(requested)) return requested;
  return PREFERRED_LEGACY_VERSION;
}

/**
 * The `=?base64?…?=` sentinel the transport wraps header values in when
 * they cannot be written as plain ASCII.
 */
export function decodeHeaderValue(value: string): string {
  if (!value.startsWith("=?base64?") || !value.endsWith("?=")) return value;
  const inner = value.slice("=?base64?".length, -"?=".length);
  const decoded = Buffer.from(inner, "base64").toString("utf8");
  // Buffer decodes base64 leniently: anything that is not base64 comes
  // back as rubbish rather than as an error. Re-encoding is the check —
  // a value that does not round-trip was never base64, and handing the
  // rubbish on would compare it against the body and report a mismatch
  // that names the wrong problem.
  if (Buffer.from(decoded, "utf8").toString("base64").replace(/=+$/, "") !== inner.replace(/=+$/, "")) {
    return value;
  }
  return decoded;
}

export interface MirroredHeaders {
  protocolVersion: string | null;
  method: string | null;
  name: string | null;
}

/**
 * Whether the mirrored headers agree with the body.
 *
 * Only asked of modern requests: a load balancer routing on the header
 * while the server acts on the body is the hole this closes, and nothing
 * before 2026-07-28 sends these headers at all.
 */
export function headerProblem(
  request: RpcRequest,
  headers: MirroredHeaders,
  bodyVersion: string
): string | null {
  if (!headers.protocolVersion) return "MCP-Protocol-Version header is required.";
  if (headers.protocolVersion !== bodyVersion) {
    return `MCP-Protocol-Version header says ${headers.protocolVersion} and the body says ${bodyVersion}.`;
  }
  if (!headers.method) return "Mcp-Method header is required.";
  if (headers.method !== request.method) {
    return `Mcp-Method header says ${headers.method} and the body calls ${request.method}.`;
  }

  const named = NAME_SOURCE[request.method];
  if (!named) return null;

  const fromBody = request.params[named];
  if (typeof fromBody !== "string") return null;
  if (!headers.name) return "Mcp-Name header is required for this method.";
  if (decodeHeaderValue(headers.name) !== fromBody) {
    return `Mcp-Name header does not match ${named} in the body.`;
  }
  return null;
}

/** Which param the Mcp-Name header mirrors, per method. */
const NAME_SOURCE: Record<string, string | undefined> = {
  "tools/call": "name",
  "resources/read": "uri",
  "prompts/get": "name",
};

// ------------------------------------------------------------- envelopes

export function rpcResult(id: RpcId, result: Record<string, unknown>, modern: boolean) {
  return {
    jsonrpc: "2.0" as const,
    id,
    // `resultType` arrived with the modern era. A legacy client has never
    // seen it, so it is not sent to one.
    result: modern ? { resultType: "complete", ...result } : result,
  };
}

export function rpcFailure(id: RpcId, error: RpcFailure) {
  return { jsonrpc: "2.0" as const, id, error };
}

export function unsupportedVersion(id: RpcId, requested: string) {
  return rpcFailure(id, {
    code: RPC_ERROR.unsupportedVersion,
    message: "Unsupported protocol version",
    data: { supported: [...SUPPORTED_VERSIONS], requested },
  });
}

/** The handshake answer for a client of the older era. */
export function initializeResult(version: string): Record<string, unknown> {
  return {
    protocolVersion: version,
    capabilities: { tools: { listChanged: false } },
    serverInfo: { name: SERVER_INFO.name, title: SERVER_INFO.title, version: SERVER_INFO.version },
    instructions: INSTRUCTIONS,
  };
}

/** What a modern client asks for before anything else, if it asks at all. */
export function discoverResult(): Record<string, unknown> {
  return {
    supportedVersions: [...SUPPORTED_VERSIONS],
    capabilities: { tools: {} },
    _meta: {
      [META_SERVER_INFO]: { name: SERVER_INFO.name, version: SERVER_INFO.version },
    },
    instructions: INSTRUCTIONS,
  };
}

/**
 * The HTTP status an error answer goes out with.
 *
 * A modern client reads the status before the body: 404 with a JSON-RPC
 * -32601 is how it tells an unknown method from a server that is not
 * there at all, and 400 is how it tells a modern server from a legacy one
 * worth retrying with `initialize`.
 */
export function statusForError(code: number): number {
  if (code === RPC_ERROR.methodNotFound) return 404;
  if (code === RPC_ERROR.headerMismatch || code === RPC_ERROR.unsupportedVersion) return 400;
  if (code === RPC_ERROR.parse || code === RPC_ERROR.invalidRequest) return 400;
  return 200;
}
