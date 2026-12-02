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
      return result.replace(/\\s+/g, " ").trim();
    })
    .filter(Boolean);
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
    return {
      text: result.data.text?.trim() ?? "",
      confidence: Number(result.data.confidence ?? 0)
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
      let text = lines.join("\\n");

      // OCR only pages with no meaningful embedded text, preserving native PDF text where available.
      if (text.replace(/\\s/g, "").length < 20) {
        if (!ocrWorker) {
          onProgress({ stage: "loading-ocr", page: pageNumber });
          ocrWorker = await createWorker("eng", 1, {
            workerPath: "https://cdn.jsdelivr.net/npm/tesseract.js@6.0.1/dist/worker.min.js",
            corePath: "https://cdn.jsdelivr.net/npm/tesseract.js-core@6.0.1",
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
      pages.push("Page " + pageNumber + "\\n" + text);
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
    text: pages.join("\\n"),
    pageCount: pages.length,
    characterCount,
    ocrPageCount,
    lowConfidencePages
  };
}
