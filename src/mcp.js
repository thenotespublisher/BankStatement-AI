import { analyzeStatement, transactionsToCsv } from "./analysis.js";

const MODERN_VERSION = "2026-07-28";
const LEGACY_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"];
const SUPPORTED_VERSIONS = [MODERN_VERSION, ...LEGACY_VERSIONS];
const META_VERSION = "io.modelcontextprotocol/protocolVersion";
const META_CLIENT_CAPS = "io.modelcontextprotocol/clientCapabilities";
const META_SERVER_INFO = "io.modelcontextprotocol/serverInfo";
const SERVER_INFO = { name: "bankstatement-ai", title: "BankStatement AI", version: "1.0.0" };
const CHATGPT_ORIGINS = new Set([
  "https://chatgpt.com",
  "https://chat.openai.com",
  "https://platform.openai.com",
  "http://localhost:6274",
  "http://127.0.0.1:6274"
]);

const TOOLS = [
  {
    name: "analyze_statement_text",
    title: "Analyze bank statement text",
    description: "Analyze selectable text extracted from a bank statement. Returns candidate transactions, income and expense totals, duplicate warnings, review flags and a balance check when opening and closing balances are supplied. Extraction is heuristic; verify every result against the original statement. Do not send passwords, card security codes, or unrelated personal data.",
    inputSchema: {
      type: "object",
      properties: {
        text: { type: "string", description: "Plain text extracted from the bank statement (maximum 250,000 characters)." },
        dateOrder: { type: "string", enum: ["DMY", "MDY", "YMD"], description: "Default order for ambiguous numeric dates. Defaults to DMY." },
        openingBalance: { type: "number", description: "Optional opening balance from the statement." },
        closingBalance: { type: "number", description: "Optional closing balance from the statement." }
      },
      required: ["text"],
      additionalProperties: false
    }
  },
  {
    name: "export_transactions_csv",
    title: "Export transactions as CSV",
    description: "Convert already-reviewed transaction objects into formula-safe CSV text for spreadsheet import. This does not verify the original statement.",
    inputSchema: {
      type: "object",
      properties: {
        transactions: {
          type: "array",
          maxItems: 5000,
          items: {
            type: "object",
            properties: {
              date: { type: ["string", "null"] },
              rawDate: { type: ["string", "null"] },
              description: { type: "string" },
              amount: { type: "number" },
              direction: { type: "string" },
              balance: { type: ["number", "null"] },
              category: { type: "string" },
              confidence: { type: "string" },
              flags: { type: "array", items: { type: "string" } }
            },
            required: ["description", "amount"],
            additionalProperties: true
          }
        }
      },
      required: ["transactions"],
      additionalProperties: false
    }
  }
];

function requestMeta() {
  return { [META_SERVER_INFO]: SERVER_INFO };
}

function jsonResponse(payload, status = 200, version = null, origin = null) {
  const headers = {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "access-control-allow-origin": origin ?? "*",
    "access-control-allow-methods": "POST, OPTIONS",
    "access-control-allow-headers": "content-type, accept, mcp-protocol-version, mcp-method, mcp-name, authorization",
    "access-control-expose-headers": "Mcp-Protocol-Version",
    "vary": "Origin"
  };
  if (version) headers["Mcp-Protocol-Version"] = version;
  return new Response(JSON.stringify(payload), { status, headers });
}

function rpcError(id, code, message, data = undefined, status = 200, origin = null) {
  const error = { code, message };
  if (data !== undefined) error.data = data;
  return jsonResponse({ jsonrpc: "2.0", id: id ?? null, error }, status, null, origin);
}

function isValidRequestId(id) {
  return (typeof id === "string" && id.length > 0) || (typeof id === "number" && Number.isSafeInteger(id));
}

function hasOwn(object, key) {
  return Object.prototype.hasOwnProperty.call(object ?? {}, key);
}

function toolText(value, modern) {
  const result = {
    content: [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value) }]
  };
  if (modern) {
    result.resultType = "complete";
    result._meta = requestMeta();
  }
  return result;
}

async function executeTool(name, args, modern) {
  if (!args || typeof args !== "object" || Array.isArray(args)) {
    return { ...toolText("Tool arguments must be a JSON object.", modern), isError: true };
  }
  if (name === "analyze_statement_text") {
    if (typeof args.text !== "string" || !args.text.trim()) {
      return { ...toolText("Provide non-empty statement text.", modern), isError: true };
    }
    const result = analyzeStatement(args.text, {
      dateOrder: args.dateOrder,
      openingBalance: args.openingBalance,
      closingBalance: args.closingBalance
    });
    return toolText(result, modern);
  }
  if (name === "export_transactions_csv") {
    if (!Array.isArray(args.transactions)) {
      return { ...toolText("transactions must be an array.", modern), isError: true };
    }
    if (args.transactions.length > 5000) {
      return { ...toolText("A maximum of 5,000 transactions can be exported per request.", modern), isError: true };
    }
    return toolText(transactionsToCsv(args.transactions), modern);
  }
  return null;
}

