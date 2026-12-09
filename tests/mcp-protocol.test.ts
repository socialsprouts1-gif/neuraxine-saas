import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ASSUMED_VERSION,
  LATEST_VERSION,
  PREFERRED_LEGACY_VERSION,
  RPC_ERROR,
  SUPPORTED_VERSIONS,
  decodeHeaderValue,
  discoverResult,
  headerProblem,
  initializeResult,
  isModernVersion,
  isSupportedVersion,
  negotiateInitialize,
  parseRpc,
  rpcResult,
  statusForError,
  unsupportedVersion,
  versionOf,
} from "../src/lib/mcp/protocol.ts";

function parsed(body: unknown) {
  const result = parseRpc(body);
  assert.ok(result.ok, `expected a request: ${JSON.stringify(result)}`);
  return result.request;
}

test("reads a well-formed request", () => {
  const request = parsed({ jsonrpc: "2.0", id: 1, method: "tools/list", params: { cursor: "a" } });
  assert.equal(request.id, 1);
  assert.equal(request.method, "tools/list");
  assert.equal(request.params.cursor, "a");
  assert.equal(request.isNotification, false);
});

test("a message with no id is a notification, and one with a null id is not", () => {
  // JSON-RPC: the absence of id makes a notification. `id: null` is a real
  // id, and answering it is required — a falsy check gets this wrong.
  assert.equal(parsed({ jsonrpc: "2.0", method: "notifications/initialized" }).isNotification, true);
  assert.equal(parsed({ jsonrpc: "2.0", id: null, method: "ping" }).isNotification, false);
});

test("params defaults to an empty object", () => {
  assert.deepEqual(parsed({ jsonrpc: "2.0", id: 1, method: "ping" }).params, {});
  assert.deepEqual(parsed({ jsonrpc: "2.0", id: 1, method: "ping", params: [] }).params, {});
});

test("refuses what is not a single JSON-RPC request", () => {
  for (const body of [null, "hello", 7, [], [{ jsonrpc: "2.0", id: 1, method: "ping" }]]) {
    assert.equal(parseRpc(body).ok, false, JSON.stringify(body));
  }
  assert.equal(parseRpc({ id: 1, method: "ping" }).ok, false);
  assert.equal(parseRpc({ jsonrpc: "1.0", id: 1, method: "ping" }).ok, false);
  assert.equal(parseRpc({ jsonrpc: "2.0", id: 1 }).ok, false);
  assert.equal(parseRpc({ jsonrpc: "2.0", id: {}, method: "ping" }).ok, false);
});

test("the body's version wins, then the header, then the handshake's own field", () => {
  const modern = parsed({
    jsonrpc: "2.0",
    id: 1,
    method: "tools/list",
    params: { _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28" } },
  });
  assert.equal(versionOf(modern, "2026-07-28"), "2026-07-28");

  const headerOnly = parsed({ jsonrpc: "2.0", id: 1, method: "tools/list" });
  assert.equal(versionOf(headerOnly, "2025-06-18"), "2025-06-18");

  const handshake = parsed({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { protocolVersion: "2025-03-26" },
  });
  assert.equal(versionOf(handshake, null), "2025-03-26");

  const bare = parsed({ jsonrpc: "2.0", id: 1, method: "ping" });
  assert.equal(versionOf(bare, null), ASSUMED_VERSION);
});

test("the era boundary is 2026-07-28", () => {
  assert.equal(isModernVersion(LATEST_VERSION), true);
  assert.equal(isModernVersion("2026-11-24"), true);
  assert.equal(isModernVersion("2025-11-25"), false);
  assert.equal(isModernVersion("2025-06-18"), false);
  assert.equal(isModernVersion("2024-11-05"), false);
});

test("every version we answer discover with is one we accept", () => {
  for (const version of SUPPORTED_VERSIONS) assert.equal(isSupportedVersion(version), true);
  assert.equal(isSupportedVersion("1900-01-01"), false);
});

test("the handshake settles on what the client asked for, or on one we have", () => {
  assert.equal(negotiateInitialize("2025-06-18"), "2025-06-18");
  assert.equal(negotiateInitialize("2025-03-26"), "2025-03-26");
  // A legacy client cannot recover from an error here, so it is given a
  // version rather than a refusal.
  assert.equal(negotiateInitialize("1999-01-01"), PREFERRED_LEGACY_VERSION);
});

test("mirrored headers must agree with the body", () => {
  const call = parsed({
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name: "list_contacts", arguments: {} },
  });

  assert.equal(
    headerProblem(call, { protocolVersion: "2026-07-28", method: "tools/call", name: "list_contacts" }, "2026-07-28"),
    null
  );
  assert.match(
    headerProblem(call, { protocolVersion: null, method: "tools/call", name: "list_contacts" }, "2026-07-28") ?? "",
    /MCP-Protocol-Version/
  );
  assert.match(
    headerProblem(call, { protocolVersion: "2025-11-25", method: "tools/call", name: "list_contacts" }, "2026-07-28") ?? "",
    /header says 2025-11-25/
  );
  assert.match(
    headerProblem(call, { protocolVersion: "2026-07-28", method: "tools/list", name: "list_contacts" }, "2026-07-28") ?? "",
    /Mcp-Method/
  );
  // The hole this closes: a proxy routing on the header while the server
  // runs the tool named in the body.
  assert.match(
    headerProblem(call, { protocolVersion: "2026-07-28", method: "tools/call", name: "send_whatsapp_message" }, "2026-07-28") ?? "",
    /Mcp-Name/
  );
});

