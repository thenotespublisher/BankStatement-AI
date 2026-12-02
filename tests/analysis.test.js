import test from "node:test";
import assert from "node:assert/strict";
import { analyzeStatement, parseAmount, parseStatementDate, transactionsToCsv } from "../src/analysis.js";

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
  assert.match(csv, /""https://example\.com""/);
});

test("rejects oversized source text", () => {
  assert.throws(() => analyzeStatement("x".repeat(250001)), /too large/i);
});
