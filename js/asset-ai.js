(function (global) {
  const NotaryApp = global.NotaryApp || (global.NotaryApp = {});
  const { cleanText, removeVietnameseTones } = NotaryApp.utils;

  const LEGACY_AI_CONFIG_KEY = "notary_ai_config_v1";

  const ASSET_CATEGORIES = {
    nha_dat: "Nhà đất / QSDĐ",
    chung_cu: "Căn hộ chung cư",
    oto: "Xe ô tô",
    xe_may: "Xe mô tô / Xe máy",
    tai_san_khac: "Tài sản khác"
  };

  // Runtime AI state sourced strictly from .env (never persisted in localStorage)
  const envState = {
    source: "none", // "none" | "server-env" | "client-env"
    hasKey: false,
    apiKey: "",
    model: "gemini-3.8-flash"
  };

  try {
    localStorage.removeItem(LEGACY_AI_CONFIG_KEY);
  } catch (e) {}

  function parseEnvText(raw) {
    const out = {};
    String(raw || "").split(/\r?\n/).forEach(line => {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) return;
      const eqIdx = trimmed.indexOf("=");
      if (eqIdx === -1) return;
      const key = trimmed.slice(0, eqIdx).trim();
      let val = trimmed.slice(eqIdx + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      out[key] = val;
    });
    return out;
  }

  function applyClientEnvText(rawText) {
    const parsed = parseEnvText(rawText);
    const key = cleanText(parsed.GEMINI_API_KEY || "");
    const model = cleanText(parsed.GEMINI_MODEL || "");
    if (model) envState.model = model;
    if (key) {
      envState.source = "client-env";
      envState.hasKey = true;
      envState.apiKey = key;
    } else {
      envState.source = "none";
      envState.hasKey = false;
      envState.apiKey = "";
    }
    return getEnvStatus();
  }

  async function initEnvConfig() {
    if (typeof fetch !== "function" || !global.__HAS_AI_SERVER__) {
      return getEnvStatus();
    }

    // Read .env via server.js proxy so API key never reaches browser
    try {
      const resp = await fetch("/api/ai-status", { cache: "no-store" });
      if (resp.ok) {
        const data = await resp.json();
        if (data && data.source === "server-env") {
          envState.source = "server-env";
          envState.hasKey = Boolean(data.hasEnvKey);
          envState.apiKey = "";
          if (data.model) envState.model = data.model;
          return getEnvStatus();
        }
      }
    } catch (e) {}

    return getEnvStatus();
  }

  async function loadEnvFromFile(file) {
    if (!file) return getEnvStatus();
    const txt = await file.text();
    return applyClientEnvText(txt);
  }

  function setModelOverride(model) {
    const clean = cleanText(model);
    if (clean) envState.model = clean;
  }

  function getEnvStatus() {
    return {
      source: envState.source,
      hasKey: envState.hasKey,
      model: envState.model
    };
  }

  function fileToBase64(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = String(reader.result || "");
        const commaIdx = result.indexOf(",");
        if (commaIdx === -1) {
          reject(new Error("Không đọc được dữ liệu ảnh."));
          return;
        }
        const isPdf = blob && (blob.type === "application/pdf" || /\.pdf$/i.test(blob.name || ""));
        resolve({
          mimeType: isPdf ? "application/pdf" : (blob.type || "image/jpeg"),
          base64: result.slice(commaIdx + 1)
        });
      };
      reader.onerror = () => reject(new Error("Lỗi đọc file ảnh."));
      reader.readAsDataURL(blob);
    });
  }

  function detectCategoryLocal(text) {
    const norm = removeVietnameseTones(text);
    if (/\b(?:can ho|chung cu|nha chung cu|tang \d+.*toa)\b/i.test(norm)) {
      return "chung_cu";
    }
    if (/\b(?:quyen su dung dat|qsdd|gcn|so do|thua dat|to ban do|nha o|dat o|dat trong)\b|dien tich.*\bm2\b/i.test(norm)) {
      return "nha_dat";
    }
    if (/\b(?:xe mo to|mo to|xe may|xe gan may|hai banh)\b/i.test(norm)) {
      return "xe_may";
    }
    if (/\b(?:xe o to|o to|xe hoi|xe tai|ban tai|dau keo|ro mooc|cho ngoi|xe con)\b/i.test(norm)) {
      return "oto";
    }
    // Check standalone vehicle plate without land keywords -> default oto/xe_may heuristic
    if (/\b\d{2}[a-z]{1,2}\d?[-–]\d{3,5}/i.test(norm)) {
      return /\b\d{2}[a-z]\d[-–]/i.test(norm) ? "xe_may" : "oto";
    }
    return "tai_san_khac";
  }

  function analyzeSingleAssetLocal(segment) {
    const raw = String(segment || "").trim();
    const category = detectCategoryLocal(raw);
    const categoryLabel = ASSET_CATEGORIES[category] || ASSET_CATEGORIES.tai_san_khac;
    const fields = {};

    if (category === "nha_dat" || category === "chung_cu") {
      const gcnMatch = raw.match(/(?:số\s*phôi|số\s*hiệu|số\s*seri|GCN\s*(?:QSDĐ|QSDD|QSHNƠ)?\s*:?\s*|số\s*phát\s*hành\s*:?\s*)([A-Z]{1,3}\s*\d{5,9})/i)
        || raw.match(/\b([A-Z]{2}\s*\d{6,9})\b/);
      const soVaoSoMatch = raw.match(/(?:số cấp GCN|số vào sổ(?:\s*cấp\s*GCN)?|vào sổ)\s*:?\s*(?:GCN\s*)?([A-Z0-9./-]{3,20})/i);
      const ngayCapMatch = raw.match(/cấp ngày\s*:?\s*(\d{1,2}[/-]\d{1,2}[/-]\d{2,4})/i);
      const thuaMatch = raw.match(/thửa(?:\s*đất)?(?:\s*số)?\s*:?\s*([A-Za-z0-9.,/-]+)/i);
      const toMatch = raw.match(/tờ(?:\s*bản đồ)?(?:\s*số)?\s*:?\s*([A-Za-z0-9.,/-]+)/i);
      const dtMatch = raw.match(/diện tích\s*:?\s*([\d.,]+\s*(?:m²|m2)?)/i);
      const addrMatch = raw.match(/(?:địa chỉ(?:\s*thửa đất)?|tại)\s*:?\s*([^;\n.]+)/i);

      if (gcnMatch) fields["Số phát hành GCN"] = gcnMatch[1].replace(/\s+/g, " ").trim().toUpperCase();
      if (soVaoSoMatch) fields["Số vào sổ"] = soVaoSoMatch[1].trim();
      if (ngayCapMatch) fields["Ngày cấp"] = ngayCapMatch[1].trim();
      if (thuaMatch) fields["Thửa đất số"] = thuaMatch[1].replace(/[,.;]+$/, "").trim();
      if (toMatch) fields["Tờ bản đồ số"] = toMatch[1].replace(/[,.;]+$/, "").trim();
      if (dtMatch) {
        let dt = dtMatch[1].trim();
        if (!/m[²2]$/i.test(dt)) dt += "m²";
        fields["Diện tích"] = dt;
      }
      if (addrMatch) fields["Địa chỉ"] = addrMatch[1].trim();

      const prefix = category === "chung_cu" ? "GCN căn hộ" : "GCN QSDĐ";
      const gcnCode = fields["Số phát hành GCN"];
      const shortText = gcnCode ? `${prefix}: ${gcnCode}` : cleanText(raw.replace(/\s*\n\s*/g, " "));

      const detailParts = [];
      if (gcnCode) detailParts.push(`${prefix}: ${gcnCode}`);
      if (fields["Số vào sổ"]) detailParts.push(`số vào sổ: ${fields["Số vào sổ"]}`);
      if (fields["Ngày cấp"]) detailParts.push(`cấp ngày ${fields["Ngày cấp"]}`);
      if (fields["Thửa đất số"]) detailParts.push(`Thửa đất số: ${fields["Thửa đất số"]}`);
      if (fields["Tờ bản đồ số"]) detailParts.push(`tờ bản đồ số: ${fields["Tờ bản đồ số"]}`);
      if (fields["Diện tích"]) detailParts.push(`Diện tích: ${fields["Diện tích"]}`);
      if (fields["Địa chỉ"]) detailParts.push(`tại ${fields["Địa chỉ"]}`);

      return {
        category,
        categoryLabel,
        shortText,
        detailedText: detailParts.length ? detailParts.join(", ") : shortText,
        extractedFields: fields,
        confidence: Object.keys(fields).length >= 2 ? "Cao (Nội bộ)" : "Trung bình (Nội bộ)",
        note: "Phân tích bằng bộ nhận diện nội bộ (không dùng API AI)."
      };
    }

    if (category === "oto" || category === "xe_may") {
      const plateMatch = raw.match(/(?:biển(?:\s*số)?(?:\s*kiểm soát)?|BKS|BS)\s*:?\s*(\d{2}[A-Z]{1,2}\d?\s*[-–.]?\s*\d{3,5}(?:\.\d{2})?)/i)
        || raw.match(/\b(\d{2}[A-Z]{1,2}\d?[-–]\d{3}\.\d{2}|\d{2}[A-Z]{1,2}\d?[-–]\d{4,5})\b/i);
      const brandMatch = raw.match(/(?:nhãn hiệu|hiệu)\s*:?\s*([A-Za-z0-9À-ỹ\s-]+?)(?=[,.;\n]|số loại|màu|số khung|số máy|BKS|biển|$)/i);
      const chassisMatch = raw.match(/(?:số khung|SK)\s*:?\s*([A-Z0-9]{6,20})/i);
      const engineMatch = raw.match(/(?:số máy|SM)\s*:?\s*([A-Z0-9-]{5,20})/i);
      const regMatch = raw.match(/(?:số(?:\s*giấy)?\s*đăng\s*ký(?:\s*xe)?|đăng\s*ký\s*số|SĐK|ĐK\s*số)\s*:?\s*([A-Z0-9./-]{4,25})/i);

      if (plateMatch) fields["Biển kiểm soát"] = plateMatch[1].replace(/\s+/g, "").toUpperCase();
      if (brandMatch) fields["Nhãn hiệu"] = brandMatch[1].trim();
      if (chassisMatch) fields["Số khung"] = chassisMatch[1].trim().toUpperCase();
      if (engineMatch) fields["Số máy"] = engineMatch[1].trim().toUpperCase();
      if (regMatch) fields["Số đăng ký"] = regMatch[1].replace(/[,.;]+$/, "").trim().toUpperCase();

      const labelPrefix = category === "oto" ? "Xe ô tô" : "Xe mô tô";
      const plate = fields["Biển kiểm soát"];
      const regNo = fields["Số đăng ký"];
      const shortParts = [];
      if (plate) shortParts.push(`BKS: ${plate}`);
      if (regNo) shortParts.push(`Số ĐK: ${regNo}`);
      const shortText = shortParts.length
        ? `${labelPrefix} ${shortParts.join(", ")}`
        : cleanText(raw.replace(/\s*\n\s*/g, " "));

      const detailParts = [labelPrefix];
      if (fields["Nhãn hiệu"]) detailParts.push(`nhãn hiệu ${fields["Nhãn hiệu"]}`);
      if (plate) detailParts.push(`BKS: ${plate}`);
      if (fields["Số đăng ký"]) detailParts.push(`ĐK số: ${fields["Số đăng ký"]}`);
      if (fields["Số khung"]) detailParts.push(`SK: ${fields["Số khung"]}`);
      if (fields["Số máy"]) detailParts.push(`SM: ${fields["Số máy"]}`);

      return {
        category,
        categoryLabel,
        shortText,
        detailedText: detailParts.length > 1 ? detailParts.join(", ") : cleanText(raw.replace(/\s*\n\s*/g, " ")),
        extractedFields: fields,
        confidence: plate ? "Cao (Nội bộ)" : "Trung bình (Nội bộ)",
        note: "Phân tích phương tiện bằng bộ nhận diện nội bộ."
      };
    }

    const cleaned = cleanText(raw.replace(/\s*\n\s*/g, " "));
    return {
      category: "tai_san_khac",
      categoryLabel: ASSET_CATEGORIES.tai_san_khac,
      shortText: cleaned,
      detailedText: cleaned,
      extractedFields: cleaned ? { "Nội dung nhận diện": cleaned } : {},
      confidence: "Cơ bản (Nội bộ)",
      note: "Chưa nhận diện mẫu GCN/Xe cụ thể; giữ nội dung đã chuẩn hóa."
    };
  }

  function analyzeAssetTextLocal(rawText) {
    const text = String(rawText || "").trim();
    if (!text) return { engine: "local", assets: [] };

    // Split multiple assets if explicitly separated by "Tài sản 1/2" or blank lines or ";" between GCN/Xe
    let chunks = text.split(/(?=Tài sản\s*\d+\b)/i).map(s => s.trim()).filter(Boolean);
    if (chunks.length <= 1) {
      chunks = text.split(/\n{2,}/).map(s => s.trim()).filter(Boolean);
    }
    if (chunks.length <= 1) {
      // Check multiple lines each starting with GCN or Xe
      const lines = text.split("\n").map(s => s.trim()).filter(Boolean);
      if (lines.length > 1 && lines.every(l => /^(?:GCN|Xe\s|Quyền sử dụng|Căn hộ|Tài sản|\d+[.)])/i.test(l))) {
        chunks = lines.map(l => l.replace(/^(?:Tài sản\s*\d+\s*[:.-]?|\d+[.)]\s*)/i, "").trim());
      }
    }

    const assets = chunks.map(c => analyzeSingleAssetLocal(c.replace(/^Tài sản\s*\d+\s*[:.-]?\s*/i, "")));
    return { engine: "local", assets };
  }

  function buildGeminiPrompt(extraText) {
    return [
      "Bạn là trợ lý chuyên nghiệp của Văn phòng Công chứng tại Việt Nam.",
      "Hãy phân tích kỹ hình ảnh giấy tờ tài sản (Sổ đỏ / GCN QSDĐ, Giấy đăng ký xe ô tô/mô tô, Hợp đồng, Giấy tờ tài sản...) và/hoặc đoạn văn bản dưới đây để NHẬN BIẾT TÀI SẢN là gì và trích xuất thông tin chuẩn xác để ghi vào Sổ công chứng.",
      "",
      "Yêu cầu bắt buộc:",
      "1. Tự nhận biết đúng loại tài sản: 'nha_dat' (Nhà đất / Quyền sử dụng đất), 'chung_cu' (Căn hộ chung cư), 'oto' (Xe ô tô), 'xe_may' (Xe mô tô/xe máy), hoặc 'tai_san_khac'.",
      "2. Nếu trong ảnh hoặc văn bản có NHIỀU tài sản (ví dụ nhiều thửa đất/GCN hoặc nhiều xe), tách thành nhiều phần tử trong mảng `assets`.",
      "3. `shortText`: ghi cực kỳ ngắn gọn chuẩn sổ công chứng theo đúng quy tắc sau:",
      "   - Với Nhà đất / Căn hộ: CHỈ lấy Số phôi GCN (ví dụ: `GCN QSDĐ: AA 89263305`).",
      "   - Với Xe ô tô / Xe mô tô: CHỈ lấy Biển kiểm soát (BKS) và Số đăng ký xe (ví dụ: `Xe ô tô BKS: 77A-123.45, Số ĐK: 77012345`).",
      "4. `detailedText`: ghi đầy đủ thông tin cốt lõi theo chuẩn công chứng (ví dụ: `GCN QSDĐ: AA 89263305, số vào sổ: GCN CH8655, cấp ngày 29/05/2026, Thửa đất số 196, tờ bản đồ số 198, diện tích 125,5m² tại ...` hoặc `Xe ô tô TOYOTA VIOS, BKS: 77A-123.45, Số ĐK: ..., SK: ..., SM: ...`).",
      "5. Chỉ trả về đúng JSON hợp lệ theo schema sau (không kèm markdown):",
      "{",
      '  "assets": [',
      "    {",
      '      "category": "nha_dat | chung_cu | oto | xe_may | tai_san_khac",',
      '      "categoryLabel": "Tên loại tài sản bằng tiếng Việt",',
      '      "shortText": "Chuỗi ngắn gọn",',
      '      "detailedText": "Chuỗi đầy đủ thông tin tài sản",',
      '      "extractedFields": { "Tên trường": "Giá trị" },',
      '      "confidence": "Cao | Trung bình",',
      '      "note": "Giải thích ngắn AI nhận diện được đây là tài sản gì"',
      "    }",
      "  ]",
      "}",
      extraText ? `\nVăn bản bổ sung cần phân tích:\n${extraText}` : ""
    ].filter(Boolean).join("\n");
  }

  async function analyzeAssetWithGemini({ imageBlob, text }) {
    if (!envState.hasKey) {
      throw new Error("Chưa có GEMINI_API_KEY trong file .env.");
    }

    const prompt = buildGeminiPrompt(text);
    const model = envState.model || "gemini-3.8-flash";
    let imageData = null;
    if (imageBlob) {
      imageData = await fileToBase64(imageBlob);
    }

    let data;
    if (envState.source === "server-env") {
      const resp = await fetch("/api/gemini/analyze-asset", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model,
          prompt,
          mimeType: imageData ? imageData.mimeType : null,
          imageBase64: imageData ? imageData.base64 : null
        })
      });
      const json = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        throw new Error(json.error || `Server AI lỗi HTTP ${resp.status}`);
      }
      data = json.data;
    } else {
      const parts = [{ text: prompt }];
      if (imageData) {
        parts.push({
          inline_data: {
            mime_type: imageData.mimeType,
            data: imageData.base64
          }
        });
      }
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
      const resp = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": envState.apiKey
        },
        body: JSON.stringify({
          contents: [{ parts }],
          generationConfig: {
            temperature: 0.1,
            responseMimeType: "application/json"
          }
        })
      });
      if (!resp.ok) {
        let errMsg = `HTTP ${resp.status}`;
        try {
          const errJson = await resp.json();
          if (errJson && errJson.error && errJson.error.message) {
            errMsg = errJson.error.message;
          }
        } catch (e) {}
        throw new Error("Gemini AI lỗi: " + errMsg);
      }
      data = await resp.json();
    }

    const rawOut = data &&
      data.candidates &&
      data.candidates[0] &&
      data.candidates[0].content &&
      data.candidates[0].content.parts &&
      data.candidates[0].content.parts.map(p => p.text || "").join("");

    if (!rawOut) {
      throw new Error("AI không trả về dữ liệu phân tích.");
    }

    const jsonCleaned = rawOut.replace(/^```json\s*/i, "").replace(/```$/i, "").trim();
    const parsed = JSON.parse(jsonCleaned);
    const list = Array.isArray(parsed.assets) ? parsed.assets : [];

    return {
      engine: "gemini",
      model,
      assets: list.map(item => ({
        category: ASSET_CATEGORIES[item.category] ? item.category : "tai_san_khac",
        categoryLabel: item.categoryLabel || ASSET_CATEGORIES[item.category] || ASSET_CATEGORIES.tai_san_khac,
        shortText: cleanText(item.shortText || item.detailedText || ""),
        detailedText: cleanText(item.detailedText || item.shortText || ""),
        extractedFields: (item.extractedFields && typeof item.extractedFields === "object") ? item.extractedFields : {},
        confidence: item.confidence || "Cao (Gemini AI)",
        note: cleanText(item.note || "")
      })).filter(a => a.shortText || a.detailedText)
    };
  }

  async function analyzeAssetSmart({ imageBlob, pdfInfo, text, onProgress }) {
    const isPdf = Boolean(
      imageBlob && NotaryApp.pdf && NotaryApp.pdf.isPdfFile(imageBlob)
    );

    let extractedPdf = pdfInfo || null;
    if (isPdf && !extractedPdf) {
      extractedPdf = await NotaryApp.pdf.extractPdfContent(imageBlob, { onProgress });
    }

    // 1. If Gemini API Key is loaded from .env, use Multimodal AI (Vision / PDF + NLP)
    if (envState.hasKey) {
      if (isPdf) {
        if (typeof onProgress === "function") {
          onProgress("Đang gửi file PDF tài sản cho Gemini AI phân tích...");
        }
        // Send PDF directly if <= 14 MB; otherwise send extracted text or page 1 image
        if (imageBlob.size <= 14 * 1024 * 1024) {
          const hintText = [cleanText(text), extractedPdf && !extractedPdf.isScannedPdf ? extractedPdf.text : ""]
            .filter(Boolean)
            .join("\n");
          return await analyzeAssetWithGemini({ imageBlob, text: hintText });
        }
        if (extractedPdf && !extractedPdf.isScannedPdf && extractedPdf.text) {
          return await analyzeAssetWithGemini({ imageBlob: null, text: [cleanText(text), extractedPdf.text].filter(Boolean).join("\n") });
        }
        if (extractedPdf && extractedPdf.pageBlobs && extractedPdf.pageBlobs[0]) {
          return await analyzeAssetWithGemini({ imageBlob: extractedPdf.pageBlobs[0], text });
        }
      }

      if (typeof onProgress === "function") {
        onProgress(imageBlob ? "Đang gửi ảnh tài sản cho Gemini AI nhận diện..." : "Đang gửi mô tả cho Gemini AI phân tích...");
      }
      return await analyzeAssetWithGemini({ imageBlob, text });
    }

    // 2. Fallback when .env has no API Key: PDF text / OCR + Local Asset Analyzer
    let combinedText = cleanText(text);
    if (isPdf && extractedPdf) {
      if (extractedPdf.text) {
        combinedText = [combinedText, extractedPdf.text].filter(Boolean).join("\n");
      }
      if (extractedPdf.isScannedPdf && extractedPdf.pageBlobs && extractedPdf.pageBlobs.length) {
        if (!NotaryApp.scanner || typeof NotaryApp.scanner.runImageOcr !== "function") {
          throw new Error("Không tìm thấy module OCR để đọc PDF scan.");
        }
        const ocrPages = [];
        for (let i = 0; i < extractedPdf.pageBlobs.length; i++) {
          const pageNo = i + 1;
          const total = extractedPdf.pageBlobs.length;
          const ocrText = await NotaryApp.scanner.runImageOcr(extractedPdf.pageBlobs[i], m => {
            if (m && typeof m.progress === "number" && typeof onProgress === "function") {
              onProgress(`PDF scan: đang quét OCR trang ${pageNo}/${total} (${Math.round(m.progress * 100)}%)...`);
            }
          });
          if (ocrText) ocrPages.push(ocrText);
        }
        combinedText = [combinedText, ocrPages.join("\n")].filter(Boolean).join("\n");
      }
    } else if (imageBlob) {
      if (!NotaryApp.scanner || typeof NotaryApp.scanner.runImageOcr !== "function") {
        throw new Error("Không tìm thấy module OCR.");
      }
      if (typeof onProgress === "function") {
        onProgress("Chưa có GEMINI_API_KEY trong .env — đang quét OCR ảnh bằng Tesseract...");
      }
      const ocrText = await NotaryApp.scanner.runImageOcr(imageBlob, m => {
        if (m && typeof m.progress === "number" && typeof onProgress === "function") {
          onProgress(`Đang quét OCR ảnh giấy tờ (${Math.round(m.progress * 100)}%)...`);
        }
      });
      combinedText = [combinedText, ocrText].filter(Boolean).join("\n");
    }

    if (typeof onProgress === "function") {
      onProgress("Đang phân tích & nhận diện loại tài sản...");
    }
    const result = analyzeAssetTextLocal(combinedText);
    result.rawOcrText = combinedText;
    return result;
  }

  NotaryApp.assetAI = {
    ASSET_CATEGORIES,
    parseEnvText,
    applyClientEnvText,
    initEnvConfig,
    loadEnvFromFile,
    setModelOverride,
    getEnvStatus,
    detectCategoryLocal,
    analyzeSingleAssetLocal,
    analyzeAssetTextLocal,
    analyzeAssetWithGemini,
    analyzeAssetSmart
  };
})(window);
