import * as pdfjsLib from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";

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

export async function extractPdfText(file) {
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
  try {
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
      const page = await pdf.getPage(pageNumber);
      const content = await page.getTextContent();
      const lines = pageLines(content.items);
      const text = lines.join("\n");
      characterCount += text.length;
      pages.push("Page " + pageNumber + "\n" + text);
      page.cleanup();
    }
  } finally {
    await task.destroy();
  }

  if (characterCount < 25) {
    throw new Error("No selectable text was found. This looks like an image-only or scanned PDF. OCR is not included in this release, so no transactions were fabricated.");
  }
  return { text: pages.join("\n"), pageCount: pages.length, characterCount };
}
