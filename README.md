# BankStatement AI

**Private-by-design bank statement analysis for people and finance workflows.**

BankStatement AI is a browser-first bank statement assistant with an MCP endpoint for ChatGPT-compatible clients.

## What it does

- Extracts selectable text from PDF statements **in the user's browser** using Mozilla PDF.js.
- Detects likely transaction rows, dates, amounts, debit/credit direction, and basic categories.
- Flags ambiguous dates, rows with multiple money values, uncertain debit/credit direction, and duplicate-looking transactions for human review.
- Checks opening/closing balance arithmetic when the statement contains those values and transaction signs are sufficiently clear.
- Exports reviewed transactions as CSV.
- Exposes two stateless MCP tools: `analyze_statement_text` and `export_transactions_csv`.

## Privacy and limits

- The standalone website does not upload the PDF or extracted text to the BankStatement AI Worker. PDF extraction and analysis run in the browser.
- The MCP `analyze_statement_text` tool processes text supplied by the connected ChatGPT client in memory for that request. It does not write statement data to a database or object store.
- No user accounts, payment processing, persistent statement history, OCR, or bank-specific certified parsing are included in this first version.
- Image-only/scanned PDFs are detected and reported as unsupported by this release; OCR is not silently simulated.
- The parser is heuristic. It is not accounting software, a bank feed, an audit opinion, or financial advice. Every extracted amount and reconciliation result must be checked against the original statement.
- The app deliberately flags uncertain rows rather than inventing missing financial data.

## Local development

Requirements: Node.js 22.13+ and npm.

```bash
npm install
npm run dev
```

Open the Vite URL shown in the terminal.

Run unit tests:

```bash
npm test
```

Create the production bundle:

```bash
npm run build
```

## Deploy to Cloudflare

The repository is configured for Cloudflare Workers with Static Assets.

### Recommended: Cloudflare Workers Builds (Git integration)

Cloudflare Workers Builds can connect a GitHub repository and automatically build/deploy the Worker when commits are pushed.

1. In Cloudflare, open **Workers & Pages** → **Create application** → **GitHub**.
2. Authorize GitHub if prompted and choose `thenotespublisher/BankStatement-AI`.
3. Use the Worker name **`bankstatement-ai`** (it must match `wrangler.jsonc`).
4. Set the production branch to `main`, root directory to `/`, build command to `npm run build`, and deploy command to `npx wrangler deploy`.
5. Save and deploy. Cloudflare will provide the separate `*.workers.dev` URL.
6. The MCP endpoint is `https://YOUR-WORKER.workers.dev/mcp`.

This is a separate Worker. It does not change or delete any existing website, Worker, DNS record, or route in the account.

After the initial Git connection, pushes to `main` trigger deployments automatically. Keep the Worker name in Cloudflare and `wrangler.jsonc` identical.

### Alternative: GitHub Actions

A GitHub Actions workflow can deploy with Wrangler when the repository has the secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. Do not commit credentials. Use a token restricted to the specific Worker permissions required. The native Workers Builds integration is preferred because it avoids storing a Cloudflare token in this repository.

## MCP endpoint

- URL: `POST /mcp`
- Transport: stateless MCP Streamable HTTP (JSON responses)
- Tools:
  - `analyze_statement_text`: analyzes statement text and returns flagged transactions and balance checks.
  - `export_transactions_csv`: turns transaction objects into formula-safe CSV.
- Health check: `GET /health`

The website's PDF processing stays local. The MCP tool accepts text supplied by its connected client.

## Project layout

```
public/             browser UI
src/analysis.js     shared heuristic transaction parser and CSV encoder
src/pdf.js          browser-only PDF.js extraction
src/main.js         user interface
src/worker.js       Cloudflare Worker routes
src/mcp.js          MCP Streamable HTTP endpoint
tests/              parser tests
wrangler.jsonc      isolated Worker deployment configuration
```

## Production readiness

This is a tested MVP foundation, not a certified financial product. Before inviting customers to rely on it, add bank-specific test fixtures, independent parser validation, abuse controls, formal privacy/legal review, and an explicit OCR strategy. Do not market heuristic reconciliation as verified accounting.
