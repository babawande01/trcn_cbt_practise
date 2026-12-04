export const MAX_PDF_SIZE_BYTES = 25 * 1024 * 1024;
export const MAX_PDF_PAGES = 100;

function pageItemsToText(items) {
  const positionedItems = items
    .filter((item) => typeof item.str === "string" && item.str.trim())
    .map((item) => ({
      text: item.str.trim(),
      x: item.transform?.[4] ?? 0,
      y: item.transform?.[5] ?? 0,
      width: item.width ?? 0,
      hasEOL: item.hasEOL === true,
    }))
    .sort((left, right) => right.y - left.y || left.x - right.x);

  const lines = [];
  for (const item of positionedItems) {
    let line = lines[lines.length - 1];
    if (!line || Math.abs(line.y - item.y) > 2.5 || line.ended) {
      line = { y: item.y, text: "", endX: item.x, ended: false };
      lines.push(line);
    }
    const gap = item.x - line.endX;
    line.text += `${line.text && gap > 1 ? " " : ""}${item.text}`;
    line.endX = item.x + item.width;
    line.ended = item.hasEOL;
  }
  return lines.map((line) => line.text).filter(Boolean).join("\n");
}

function notify(onProgress, stage, page, totalPages, detail = "") {
  onProgress({
    stage,
    currentPage: page,
    totalPages,
    detail,
    percent: totalPages ? Math.round((page / totalPages) * 100) : 0,
  });
}

export async function extractPdfText(file, onProgress = () => {}) {
  if (!file || !/\.pdf$/i.test(file.name)) {
    throw new Error("Choose a PDF file.");
  }
  if (file.size > MAX_PDF_SIZE_BYTES) {
    throw new Error("This PDF is over the 25 MB limit. Split it into smaller files and try again.");
  }

  const header = new TextDecoder("latin1").decode(await file.slice(0, 1024).arrayBuffer());
  if (!header.includes("%PDF-")) {
    throw new Error("This file does not appear to be a valid PDF.");
  }

  const [pdfjs, workerAsset] = await Promise.all([
    import("pdfjs-dist"),
    import("pdfjs-dist/build/pdf.worker.min.mjs?url"),
  ]);
  pdfjs.GlobalWorkerOptions.workerSrc = workerAsset.default;
  const loadingTask = pdfjs.getDocument({ data: await file.arrayBuffer() });
  const pdf = await loadingTask.promise;
  const pageCount = pdf.numPages;
  if (pageCount > MAX_PDF_PAGES) {
    await loadingTask.destroy();
    throw new Error(`This PDF has more than ${MAX_PDF_PAGES} pages. Split it into smaller files and try again.`);
  }

  let ocrWorker = null;
  let activeOcrPage = 0;
  let pageCountUsedOcr = 0;
  const pageTexts = [];
  try {
    for (let pageNumber = 1; pageNumber <= pageCount; pageNumber += 1) {
      notify(onProgress, "text", pageNumber, pageCount);
      const page = await pdf.getPage(pageNumber);
      let text = pageItemsToText((await page.getTextContent()).items);

      if (text.replace(/\s/g, "").length < 40) {
        if (!ocrWorker) {
          notify(onProgress, "ocr", pageNumber, pageCount, "Preparing English OCR. The first use may download OCR support.");
          const { createWorker } = await import("tesseract.js");
          ocrWorker = await createWorker("eng", 1, {
            logger: (message) => {
              if (message.status === "recognizing text") {
                onProgress({
                  stage: "ocr",
                  currentPage: activeOcrPage,
                  totalPages: pageCount,
                  detail: "Reading a scanned page…",
                  percent: Math.round(((activeOcrPage - 1 + message.progress) / pageCount) * 100),
                });
              }
            },
          });
        }

        activeOcrPage = pageNumber;
        pageCountUsedOcr += 1;
        const baseViewport = page.getViewport({ scale: 1 });
        const scale = Math.min(2, 2400 / Math.max(baseViewport.width, baseViewport.height));
        const viewport = page.getViewport({ scale });
        const canvas = document.createElement("canvas");
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        const context = canvas.getContext("2d");
        if (!context) throw new Error("Your browser could not prepare a page for OCR.");
        await page.render({ canvasContext: context, viewport }).promise;
        text = (await ocrWorker.recognize(canvas)).data.text;
        canvas.width = 0;
        canvas.height = 0;
      }

      pageTexts.push(text);
      page.cleanup();
    }
  } finally {
    if (ocrWorker) await ocrWorker.terminate();
    await loadingTask.destroy();
  }

  notify(onProgress, "complete", pageCount, pageCount);
  return { text: pageTexts.join("\n"), pageCount, pageCountUsedOcr };
}