test("a method that names nothing needs no name header", () => {
  const list = parsed({ jsonrpc: "2.0", id: 1, method: "tools/list" });
  assert.equal(
    headerProblem(list, { protocolVersion: "2026-07-28", method: "tools/list", name: null }, "2026-07-28"),
    null
  );
});

test("a base64 name header is decoded before it is compared", () => {
  const call = parsed({
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name: "send_whatsapp_message" },
  });
  const encoded = `=?base64?${Buffer.from("send_whatsapp_message", "utf8").toString("base64")}?=`;
  assert.equal(decodeHeaderValue(encoded), "send_whatsapp_message");
  assert.equal(
    headerProblem(call, { protocolVersion: "2026-07-28", method: "tools/call", name: encoded }, "2026-07-28"),
    null
  );
});

test("a value that is not the sentinel is left alone", () => {
  assert.equal(decodeHeaderValue("plain"), "plain");
  assert.equal(decodeHeaderValue("=?base64?not base64!?="), "=?base64?not base64!?=");
});

test("resultType is for the modern era only", () => {
  const modern = rpcResult(1, { tools: [] }, true) as { result: Record<string, unknown> };
  assert.equal(modern.result.resultType, "complete");
  const legacy = rpcResult(1, { tools: [] }, false) as { result: Record<string, unknown> };
  assert.equal("resultType" in legacy.result, false);
});

test("an unsupported version names the ones we have", () => {
  const answer = unsupportedVersion(1, "1900-01-01");
  assert.equal(answer.error.code, RPC_ERROR.unsupportedVersion);
  const data = answer.error.data as { supported: string[]; requested: string };
  assert.deepEqual(data.supported, [...SUPPORTED_VERSIONS]);
  assert.equal(data.requested, "1900-01-01");
});

test("the handshake answer declares tools and nothing else", () => {
  const result = initializeResult("2025-06-18") as {
    protocolVersion: string;
    capabilities: Record<string, unknown>;
    serverInfo: { name: string };
  };
  assert.equal(result.protocolVersion, "2025-06-18");
  assert.deepEqual(Object.keys(result.capabilities), ["tools"]);
  assert.ok(result.serverInfo.name);
});

test("discover reports the server under the key the spec names", () => {
  const result = discoverResult() as {
    supportedVersions: string[];
    _meta: Record<string, unknown>;
  };
  assert.deepEqual(result.supportedVersions, [...SUPPORTED_VERSIONS]);
  assert.ok(result._meta["io.modelcontextprotocol/serverInfo"]);
});

test("the HTTP status carries the meaning the client reads it for", () => {
  // 404 is how a modern client tells an unknown method from a dead
  // endpoint; 400 is how it tells a modern server from a legacy one.
  assert.equal(statusForError(RPC_ERROR.methodNotFound), 404);
  assert.equal(statusForError(RPC_ERROR.headerMismatch), 400);
  assert.equal(statusForError(RPC_ERROR.unsupportedVersion), 400);
  assert.equal(statusForError(RPC_ERROR.parse), 400);
  assert.equal(statusForError(RPC_ERROR.internal), 200);
});