function isAllowedOrigin(request) {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  try {
    if (origin === new URL(request.url).origin) return true;
  } catch {
    return false;
  }
  return CHATGPT_ORIGINS.has(origin);
}

function originValue(request) {
  return request.headers.get("origin") ?? "*";
}

function modernValidation(request, body, origin) {
  const meta = body.params?._meta;
  const version = meta?.[META_VERSION];
  const clientCapabilities = meta?.[META_CLIENT_CAPS];
  const headerVersion = request.headers.get("MCP-Protocol-Version");
  const headerMethod = request.headers.get("Mcp-Method");
  const headerName = request.headers.get("Mcp-Name");

  if (typeof version !== "string" || !clientCapabilities || typeof clientCapabilities !== "object" || Array.isArray(clientCapabilities)) {
    return rpcError(body.id, -32602, "Modern MCP requests must include protocolVersion and clientCapabilities in params._meta.", undefined, 400, origin);
  }
  if (headerVersion !== version || headerMethod !== body.method) {
    return rpcError(body.id, -32020, "MCP HTTP headers do not match the JSON-RPC request.", undefined, 400, origin);
  }
  if (version !== MODERN_VERSION) {
    return rpcError(body.id, -32022, "Unsupported protocol version.", {
      supported: SUPPORTED_VERSIONS,
      requested: version
    }, 400, origin);
  }
  if (body.method === "tools/call" && (typeof body.params?.name !== "string" || headerName !== body.params.name)) {
    return rpcError(body.id, -32020, "Mcp-Name must match params.name for tools/call.", undefined, 400, origin);
  }
  if (body.method !== "tools/call" && headerName != null) {
    return rpcError(body.id, -32020, "Mcp-Name is not valid for this method.", undefined, 400, origin);
  }
  return null;
}

function modernResult(id, result, status = 200, version = MODERN_VERSION, origin = null) {
  return jsonResponse({ jsonrpc: "2.0", id, result }, status, version, origin);
}

function discoverResult(id, origin) {
  return modernResult(id, {
    resultType: "complete",
    supportedVersions: SUPPORTED_VERSIONS,
    capabilities: { tools: { listChanged: false } },
    _meta: requestMeta(),
    instructions: "BankStatement AI analyzes statement text supplied for this request. The standalone PDF website extracts text locally in the browser. No PDF or transaction history is stored by the Worker. Surface review flags and never describe heuristic extraction as verified accounting.",
    ttlMs: 3600000,
    cacheScope: "public"
  }, 200, MODERN_VERSION, origin);
}

async function modernRequest(request, body, origin) {
  const validation = modernValidation(request, body, origin);
  if (validation) return validation;
  const id = body.id;

  if (body.method === "server/discover") return discoverResult(id, origin);
  if (body.method === "tools/list") {
    return modernResult(id, {
      resultType: "complete",
      tools: TOOLS,
      ttlMs: 3600000,
      cacheScope: "public",
      _meta: requestMeta()
    }, 200, MODERN_VERSION, origin);
  }
  if (body.method === "tools/call") {
    const name = body.params?.name;
    if (!TOOLS.some(tool => tool.name === name)) {
      return rpcError(id, -32602, "Unknown tool: " + String(name), undefined, 200, origin);
    }
    try {
      const result = await executeTool(name, body.params?.arguments ?? {}, true);
      return modernResult(id, result, 200, MODERN_VERSION, origin);
    } catch (error) {
      return modernResult(id, {
        ...toolText(error instanceof Error ? error.message : "Tool execution failed.", true),
        isError: true
      }, 200, MODERN_VERSION, origin);
    }
  }
  return rpcError(id, -32601, "Method not found", undefined, 404, origin);
}

