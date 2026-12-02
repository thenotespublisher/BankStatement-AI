# BankStatement AI

**Private-by-design bank statement analysis for people and finance workflows.**

BankStatement AI is a browser-first bank statement assistant with a stateless MCP endpoint for ChatGPT-compatible clients.

## What it does

- Extracts selectable text from PDF statements **in the user's browser** using Mozilla PDF.js.
- Uses browser-side Tesseract.js OCR on scanned/image-only pages, while keeping pages with native text on the faster PDF.js path.
- Detects likely transaction rows, dates, amounts, debit/credit direction, and basic categories.
- Flags ambiguous dates, rows with multiple money values, uncertain debit/credit direction, and duplicate-looking transactions for human review.
- Checks opening/closing balance arithmetic when the statement contains those values and transaction signs are sufficiently clear.
- Exports reviewed transactions as CSV.
- Exposes two MCP tools: `analyze_statement_text` and `export_transactions_csv`.
- Supports the current MCP protocol revision (`2026-07-28`) and a legacy handshake for older Streamable HTTP clients.

## Privacy and limits

- The standalone website does not upload the PDF or extracted text to the BankStatement AI Worker. PDF extraction and analysis run in the browser.
- The MCP `analyze_statement_text` tool processes text supplied by the connected client in memory for that request. It does not write statement data to a database or object store.
- No user accounts, payment processing, persistent statement history, or bank-specific certified parsing are included in this first version.
- OCR runs in the browser using the English language model. The OCR engine and language data are downloaded from trusted CDNs; statement page images are processed locally and are not uploaded by the app.
- Image-only/scanned PDF pages are processed with OCR. OCR output is heuristic and must be checked carefully against the original statement, especially dates, descriptions, decimal separators and debit/credit signs.
- The parser is heuristic. It is not accounting software, a bank feed, an audit opinion, or financial advice. Every extracted amount and reconciliation result must be checked against the original statement.
- The parser deliberately flags uncertain rows rather than inventing missing financial data.

## Local development

Requirements: Node.js 22.13+ and npm.

```bash
npm install
npm run dev
```

Run tests and create the production bundle:

```bash
npm test
npm run build
```

## Deploy as a new Cloudflare Worker

The repository is configured for **Cloudflare Workers with Static Assets**. It creates the separate Worker named:

`bankstatement-ai`

It does not change or delete any existing website, Worker, DNS record, or route.

### Recommended: Cloudflare Workers Builds (Git integration)

Cloudflare Workers Builds can connect a GitHub repository and automatically build/deploy the Worker when commits are pushed.

1. In Cloudflare, open **Workers & Pages** → **Create application** → **GitHub**.
2. Authorize the GitHub account if prompted and select `thenotespublisher/BankStatement-AI`.
3. Use the Worker name **`bankstatement-ai`** (it must match `wrangler.jsonc`).
4. Set production branch `main`, root directory `/`, build command `npm run build`, and deploy command `npx wrangler deploy`.
5. Save and deploy. Cloudflare will provide the separate `*.workers.dev` URL.
6. The MCP endpoint is `https://YOUR-WORKER.workers.dev/mcp`; the browser app is served at the root URL.

After the initial Git connection, pushes to `main` trigger automatic deployments. Cloudflare owns the Git connection and build configuration; those settings are not stored in this repository.

### Why the Cloudflare connection is still a one-time step

The ChatGPT GitHub connection and the Cloudflare GitHub connection are separate authorizations. Cloudflare must be authorized to read this repository and create the new Worker in your Cloudflare account. This session can commit to GitHub, but it cannot grant that Cloudflare account authorization or create Workers Builds settings on your behalf. No Cloudflare API token is stored in the repository.

## MCP endpoint

- URL: `POST /mcp`
- Current protocol: stateless MCP `2026-07-28`, including `server/discover`, per-request protocol metadata and header validation.
- Backward compatibility: legacy `2025-11-25`, `2025-06-18` and `2025-03-26` initialize flow.
- Tools:
  - `analyze_statement_text`: analyze statement text and return flagged transactions and balance checks.
  - `export_transactions_csv`: turn reviewed transaction objects into formula-safe CSV.
- Health check: `GET /health`

The website's PDF processing stays local. The MCP tools accept text supplied by their connected client. The endpoint does not save statement text or extracted rows.

## Project layout

```
public/             browser UI assets
src/analysis.js     shared heuristic transaction parser and CSV encoder
src/pdf.js          browser-only PDF.js extraction and OCR fallback
src/main.js         user interface
src/worker.js       Cloudflare Worker routes and static assets
src/mcp.js          MCP Streamable HTTP endpoint
tests/              parser and MCP protocol tests
wrangler.jsonc      isolated Worker deployment configuration
```

## Production readiness

This is an MVP foundation, not a certified financial product. Before inviting customers to rely on it, add bank-specific test fixtures, independent parser validation, abuse controls, formal privacy/legal review, and an explicit OCR strategy. Do not market heuristic reconciliation as verified accounting.
