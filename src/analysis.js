const MONTH_NAME = "(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)";
const DATE_START = new RegExp("^\\s*(\\d{4}[/-]\\d{1,2}[/-]\\d{1,2}|\\d{1,2}[/-]\\d{1,2}[/-]\\d{2,4}|\\d{1,2}\\s+" + MONTH_NAME + "\\s+\\d{2,4}|" + MONTH_NAME + "\\s+\\d{1,2},?\\s+\\d{2,4})\\b", "i");
const AMOUNT_PATTERN = /\(?-?(?:(?:MAD|USD|EUR|GBP|INR|CAD|AUD|AED)\s*)?(?:[$€£₹]\s*)?(?:\d{1,3}(?:[ ,.'’]\d{3})+|\d+)(?:[.,]\d{1,2})?\)?(?:\s*(?:CR|DR))?/gi;

function validDate(year, month, day) {
  if (![year, month, day].every(Number.isInteger)) return false;
  if (year < 1900 || year > 2200 || month < 1 || month > 12 || day < 1 || day > 31) return false;
  const d = new Date(Date.UTC(year, month - 1, day));
  return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
}

function monthNumber(name) {
  const key = name.slice(0, 3).toLowerCase();
  return ({ jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 })[key] ?? null;
}

export function parseStatementDate(raw, dateOrder = "DMY") {
  const value = String(raw ?? "").trim();
  let year, month, day, ambiguous = false;

  let match = value.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/);
  if (match) {
    [, year, month, day] = match.map((v, i) => i ? Number(v) : v);
  } else if ((match = value.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/))) {
    const a = Number(match[1]);
    const b = Number(match[2]);
    year = Number(match[3]);
    if (year < 100) year += year >= 70 ? 1900 : 2000;
    if (a <= 12 && b <= 12 && a !== b) ambiguous = true;
    const order = a > 12 ? "DMY" : b > 12 ? "MDY" : dateOrder;
    if (order === "MDY") { month = a; day = b; }
    else { day = a; month = b; }
  } else if ((match = value.match(/^(\d{1,2})\s+(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+(\d{2,4})$/i))) {
    day = Number(match[1]); month = monthNumber(match[2]); year = Number(match[3]);
  } else if ((match = value.match(/^(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+(\d{1,2}),?\s+(\d{2,4})$/i))) {
    month = monthNumber(match[1]); day = Number(match[2]); year = Number(match[3]);
  } else {
    return { iso: null, ambiguous: false, valid: false };
  }

  if (year < 100) year += year >= 70 ? 1900 : 2000;
  year = Number(year); month = Number(month); day = Number(day);
  if (!validDate(year, month, day)) return { iso: null, ambiguous, valid: false };
  return { iso: [year, String(month).padStart(2, "0"), String(day).padStart(2, "0")].join("-"), ambiguous, valid: true };
}

export function parseAmount(raw) {
  if (raw == null) return null;
  let value = String(raw).trim();
  const negativeParens = /^\(.*\)$/.test(value);
  const isDebit = /\bDR\b/i.test(value);
  const isCredit = /\bCR\b/i.test(value);
  value = value.replace(/\b(?:MAD|USD|EUR|GBP|INR|CAD|AUD|AED)\b/gi, "")
    .replace(/[$€£₹]/g, "")
    .replace(/\b(?:CR|DR)\b/gi, "")
    .replace(/[()\s'’]/g, "");
  const negative = negativeParens || value.startsWith("-") || isDebit;
  value = value.replace(/[+-]/g, "");
  if (!/\d/.test(value)) return null;

  const comma = value.lastIndexOf(",");
  const dot = value.lastIndexOf(".");
  if (comma >= 0 && dot >= 0) {
    const decimal = Math.max(comma, dot);
    const whole = value.slice(0, decimal).replace(/[.,]/g, "");
    const fraction = value.slice(decimal + 1).replace(/[.,]/g, "");
    value = whole + (fraction ? "." + fraction : "");
  } else if (comma >= 0 || dot >= 0) {
    const separator = comma >= 0 ? "," : ".";
    const index = value.lastIndexOf(separator);
    const tail = value.length - index - 1;
    if (tail === 3) value = value.replace(/[.,]/g, "");
    else value = value.slice(0, index).replace(/[.,]/g, "") + "." + value.slice(index + 1).replace(/[.,]/g, "");
  }
  const number = Number(value);
  if (!Number.isFinite(number)) return null;
  return negative ? -Math.abs(number) : Math.abs(number);
}

function categoryFor(description) {
  const d = description.toLowerCase();
  const rules = [
    ["Housing", /rent|mortgage|landlord|property/],
    ["Utilities", /electric|water bill|gas bill|internet|utility|mobile bill|phone bill/],
    ["Groceries", /grocery|supermarket|market|carrefour|aldi|lidl|tesco|walmart/],
    ["Transport", /uber|taxi|fuel|petrol|shell|chevron|parking|transit|train|bus/],
    ["Restaurants", /restaurant|cafe|coffee|pizza|food|takeaway|deliveroo|glovo/],
    ["Shopping", /amazon|shop|store|retail|clothing|fashion/],
    ["Healthcare", /pharmacy|hospital|clinic|medical|health/],
    ["Income", /salary|payroll|wages|pension|income/],
    ["Transfers", /transfer|standing order|direct debit|wire|remittance/],
    ["Fees", /fee|charge|commission|interest charge/],
    ["Subscriptions", /subscription|netflix|spotify|icloud|google storage/]
  ];
  for (const [name, pattern] of rules) if (pattern.test(d)) return name;
  return "Other";
}

function parseNumericTokens(text) {
  const matches = [...text.matchAll(new RegExp(AMOUNT_PATTERN.source, "gi"))];
  return matches.map((m) => ({ raw: m[0], index: m.index ?? 0, value: parseAmount(m[0]) })).filter(x => x.value != null);
}

function cleanDescription(text) {
  return text.replace(/[|¦]+/g, " ").replace(/\s{2,}/g, " ").replace(/^[-–—:;,\s]+|[-–—:;,\s]+$/g, "").trim() || "Unlabelled transaction";
}

function balanceFromLabel(lines, pattern) {
  for (const line of lines) {
    if (!pattern.test(line)) continue;
    const tokens = parseNumericTokens(line);
    if (tokens.length) return tokens[tokens.length - 1].value;
  }
  return null;
}

export function analyzeStatement(input, options = {}) {
  const source = String(input ?? "");
  if (source.length > 250_000) throw new Error("Statement text is too large. Limit it to 250,000 characters.");
  const dateOrder = ["DMY", "MDY", "YMD"].includes(options.dateOrder) ? options.dateOrder : "DMY";
  const lines = source.replace(/\r/g, "").split("\n").map(s => s.replace(/\u00a0/g, " ").replace(/^ +| +$/g, "")).filter(Boolean);
  const transactions = [];
  const notes = [];

  for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
    const line = lines[lineIndex];

    // OCR table rows are emitted as Date | Type | Details | Money out | Money in | Balance.
    // Respect those columns instead of guessing from the last numeric tokens on the row.
    if (line.includes("\t")) {
      const cells = line.split("\t").map(cell => cell.trim());
      if (cells.length >= 5) {
        const [rawDateCell, paymentType, details, moneyOutCell, moneyInCell, balanceCell = ""] = cells;
        const parsedDate = parseStatementDate(rawDateCell, dateOrder);
        const moneyOut = parseAmount(moneyOutCell);
        const moneyIn = parseAmount(moneyInCell);
        const rowBalance = parseAmount(balanceCell);
        if (moneyOut != null || moneyIn != null) {
          const flags = [];
          if (!parsedDate.valid) flags.push("Invalid or unsupported date");
          if (parsedDate.ambiguous) flags.push("Date order is ambiguous");
          if (moneyOut != null && moneyIn != null) flags.push("Debit and credit columns both contain values");
          const description = cleanDescription(details);
          if (description === "Unlabelled transaction") flags.push("Description needs review");
          let amount;
          let direction;
          if (moneyOut != null && moneyIn != null) {
            amount = Math.abs(moneyIn) - Math.abs(moneyOut);
            direction = amount >= 0 ? "credit" : "debit";
          } else if (moneyOut != null) {
            amount = -Math.abs(moneyOut);
            direction = "debit";
          } else {
            amount = Math.abs(moneyIn);
            direction = "credit";
          }
          if (Math.abs(amount) < 0.000001) flags.push("Amount is zero; verify the original statement");
          transactions.push({
            date: parsedDate.iso,
            rawDate: rawDateCell,
            description,
            paymentType,
            amount: Number(amount.toFixed(2)),
            direction,
            balance: rowBalance == null ? null : Number(rowBalance.toFixed(2)),
            category: categoryFor(description),
            confidence: flags.length ? "low" : "medium",
            flags,
            sourceLine: lineIndex + 1
          });
        }
      }
      continue;
    }

    const dateMatch = line.match(DATE_START);
    if (!dateMatch) {
      if (transactions.length && line.length < 160 && !parseNumericTokens(line).length && !/balance|statement|account|page/i.test(line)) {
        const last = transactions[transactions.length - 1];
        last.description = cleanDescription(last.description + " " + line);
        last.category = categoryFor(last.description);
      }
      continue;
    }
    const rawDate = dateMatch[1];
    const parsedDate = parseStatementDate(rawDate, dateOrder);
    const tail = line.slice(dateMatch[0].length);
    const tokens = parseNumericTokens(tail);
    if (!tokens.length) continue;

    const flags = [];
    if (!parsedDate.valid) flags.push("Invalid or unsupported date");
    if (parsedDate.ambiguous) flags.push("Date order is ambiguous");
    if (tokens.length > 3) flags.push("Several numeric fields; amount may need review");

    let amount = null;
    let balance = null;
    let direction = "unclear";
    const selected = tokens.slice(-3);

    if (selected.length >= 3) {
      const debit = selected[selected.length - 3].value;
      const credit = selected[selected.length - 2].value;
      balance = selected[selected.length - 1].value;
      if (Math.abs(debit) < 0.000001) {
        amount = Math.abs(credit);
        direction = "credit";
      } else if (Math.abs(credit) < 0.000001) {
        amount = -Math.abs(debit);
        direction = "debit";
      } else {
        amount = credit - debit;
        direction = amount >= 0 ? "credit" : "debit";
        flags.push("Debit and credit columns both contain values");
      }
    } else if (selected.length === 2) {
      amount = selected[0].value;
      balance = selected[1].value;
      direction = amount < 0 ? "debit" : "credit";
    } else {
      amount = selected[0].value;
      direction = amount < 0 ? "debit" : "credit";
    }

    if (amount == null || !Number.isFinite(amount)) {
      flags.push("Could not identify an amount");
      continue;
    }
    const descriptionPart = tail.slice(0, selected[0].index);
    const description = cleanDescription(descriptionPart);
    if (description === "Unlabelled transaction") flags.push("Description needs review");
    if (direction === "unclear") flags.push("Debit/credit direction unclear");
    if (tokens.length >= 3 && selected.length === 3 && Math.abs(selected[0].value) > 0 && Math.abs(selected[1].value) > 0) {
      flags.push("Review debit and credit columns");
    }

    transactions.push({
      date: parsedDate.iso,
      rawDate,
      description,
      amount: Number(amount.toFixed(2)),
      direction,
      balance: balance == null ? null : Number(balance.toFixed(2)),
      category: categoryFor(description),
      confidence: flags.length === 0 && tokens.length <= 2 ? "medium" : "low",
      flags,
      sourceLine: lineIndex + 1
    });
  }

  const duplicateMap = new Map();
  for (const tx of transactions) {
    const key = [tx.date ?? tx.rawDate, Math.abs(tx.amount).toFixed(2), tx.description.toLowerCase().replace(/[^a-z0-9]/g, "")].join("|");
    duplicateMap.set(key, (duplicateMap.get(key) ?? 0) + 1);
  }
  for (const tx of transactions) {
    const key = [tx.date ?? tx.rawDate, Math.abs(tx.amount).toFixed(2), tx.description.toLowerCase().replace(/[^a-z0-9]/g, "")].join("|");
    if ((duplicateMap.get(key) ?? 0) > 1) tx.flags.push("Possible duplicate transaction");
    if (tx.flags.length) tx.confidence = "low";
  }

  const openingBalance = Number.isFinite(options.openingBalance)
    ? Number(options.openingBalance)
    : balanceFromLabel(lines, /opening balance|starting balance|previous balance|balance brought forward|balance b\/?f/i);
  const closingBalance = Number.isFinite(options.closingBalance)
    ? Number(options.closingBalance)
    : balanceFromLabel(lines, /closing balance|ending balance|balance carried forward|balance c\/?f/i);

  const credits = transactions.filter(t => t.amount > 0).reduce((s, t) => s + t.amount, 0);
  const debits = transactions.filter(t => t.amount < 0).reduce((s, t) => s + Math.abs(t.amount), 0);
  const net = credits - debits;
  let reconciliation = { status: "not_checked", openingBalance, closingBalance, calculatedClosing: null, difference: null };
  if (openingBalance != null && closingBalance != null) {
    const calculatedClosing = openingBalance + net;
    const difference = calculatedClosing - closingBalance;
    reconciliation = {
      status: Math.abs(difference) <= 0.02 ? "matched" : "difference",
      openingBalance,
      closingBalance,
      calculatedClosing: Number(calculatedClosing.toFixed(2)),
      difference: Number(difference.toFixed(2))
    };
  } else if (openingBalance != null || closingBalance != null) {
    reconciliation = { ...reconciliation, status: "incomplete" };
  }

  if (!transactions.length) {
    notes.push("No transaction rows were confidently identified. The PDF may be scanned, image-only, or use an unsupported layout.");
  }
  if (transactions.some(t => t.flags.length)) {
    notes.push("Some rows need manual review. Extraction is heuristic and may not match the bank's column layout.");
  }

  return {
    product: "BankStatement AI",
    transactionCount: transactions.length,
    transactions,
    summary: {
      credits: Number(credits.toFixed(2)),
      debits: Number(debits.toFixed(2)),
      net: Number(net.toFixed(2)),
      duplicateCount: transactions.filter(t => t.flags.includes("Possible duplicate transaction")).length,
      flaggedCount: transactions.filter(t => t.flags.length).length,
      openingBalance,
      closingBalance,
      reconciliation
    },
    notes
  };
}

function safeCsvCell(value) {
  let text = value == null ? "" : String(value);
  if (/^[\s]*[=+@\-\t\r]/.test(text)) text = "'" + text;
  return '"' + text.replace(/"/g, '""') + '"';
}

export function transactionsToCsv(transactions = []) {
  const headers = ["Date", "Raw date", "Description", "Amount", "Direction", "Balance", "Category", "Confidence", "Review flags"];
  const rows = [headers, ...transactions.map(tx => [
    tx.date, tx.rawDate, tx.description, tx.amount, tx.direction, tx.balance, tx.category, tx.confidence,
    Array.isArray(tx.flags) ? tx.flags.join("; ") : ""
  ])];
  return rows.map(row => row.map(safeCsvCell).join(",")).join("\r\n");
}