async function legacyRequest(request, body, origin) {
  const requestedHeader = request.headers.get("MCP-Protocol-Version");
  if (requestedHeader && !LEGACY_VERSIONS.includes(requestedHeader)) {
    return rpcError(body.id, -32022, "Unsupported legacy protocol version.", {
      supported: LEGACY_VERSIONS,
      requested: requestedHeader
    }, 400, origin);
  }

  if (!hasOwn(body, "id")) {
    if (body.method.startsWith("notifications/")) return new Response(null, { status: 202, headers: { "access-control-allow-origin": origin } });
    return new Response(null, { status: 202, headers: { "access-control-allow-origin": origin } });
  }
  if (!isValidRequestId(body.id)) return rpcError(null, -32600, "Invalid JSON-RPC request id.", undefined, 400, origin);

  if (body.method === "initialize") {
    const requested = body.params?.protocolVersion;
    if (requested && !LEGACY_VERSIONS.includes(requested)) {
      return rpcError(body.id, -32602, "Unsupported legacy protocol version. Supported versions: " + LEGACY_VERSIONS.join(", "), undefined, 200, origin);
    }
    const version = requested ?? LEGACY_VERSIONS[0];
    if (requestedHeader && requestedHeader !== version) {
      return rpcError(body.id, -32020, "MCP-Protocol-Version does not match initialize params.", undefined, 400, origin);
    }
    return jsonResponse({
      jsonrpc: "2.0",
      id: body.id,
      result: {
        protocolVersion: version,
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER_INFO,
        instructions: "BankStatement AI processes supplied statement text transiently and does not retain it. Verify all heuristic extraction results against the original bank statement."
      }
    }, 200, version, origin);
  }

  if (body.method === "notifications/initialized" || body.method === "notifications/cancelled") {
    return new Response(null, { status: 202, headers: { "access-control-allow-origin": origin } });
  }
  if (body.method === "ping") {
    return jsonResponse({ jsonrpc: "2.0", id: body.id, result: {} }, 200, requestedHeader, origin);
  }
  if (body.method === "tools/list") {
    return jsonResponse({ jsonrpc: "2.0", id: body.id, result: { tools: TOOLS } }, 200, requestedHeader, origin);
  }
  if (body.method === "tools/call") {
    const name = body.params?.name;
    if (!TOOLS.some(tool => tool.name === name)) {
      return rpcError(body.id, -32602, "Unknown tool: " + String(name), undefined, 200, origin);
    }
    try {
      const result = await executeTool(name, body.params?.arguments ?? {}, false);
      return jsonResponse({ jsonrpc: "2.0", id: body.id, result }, 200, requestedHeader, origin);
    } catch (error) {
      return jsonResponse({
        jsonrpc: "2.0",
        id: body.id,
        result: { ...toolText(error instanceof Error ? error.message : "Tool execution failed.", false), isError: true }
      }, 200, requestedHeader, origin);
    }
  }
  return rpcError(body.id, -32601, "Method not found", undefined, 200, origin);
}

export async function handleMcpRequest(request) {
  const origin = originValue(request);
  if (!isAllowedOrigin(request)) {
    return new Response("Forbidden origin.", { status: 403, headers: { "content-type": "text/plain; charset=utf-8" } });
  }

  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: {
      "access-control-allow-origin": origin,
      "access-control-allow-methods": "POST, OPTIONS",
      "access-control-allow-headers": "content-type, accept, mcp-protocol-version, mcp-method, mcp-name, authorization",
      "access-control-max-age": "86400",
      "vary": "Origin"
    }});
  }
  if (request.method !== "POST") {
    return new Response("MCP endpoint accepts POST requests only.", {
      status: 405,
      headers: { allow: "POST, OPTIONS", "content-type": "text/plain; charset=utf-8" }
    });
  }
  if (!(request.headers.get("content-type") ?? "").toLowerCase().includes("application/json")) {
    return new Response("Content-Type must be application/json.", { status: 415 });
  }

  const declaredLength = Number(request.headers.get("content-length") ?? 0);
  if (declaredLength > 1_000_000) return new Response("Request too large.", { status: 413 });

  let body;
  try {
    const raw = await request.text();
    if (raw.length > 1_000_000) return new Response("Request too large.", { status: 413 });
    body = JSON.parse(raw);
  } catch {
    return rpcError(null, -32700, "Parse error", undefined, 400, origin);
  }

  if (!body || body.jsonrpc !== "2.0" || typeof body.method !== "string") {
    return rpcError(body?.id, -32600, "Invalid JSON-RPC request.", undefined, 400, origin);
  }
  if (hasOwn(body, "id") && !isValidRequestId(body.id)) {
    return rpcError(null, -32600, "Invalid JSON-RPC request id.", undefined, 400, origin);
  }

  const modernMeta = body.params?._meta;
  if (modernMeta && hasOwn(modernMeta, META_VERSION)) return modernRequest(request, body, origin);
  if (body.method === "server/discover" || request.headers.has("Mcp-Method") || request.headers.has("Mcp-Name")) {
    return rpcError(body.id, -32020, "Modern MCP requests must include per-request metadata and matching HTTP headers.", undefined, 400, origin);
  }
  return legacyRequest(request, body, origin);
}
