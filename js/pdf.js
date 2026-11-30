(function (global) {
  const NotaryApp = global.NotaryApp || (global.NotaryApp = {});

  const PDFJS_CDN = "https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js";
  const PDFJS_WORKER_CDN = "https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js";

  let pdfjsPromise = null;

  function loadPdfJs() {
    if (global.pdfjsLib) return Promise.resolve(global.pdfjsLib);
    if (pdfjsPromise) return pdfjsPromise;

    pdfjsPromise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = PDFJS_CDN;
      script.async = true;
      script.onload = () => {
        if (global.pdfjsLib) {
          try {
            if (global.location && /^https?:$/i.test(global.location.protocol)) {
              global.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER_CDN;
            }
          } catch (e) {}
          resolve(global.pdfjsLib);
        } else {
          reject(new Error("Không khởi tạo được thư viện PDF.js."));
        }
      };
      script.onerror = () => {
        pdfjsPromise = null;
        reject(new Error("Không tải được thư viện đọc PDF (kiểm tra kết nối mạng)."));
      };
      document.head.appendChild(script);
    });

    return pdfjsPromise;
  }

  function isPdfFile(file) {
    if (!file) return false;
    if (file.type === "application/pdf") return true;
    return /\.pdf$/i.test(file.name || "");
  }

  function reconstructLinesFromTextContent(textContent) {
    const items = (textContent && textContent.items) || [];
    if (!items.length) return "";

    const positioned = items
      .filter(it => it && typeof it.str === "string" && it.str.length > 0)
      .map(it => {
        const tx = it.transform || [1, 0, 0, 1, 0, 0];
        return {
          str: it.str,
          x: tx[4] || 0,
          y: tx[5] || 0,
          w: it.width || 0
        };
      });

    if (!positioned.length) return "";

    // Sort top-to-bottom (descending Y), then left-to-right (ascending X)
    positioned.sort((a, b) => {
      if (Math.abs(b.y - a.y) > 4) return b.y - a.y;
      return a.x - b.x;
    });

    const lines = [];
    let currentLine = [];
    let currentY = positioned[0].y;

    positioned.forEach(item => {
      if (Math.abs(item.y - currentY) > 4.5) {
        if (currentLine.length) lines.push(currentLine);
        currentLine = [item];
        currentY = item.y;
      } else {
        currentLine.push(item);
      }
    });
    if (currentLine.length) lines.push(currentLine);

    return lines
      .map(lineItems => {
        lineItems.sort((a, b) => a.x - b.x);
        let out = "";
        let prevEnd = null;
        lineItems.forEach(it => {
          const text = it.str;
          if (!text.trim()) {
            if (out && !out.endsWith(" ")) out += " ";
            return;
          }
          if (prevEnd !== null) {
            const gap = it.x - prevEnd;
            if (gap > 18) out += "\t";
            else if (gap > 2 && !out.endsWith(" ") && !out.endsWith("\t")) out += " ";
          }
          out += text;
          prevEnd = it.x + it.w;
        });
        return out.replace(/[ \t]+$/g, "").trim();
      })
      .filter(Boolean)
      .join("\n");
  }

  async function renderPageToBlob(page, scale) {
    const viewport = page.getViewport({ scale: scale || 1.6 });
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);

    await page.render({ canvasContext: ctx, viewport }).promise;

    return new Promise((resolve, reject) => {
      canvas.toBlob(
        blob => {
          if (blob) resolve(blob);
          else reject(new Error("Không chuyển được trang PDF thành ảnh."));
        },
        "image/jpeg",
        0.9
      );
    });
  }

  async function extractPdfContent(file, options) {
    const opts = Object.assign({
      maxTextPages: 15,
      maxRenderPages: 5,
      renderScale: 1.7,
      onProgress: null
    }, options || {});

    const notify = msg => {
      if (typeof opts.onProgress === "function") opts.onProgress(msg);
    };

    notify("Đang tải trình đọc PDF...");
    const pdfjsLib = await loadPdfJs();
    const buf = await file.arrayBuffer();

    const useWorker = Boolean(global.location && /^https?:$/i.test(global.location.protocol));
    let pdfDoc;
    try {
      pdfDoc = await pdfjsLib.getDocument({ data: buf, disableWorker: !useWorker }).promise;
    } catch (e) {
      pdfDoc = await pdfjsLib.getDocument({ data: buf, disableWorker: true }).promise;
    }

    const totalPages = pdfDoc.numPages || 1;
    const textPagesLimit = Math.min(totalPages, opts.maxTextPages);
    const pageTexts = [];

    for (let p = 1; p <= textPagesLimit; p++) {
      notify(`Đang đọc text trang ${p}/${textPagesLimit} của file PDF...`);
      const page = await pdfDoc.getPage(p);
      const tc = await page.getTextContent();
      const txt = reconstructLinesFromTextContent(tc);
      if (txt) pageTexts.push(txt);
    }

    const fullText = pageTexts.join("\n\n").trim();
    const meaningfulChars = fullText.replace(/\s+/g, "").length;
    const isScannedPdf = meaningfulChars < 30;

    // Always render page 1 for visual preview; render up to maxRenderPages if scanned PDF
    const renderLimit = isScannedPdf ? Math.min(totalPages, opts.maxRenderPages) : 1;
    const pageBlobs = [];
    for (let p = 1; p <= renderLimit; p++) {
      notify(
        isScannedPdf
          ? `PDF dạng scan — đang kết xuất trang ${p}/${renderLimit} để quét...`
          : "Đang tạo ảnh xem trước trang 1 PDF..."
      );
      const page = await pdfDoc.getPage(p);
      const blob = await renderPageToBlob(page, isScannedPdf ? opts.renderScale : 1.1);
      pageBlobs.push(blob);
    }

    const previewUrl = pageBlobs[0] ? URL.createObjectURL(pageBlobs[0]) : null;

    return {
      numPages: totalPages,
      text: fullText,
      isScannedPdf,
      previewUrl,
      pageBlobs
    };
  }

  NotaryApp.pdf = {
    isPdfFile,
    loadPdfJs,
    reconstructLinesFromTextContent,
    extractPdfContent
  };
})(window);
