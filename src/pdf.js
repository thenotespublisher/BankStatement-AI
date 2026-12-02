import * as pdfjsLib from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { createWorker } from "tesseract.js";

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

function pageLines(items) {
  const positioned = items
    .filter(item => typeof item.str === "string" && item.str.trim())
    .map(item => ({
      text: item.str.trim(),
      x: Number(item.transform?.[4] ?? 0),
      y: Number(item.transform?.[5] ?? 0),
      width: Number(item.width ?? 0)
    }));

  positioned.sort((a, b) => Math.abs(b.y - a.y) > 2.5 ? b.y - a.y : a.x - b.x);
  const groups = [];
  for (const item of positioned) {
    let group = groups.find(g => Math.abs(g.y - item.y) <= 2.5);
    if (!group) {
      group = { y: item.y, items: [] };
      groups.push(group);
    }
    group.items.push(item);
  }
  return groups
    .sort((a, b) => b.y - a.y)
    .map(group => {
      group.items.sort((a, b) => a.x - b.x);
      let result = "";
      let previous = null;
      for (const item of group.items) {
        if (previous) {
          const gap = item.x - (previous.x + previous.width);
          if (gap > 1.5 && !result.endsWith(" ")) result += " ";
        }
        result += item.text;
        previous = item;
      }
      return result.replace(/\s+/g, " ").trim();
    })
    .filter(Boolean);
}

// OCR text alone loses table columns. Rebuild each visual row from word
// bounding boxes and emit six tab-separated cells for statement tables.
function ocrTableRows(words, pageWidth) {
  const clean = (words ?? []).filter(w =>
    w.text?.trim() && w.bbox &&
    Number.isFinite(w.bbox.x0) && Number.isFinite(w.bbox.x1) &&
    Number.isFinite(w.bbox.y0) && Number.isFinite(w.bbox.y1)
  ).map(w => ({
    text: w.text.trim(),
    x0: w.bbox.x0,
    x1: w.bbox.x1,
    y: (w.bbox.y0 + w.bbox.y1) / 2,
    h: Math.max(1, w.bbox.y1 - w.bbox.y0),
    confidence: Number(w.confidence ?? 0)
  })).filter(w => w.confidence >= 15);

  if (!clean.length || !pageWidth) return "";

  const heights = clean.map(w => w.h).sort((a, b) => a - b);
  const tolerance = Math.max(7, heights[Math.floor(heights.length / 2)] * 0.62);
  const groups = [];
  for (const word of clean.sort((a, b) => a.y - b.y || a.x0 - b.x0)) {
    let group = groups.find(g => Math.abs(g.y - word.y) <= tolerance);
    if (!group) {
      group = { y: word.y, words: [] };
      groups.push(group);
    }
    group.words.push(word);
    group.y = group.words.reduce((sum, w) => sum + w.y, 0) / group.words.length;
  }
  groups.sort((a, b) => a.y - b.y);
  for (const group of groups) group.words.sort((a, b) => a.x0 - b.x0);

  const headerIndex = groups.findIndex(g => {
    const s = g.words.map(w => w.text.toLowerCase()).join(" ");
    return /date/.test(s) && /detail/.test(s) && /money/.test(s);
  });
  if (headerIndex < 0) return "";

  const header = groups[headerIndex].words;
  const center = w => (w.x0 + w.x1) / 2;
  const find = re => header.find(w => re.test(w.text.toLowerCase()));
  const date = find(/^date$/);
  const type = find(/pymn|type/);
  const details = find(/detail/);
  const balance = find(/balance/);
  const moneyWords = header.filter(w => /money/.test(w.text.toLowerCase()));
  const outHeader = moneyWords.find(w => {
    const i = header.indexOf(w);
    return /out/.test((header[i + 1]?.text ?? "").toLowerCase()) || /out/.test(w.text.toLowerCase());
  }) ?? moneyWords[0];
  const inHeader = moneyWords.find(w => w !== outHeader &&
    (/in/.test(w.text.toLowerCase()) || /in/.test((header[header.indexOf(w) + 1]?.text ?? "").toLowerCase()))
  ) ?? moneyWords[1];

  // Normalized fallbacks are for common six-column bank statement layouts
  // when OCR misreads one of the column headings.
  const anchors = [
    date ? center(date) : pageWidth * 0.064,
    type ? center(type) : pageWidth * 0.184,
    details ? center(details) : pageWidth * 0.318,
    outHeader ? center(outHeader) : pageWidth * 0.684,
    inHeader ? center(inHeader) : pageWidth * 0.787,
    balance ? center(balance) : pageWidth * 0.893
  ];
  for (let i = 1; i < anchors.length; i++) {
    if (anchors[i] <= anchors[i - 1]) anchors[i] = pageWidth * [0, 0.184, 0.318, 0.684, 0.787, 0.893][i];
  }
  // Bank statements reserve a wide Details field. A midpoint between the
  // Details and Money-out headings cuts through long merchant descriptions,
  // so bias those boundaries toward the money columns.
  const cuts = [
    anchors[0] + (anchors[1] - anchors[0]) * 0.61,
    anchors[1] + (anchors[2] - anchors[1]) * 0.41,
    anchors[2] + (anchors[3] - anchors[2]) * 0.915,
    anchors[3] + (anchors[4] - anchors[3]) * 0.645,
    anchors[4] + (anchors[5] - anchors[4]) * 0.585
  ];

  const output = [];
  for (const group of groups.slice(headerIndex + 1)) {
    const cells = ["", "", "", "", "", ""];
    for (const word of group.words) {
      const x = center(word);
      let column = cuts.findIndex(cut => x < cut);
      if (column < 0) column = 5;
      cells[column] += (cells[column] ? " " : "") + word.text;
    }
    const first = cells[0].replace(/[^0-9A-Za-z/ -]/g, "").trim();
    if (!/^\d{1,2}\s+[A-Za-z]{3,9}\s+\d{2,4}$/.test(first) &&
        !/^\d{1,2}[/-]\d{1,2}[/-]\d{2,4}$/.test(first)) continue;
    output.push(cells.join("\t"));
  }
  return output.join("\n");
}

