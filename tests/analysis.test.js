import test from "node:test";
import assert from "node:assert/strict";
import { analyzeStatement, parseAmount, parseStatementDate, transactionsToCsv } from "../src/analysis.js";
import { handleMcpRequest } from "../src/mcp.js";

test("parses common international number formats", () => {
  assert.equal(parseAmount("1,234.56"), 1234.56);
  assert.equal(parseAmount("1.234,56"), 1234.56);
  assert.equal(parseAmount("1 234,56"), 1234.56);
  assert.equal(parseAmount("(45.90)"), -45.9);
  assert.equal(parseAmount("125.00 DR"), -125);
  assert.equal(parseAmount("125.00 CR"), 125);
});

test("parses DMY and ISO dates and flags ambiguity", () => {
  assert.deepEqual(parseStatementDate("25/04/2026", "DMY"), { iso: "2026-04-25", ambiguous: false, valid: true });
  assert.equal(parseStatementDate("2026-04-25").iso, "2026-04-25");
  assert.equal(parseStatementDate("04/05/2026", "DMY").iso, "2026-05-04");
  assert.equal(parseStatementDate("04/05/2026", "DMY").ambiguous, true);
  assert.equal(parseStatementDate("31/02/2026", "DMY").valid, false);
  assert.equal(parseStatementDate("10 BGC 234", "DMY").valid, false);
});

test("extracts transactions and checks a closing balance", () => {
  const text = [
    "Opening balance 1,000.00",
    "01/12/2026 Salary payment 2,000.00 3,000.00",
    "02/12/2026 Grocery store -150.00 2,850.00",
    "Closing balance 2,850.00"
  ].join("\n");
  const result = analyzeStatement(text, { dateOrder: "DMY" });
  assert.equal(result.transactionCount, 2);
  assert.equal(result.summary.credits, 2000);
  assert.equal(result.summary.debits, 150);
  assert.equal(result.summary.reconciliation.status, "matched");
});

test("marks duplicate-looking transactions", () => {
  const result = analyzeStatement([
    "01/12/2026 Coffee shop 5.00",
    "01/12/2026 Coffee shop 5.00"
  ].join("\n"));
  assert.equal(result.summary.duplicateCount, 2);
  assert.ok(result.transactions.every(t => t.flags.includes("Possible duplicate transaction")));
});

test("CSV escapes formulas and quotes", () => {
  const csv = transactionsToCsv([{ date: "2026-01-01", description: "=HYPERLINK(\"https://example.com\")", amount: -1, flags: [] }]);
  assert.match(csv, /'=HYPERLINK/);
  assert.match(csv, /""https:\/\/example\.com""/);
});

test("rejects oversized source text", () => {
  assert.throws(() => analyzeStatement("x".repeat(250001)), /too large/i);
});

function modernRequest(method, params = {}, id = "test-1", headers = {}) {
  return new Request("https://bankstatement-ai.example.workers.dev/mcp", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "accept": "application/json, text/event-stream",
      "MCP-Protocol-Version": "2026-07-28",
      "Mcp-Method": method,
      ...headers
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id,
      method,
      params: {
        ...params,
        _meta: {
          "io.modelcontextprotocol/protocolVersion": "2026-07-28",
          "io.modelcontextprotocol/clientCapabilities": {},
          "io.modelcontextprotocol/clientInfo": { name: "BankStatement AI tests", version: "1.0.0" }
        }
      }
    })
  });
}

test("implements current stateless MCP server discovery", async () => {
  const response = await handleMcpRequest(modernRequest("server/discover"));
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.result.resultType, "complete");
  assert.ok(body.result.supportedVersions.includes("2026-07-28"));
  assert.equal(body.result._meta["io.modelcontextprotocol/serverInfo"].name, "bankstatement-ai");
});

test("lists tools with current MCP cache metadata", async () => {
  const response = await handleMcpRequest(modernRequest("tools/list"));
  const body = await response.json();
  assert.equal(body.result.resultType, "complete");
  assert.equal(body.result.cacheScope, "public");
  assert.deepEqual(body.result.tools.map(tool => tool.name), ["analyze_statement_text", "export_transactions_csv"]);
});

test("calls the analyzer with current MCP headers and metadata", async () => {
  const response = await handleMcpRequest(modernRequest("tools/call", {
    name: "analyze_statement_text",
    arguments: { text: "01/12/2026 Coffee 12.50", dateOrder: "DMY" }
  }, "call-1", { "Mcp-Name": "analyze_statement_text" }));
  const body = await response.json();
  assert.equal(body.result.resultType, "complete");
  const result = JSON.parse(body.result.content[0].text);
  assert.equal(result.transactionCount, 1);
});

test("rejects an MCP header/body method mismatch", async () => {
  const request = modernRequest("tools/list", {}, "bad-1", { "Mcp-Method": "tools/call" });
  const response = await handleMcpRequest(request);
  assert.equal(response.status, 400);
  const body = await response.json();
  assert.equal(body.error.code, -32020);
});

test("retains the legacy initialize handshake", async () => {
  const request = new Request("https://bankstatement-ai.example.workers.dev/mcp", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "legacy-test", version: "1.0.0" } }
    })
  });
  const response = await handleMcpRequest(request);
  const body = await response.json();
  assert.equal(body.result.protocolVersion, "2025-11-25");
});

test("parses OCR table rows using separate money-out and money-in columns", () => {
  const result = analyzeStatement([
    "01 Nov 19\tDEB\tB & Q 1330\t4.00\t\t",
    "04 Nov 19\tBGC\tAA123456X DWP SP\t\t141.37\t",
    "06 Nov 19\tDD\tBT GROUP PLC 1234\t41.00\t\t"
  ].join("\n"));
  assert.equal(result.transactionCount, 3);
  assert.deepEqual(result.transactions.map(tx => tx.date), [
    "2019-11-01", "2019-11-04", "2019-11-06"
  ]);
  assert.deepEqual(result.transactions.map(tx => tx.amount), [-4, 141.37, -41]);
  assert.equal(result.transactions[0].description, "B & Q 1330");
  assert.equal(result.summary.credits, 141.37);
  assert.equal(result.summary.debits, 45);
});

test("does not invent zero-value transactions when OCR misses both amount columns", () => {
  const result = analyzeStatement("15 Dec 19\tCPT\tLINK TESCO HIGH ST\t\t\t");
  assert.equal(result.transactionCount, 0);
});
