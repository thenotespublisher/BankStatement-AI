import { analyzeStatement, transactionsToCsv } from "./analysis.js";

const PROTOCOL_VERSION = "2025-03-26";
const SUPPORTED_VERSIONS = new Set([PROTOCOL_VERSION, "2024-11-05"]);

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

function jsonResponse(payload, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "POST, OPTIONS",
      "access-control-allow-headers": "content-type, accept, mcp-protocol-version, authorization",
      "access-control-expose-headers": "Mcp-Session-Id, Mcp-Protocol-Version",
      ...extraHeaders
    }
  });
}

function rpcError(id, code, message) {
  return jsonResponse({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });
}

function toolText(value) {
  return { content: [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value) }] };
}

async function executeTool(name, args) {
  if (!args || typeof args !== "object" || Array.isArray(args)) throw new Error("Tool arguments must be a JSON object.");
  if (name === "analyze_statement_text") {
    if (typeof args.text !== "string" || !args.text.trim()) throw new Error("Provide non-empty statement text.");
    const result = analyzeStatement(args.text, {
      dateOrder: args.dateOrder,
      openingBalance: args.openingBalance,
      closingBalance: args.closingBalance
    });
    return toolText(result);
  }
  if (name === "export_transactions_csv") {
    if (!Array.isArray(args.transactions)) throw new Error("transactions must be an array.");
    if (args.transactions.length > 5000) throw new Error("A maximum of 5,000 transactions can be exported per request.");
    return toolText(transactionsToCsv(args.transactions));
  }
  throw new Error("Unknown tool: " + String(name));
}

export async function handleMcpRequest(request) {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: {
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "POST, OPTIONS",
      "access-control-allow-headers": "content-type, accept, mcp-protocol-version, authorization",
      "access-control-max-age": "86400"
    }});
  }
  if (request.method !== "POST") {
    return new Response("MCP endpoint accepts POST requests only.", {
      status: 405,
      headers: { allow: "POST, OPTIONS", "content-type": "text/plain; charset=utf-8" }
    });
  }
  const declaredLength = Number(request.headers.get("content-length") ?? 0);
  if (declaredLength > 1_000_000) return jsonResponse({ error: "Request too large." }, 413);

  let body;
  try {
    const raw = await request.text();
    if (raw.length > 1_000_000) return jsonResponse({ error: "Request too large." }, 413);
    body = JSON.parse(raw);
  } catch {
    return rpcError(null, -32700, "Parse error");
  }

  if (!body || body.jsonrpc !== "2.0" || typeof body.method !== "string") {
    return rpcError(body?.id, -32600, "Invalid JSON-RPC request");
  }

  const hasId = Object.prototype.hasOwnProperty.call(body, "id");
  if (!hasId) {
    if (body.method.startsWith("notifications/")) return new Response(null, { status: 202 });
    return new Response(null, { status: 202 });
  }

  if (body.method === "initialize") {
    const requested = body.params?.protocolVersion;
    const version = SUPPORTED_VERSIONS.has(requested) ? requested : PROTOCOL_VERSION;
    return jsonResponse({
      jsonrpc: "2.0",
      id: body.id,
      result: {
        protocolVersion: version,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "bankstatement-ai", title: "BankStatement AI", version: "1.0.0" },
        instructions: "BankStatement AI analyzes statement text supplied for this request. The standalone PDF website processes files in the browser. Do not describe heuristic extraction as verified accounting; surface all review flags."
      }
    }, 200, { "Mcp-Protocol-Version": version });
  }

  if (body.method === "ping") {
    return jsonResponse({ jsonrpc: "2.0", id: body.id, result: {} });
  }
  if (body.method === "tools/list") {
    return jsonResponse({ jsonrpc: "2.0", id: body.id, result: { tools: TOOLS } });
  }
  if (body.method === "tools/call") {
    const name = body.params?.name;
    try {
      const result = await executeTool(name, body.params?.arguments ?? {});
      return jsonResponse({ jsonrpc: "2.0", id: body.id, result });
    } catch (error) {
      return jsonResponse({ jsonrpc: "2.0", id: body.id, result: {
        ...toolText(error instanceof Error ? error.message : "Tool execution failed."),
        isError: true
      }});
    }
  }

  return rpcError(body.id, -32601, "Method not found");
}
