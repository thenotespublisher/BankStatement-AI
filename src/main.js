import "./style.css";
import { extractPdfText } from "./pdf.js";
import { analyzeStatement, transactionsToCsv } from "./analysis.js";

const $ = (selector) => document.querySelector(selector);
const input = $("#pdf-input");
const dropzone = $("#dropzone");
const analyzeButton = $("#analyze-btn");
const status = $("#file-status");
const errorBox = $("#error");
const results = $("#results");
const dateOrder = $("#date-order");
const downloadButton = $("#download-btn");

let selectedFile = null;
let currentResult = null;

function setError(message) {
  errorBox.textContent = message;
  errorBox.hidden = !message;
}
function money(value) {
  if (value == null || !Number.isFinite(value)) return "—";
  return new Intl.NumberFormat(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value);
}
function setFile(file) {
  setError("");
  currentResult = null;
  results.hidden = true;
  selectedFile = file ?? null;
  analyzeButton.disabled = !selectedFile;
  if (!selectedFile) {
    status.textContent = "Choose a PDF to begin.";
    return;
  }
  if (selectedFile.size > 20 * 1024 * 1024) {
    setFile(null);
    setError("This PDF is larger than 20 MB.");
    return;
  }
  status.textContent = selectedFile.name + " · " + (selectedFile.size / 1024 / 1024).toFixed(2) + " MB · ready to analyze";
}

function renderResult(result) {
  currentResult = result;
  const summary = result.summary;
  $("#stat-count").textContent = String(result.transactionCount);
  $("#stat-in").textContent = money(summary.credits);
  $("#stat-out").textContent = money(summary.debits);
  $("#stat-net").textContent = (summary.net > 0 ? "+" : "") + money(summary.net);
  $("#stat-net").classList.toggle("negative", summary.net < 0);
  $("#stat-net").classList.toggle("positive", summary.net > 0);

  const recon = $("#reconciliation");
  const r = summary.reconciliation;
  const reconTitle = r.status === "matched" ? "Balance arithmetic matches" :
    r.status === "difference" ? "Balance difference found" :
    r.status === "incomplete" ? "Balance check is incomplete" : "Balance check not available";
  const reconClass = r.status === "matched" ? "matched" : r.status === "difference" ? "difference" : "neutral";
  let reconDetail = "Opening and closing balances were not both detected. Review your statement totals manually.";
  if (r.status === "matched") reconDetail = "Calculated closing balance " + money(r.calculatedClosing) + " · difference " + money(r.difference);
  if (r.status === "difference") reconDetail = "Calculated " + money(r.calculatedClosing) + " vs statement " + money(r.closingBalance) + " · difference " + money(r.difference);
  if (r.status === "incomplete") reconDetail = "Detected " + (r.openingBalance != null ? "opening balance " + money(r.openingBalance) : "closing balance " + money(r.closingBalance)) + ". The other value is missing.";
  recon.className = "recon-card " + reconClass;
  recon.innerHTML = '<div class="recon-symbol">' + (r.status === "matched" ? "✓" : r.status === "difference" ? "!" : "i") + '</div><div><strong>' + reconTitle + '</strong><p>' + reconDetail + '</p></div>';

  const notice = $("#review-notice");
  const notices = result.notes ?? [];
  if (notices.length) {
    notice.hidden = false;
    notice.textContent = notices.join(" ");
  } else {
    notice.hidden = true;
  }

  $("#review-count").textContent = summary.flaggedCount + " row(s) to review";
  const tbody = $("#transaction-rows");
  tbody.replaceChildren();
  for (const tx of result.transactions) {
    const tr = document.createElement("tr");
    const cells = [
      tx.date ?? tx.rawDate ?? "—",
      tx.description,
      tx.category,
      (tx.amount > 0 ? "+" : "") + money(tx.amount),
      tx.flags.length ? tx.flags.join(" · ") : "Looks consistent"
    ];
    cells.forEach((value, index) => {
      const td = document.createElement("td");
      td.textContent = value;
      if (index === 1) td.className = "description-cell";
      if (index === 3) td.className = "numeric " + (tx.amount < 0 ? "negative" : "positive");
      if (index === 4) td.className = tx.flags.length ? "review-cell" : "ok-cell";
      tr.append(td);
    });
    tbody.append(tr);
  }
  results.hidden = false;
}

async function analyze() {
  if (!selectedFile) return;
  analyzeButton.disabled = true;
  analyzeButton.textContent = "Reading PDF…";
  setError("");
  status.textContent = "Reading statement locally in your browser. The PDF is not uploaded.";
  try {
    const extracted = await extractPdfText(selectedFile, progress => {
      if (progress.stage === "reading") {
        status.textContent = "Reading page " + progress.page + " of " + progress.total + "…";
      } else if (progress.stage === "loading-ocr") {
        status.textContent = "Scanned page detected. Loading OCR engine…";
      } else if (progress.stage === "ocr") {
        status.textContent = "Recognizing text on scanned page " + progress.page + "…";
      } else if (progress.stage === "ocr-progress") {
        status.textContent = "OCR page " + progress.page + ": " + Math.round(progress.progress * 100) + "%";
      }
    });
    status.textContent = extracted.pageCount + " page(s) read · " + extracted.characterCount.toLocaleString() +
      " characters extracted locally" + (extracted.ocrPageCount ? " · OCR used on " + extracted.ocrPageCount + " page(s)" : " · native PDF text");
    analyzeButton.textContent = "Analyzing…";
    const result = analyzeStatement(extracted.text, { dateOrder: dateOrder.value });
    if (extracted.ocrPageCount) {
      result.notes = result.notes ?? [];
      result.notes.push("OCR was used on " + extracted.ocrPageCount + " scanned page(s). Check every date, description and amount against the original statement before relying on the results.");
    }
    if (extracted.lowConfidencePages) {
      result.notes = result.notes ?? [];
      result.notes.push("OCR confidence was low on " + extracted.lowConfidencePages + " page(s). Some text may be inaccurate; verify these pages manually.");
    }
    if (!result.transactionCount) {
      setError("Text was extracted, but no transaction rows were identified. Check the statement layout and review the original PDF.");
    }
    renderResult(result);
  } catch (error) {
    setError(error instanceof Error ? error.message : "Could not analyze this PDF.");
    status.textContent = "Analysis did not complete.";
  } finally {
    analyzeButton.disabled = !selectedFile;
    analyzeButton.innerHTML = 'Analyze statement <span>→</span>';
  }
}

input.addEventListener("change", () => setFile(input.files?.[0]));
analyzeButton.addEventListener("click", analyze);

for (const eventName of ["dragenter", "dragover"]) {
  dropzone.addEventListener(eventName, event => {
    event.preventDefault();
    dropzone.classList.add("dragging");
  });
}
for (const eventName of ["dragleave", "drop"]) {
  dropzone.addEventListener(eventName, event => {
    event.preventDefault();
    dropzone.classList.remove("dragging");
  });
}
dropzone.addEventListener("drop", event => {
  const file = event.dataTransfer?.files?.[0];
  if (!file) return;
  setFile(file);
});

downloadButton.addEventListener("click", () => {
  if (!currentResult?.transactions?.length) return;
  const csv = transactionsToCsv(currentResult.transactions);
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = "bankstatement-ai-transactions.csv";
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
});