async function recognizePage(page, worker, pageNumber, onProgress) {
  const viewport = page.getViewport({ scale: 2 });
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("Your browser could not prepare this page for OCR.");
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  await page.render({ canvas, canvasContext: context, viewport }).promise;
  onProgress({ stage: "ocr", page: pageNumber });
  try {
    const result = await worker.recognize(canvas);
    const tableText = ocrTableRows(result.data.words, canvas.width);
    return {
      text: tableText || result.data.text?.trim() || "",
      confidence: Number(result.data.confidence ?? 0),
      structured: Boolean(tableText)
    };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

export async function extractPdfText(file, onProgress = () => {}) {
  if (!(file instanceof File)) throw new Error("Choose a PDF file first.");
  if (file.size > 20 * 1024 * 1024) throw new Error("This PDF is larger than the 20 MB limit.");
  if (file.size === 0) throw new Error("The selected PDF is empty.");
  if (file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf")) {
    throw new Error("Please choose a PDF file.");
  }

  const bytes = await file.arrayBuffer();
  const task = pdfjsLib.getDocument({ data: bytes, useSystemFonts: true });
  const pdf = await task.promise;
  if (pdf.numPages > 250) {
    await task.destroy();
    throw new Error("This PDF has more than 250 pages. Split it into smaller statements and try again.");
  }

  const pages = [];
  let characterCount = 0;
  let ocrPageCount = 0;
  let lowConfidencePages = 0;
  let ocrWorker = null;
  try {
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
      onProgress({ stage: "reading", page: pageNumber, total: pdf.numPages });
      const page = await pdf.getPage(pageNumber);
      const content = await page.getTextContent();
      const lines = pageLines(content.items);
      let text = lines.join("\n");

      // OCR only pages with no meaningful embedded text, preserving native PDF text where available.
      if (text.replace(/\s/g, "").length < 20) {
        if (!ocrWorker) {
          onProgress({ stage: "loading-ocr", page: pageNumber });
          ocrWorker = await createWorker("eng", 1, {
            workerPath: `${window.location.origin}/tesseract/worker.min.js`,
            corePath: `${window.location.origin}/tesseract/core`,
            langPath: "https://tessdata.projectnaptha.com/4.0.0",
            logger: message => {
              if (message.status === "recognizing text") {
                onProgress({ stage: "ocr-progress", progress: message.progress, page: pageNumber });
              }
            }
          });
        }
        const recognized = await recognizePage(page, ocrWorker, pageNumber, onProgress);
        text = recognized.text;
        ocrPageCount++;
        if (recognized.confidence < 45) lowConfidencePages++;
      }

      characterCount += text.length;
      pages.push("Page " + pageNumber + "\n" + text);
      page.cleanup();
    }
  } finally {
    if (ocrWorker) await ocrWorker.terminate();
    await task.destroy();
  }

  if (characterCount < 25) {
    throw new Error("No readable text could be extracted, even with OCR. Try a clearer scan or a higher-resolution PDF.");
  }
  return {
    text: pages.join("\n"),
    pageCount: pages.length,
    characterCount,
    ocrPageCount,
    lowConfidencePages
  };
}
