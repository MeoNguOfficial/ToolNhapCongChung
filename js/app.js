(function (global) {
  const NotaryApp = global.NotaryApp;
  const { TABLE_HEADERS, utils, pdf, scanner, assetAI, excel } = NotaryApp;
  const {
    toUpperVi,
    cleanText,
    removeVietnameseTones,
    escapeHtml,
    highlightText,
    parseMoneyNumber,
    formatMoneyDisplay,
    showToast,
    triggerDownload,
    maskFixed
  } = utils;

  const STORAGE_KEY = "notary_records_v2";
  const META_KEY = "notary_meta_v2";

  let records = [];
  let meta = {};
  let editingIndex = null;
  let contextRecordIndex = null;

  let currentScannerMode = "paste"; // paste | image | qr
  let currentOcrImageUrl = null;
  let assetAiBlob = null;
  let assetAiImageUrl = null;
  let assetAiPdfInfo = null;
  let lastAssetAiResult = null;

  // Privacy Mode: hidden by default to protect sensitive client/asset/fee info
  const sectionReveal = {
    scanner: false,
    persons: false,
    assets: false,
    fees: false,
    previews: false,
    table: false
  };
  const revealedRowIndices = new Set();

  function isSectionHidden(sectionKey) {
    return !sectionReveal[sectionKey];
  }

  function isRowHidden(idx) {
    return isSectionHidden("table") && !revealedRowIndices.has(idx);
  }

  function loadInitialStorage() {
    try {
      records = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
      meta = JSON.parse(localStorage.getItem(META_KEY) || "{}");
    } catch (err) {
      records = [];
      meta = {};
    }
  }

  function saveStorage() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(records));
    } catch (e) {
      console.warn("Không thể lưu localStorage:", e);
    }
  }

  // --- Modal Management (Add/Edit + PDF Reader) ---
  let pdfReaderImageUrl = null;
  let lastPdfReaderFile = null;

  function syncBodyModalLock() {
    const recOpen = !document.getElementById("recordModalBackdrop").classList.contains("section-hidden");
    const pdfOpen = !document.getElementById("pdfReaderModalBackdrop").classList.contains("section-hidden");
    document.body.classList.toggle("modal-open", recOpen || pdfOpen);
  }

  function openRecordModal(titleText) {
    const backdrop = document.getElementById("recordModalBackdrop");
    const titleEl = document.getElementById("modalTitle");
    const bodyEl = document.getElementById("recordModalBody");
    if (titleEl && titleText) titleEl.textContent = titleText;
    backdrop.classList.remove("section-hidden");
    if (bodyEl) bodyEl.scrollTop = 0;
    syncBodyModalLock();
  }

  function closeRecordModal() {
    document.getElementById("recordModalBackdrop").classList.add("section-hidden");
    syncBodyModalLock();
  }

  function openAddModal() {
    initFormDefaults();
    openRecordModal("Thêm hồ sơ công chứng mới");
    setTimeout(() => {
      const inp = document.getElementById("soCongChung");
      if (inp) inp.focus();
    }, 40);
  }

  function openPdfReaderModal() {
    document.getElementById("pdfReaderModalBackdrop").classList.remove("section-hidden");
    syncBodyModalLock();
  }

  function closePdfReaderModal() {
    document.getElementById("pdfReaderModalBackdrop").classList.add("section-hidden");
    syncBodyModalLock();
  }

  function setPdfReaderActionButtons(enabled) {
    ["btnCopyPdfText", "btnPdfToUchiForm", "btnPdfToAssetAi"].forEach(id => {
      const btn = document.getElementById(id);
      if (btn) btn.disabled = !enabled;
    });
  }

  async function handlePdfReaderFile(file) {
    if (!file) return;
    if (!pdf || !pdf.isPdfFile(file)) {
      showToast("Vui lòng chọn đúng định dạng file .pdf");
      return;
    }

    lastPdfReaderFile = file;
    const progressWrap = document.getElementById("pdfReaderProgressWrap");
    const progressBar = document.getElementById("pdfReaderProgressBar");
    const progressText = document.getElementById("pdfReaderProgressText");
    const resultWrap = document.getElementById("pdfReaderResultWrap");
    const thumbEl = document.getElementById("pdfReaderThumb");
    const metaEl = document.getElementById("pdfReaderMeta");
    const outputEl = document.getElementById("pdfReaderOutput");
    const includeMarkers = document.getElementById("optPdfPageMarkers").checked;

    progressWrap.classList.remove("section-hidden");
    progressBar.style.width = "6%";
    progressText.textContent = "Đang đọc file PDF...";
    setPdfReaderActionButtons(false);

    if (pdfReaderImageUrl) {
      URL.revokeObjectURL(pdfReaderImageUrl);
      pdfReaderImageUrl = null;
    }

    try {
      const res = await pdf.extractPdfContent(file, {
        maxTextPages: 50,
        maxRenderPages: 8,
        includePageMarkers: includeMarkers,
        onProgress: (msg, pct) => {
          progressText.textContent = msg;
          if (typeof pct === "number") progressBar.style.width = Math.max(6, pct) + "%";
        }
      });

      resultWrap.classList.remove("section-hidden");
      if (res.previewUrl) {
        pdfReaderImageUrl = res.previewUrl;
        thumbEl.src = res.previewUrl;
      }

      if (!res.isScannedPdf && res.text) {
        progressBar.style.width = "100%";
        progressText.textContent = `Hoàn tất! Đọc trực tiếp text từ ${res.numPages} trang PDF.`;
        metaEl.textContent = `${file.name} • ${res.numPages} trang (PDF có text)`;
        outputEl.value = res.text;
        setPdfReaderActionButtons(true);
        showToast(`Đã lấy text từ file PDF (${res.numPages} trang)!`);
        return;
      }

      // Scanned PDF: run OCR across rendered pages
      const ocrPages = [];
      for (let i = 0; i < res.pageBlobs.length; i++) {
        const pageNo = i + 1;
        const total = res.pageBlobs.length;
        const pageText = await scanner.runImageOcr(res.pageBlobs[i], m => {
          if (m && typeof m.progress === "number") {
            const pct = Math.round(((i + m.progress) / total) * 100);
            progressBar.style.width = Math.max(8, pct) + "%";
            progressText.textContent = `PDF dạng scan — đang quét OCR trang ${pageNo}/${total} (${Math.round(m.progress * 100)}%)...`;
          }
        });
        if (pageText) {
          ocrPages.push(includeMarkers ? `--- Trang ${pageNo}/${res.numPages} (OCR) ---\n${pageText}` : pageText);
        }
      }

      const combined = ocrPages.join("\n\n").trim();
      progressBar.style.width = "100%";
      progressText.textContent = `Đã quét OCR xong ${res.pageBlobs.length}/${res.numPages} trang PDF scan!`;
      metaEl.textContent = `${file.name} • ${res.numPages} trang (PDF scan OCR)`;
      outputEl.value = combined;
      setPdfReaderActionButtons(Boolean(combined));
      showToast(combined ? "Đã quét text từ PDF scan!" : "Không trích xuất được chữ từ file PDF này.");
    } catch (err) {
      progressBar.style.width = "0%";
      progressText.textContent = "Lỗi đọc PDF: " + err.message;
      showToast("Lỗi đọc PDF: " + err.message);
    }
  }

  // --- Form Dynamic Sub-items ---
  function refreshLabels(containerId, prefix) {
    const container = document.getElementById(containerId);
    if (!container) return;
    Array.from(container.children).forEach((el, i) => {
      const span = el.querySelector(".sub-item-top span");
      if (span) span.textContent = prefix + " #" + (i + 1);
    });
  }

  function formatSingleBank(name, branch, rep) {
    const n = cleanText(name);
    const b = cleanText(branch);
    const r = cleanText(rep);
    const line1 = [n, b].filter(Boolean).join(" ");
    const lines = [];
    if (line1) lines.push(line1);
    if (r) lines.push(r);
    return lines.join("\n");
  }

  function buildBanksString() {
    return formatSingleBank(
      document.getElementById("bankName").value,
      document.getElementById("bankBranch").value,
      document.getElementById("bankRep").value
    );
  }

  function getCurrentPersonsData() {
    const items = document.querySelectorAll(".person-item");
    const list = [];
    items.forEach(item => {
      const type = item.querySelector(".p-type").value;
      const name = toUpperVi(cleanText(item.querySelector(".p-name").value));
      const code = cleanText(item.querySelector(".p-code").value);
      const address = cleanText(item.querySelector(".p-addr").value);
      if (name || code || address) {
        list.push({ type, name, code, address });
      }
    });
    return list;
  }

  function buildAssetsString() {
    const items = document.querySelectorAll(".asset-item");
    const list = [];
    items.forEach(item => {
      const t = cleanText(item.querySelector(".a-text").value);
      if (t) list.push(t);
    });
    return list.join("\n");
  }

  function updatePreviews() {
    const pBox = document.getElementById("previewPersons");
    const aBox = document.getElementById("previewAssets");
    const bBox = document.getElementById("previewBanks");
    const masked = isSectionHidden("previews");

    if (pBox) {
      const html = excel.buildPersonsHtml(getCurrentPersonsData(), false, masked);
      if (html) pBox.innerHTML = html;
      else pBox.textContent = "(Chưa có dữ liệu)";
    }
    if (aBox) {
      const rawAssets = buildAssetsString();
      if (!rawAssets) {
        aBox.textContent = "(Chưa có dữ liệu)";
      } else {
        aBox.textContent = masked ? maskFixed(rawAssets, "•••••••• (đang ẩn bảo mật)") : rawAssets;
      }
    }
    if (bBox) bBox.textContent = buildBanksString() || "(Chưa có dữ liệu)";
  }

  function applySectionMasking() {
    const hideScanner = isSectionHidden("scanner");
    ["scanPasteArea", "ocrResultText", "qrCccdInput"].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.classList.toggle("privacy-masked-input", hideScanner);
    });
    const ocrThumb = document.getElementById("ocrThumb");
    if (ocrThumb) ocrThumb.classList.toggle("privacy-masked-blur", hideScanner);
    const scanSummary = document.getElementById("scanSummary");
    if (scanSummary) scanSummary.classList.toggle("privacy-masked-blur", hideScanner);

    const hidePersons = isSectionHidden("persons");
    document.querySelectorAll("#personsContainer .p-name, #personsContainer .p-code, #personsContainer .p-addr").forEach(el => {
      el.classList.toggle("privacy-masked-input", hidePersons);
    });

    const hideAssets = isSectionHidden("assets");
    document.querySelectorAll("#assetsContainer .a-text").forEach(el => {
      el.classList.toggle("privacy-masked-input", hideAssets);
    });
    const assetAiText = document.getElementById("assetAiTextInput");
    if (assetAiText) assetAiText.classList.toggle("privacy-masked-input", hideAssets);
    const assetAiThumb = document.getElementById("assetAiThumb");
    if (assetAiThumb) assetAiThumb.classList.toggle("privacy-masked-blur", hideAssets);
    const assetAiResult = document.getElementById("assetAiResultBox");
    if (assetAiResult) assetAiResult.classList.toggle("privacy-masked-blur", hideAssets);

    const hideFees = isSectionHidden("fees");
    ["thuLao", "phiCongChung", "ghiChu"].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.classList.toggle("privacy-masked-input", hideFees);
    });
  }

  function applyPrivacyUI() {
    const allVisible = Object.values(sectionReveal).every(Boolean);
    const globalBtn = document.getElementById("btnToggleGlobalPrivacy");
    if (globalBtn) {
      globalBtn.textContent = allVisible
        ? "🔓 Đang hiện toàn bộ (Bấm để ẩn)"
        : "🔒 Bảo mật: Đang ẩn (Hiện tất cả)";
      globalBtn.classList.toggle("btn-privacy-off", allVisible);
      globalBtn.classList.toggle("btn-privacy-active", !allVisible);
    }

    document.querySelectorAll(".privacy-toggle-btn[data-privacy-section]").forEach(btn => {
      const key = btn.dataset.privacySection;
      const hidden = isSectionHidden(key);
      let labelBase = "";
      if (key === "scanner") labelBase = " vùng quét";
      else if (key === "table") labelBase = " bảng";
      btn.textContent = hidden ? `👁️ Hiện${labelBase}` : `🙈 Ẩn${labelBase}`;
      btn.classList.toggle("is-hidden-state", hidden);
      btn.classList.toggle("is-visible-state", !hidden);
    });

    applySectionMasking();
    updatePreviews();
    renderTable();
  }

  function toggleSectionPrivacy(sectionKey) {
    if (!(sectionKey in sectionReveal)) return;
    sectionReveal[sectionKey] = !sectionReveal[sectionKey];
    if (sectionKey === "table" && !sectionReveal.table) {
      revealedRowIndices.clear();
    }
    applyPrivacyUI();
  }

  function toggleGlobalPrivacy() {
    const allVisible = Object.values(sectionReveal).every(Boolean);
    const nextState = !allVisible;
    Object.keys(sectionReveal).forEach(k => {
      sectionReveal[k] = nextState;
    });
    if (!nextState) {
      revealedRowIndices.clear();
    }
    applyPrivacyUI();
    showToast(nextState ? "Đã HIỆN toàn bộ thông tin." : "Đã BẬT chế độ bảo mật — ẩn toàn bộ thông tin nhạy cảm.");
  }

  function applyPersonTypeUI(div) {
    const type = div.querySelector(".p-type").value;
    const lblName = div.querySelector(".lbl-name");
    const lblCode = div.querySelector(".lbl-code");
    const lblAddr = div.querySelector(".lbl-addr");
    const inpName = div.querySelector(".p-name");
    const inpCode = div.querySelector(".p-code");
    const inpAddr = div.querySelector(".p-addr");

    if (type === "company") {
      lblName.textContent = "Tên Doanh nghiệp / Công ty (luôn IN HOA)";
      inpName.placeholder = "VD: CÔNG TY CỔ PHẦN ĐẦU TƯ GIÁO DỤC QUỐC TẾ T&H";
      lblCode.textContent = "Mã số thuế (MST)";
      inpCode.placeholder = "VD: 4101625598";
      lblAddr.textContent = "Địa chỉ Công ty";
      inpAddr.placeholder = "VD: 06 Bùi Tư Toàn, phường Quy Nhơn Nam, tỉnh Gia Lai";
    } else {
      lblName.textContent = "Họ và tên Cá nhân (luôn IN HOA)";
      inpName.placeholder = "VD: HỒ TẤN XUYÊN";
      lblCode.textContent = "Số CCCD / CMND / Hộ chiếu";
      inpCode.placeholder = "VD: 093094007502";
      lblAddr.textContent = "Nơi thường trú";
      inpAddr.placeholder = "VD: xã Phương Bình, thành phố Cần Thơ";
    }
  }

  function addPerson(data) {
    const info = data || { type: "individual", name: "", code: "", address: "" };
    const container = document.getElementById("personsContainer");
    const idx = container.children.length + 1;
    const div = document.createElement("div");
    div.className = "sub-item person-item";

    const top = document.createElement("div");
    top.className = "sub-item-top";

    const topLeft = document.createElement("div");
    topLeft.className = "sub-item-top-left";

    const titleSpan = document.createElement("span");
    titleSpan.textContent = "Người #" + idx;

    const typeSelect = document.createElement("select");
    typeSelect.className = "type-select p-type";
    typeSelect.innerHTML = `
      <option value="individual">Loại: Cá nhân</option>
      <option value="company">Loại: Doanh nghiệp / Công ty</option>
    `;
    typeSelect.value = info.type === "company" ? "company" : "individual";

    topLeft.appendChild(titleSpan);
    topLeft.appendChild(typeSelect);
    top.appendChild(topLeft);

    if (container.children.length > 0) {
      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "btn btn-danger btn-small";
      delBtn.textContent = "Xóa";
      delBtn.addEventListener("click", function () {
        div.remove();
        refreshLabels("personsContainer", "Người");
        updatePreviews();
      });
      top.appendChild(delBtn);
    }

    const grid = document.createElement("div");
    grid.className = "grid-3";
    grid.innerHTML = `
      <div class="field">
        <label class="lbl-name">Họ và tên</label>
        <input type="text" class="p-name upper-name" />
      </div>
      <div class="field">
        <label class="lbl-code">Số CCCD</label>
        <input type="text" class="p-code" />
      </div>
      <div class="field">
        <label class="lbl-addr">Nơi thường trú</label>
        <input type="text" class="p-addr" />
      </div>
    `;

    const inpName = grid.querySelector(".p-name");
    const inpCode = grid.querySelector(".p-code");
    const inpAddr = grid.querySelector(".p-addr");

    inpName.value = toUpperVi(info.name || "");
    inpCode.value = info.code || "";
    inpAddr.value = info.address || "";

    typeSelect.addEventListener("change", function () {
      applyPersonTypeUI(div);
      updatePreviews();
    });

    inpName.addEventListener("input", function () {
      const pos = inpName.selectionStart;
      const upper = toUpperVi(inpName.value);
      if (inpName.value !== upper) {
        inpName.value = upper;
        inpName.setSelectionRange(pos, pos);
      }
      updatePreviews();
    });

    inpCode.addEventListener("input", updatePreviews);
    inpAddr.addEventListener("input", updatePreviews);

    div.appendChild(top);
    div.appendChild(grid);
    container.appendChild(div);

    applyPersonTypeUI(div);
    refreshLabels("personsContainer", "Người");
    applySectionMasking();
    updatePreviews();
  }

  function addAsset(data) {
    const info = data || { category: "", text: "" };
    const container = document.getElementById("assetsContainer");
    const idx = container.children.length + 1;
    const div = document.createElement("div");
    div.className = "sub-item asset-item";

    const top = document.createElement("div");
    top.className = "sub-item-top";

    const topLeft = document.createElement("div");
    topLeft.className = "sub-item-top-left";

    const titleSpan = document.createElement("span");
    titleSpan.textContent = "Tài sản #" + idx;

    const catSelect = document.createElement("select");
    catSelect.className = "type-select a-category";
    catSelect.innerHTML = Object.entries(assetAI.ASSET_CATEGORIES)
      .map(([val, label]) => `<option value="${val}">Loại: ${escapeHtml(label)}</option>`)
      .join("");
    const guessedCategory = info.category || (info.text ? assetAI.detectCategoryLocal(info.text) : "nha_dat");
    catSelect.value = assetAI.ASSET_CATEGORIES[guessedCategory] ? guessedCategory : "tai_san_khac";

    topLeft.appendChild(titleSpan);
    topLeft.appendChild(catSelect);
    top.appendChild(topLeft);

    const topRight = document.createElement("div");
    topRight.className = "inline-actions";

    const aiBtn = document.createElement("button");
    aiBtn.type = "button";
    aiBtn.className = "btn btn-secondary btn-small";
    aiBtn.textContent = "🤖 AI phân tích";
    aiBtn.title = "Phân tích nội dung ô này để nhận diện loại tài sản & chuẩn hóa";
    topRight.appendChild(aiBtn);

    if (container.children.length > 0) {
      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "btn btn-danger btn-small";
      delBtn.textContent = "Xóa";
      delBtn.addEventListener("click", function () {
        div.remove();
        refreshLabels("assetsContainer", "Tài sản");
        updatePreviews();
      });
      topRight.appendChild(delBtn);
    }
    top.appendChild(topRight);

    const field = document.createElement("div");
    field.className = "field";
    const inp = document.createElement("input");
    inp.type = "text";
    inp.className = "a-text";
    inp.placeholder = "VD: GCN QSDĐ: AA 89263305 hoặc Xe ô tô BKS: 77A-123.45 (hoặc dùng nút Quét & AI ở trên)";
    inp.value = info.text || "";
    inp.addEventListener("input", updatePreviews);
    field.appendChild(inp);

    aiBtn.addEventListener("click", async function () {
      const raw = inp.value.trim();
      if (!raw) {
        document.getElementById("assetAiPanel").classList.remove("section-hidden");
        document.getElementById("assetAiTextInput").focus();
        showToast("Hãy nhập mô tả tài sản hoặc quét ảnh vào khung Quét & AI ở trên.");
        return;
      }
      aiBtn.disabled = true;
      aiBtn.textContent = "Đang phân tích...";
      try {
        const res = await assetAI.analyzeAssetSmart({ text: raw });
        if (res.assets && res.assets.length) {
          const first = res.assets[0];
          const fmt = document.getElementById("assetAiFormatMode").value;
          catSelect.value = first.category;
          inp.value = fmt === "short" ? first.shortText : first.detailedText;
          updatePreviews();
          renderAssetAiResults(res);
          showToast(`AI nhận diện: ${first.categoryLabel}`);
        }
      } catch (err) {
        showToast("Lỗi phân tích AI: " + err.message);
      } finally {
        aiBtn.disabled = false;
        aiBtn.textContent = "🤖 AI phân tích";
      }
    });

    div.appendChild(top);
    div.appendChild(field);
    container.appendChild(div);
    refreshLabels("assetsContainer", "Tài sản");
    applySectionMasking();
    updatePreviews();
  }

  function guessNextSoCongChung() {
    if (!records.length) return "";
    const last = records[records.length - 1].soCongChung || "";
    const num = parseInt(last.replace(/\D/g, ""), 10);
    return Number.isNaN(num) ? "" : String(num + 1);
  }

  function clearAssetAiState() {
    assetAiBlob = null;
    assetAiPdfInfo = null;
    lastAssetAiResult = null;
    if (assetAiImageUrl) {
      URL.revokeObjectURL(assetAiImageUrl);
      assetAiImageUrl = null;
    }
    const textInp = document.getElementById("assetAiTextInput");
    if (textInp) textInp.value = "";
    const thumbWrap = document.getElementById("assetAiThumbWrap");
    if (thumbWrap) thumbWrap.classList.add("section-hidden");
    const fileMeta = document.getElementById("assetAiFileMeta");
    if (fileMeta) {
      fileMeta.textContent = "";
      fileMeta.classList.add("section-hidden");
    }
    const statusEl = document.getElementById("assetAiStatus");
    if (statusEl) statusEl.classList.add("section-hidden");
    const resultBox = document.getElementById("assetAiResultBox");
    if (resultBox) resultBox.classList.add("section-hidden");
  }

  function initFormDefaults() {
    editingIndex = null;
    document.getElementById("editModeBadge").textContent = "Chế độ: Thêm mới";
    document.getElementById("submitBtn").textContent = "Lưu vào danh sách";
    document.getElementById("notaryForm").reset();
    syncAiConfigUI();
    clearAssetAiState();

    document.getElementById("soCongChung").value = guessNextSoCongChung();
    document.getElementById("ngayCongChung").value = meta.ngayCongChung || "05/10/2026";
    document.getElementById("congChungVien").value = meta.congChungVien || "THÁI CÔNG BÌNH";
    document.getElementById("tenChuyenVien").value = meta.tenChuyenVien || "";

    document.getElementById("personsContainer").innerHTML = "";
    document.getElementById("assetsContainer").innerHTML = "";
    addPerson({ type: "individual" });
    addAsset();
    updatePreviews();
  }

  function populateFormFromRecord(r, badgeText) {
    if (!r) return;
    document.getElementById("soCongChung").value = r.soCongChung || "";
    document.getElementById("ngayCongChung").value = r.ngayCongChung || (meta.ngayCongChung || "");
    document.getElementById("loaiHopDong").value = r.loaiHopDong || "";
    document.getElementById("congChungVien").value = r.congChungVien || (meta.congChungVien || "THÁI CÔNG BÌNH");
    document.getElementById("thuLao").value = r.thuLao || "";
    document.getElementById("phiCongChung").value = r.phiCongChung || "";
    document.getElementById("ghiChu").value = r.ghiChu || "";
    document.getElementById("tenChuyenVien").value = r.tenChuyenVien || "";

    if (r.rawBank) {
      document.getElementById("bankName").value = r.rawBank.bankName || "";
      document.getElementById("bankBranch").value = r.rawBank.bankBranch || "";
      document.getElementById("bankRep").value = r.rawBank.bankRep || "";
    } else if (r.rawBanks) {
      document.getElementById("bankName").value = r.rawBanks.bank1Name || "";
      document.getElementById("bankBranch").value = r.rawBanks.bank1Branch || "";
      document.getElementById("bankRep").value = r.rawBanks.bank1Rep || "";
    } else {
      const bankBlocks = (r.nganHang || "").split("\n---\n");
      const b1Lines = (bankBlocks[0] || "").split("\n");
      document.getElementById("bankName").value = b1Lines[0] || "";
      document.getElementById("bankBranch").value = "";
      document.getElementById("bankRep").value = b1Lines[1] || "";
    }

    document.getElementById("personsContainer").innerHTML = "";
    if (Array.isArray(r.rawPersons) && r.rawPersons.length) {
      r.rawPersons.forEach(p => addPerson({ ...p, name: toUpperVi(p.name) }));
    } else {
      const personBlocks = (r.nguoiYeuCau || "").split("\n---\n").filter(Boolean);
      if (!personBlocks.length) {
        addPerson({ type: "individual" });
      } else {
        personBlocks.forEach(block => addPerson(excel.parsePersonBlockToFormData(block)));
      }
    }

    document.getElementById("assetsContainer").innerHTML = "";
    const assetLines = (r.taiSan || "").split("\n").filter(Boolean);
    if (!assetLines.length) {
      addAsset();
    } else {
      assetLines.forEach(t => addAsset({ text: t }));
    }

    if (badgeText) {
      document.getElementById("editModeBadge").textContent = badgeText;
    }
    updatePreviews();
  }

  function handleSaveRecord(e, keepOpen) {
    if (e) e.preventDefault();
    const rawPersons = getCurrentPersonsData();

    const thuLaoNum = parseMoneyNumber(document.getElementById("thuLao").value);
    const phiCongChungNum = parseMoneyNumber(document.getElementById("phiCongChung").value);

    const record = {
      soCongChung: cleanText(document.getElementById("soCongChung").value),
      ngayCongChung: cleanText(document.getElementById("ngayCongChung").value),
      nguoiYeuCau: excel.buildPersonsString(rawPersons),
      rawPersons,
      loaiHopDong: cleanText(document.getElementById("loaiHopDong").value),
      congChungVien: cleanText(document.getElementById("congChungVien").value),
      thuLao: thuLaoNum !== null ? thuLaoNum.toLocaleString("vi-VN") : cleanText(document.getElementById("thuLao").value),
      thuLaoNum,
      phiCongChung: phiCongChungNum !== null ? phiCongChungNum.toLocaleString("vi-VN") : cleanText(document.getElementById("phiCongChung").value),
      phiCongChungNum,
      taiSan: buildAssetsString(),
      ghiChu: cleanText(document.getElementById("ghiChu").value),
      tenChuyenVien: cleanText(document.getElementById("tenChuyenVien").value),
      nganHang: buildBanksString(),
      rawBank: {
        bankName: cleanText(document.getElementById("bankName").value),
        bankBranch: cleanText(document.getElementById("bankBranch").value),
        bankRep: cleanText(document.getElementById("bankRep").value)
      }
    };

    meta = {
      ngayCongChung: record.ngayCongChung,
      congChungVien: record.congChungVien,
      tenChuyenVien: record.tenChuyenVien
    };
    try {
      localStorage.setItem(META_KEY, JSON.stringify(meta));
    } catch (err) {}

    if (editingIndex !== null) {
      records[editingIndex] = record;
      showToast("Đã cập nhật hồ sơ!");
    } else {
      records.push(record);
      showToast("Đã thêm hồ sơ vào danh sách!");
    }

    saveStorage();
    renderTable();
    initFormDefaults();
    if (keepOpen) {
      document.getElementById("modalTitle").textContent = "Thêm hồ sơ công chứng mới";
      const bodyEl = document.getElementById("recordModalBody");
      if (bodyEl) bodyEl.scrollTop = 0;
    } else {
      closeRecordModal();
    }
  }

  function editRecord(idx) {
    const r = records[idx];
    if (!r) return;
    initFormDefaults();
    editingIndex = idx;
    document.getElementById("submitBtn").textContent = "Cập nhật hồ sơ";
    populateFormFromRecord(r, "Chế độ: Đang sửa hồ sơ #" + r.soCongChung);
    openRecordModal("Sửa hồ sơ công chứng #" + (r.soCongChung || idx + 1));
  }

  function deleteRecord(idx) {
    if (!confirm("Xóa bản ghi này?")) return;
    records.splice(idx, 1);
    revealedRowIndices.clear();
    saveStorage();
    renderTable();
    showToast("Đã xóa bản ghi.");
  }

  function clearAllRecords() {
    if (!records.length) return;
    if (!confirm("Xóa toàn bộ danh sách hồ sơ đã nhập?")) return;
    records = [];
    revealedRowIndices.clear();
    saveStorage();
    renderTable();
    showToast("Đã xóa toàn bộ danh sách.");
  }

  // --- Records Table Search & Render ---
  function getFilteredRecordsWithIndex() {
    const q = removeVietnameseTones((document.getElementById("recordsSearchInput").value || "").trim());
    const col = document.getElementById("recordsSearchCol").value;

    const mapped = records.map((r, idx) => ({ r, idx }));
    if (!q) return mapped;

    const tokens = q.split(/\s+/).filter(Boolean);
    return mapped.filter(({ r }) => {
      let haystack = "";
      if (col === "all") {
        haystack = [
          r.soCongChung, r.ngayCongChung, r.nguoiYeuCau, r.loaiHopDong,
          r.congChungVien, r.taiSan, r.ghiChu, r.tenChuyenVien, r.nganHang
        ].join(" ");
      } else {
        haystack = r[col] || "";
      }
      const normHay = removeVietnameseTones(haystack);
      return tokens.every(tok => normHay.includes(tok));
    });
  }

  function renderTable() {
    const tbody = document.getElementById("recordsBody");
    const totalCount = records.length;
    const filtered = getFilteredRecordsWithIndex();
    const qRaw = (document.getElementById("recordsSearchInput").value || "").trim();

    document.getElementById("recordCount").textContent = totalCount;

    const filterCountEl = document.getElementById("recordsFilterCount");
    if (filterCountEl) {
      filterCountEl.textContent = qRaw
        ? `Hiển thị ${filtered.length} / ${totalCount} hồ sơ khớp "${qRaw}"`
        : `Hiển thị toàn bộ ${totalCount} hồ sơ`;
    }

    // Calculate totals on displayed rows (masked if table privacy is active)
    let sumThuLao = 0;
    let sumPhi = 0;
    filtered.forEach(({ r }) => {
      const tl = r.thuLaoNum !== undefined && r.thuLaoNum !== null ? r.thuLaoNum : parseMoneyNumber(r.thuLao);
      const ph = r.phiCongChungNum !== undefined && r.phiCongChungNum !== null ? r.phiCongChungNum : parseMoneyNumber(r.phiCongChung);
      if (tl) sumThuLao += tl;
      if (ph) sumPhi += ph;
    });
    const statsEl = document.getElementById("recordsMoneyStats");
    if (statsEl) {
      if (isSectionHidden("table")) {
        statsEl.innerHTML = `Tổng thù lao: <strong>•••••• đ</strong> &nbsp;|&nbsp; Tổng phí CC: <strong>•••••• đ</strong>`;
      } else {
        statsEl.innerHTML = `Tổng thù lao: <strong>${sumThuLao.toLocaleString("vi-VN")} đ</strong> &nbsp;|&nbsp; Tổng phí CC: <strong>${sumPhi.toLocaleString("vi-VN")} đ</strong>`;
      }
    }

    if (!records.length) {
      tbody.innerHTML = `<tr><td colspan="11" style="text-align:center; color:#57606a; padding:18px;">Chưa có hồ sơ nào được nhập.</td></tr>`;
      return;
    }

    if (!filtered.length) {
      tbody.innerHTML = `<tr><td colspan="11" style="text-align:center; color:#57606a; padding:18px;">Không tìm thấy hồ sơ nào khớp từ khóa "${escapeHtml(qRaw)}".</td></tr>`;
      return;
    }

    const firstToken = qRaw.split(/\s+/).filter(Boolean)[0] || "";
    const hl = text => (firstToken ? highlightText(text, firstToken) : escapeHtml(text));

    function highlightElementTextNodes(el, query) {
      if (!el || !query) return;
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, null);
      const textNodes = [];
      let n;
      while ((n = walker.nextNode())) {
        if (n.nodeValue && n.nodeValue.trim()) textNodes.push(n);
      }
      textNodes.forEach(node => {
        const html = highlightText(node.nodeValue, query);
        if (html.includes("<mark")) {
          const span = document.createElement("span");
          span.innerHTML = html;
          node.parentNode.replaceChild(span, node);
        }
      });
    }

    closeRowContextMenu();
    tbody.innerHTML = "";
    filtered.forEach(({ r, idx }) => {
      const masked = isRowHidden(idx);
      const tr = document.createElement("tr");
      tr.dataset.recordIdx = String(idx);
      tr.title = "Chuột phải để Hiện/Ẩn dòng, Copy dòng, Sửa hoặc Xóa";

      const thuLaoCell = masked
        ? (formatMoneyDisplay(r.thuLao) ? `<span class="privacy-pill-masked">••••••</span>` : "")
        : escapeHtml(formatMoneyDisplay(r.thuLao));
      const phiCell = masked
        ? (formatMoneyDisplay(r.phiCongChung) ? `<span class="privacy-pill-masked">••••••</span>` : "")
        : escapeHtml(formatMoneyDisplay(r.phiCongChung));
      const taiSanCell = masked
        ? (r.taiSan ? `<span class="privacy-pill-masked">${escapeHtml(maskFixed(r.taiSan, "•••••••• (đã ẩn)"))}</span>` : "")
        : hl(r.taiSan);
      const ghiChuCell = masked
        ? (r.ghiChu ? `<span class="privacy-pill-masked">${escapeHtml(maskFixed(r.ghiChu, "•••••••• (đã ẩn)"))}</span>` : "")
        : hl(r.ghiChu);

      tr.innerHTML = `
        <td>${hl(r.soCongChung)}</td>
        <td>${hl(r.ngayCongChung)}</td>
        <td class="col3-cell">${excel.renderRecordCol3Html(r, false, masked)}</td>
        <td>${hl(r.loaiHopDong)}</td>
        <td>${hl(r.congChungVien)}</td>
        <td class="yellow num-cell">${thuLaoCell}</td>
        <td class="yellow num-cell">${phiCell}</td>
        <td>${taiSanCell}</td>
        <td class="yellow">${ghiChuCell}</td>
        <td>${hl(r.tenChuyenVien)}</td>
        <td>${hl(r.nganHang)}</td>
      `;
      if (firstToken && !masked) {
        highlightElementTextNodes(tr.querySelector(".col3-cell"), firstToken);
      }
      tbody.appendChild(tr);
    });
  }

  function closeRowContextMenu() {
    const menu = document.getElementById("rowContextMenu");
    if (menu) menu.classList.add("section-hidden");
    document.querySelectorAll("#recordsBody tr.context-active").forEach(row => {
      row.classList.remove("context-active");
    });
    contextRecordIndex = null;
  }

  function openRowContextMenu(idx, clientX, clientY, trEl) {
    const r = records[idx];
    if (!r) return;

    closeRowContextMenu();
    contextRecordIndex = idx;
    if (trEl) trEl.classList.add("context-active");

    const menu = document.getElementById("rowContextMenu");
    const header = document.getElementById("ctxMenuHeader");
    header.textContent = "Hồ sơ #" + (r.soCongChung || idx + 1);

    const toggleRowBtn = document.getElementById("ctxToggleRowPrivacy");
    if (toggleRowBtn) {
      if (isSectionHidden("table")) {
        toggleRowBtn.classList.remove("section-hidden");
        toggleRowBtn.textContent = isRowHidden(idx) ? "👁️ Hiện dòng này" : "🙈 Ẩn dòng này";
      } else {
        toggleRowBtn.classList.remove("section-hidden");
        toggleRowBtn.textContent = "🔒 Ẩn toàn bộ bảng";
      }
    }

    menu.classList.remove("section-hidden");
    const menuRect = menu.getBoundingClientRect();
    const maxX = Math.max(8, window.innerWidth - menuRect.width - 8);
    const maxY = Math.max(8, window.innerHeight - menuRect.height - 8);
    menu.style.left = Math.min(clientX, maxX) + "px";
    menu.style.top = Math.min(clientY, maxY) + "px";
  }

  // --- Scanner & Auto-Fill ---
  function getScannerOptions() {
    return {
      shortenContractNumber: document.getElementById("optShortenContract").checked,
      extractBankFromParty: document.getElementById("optExtractBank").checked,
      shortenSpecialistName: document.getElementById("optShortenSpecialist").checked,
      compactAsset: document.getElementById("optCompactUchiAsset").checked,
      skipUchiAsset: document.getElementById("optSkipUchiAsset").checked
    };
  }

  async function applyScannedDataToForm(parsed, sourceLabel) {
    if (!parsed) return;

    // Only keep editing mode if currently adding new; reset editingIndex when scanning a fresh doc
    if (editingIndex !== null) {
      editingIndex = null;
      document.getElementById("submitBtn").textContent = "Lưu vào danh sách";
    }

    if (parsed.soCongChung) document.getElementById("soCongChung").value = parsed.soCongChung;
    if (parsed.ngayCongChung) document.getElementById("ngayCongChung").value = parsed.ngayCongChung;
    if (parsed.loaiHopDong) document.getElementById("loaiHopDong").value = parsed.loaiHopDong;
    if (parsed.congChungVien) document.getElementById("congChungVien").value = parsed.congChungVien;
    if (parsed.tenChuyenVien) document.getElementById("tenChuyenVien").value = parsed.tenChuyenVien;

    document.getElementById("thuLao").value = parsed.thuLao || "";
    document.getElementById("phiCongChung").value = parsed.phiCongChung || "";
    document.getElementById("ghiChu").value = parsed.ghiChu || "";

    document.getElementById("bankName").value = (parsed.bank && parsed.bank.bankName) || "";
    document.getElementById("bankBranch").value = (parsed.bank && parsed.bank.bankBranch) || "";
    document.getElementById("bankRep").value = (parsed.bank && parsed.bank.bankRep) || "";

    if (Array.isArray(parsed.persons) && parsed.persons.length) {
      const container = document.getElementById("personsContainer");
      container.innerHTML = "";
      parsed.persons.forEach(p => addPerson(p));
    }

    const skipAsset = document.getElementById("optSkipUchiAsset").checked;
    let assetSummaryMsg = "Tài sản: Bỏ qua từ UCHI";
    if (!skipAsset && Array.isArray(parsed.assets) && parsed.assets.length) {
      const container = document.getElementById("assetsContainer");
      container.innerHTML = "";
      parsed.assets.forEach(a => addAsset({ text: a.text }));
      assetSummaryMsg = `Tài sản: ${parsed.assets.length}`;
    }

    document.getElementById("editModeBadge").textContent = "Đã tự động điền từ " + (sourceLabel || "UCHI");
    updatePreviews();

    const summaryEl = document.getElementById("scanSummary");
    summaryEl.classList.remove("section-hidden");
    summaryEl.innerHTML = `
      <strong>Đã nhận diện & điền form (${escapeHtml(sourceLabel || "UCHI")}):</strong>
      Số CC: <strong>${escapeHtml(parsed.soCongChung || "—")}</strong> |
      Ngày: <strong>${escapeHtml(parsed.ngayCongChung || "—")}</strong> |
      Đương sự (Cột 3): <strong>${parsed.persons.length}</strong> |
      <strong>${escapeHtml(assetSummaryMsg)}</strong> |
      Ngân hàng: <strong>${escapeHtml((parsed.bank && parsed.bank.bankName) || "Không")}</strong> |
      Phí CC: <strong>${escapeHtml(parsed.phiCongChung || "0")}</strong>
    `;

    showToast("Đã tự động điền thông tin vào form!");
  }

  function runUchiParseAndFill(rawText, sourceLabel) {
    const text = String(rawText || "").trim();
    if (!text) {
      showToast("Vui lòng dán nội dung hoặc chọn ảnh để quét.");
      return;
    }

    // Check if user pasted a CCCD QR code directly into the paste box
    const qrPerson = scanner.parseCccdQr(text);
    if (qrPerson) {
      appendOrFillPersonFromQr(qrPerson);
      return;
    }

    const parsed = scanner.parseUchiText(text, getScannerOptions());
    const hasAnyData =
      parsed.soCongChung ||
      parsed.loaiHopDong ||
      parsed.persons.length ||
      parsed.assets.length ||
      (parsed.bank && parsed.bank.bankName);

    if (!hasAnyData) {
      showToast("Không nhận diện được cấu trúc hồ sơ UCHI. Hãy kiểm tra lại văn bản đã dán.");
      return;
    }

    applyScannedDataToForm(parsed, sourceLabel || "Nội dung UCHI");
  }

  function appendOrFillPersonFromQr(qrPerson) {
    if (!qrPerson) return;
    const items = document.querySelectorAll(".person-item");
    let targetEmpty = null;
    items.forEach(item => {
      if (targetEmpty) return;
      const n = item.querySelector(".p-name").value.trim();
      const c = item.querySelector(".p-code").value.trim();
      const a = item.querySelector(".p-addr").value.trim();
      if (!n && !c && !a) targetEmpty = item;
    });

    if (targetEmpty) {
      targetEmpty.querySelector(".p-type").value = "individual";
      applyPersonTypeUI(targetEmpty);
      targetEmpty.querySelector(".p-name").value = toUpperVi(qrPerson.name);
      targetEmpty.querySelector(".p-code").value = qrPerson.code;
      targetEmpty.querySelector(".p-addr").value = qrPerson.address;
      updatePreviews();
    } else {
      addPerson(qrPerson);
    }

    const summaryEl = document.getElementById("scanSummary");
    summaryEl.classList.remove("section-hidden");
    summaryEl.innerHTML = `<strong>Đã quét QR CCCD:</strong> ${escapeHtml(qrPerson.name)} — CCCD: <strong>${escapeHtml(qrPerson.code)}</strong> — ${escapeHtml(qrPerson.address)}`;
    showToast("Đã thêm đương sự từ QR CCCD: " + qrPerson.name);
  }

  function setScannerMode(mode) {
    currentScannerMode = mode;
    document.querySelectorAll(".scanner-tab").forEach(btn => {
      btn.classList.toggle("active", btn.dataset.scanMode === mode);
    });
    document.getElementById("scanPanelPaste").classList.toggle("section-hidden", mode !== "paste");
    document.getElementById("scanPanelImage").classList.toggle("section-hidden", mode !== "image");
    document.getElementById("scanPanelQr").classList.toggle("section-hidden", mode !== "qr");
    const autoPanel = document.getElementById("scanPanelAuto");
    if (autoPanel) autoPanel.classList.toggle("section-hidden", mode !== "auto");
  }

  async function processUploadedImage(fileOrBlob) {
    if (!fileOrBlob) return;
    if (currentOcrImageUrl) URL.revokeObjectURL(currentOcrImageUrl);
    currentOcrImageUrl = null;

    const previewWrap = document.getElementById("ocrPreviewWrap");
    const thumb = document.getElementById("ocrThumb");
    const progressWrap = document.getElementById("ocrProgressWrap");
    const progressBar = document.getElementById("ocrProgressBar");
    const progressText = document.getElementById("ocrProgressText");
    const ocrResultText = document.getElementById("ocrResultText");

    previewWrap.classList.remove("section-hidden");
    progressWrap.classList.remove("section-hidden");
    progressBar.style.width = "5%";

    // 0A) Handle saved UCHI HTML / view-source HTML files
    if (fileOrBlob.type === "text/html" || /\.html?$/i.test(fileOrBlob.name || "")) {
      progressText.textContent = "Đang đọc file HTML UCHI...";
      try {
        const htmlRaw = await fileOrBlob.text();
        const structured = scanner.htmlToStructuredText(htmlRaw);
        progressBar.style.width = "100%";
        progressText.textContent = `Đã trích xuất nội dung từ file HTML (${fileOrBlob.name || "uchi.html"})!`;
        ocrResultText.value = structured;
        runUchiParseAndFill(structured, `File HTML (${fileOrBlob.name || "UCHI"})`);
      } catch (err) {
        progressBar.style.width = "0%";
        progressText.textContent = "Lỗi đọc HTML: " + err.message;
        showToast("Không đọc được file HTML: " + err.message);
      }
      return;
    }

    // 0) Handle PDF input (text extraction + OCR fallback for scanned PDFs)
    if (pdf && pdf.isPdfFile(fileOrBlob)) {
      progressText.textContent = "Đang đọc file PDF...";
      try {
        const pdfRes = await pdf.extractPdfContent(fileOrBlob, {
          onProgress: msg => {
            progressText.textContent = msg;
          }
        });
        if (pdfRes.previewUrl) {
          currentOcrImageUrl = pdfRes.previewUrl;
          thumb.src = pdfRes.previewUrl;
        }
        if (!pdfRes.isScannedPdf && pdfRes.text) {
          progressBar.style.width = "100%";
          progressText.textContent = `Đã trích xuất text từ PDF (${pdfRes.numPages} trang)!`;
          ocrResultText.value = pdfRes.text;
          runUchiParseAndFill(pdfRes.text, `File PDF (${pdfRes.numPages} trang)`);
          return;
        }

        // Scanned PDF: run OCR on rendered page images
        const ocrTexts = [];
        for (let i = 0; i < pdfRes.pageBlobs.length; i++) {
          const pageNo = i + 1;
          const total = pdfRes.pageBlobs.length;
          const pageText = await scanner.runImageOcr(pdfRes.pageBlobs[i], m => {
            if (m && typeof m.progress === "number") {
              const pct = Math.round(((i + m.progress) / total) * 100);
              progressBar.style.width = Math.max(8, pct) + "%";
              progressText.textContent = `PDF scan: đang quét OCR trang ${pageNo}/${total} (${Math.round(m.progress * 100)}%)...`;
            }
          });
          if (pageText) ocrTexts.push(pageText);
        }
        const combined = ocrTexts.join("\n\n").trim();
        progressBar.style.width = "100%";
        progressText.textContent = `Đã quét OCR xong PDF (${pdfRes.numPages} trang)!`;
        ocrResultText.value = combined;
        runUchiParseAndFill(combined, "PDF Scan OCR");
      } catch (err) {
        progressBar.style.width = "0%";
        progressText.textContent = "Lỗi đọc PDF: " + err.message;
        showToast("Không thể đọc file PDF: " + err.message);
      }
      return;
    }

    currentOcrImageUrl = URL.createObjectURL(fileOrBlob);
    thumb.src = currentOcrImageUrl;
    progressText.textContent = "Đang kiểm tra QR / khởi tạo OCR tiếng Việt...";

    // 1) Try QR detection first (for CCCD photos)
    const qrHit = await scanner.detectQrFromImage(fileOrBlob);
    if (qrHit) {
      progressBar.style.width = "100%";
      progressText.textContent = "Đã đọc được mã QR CCCD!";
      ocrResultText.value = qrHit.raw;
      appendOrFillPersonFromQr(qrHit.person);
      return;
    }

    // 2) Run Tesseract Vietnamese OCR for UCHI screenshots
    try {
      const text = await scanner.runImageOcr(fileOrBlob, m => {
        if (m && typeof m.progress === "number") {
          const pct = Math.max(5, Math.round(m.progress * 100));
          progressBar.style.width = pct + "%";
          const statusMap = {
            "loading tesseract core": "Đang tải nhân OCR...",
            "initializing tesseract": "Đang khởi tạo OCR...",
            "loading language traineddata": "Đang tải dữ liệu tiếng Việt...",
            "initializing api": "Đang chuẩn bị nhận diện...",
            "recognizing text": `Đang quét chữ từ ảnh (${pct}%)...`
          };
          progressText.textContent = statusMap[m.status] || `${m.status} (${pct}%)`;
        }
      });

      progressBar.style.width = "100%";
      progressText.textContent = "Quét ảnh hoàn tất! Kiểm tra lại chữ nếu cần.";
      ocrResultText.value = text;
      runUchiParseAndFill(text, "Ảnh chụp OCR");
    } catch (err) {
      progressBar.style.width = "0%";
      progressText.textContent = "Lỗi quét ảnh: " + err.message;
      showToast("Không thể quét OCR ảnh: " + err.message);
    }
  }

  // --- Asset AI Scanner & Analyzer ---
  function syncAiConfigUI() {
    const status = assetAI.getEnvStatus();
    const statusText = document.getElementById("aiEnvStatusText");
    const modelSel = document.getElementById("aiModelSelect");
    const badge = document.getElementById("aiEngineBadge");
    const activeModel = status.model || "gemini-3.8-flash";
    if (modelSel) {
      if (!Array.from(modelSel.options).some(o => o.value === activeModel)) {
        const opt = document.createElement("option");
        opt.value = activeModel;
        opt.textContent = activeModel;
        modelSel.appendChild(opt);
      }
      modelSel.value = activeModel;
    }

    if (statusText) {
      if (status.hasKey && status.source === "server-env") {
        statusText.textContent = "Đã nạp GEMINI_API_KEY từ .env (qua server bảo mật)";
      } else if (status.hasKey && status.source === "client-env") {
        statusText.textContent = "Đã nạp GEMINI_API_KEY từ file .env";
      } else if (status.source === "server-env") {
        statusText.textContent = "Chưa điền GEMINI_API_KEY trong file .env (đang dùng phân tích nội bộ)";
      } else if (!global.__HAS_AI_SERVER__) {
        statusText.textContent = "Live Server/tĩnh không tự đọc được .env — Bấm 'Nạp file .env' hoặc chạy 'node server.js'";
      } else {
        statusText.textContent = "Chưa nạp file .env (đang dùng phân tích nội bộ)";
      }
    }

    if (badge) {
      if (status.hasKey) {
        badge.textContent = `AI: Gemini .env (${activeModel})`;
        badge.className = "badge badge-primary";
      } else {
        badge.textContent = "AI: Phân tích nội bộ (Chưa có .env Key)";
        badge.className = "badge badge-info";
      }
    }
  }

  function renderAssetAiResults(res) {
    const box = document.getElementById("assetAiResultBox");
    const title = document.getElementById("assetAiResultTitle");
    const listEl = document.getElementById("assetAiResultList");
    if (!res || !Array.isArray(res.assets) || !res.assets.length) {
      box.classList.add("section-hidden");
      listEl.innerHTML = "";
      return;
    }

    const fmt = document.getElementById("assetAiFormatMode").value;
    const engineLabel = res.engine === "gemini"
      ? `Gemini AI (${escapeHtml(res.model || "gemini")})`
      : "Phân tích nội bộ";
    title.textContent = `Kết quả nhận diện ${res.assets.length} tài sản (${engineLabel})`;

    listEl.innerHTML = res.assets.map((item, idx) => {
      const outputText = fmt === "short" ? item.shortText : item.detailedText;
      const kvEntries = Object.entries(item.extractedFields || {});
      const kvHtml = kvEntries.length
        ? `<div class="asset-ai-kv-grid">${kvEntries.map(([k, v]) => `<div>${escapeHtml(k)}: <strong>${escapeHtml(v)}</strong></div>`).join("")}</div>`
        : "";
      const noteHtml = item.note ? `<div class="hint" style="margin-bottom:5px;">${escapeHtml(item.note)}</div>` : "";
      return `
        <div class="asset-ai-item-card">
          <div class="asset-ai-item-top">
            <div>
              <strong>Tài sản #${idx + 1}</strong>
              <span class="badge badge-primary">${escapeHtml(item.categoryLabel)}</span>
            </div>
            <span class="badge">${escapeHtml(item.confidence || "")}</span>
          </div>
          ${noteHtml}
          ${kvHtml}
          <div class="asset-ai-output-preview">${escapeHtml(outputText)}</div>
        </div>
      `;
    }).join("");

    box.classList.remove("section-hidden");
    applySectionMasking();
  }

  function applyAssetAiToForm(mode) {
    if (!lastAssetAiResult || !Array.isArray(lastAssetAiResult.assets) || !lastAssetAiResult.assets.length) {
      showToast("Chưa có kết quả AI để điền.");
      return;
    }

    const fmt = document.getElementById("assetAiFormatMode").value;
    const container = document.getElementById("assetsContainer");

    if (mode === "replace") {
      container.innerHTML = "";
    } else {
      // Remove single empty placeholder row before appending
      const existing = Array.from(container.querySelectorAll(".asset-item"));
      if (existing.length === 1 && !existing[0].querySelector(".a-text").value.trim()) {
        container.innerHTML = "";
      }
    }

    lastAssetAiResult.assets.forEach(item => {
      addAsset({
        category: item.category,
        text: fmt === "short" ? item.shortText : item.detailedText
      });
    });

    showToast(`Đã điền ${lastAssetAiResult.assets.length} tài sản từ phân tích AI!`);
  }

  async function handleAssetAiImageFile(fileOrBlob) {
    if (!fileOrBlob) return;
    assetAiBlob = fileOrBlob;
    assetAiPdfInfo = null;
    if (assetAiImageUrl) URL.revokeObjectURL(assetAiImageUrl);
    assetAiImageUrl = null;

    const thumbEl = document.getElementById("assetAiThumb");
    const thumbWrap = document.getElementById("assetAiThumbWrap");
    const fileMeta = document.getElementById("assetAiFileMeta");
    const statusEl = document.getElementById("assetAiStatus");

    if (pdf && pdf.isPdfFile(fileOrBlob)) {
      statusEl.classList.remove("section-hidden");
      statusEl.textContent = "Đang đọc file PDF tài sản...";
      try {
        assetAiPdfInfo = await pdf.extractPdfContent(fileOrBlob, {
          onProgress: msg => { statusEl.textContent = msg; }
        });
        if (assetAiPdfInfo.previewUrl) {
          assetAiImageUrl = assetAiPdfInfo.previewUrl;
          thumbEl.src = assetAiPdfInfo.previewUrl;
          thumbWrap.classList.remove("section-hidden");
        }
        if (fileMeta) {
          fileMeta.textContent = `PDF: ${fileOrBlob.name || "tailieu.pdf"} (${assetAiPdfInfo.numPages} trang)`;
          fileMeta.classList.remove("section-hidden");
        }
        if (!assetAiPdfInfo.isScannedPdf && assetAiPdfInfo.text) {
          document.getElementById("assetAiTextInput").value = assetAiPdfInfo.text;
        }
      } catch (err) {
        statusEl.textContent = "Lỗi đọc PDF: " + err.message;
        showToast("Không thể đọc file PDF: " + err.message);
        return;
      }
    } else {
      assetAiImageUrl = URL.createObjectURL(fileOrBlob);
      thumbEl.src = assetAiImageUrl;
      thumbWrap.classList.remove("section-hidden");
      if (fileMeta) {
        fileMeta.textContent = "";
        fileMeta.classList.add("section-hidden");
      }
    }

    applySectionMasking();
    runAssetAiAnalysis();
  }

  async function runAssetAiAnalysis() {
    const rawText = document.getElementById("assetAiTextInput").value.trim();
    const statusEl = document.getElementById("assetAiStatus");
    const runBtn = document.getElementById("btnRunAssetAi");

    if (!assetAiBlob && !rawText) {
      showToast("Hãy chọn/dán ảnh hoặc file PDF giấy tờ tài sản, hoặc nhập mô tả tài sản để AI phân tích.");
      return;
    }

    statusEl.classList.remove("section-hidden");
    statusEl.textContent = "Đang khởi tạo phân tích tài sản...";
    runBtn.disabled = true;
    runBtn.textContent = "Đang phân tích...";

    try {
      const res = await assetAI.analyzeAssetSmart({
        imageBlob: assetAiBlob,
        pdfInfo: assetAiPdfInfo,
        text: rawText,
        onProgress: msg => {
          statusEl.textContent = msg;
        }
      });

      if (res.rawOcrText && !rawText) {
        document.getElementById("assetAiTextInput").value = res.rawOcrText;
      }

      lastAssetAiResult = res;
      if (!res.assets || !res.assets.length) {
        statusEl.textContent = "Không trích xuất được tài sản từ dữ liệu đầu vào. Hãy kiểm tra ảnh hoặc mô tả.";
        renderAssetAiResults(null);
        return;
      }

      statusEl.textContent = `Hoàn tất: nhận diện được ${res.assets.length} tài sản (${res.engine === "gemini" ? "Gemini AI" : "Phân tích nội bộ"}).`;
      renderAssetAiResults(res);

      // Auto-fill into form if currently empty (1 empty asset row)
      const existing = Array.from(document.querySelectorAll("#assetsContainer .asset-item"));
      if (existing.length === 1 && !existing[0].querySelector(".a-text").value.trim()) {
        applyAssetAiToForm("replace");
      } else {
        showToast("Đã phân tích xong! Bấm 'Điền thay thế' hoặc '+ Thêm vào Tài sản'.");
      }
    } catch (err) {
      statusEl.textContent = "Lỗi phân tích AI: " + err.message;
      showToast("Lỗi phân tích tài sản: " + err.message);
    } finally {
      runBtn.disabled = false;
      runBtn.textContent = "🤖 Quét & Phân tích Tài sản";
    }
  }

  // --- JSON / TXT Import & Export ---
  function exportJsonFile() {
    if (!records.length) {
      showToast("Chưa có dữ liệu để xuất JSON.");
      return;
    }
    triggerDownload(JSON.stringify(records, null, 2), "so-cong-chung.json", "application/json;charset=utf-8;");
    showToast("Đã xuất file so-cong-chung.json");
  }

  function exportTxtFile() {
    if (!records.length) {
      showToast("Chưa có dữ liệu để xuất TXT.");
      return;
    }
    const blocks = records.map((r, i) => [
      `==================== HỒ SƠ #${i + 1} ====================`,
      `Số công chứng: ${r.soCongChung}`,
      `Ngày công chứng: ${r.ngayCongChung}`,
      `Người yêu cầu công chứng:\n${r.nguoiYeuCau}`,
      `Loại hợp đồng, giao dịch: ${r.loaiHopDong}`,
      `Công chứng viên: ${r.congChungVien}`,
      `Thù lao, chi phí khác: ${formatMoneyDisplay(r.thuLao) || "(Trống)"}`,
      `Phí công chứng: ${formatMoneyDisplay(r.phiCongChung) || "(Trống)"}`,
      `Tài sản giao dịch:\n${r.taiSan}`,
      `Ghi chú: ${r.ghiChu || "(Trống)"}`,
      `Tên chuyên viên: ${r.tenChuyenVien || "(Trống)"}`,
      `Ngân hàng:\n${r.nganHang || "(Trống)"}`
    ].join("\n"));

    triggerDownload("\ufeff" + blocks.join("\n\n"), "so-cong-chung.txt", "text/plain;charset=utf-8;");
    showToast("Đã xuất file so-cong-chung.txt");
  }

  function handleImportJson(e) {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = function (evt) {
      try {
        const parsed = JSON.parse(evt.target.result);
        if (!Array.isArray(parsed)) throw new Error("Định dạng JSON không hợp lệ");
        const normalized = parsed.map(item => ({
          ...item,
          thuLaoNum: item.thuLaoNum !== undefined ? item.thuLaoNum : parseMoneyNumber(item.thuLao),
          phiCongChungNum: item.phiCongChungNum !== undefined ? item.phiCongChungNum : parseMoneyNumber(item.phiCongChung)
        }));
        records = records.concat(normalized);
        saveStorage();
        renderTable();
        initFormDefaults();
        showToast("Đã nạp thêm " + parsed.length + " hồ sơ từ JSON!");
      } catch (err) {
        alert("Lỗi đọc file JSON: " + err.message);
      }
      e.target.value = "";
    };
    reader.readAsText(file, "UTF-8");
  }

  // --- Wire Events ---
  function bindEvents() {
    // Modal Open / Close (Add / Edit Record)
    document.getElementById("btnOpenAddModal").addEventListener("click", openAddModal);
    document.getElementById("btnAddFromTableHeader").addEventListener("click", openAddModal);
    document.getElementById("btnCloseRecordModal").addEventListener("click", closeRecordModal);
    document.getElementById("btnCancelRecordModal").addEventListener("click", closeRecordModal);

    // Save & continue adding inside modal
    document.getElementById("btnSaveAndContinue").addEventListener("click", () => {
      const form = document.getElementById("notaryForm");
      if (!form.reportValidity()) return;
      handleSaveRecord(null, true);
    });

    // Close modal only when mousedown started on the backdrop itself
    ["recordModalBackdrop", "pdfReaderModalBackdrop"].forEach(backdropId => {
      const backdrop = document.getElementById(backdropId);
      let downOnBackdrop = false;
      backdrop.addEventListener("mousedown", e => {
        downOnBackdrop = e.target === backdrop;
      });
      backdrop.addEventListener("click", e => {
        if (downOnBackdrop && e.target === backdrop) {
          if (backdropId === "recordModalBackdrop") closeRecordModal();
          else closePdfReaderModal();
        }
        downOnBackdrop = false;
      });
    });

    // PDF Reader Modal events
    document.getElementById("btnOpenPdfReaderModal").addEventListener("click", openPdfReaderModal);
    document.getElementById("btnClosePdfReaderModal").addEventListener("click", closePdfReaderModal);
    document.getElementById("btnClosePdfReaderFooter").addEventListener("click", closePdfReaderModal);

    const pdfDropZone = document.getElementById("pdfReaderDropZone");
    const filePdfReader = document.getElementById("filePdfReader");
    pdfDropZone.addEventListener("click", () => filePdfReader.click());
    pdfDropZone.addEventListener("dragover", e => {
      e.preventDefault();
      pdfDropZone.classList.add("dragover");
    });
    pdfDropZone.addEventListener("dragleave", () => pdfDropZone.classList.remove("dragover"));
    pdfDropZone.addEventListener("drop", e => {
      e.preventDefault();
      pdfDropZone.classList.remove("dragover");
      const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (file) handlePdfReaderFile(file);
    });
    filePdfReader.addEventListener("change", e => {
      const file = e.target.files && e.target.files[0];
      if (file) handlePdfReaderFile(file);
      e.target.value = "";
    });
    document.getElementById("optPdfPageMarkers").addEventListener("change", () => {
      if (lastPdfReaderFile) handlePdfReaderFile(lastPdfReaderFile);
    });

    document.getElementById("btnCopyPdfText").addEventListener("click", async () => {
      const txt = document.getElementById("pdfReaderOutput").value;
      if (!txt.trim()) return;
      await navigator.clipboard.writeText(txt);
      showToast("Đã copy toàn bộ text từ PDF!");
    });

    document.getElementById("btnPdfToUchiForm").addEventListener("click", () => {
      const txt = document.getElementById("pdfReaderOutput").value;
      if (!txt.trim()) return;
      closePdfReaderModal();
      openAddModal();
      setScannerMode("paste");
      document.getElementById("scanPasteArea").value = txt;
      runUchiParseAndFill(txt, "File PDF");
    });

    document.getElementById("btnPdfToAssetAi").addEventListener("click", () => {
      const txt = document.getElementById("pdfReaderOutput").value;
      if (!txt.trim() && !lastPdfReaderFile) return;
      closePdfReaderModal();
      openAddModal();
      document.getElementById("assetAiPanel").classList.remove("section-hidden");
      if (txt.trim()) document.getElementById("assetAiTextInput").value = txt;
      if (lastPdfReaderFile) {
        handleAssetAiImageFile(lastPdfReaderFile);
      } else {
        runAssetAiAnalysis();
      }
    });

    // Toolbar
    document.getElementById("btnCopyAll").addEventListener("click", () => {
      if (!records.length) {
        showToast("Chưa có dữ liệu để copy.");
        return;
      }
      excel.copyRichTableToClipboard(records, true, "Đã copy toàn bộ bảng — 2 cột tiền đã chuẩn Number!");
    });
    document.getElementById("btnExportExcel").addEventListener("click", () => excel.exportXlsxFile(records));
    document.getElementById("btnExportJson").addEventListener("click", exportJsonFile);
    document.getElementById("btnExportTxt").addEventListener("click", exportTxtFile);
    document.getElementById("btnImportJson").addEventListener("click", () => {
      document.getElementById("fileImportJson").click();
    });
    document.getElementById("fileImportJson").addEventListener("change", handleImportJson);
    document.getElementById("btnClearAll").addEventListener("click", clearAllRecords);

    // Form controls
    document.getElementById("btnAddPerson").addEventListener("click", () => addPerson({ type: "individual" }));
    document.getElementById("btnAddAsset").addEventListener("click", () => addAsset());
    document.getElementById("notaryForm").addEventListener("submit", e => handleSaveRecord(e, false));
    document.getElementById("btnResetForm").addEventListener("click", () => {
      initFormDefaults();
      document.getElementById("modalTitle").textContent = "Thêm hồ sơ công chứng mới";
    });
    document.querySelectorAll(".bank-watch").forEach(inp => {
      inp.addEventListener("input", updatePreviews);
    });

    // Scanner toggle & mode tabs
    const scannerBody = document.getElementById("scannerBody");
    const btnToggleScanner = document.getElementById("btnToggleScanner");
    btnToggleScanner.addEventListener("click", () => {
      const hidden = scannerBody.classList.toggle("section-hidden");
      btnToggleScanner.textContent = hidden ? "Mở khung quét" : "Thu gọn";
    });

    document.querySelectorAll(".scanner-tab").forEach(btn => {
      btn.addEventListener("click", () => setScannerMode(btn.dataset.scanMode));
    });

    // Scanner Paste mode (supports rich HTML from UCHI + plain text + pasted screenshot images + dropped PDFs!)
    const scanPasteArea = document.getElementById("scanPasteArea");
    scanPasteArea.addEventListener("dragover", e => e.preventDefault());
    scanPasteArea.addEventListener("drop", e => {
      const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (file && (pdf.isPdfFile(file) || (file.type && file.type.startsWith("image/")))) {
        e.preventDefault();
        setScannerMode("image");
        processUploadedImage(file);
      }
    });
    scanPasteArea.addEventListener("paste", e => {
      const cd = e.clipboardData;
      if (!cd) return;

      // If user pasted an image screenshot directly!
      const items = Array.from(cd.items || []);
      const imgItem = items.find(it => it.type && it.type.startsWith("image/"));
      if (imgItem) {
        e.preventDefault();
        const blob = imgItem.getAsFile();
        setScannerMode("image");
        processUploadedImage(blob);
        return;
      }

      const html = cd.getData("text/html");
      const plain = cd.getData("text/plain");
      if (html && /<table|<input|<select|<textarea|thông tin hợp đồng|đương sự/i.test(html)) {
        const structured = scanner.htmlToStructuredText(html);
        // Pick whichever text has more lines/content
        const chosen = structured.length >= plain.length * 0.7 ? structured : plain;
        if (chosen) {
          e.preventDefault();
          scanPasteArea.value = chosen;
          runUchiParseAndFill(chosen, "Dán từ trang UCHI");
          return;
        }
      }

      // Let plain text paste finish, then auto-parse
      setTimeout(() => {
        if (scanPasteArea.value.trim()) {
          runUchiParseAndFill(scanPasteArea.value, "Văn bản UCHI");
        }
      }, 30);
    });

    document.getElementById("btnParseUchiText").addEventListener("click", () => {
      runUchiParseAndFill(scanPasteArea.value, "Văn bản UCHI");
    });

    document.getElementById("btnFillSampleUchi").addEventListener("click", () => {
      const sample = scanner.getSampleUchiText();
      setScannerMode("paste");
      scanPasteArea.value = sample;
      runUchiParseAndFill(sample, "Dữ liệu mẫu UCHI");
    });

    document.getElementById("btnClearScan").addEventListener("click", () => {
      scanPasteArea.value = "";
      document.getElementById("ocrResultText").value = "";
      document.getElementById("ocrPreviewWrap").classList.add("section-hidden");
      document.getElementById("ocrProgressWrap").classList.add("section-hidden");
      document.getElementById("scanSummary").classList.add("section-hidden");
    });

    // Re-parse immediately when user toggles scanner smart options
    ["optShortenContract", "optExtractBank", "optShortenSpecialist", "optCompactUchiAsset", "optSkipUchiAsset"].forEach(id => {
      const el = document.getElementById(id);
      if (!el) return;
      el.addEventListener("change", () => {
        const activeText = currentScannerMode === "image"
          ? document.getElementById("ocrResultText").value
          : scanPasteArea.value;
        if (activeText.trim()) {
          runUchiParseAndFill(activeText, "Cập nhật tùy chọn");
        }
      });
    });

    // Asset AI Scanner & Config events
    document.getElementById("btnToggleAssetAi").addEventListener("click", () => {
      document.getElementById("assetAiPanel").classList.toggle("section-hidden");
    });

    document.getElementById("btnToggleAiConfig").addEventListener("click", () => {
      document.getElementById("aiConfigBox").classList.toggle("section-hidden");
    });

    document.getElementById("aiModelSelect").addEventListener("change", e => {
      assetAI.setModelOverride(e.target.value);
      syncAiConfigUI();
    });

    document.getElementById("btnReloadEnv").addEventListener("click", async () => {
      if (!global.__HAS_AI_SERVER__) {
        showToast("Hãy chạy 'node server.js' (mở http://127.0.0.1:3000) hoặc bấm '📂 Nạp file .env'.");
        return;
      }
      const status = await assetAI.initEnvConfig();
      syncAiConfigUI();
      showToast(status.hasKey ? "Đã nạp GEMINI_API_KEY từ .env!" : "Chưa tìm thấy GEMINI_API_KEY trong .env.");
    });

    document.getElementById("btnLoadEnvFile").addEventListener("click", () => {
      document.getElementById("fileEnvInput").click();
    });

    document.getElementById("fileEnvInput").addEventListener("change", async e => {
      const file = e.target.files && e.target.files[0];
      if (file) {
        const status = await assetAI.loadEnvFromFile(file);
        syncAiConfigUI();
        showToast(status.hasKey ? "Đã nạp API Key từ file .env!" : "File .env chưa có GEMINI_API_KEY.");
      }
      e.target.value = "";
    });

    const assetDropZone = document.getElementById("assetAiDropZone");
    const fileAssetAiImage = document.getElementById("fileAssetAiImage");

    assetDropZone.addEventListener("click", () => fileAssetAiImage.click());
    assetDropZone.addEventListener("dragover", e => {
      e.preventDefault();
      assetDropZone.classList.add("dragover");
    });
    assetDropZone.addEventListener("dragleave", () => assetDropZone.classList.remove("dragover"));
    assetDropZone.addEventListener("drop", e => {
      e.preventDefault();
      assetDropZone.classList.remove("dragover");
      const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (file) handleAssetAiImageFile(file);
    });
    fileAssetAiImage.addEventListener("change", e => {
      const file = e.target.files && e.target.files[0];
      if (file) handleAssetAiImageFile(file);
      e.target.value = "";
    });

    document.getElementById("btnRemoveAssetAiImage").addEventListener("click", () => {
      assetAiBlob = null;
      assetAiPdfInfo = null;
      if (assetAiImageUrl) {
        URL.revokeObjectURL(assetAiImageUrl);
        assetAiImageUrl = null;
      }
      const fileMeta = document.getElementById("assetAiFileMeta");
      if (fileMeta) {
        fileMeta.textContent = "";
        fileMeta.classList.add("section-hidden");
      }
      document.getElementById("assetAiThumbWrap").classList.add("section-hidden");
    });

    document.getElementById("boxAssets").addEventListener("paste", e => {
      const items = Array.from((e.clipboardData && e.clipboardData.items) || []);
      const imgItem = items.find(it => it.type && it.type.startsWith("image/"));
      if (imgItem) {
        e.preventDefault();
        handleAssetAiImageFile(imgItem.getAsFile());
      }
    });

    document.getElementById("btnRunAssetAi").addEventListener("click", runAssetAiAnalysis);
    document.getElementById("btnClearAssetAi").addEventListener("click", clearAssetAiState);
    document.getElementById("assetAiFormatMode").addEventListener("change", () => {
      if (lastAssetAiResult) renderAssetAiResults(lastAssetAiResult);
    });
    document.getElementById("btnApplyAssetAiReplace").addEventListener("click", () => applyAssetAiToForm("replace"));
    document.getElementById("btnApplyAssetAiAppend").addEventListener("click", () => applyAssetAiToForm("append"));

    // Scanner Image OCR mode
    const dropZone = document.getElementById("ocrDropZone");
    const fileOcrImage = document.getElementById("fileOcrImage");

    dropZone.addEventListener("click", () => fileOcrImage.click());
    dropZone.addEventListener("dragover", e => {
      e.preventDefault();
      dropZone.classList.add("dragover");
    });
    dropZone.addEventListener("dragleave", () => dropZone.classList.remove("dragover"));
    dropZone.addEventListener("drop", e => {
      e.preventDefault();
      dropZone.classList.remove("dragover");
      const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (file) processUploadedImage(file);
    });
    fileOcrImage.addEventListener("change", e => {
      const file = e.target.files && e.target.files[0];
      if (file) processUploadedImage(file);
      e.target.value = "";
    });

    document.getElementById("btnParseOcrText").addEventListener("click", () => {
      runUchiParseAndFill(document.getElementById("ocrResultText").value, "Văn bản PDF / OCR đã chỉnh");
    });

    document.getElementById("btnCopyOcrText").addEventListener("click", async () => {
      const txt = document.getElementById("ocrResultText").value;
      if (!txt.trim()) {
        showToast("Chưa có text để copy.");
        return;
      }
      await navigator.clipboard.writeText(txt);
      showToast("Đã copy text vừa quét!");
    });

    // Global paste listener for images when user presses Ctrl+V in image mode
    document.addEventListener("paste", e => {
      if (currentScannerMode !== "image") return;
      const activeTag = document.activeElement && document.activeElement.tagName;
      if (activeTag === "INPUT" || activeTag === "TEXTAREA") return;
      const items = Array.from((e.clipboardData && e.clipboardData.items) || []);
      const imgItem = items.find(it => it.type && it.type.startsWith("image/"));
      if (imgItem) {
        e.preventDefault();
        processUploadedImage(imgItem.getAsFile());
      }
    });

    // Scanner QR CCCD mode
    const qrInput = document.getElementById("qrCccdInput");
    document.getElementById("btnParseQrCccd").addEventListener("click", () => {
      const person = scanner.parseCccdQr(qrInput.value);
      if (!person) {
        showToast("Chuỗi QR CCCD không hợp lệ (dạng: SốCCCD|CMND|HọTên|NgàySinh|GiớiTính|ĐịaChỉ|NgàyCấp).");
        return;
      }
      appendOrFillPersonFromQr(person);
      qrInput.value = "";
    });
    qrInput.addEventListener("keydown", e => {
      if (e.key === "Enter") {
        e.preventDefault();
        document.getElementById("btnParseQrCccd").click();
      }
    });

    // Records list search events
    document.getElementById("recordsSearchInput").addEventListener("input", renderTable);
    document.getElementById("recordsSearchCol").addEventListener("change", renderTable);
    document.getElementById("btnClearRecordsFilter").addEventListener("click", () => {
      document.getElementById("recordsSearchInput").value = "";
      document.getElementById("recordsSearchCol").value = "all";
      renderTable();
    });

    // Right-click context menu on table rows
    const recordsBody = document.getElementById("recordsBody");
    const rowContextMenu = document.getElementById("rowContextMenu");

    recordsBody.addEventListener("contextmenu", e => {
      const tr = e.target.closest("tr[data-record-idx]");
      if (!tr) return;
      e.preventDefault();
      const idx = parseInt(tr.dataset.recordIdx, 10);
      if (!Number.isNaN(idx)) {
        openRowContextMenu(idx, e.clientX, e.clientY, tr);
      }
    });

    document.getElementById("ctxToggleRowPrivacy").addEventListener("click", () => {
      const idx = contextRecordIndex;
      closeRowContextMenu();
      if (idx === null) return;
      if (!isSectionHidden("table")) {
        sectionReveal.table = false;
        revealedRowIndices.clear();
        applyPrivacyUI();
        showToast("Đã ẩn toàn bộ bảng danh sách.");
        return;
      }
      if (revealedRowIndices.has(idx)) {
        revealedRowIndices.delete(idx);
      } else {
        revealedRowIndices.add(idx);
      }
      renderTable();
    });

    document.getElementById("ctxCopyRow").addEventListener("click", () => {
      const idx = contextRecordIndex;
      closeRowContextMenu();
      const r = records[idx];
      if (!r) return;
      excel.copyRichTableToClipboard([r], false, "Đã copy dòng số " + r.soCongChung + " — 2 cột tiền đã chuẩn Number!");
    });

    document.getElementById("ctxEditRow").addEventListener("click", () => {
      const idx = contextRecordIndex;
      closeRowContextMenu();
      if (idx !== null) editRecord(idx);
    });

    document.getElementById("ctxDeleteRow").addEventListener("click", () => {
      const idx = contextRecordIndex;
      closeRowContextMenu();
      if (idx !== null) deleteRecord(idx);
    });

    // Privacy Show/Hide toggles
    document.getElementById("btnToggleGlobalPrivacy").addEventListener("click", toggleGlobalPrivacy);
    document.querySelectorAll(".privacy-toggle-btn[data-privacy-section]").forEach(btn => {
      btn.addEventListener("click", () => toggleSectionPrivacy(btn.dataset.privacySection));
    });

    document.addEventListener("click", e => {
      if (!rowContextMenu.classList.contains("section-hidden") && !rowContextMenu.contains(e.target)) {
        closeRowContextMenu();
      }
    });

    document.addEventListener("contextmenu", e => {
      if (!e.target.closest("#recordsBody tr[data-record-idx]") && !rowContextMenu.contains(e.target)) {
        closeRowContextMenu();
      }
    });

    document.addEventListener("keydown", e => {
      if (e.key === "Escape") {
        const ctxMenu = document.getElementById("rowContextMenu");
        if (ctxMenu && !ctxMenu.classList.contains("section-hidden")) {
          closeRowContextMenu();
          return;
        }
        const pdfModal = document.getElementById("pdfReaderModalBackdrop");
        if (pdfModal && !pdfModal.classList.contains("section-hidden")) {
          closePdfReaderModal();
          return;
        }
        const recModal = document.getElementById("recordModalBackdrop");
        if (recModal && !recModal.classList.contains("section-hidden")) {
          closeRecordModal();
        }
      }
      if (e.altKey && (e.key === "h" || e.key === "H")) {
        e.preventDefault();
        toggleGlobalPrivacy();
      }
    });

    window.addEventListener("scroll", closeRowContextMenu, true);
    window.addEventListener("resize", closeRowContextMenu);
  }

  function buildUchiBookmarkletScript() {
    const hasHttpOrigin = typeof window !== "undefined"
      && window.location
      && window.location.protocol.indexOf("http") === 0
      && window.location.origin;
    const toolOrigin = hasHttpOrigin ? window.location.origin : "http://127.0.0.1:3000";
    const toolBaseUrl = typeof window !== "undefined" && window.location
      ? window.location.href.split("#")[0]
      : "http://127.0.0.1:3000/";

    return `(function(){
  function cs(el){if(!el||el.selectedIndex<0)return '';var o=el.options[el.selectedIndex];if(!o)return '';var t=(o.getAttribute('label')||o.textContent||o.value||'').trim();return /^(?:string|number):/.test(t)?'':t;}
  function rv(r,s){var e=(r||document).querySelector(s);if(!e)return '';return e.tagName==='SELECT'?cs(e):String(e.value||'').trim();}
  function lpn(list,id){if(!Array.isArray(list)||id===undefined||id===null||id==='')return '';for(var i=0;i<list.length;i++){if(String(list[i].userId)===String(id)||String(list[i].id)===String(id))return [list[i].family_name||'',list[i].first_name||''].filter(Boolean).join(' ').trim();}return '';}
  var sc=null;
  try{if(window.angular){var cands=[document.getElementById('accordion'),document.querySelector('[ng-controller]'),document.querySelector('[ng-model="contract.contract_number"]')];for(var q=0;q<cands.length;q++){if(!cands[q])continue;var s=window.angular.element(cands[q]).scope();if(s&&(s.contract||s.privys||s.listProperty)){sc=s;break;}}}}catch(e){}
  var c=(sc&&sc.contract)||{};
  var props=[];
  if(sc&&sc.listProperty&&Array.isArray(sc.listProperty.properties)){
    for(var i=0;i<sc.listProperty.properties.length;i++){
      var p=sc.listProperty.properties[i]||{};
      props.push({type:p.type||'',property_info:p.property_info||'',land_certificate:(p.land&&p.land.land_certificate)||'',car_license_number:(p.vehicle&&p.vehicle.car_license_number)||'',car_regist_number:(p.vehicle&&p.vehicle.car_regist_number)||''});
    }
  }
  if(!props.length){
    document.querySelectorAll('[ng-repeat*="listProperty.properties"]').forEach(function(pe){
      var tp=(rv(pe,'select[ng-model="item.type"]')||'').replace(/^(?:string|number):/,'');
      var pi=rv(pe,'[ng-model="item.property_info"]');
      var lc=rv(pe,'[ng-model="item.land.land_certificate"]');
      var bks=rv(pe,'[ng-model="item.vehicle.car_license_number"]');
      var dk=rv(pe,'[ng-model="item.vehicle.car_regist_number"]');
      if(pi||lc||bks||dk)props.push({type:tp,property_info:pi,land_certificate:lc,car_license_number:bks,car_regist_number:dk});
    });
  }
  var privys=[];
  if(sc&&sc.privys&&Array.isArray(sc.privys.privy)){
    for(var j=0;j<sc.privys.privy.length;j++){
      var grp=sc.privys.privy[j]||{};var ps=Array.isArray(grp.persons)?grp.persons:[];var out=[];
      for(var k=0;k<ps.length;k++){var x=ps[k]||{};out.push({template:x.template,name:x.name||'',passport:x.passport||'',address:x.address||'',org_name:x.org_name||'',org_code:x.org_code||'',org_address:x.org_address||''});}
      privys.push({persons:out});
    }
  }
  if(!privys.length){
    document.querySelectorAll('[ng-repeat*="privys.privy"]').forEach(function(ge){
      var ps=[];
      ge.querySelectorAll('[ng-repeat*="item.persons"]').forEach(function(pe){
        var on=rv(pe,'[ng-model="item1.org_name"]'),oc=rv(pe,'[ng-model="item1.org_code"]'),oa=rv(pe,'[ng-model="item1.org_address"]'),nm=rv(pe,'[ng-model="item1.name"]'),pp=rv(pe,'[ng-model="item1.passport"]'),ad=rv(pe,'[ng-model="item1.address"]');
        if(on||oc||oa||nm||pp||ad)ps.push({template:(on||oc||oa)?2:1,org_name:on,org_code:oc,org_address:oa,name:nm,passport:pp,address:ad});
      });
      if(ps.length)privys.push({persons:ps});
    });
  }
  var payload={
    contract_number:c.contract_number||rv(document,'[ng-model="contract.contract_number"]'),
    received_date:c.received_date||rv(document,'[ng-model="contract.received_date"]'),
    notary_date:c.notary_date||rv(document,'[ng-model="contract.notary_date"]'),
    kind_name:(sc&&sc.contractKind&&sc.contractKind.name)||rv(document,'[ng-model="contractKind.name"]'),
    template_name:(sc&&sc.contractTemplate&&sc.contractTemplate.name)||rv(document,'[ng-model="contractTemplate.name"]'),
    summary:c.summary||rv(document,'[ng-model="contract.summary"]'),
    drafter_name:lpn(sc&&sc.drafters,c.drafter_id)||rv(document,'select[ng-model="contract.drafter_id"]'),
    notary_name:lpn(sc&&sc.notarys,c.notary_id)||rv(document,'select[ng-model="contract.notary_id"]'),
    bank_name:(sc&&sc.bank&&sc.bank.name)||rv(document,'[ng-model="bank.name"]'),
    crediter_name:c.crediter_name||rv(document,'[ng-model="contract.crediter_name"]'),
    cost_tt91:c.cost_tt91!==undefined?c.cost_tt91:rv(document,'[ng-model="contract.cost_tt91"]'),
    cost_draft:c.cost_draft!==undefined?c.cost_draft:rv(document,'[ng-model="contract.cost_draft"]'),
    cost_notary_outsite:c.cost_notary_outsite!==undefined?c.cost_notary_outsite:rv(document,'[ng-model="contract.cost_notary_outsite"]'),
    cost_other_determine:c.cost_other_determine!==undefined?c.cost_other_determine:rv(document,'[ng-model="contract.cost_other_determine"]'),
    note:c.note||rv(document,'[ng-model="contract.note"]'),
    privys:privys,
    properties:props
  };
  var apiUrl=${JSON.stringify(toolOrigin + "/api/uchi-push")};
  var toolUrl=${JSON.stringify(toolBaseUrl)};
  function openViaHash(){
    var b64=btoa(unescape(encodeURIComponent(JSON.stringify(payload))));
    window.open(toolUrl+'#uchi='+encodeURIComponent(b64),'ToolNhapCongChung');
  }
  fetch(apiUrl,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({sourceUrl:location.href,data:payload})})
    .then(function(r){if(!r.ok)throw new Error('HTTP '+r.status);return r.json();})
    .then(function(){alert('Đã gửi hợp đồng '+(payload.contract_number||'')+' sang Tool Nhập Công Chứng!');})
    .catch(function(){openViaHash();});
})();`;
  }

  function updateUchiAutoBadge(text, isReady) {
    const badge = document.getElementById("uchiAutoStatusBadge");
    if (!badge) return;
    badge.textContent = text;
    badge.className = "badge " + (isReady ? "badge-green" : "badge-gray");
  }

  function handleIncomingUchiJson(data, sourceLabel) {
    if (!data || typeof data !== "object") return false;
    const opts = getScannerOptions();
    const parsed = scanner.parseUchiStructuredJson(data, opts);
    if (!parsed) return false;

    const modal = document.getElementById("recordModalBackdrop");
    if (modal && modal.classList.contains("section-hidden")) {
      openAddModal();
    }
    applyScannedDataToForm(parsed, sourceLabel || "Auto đọc trang UCHI");
    const cn = parsed.soHopDong ? "HĐ " + parsed.soHopDong : "dữ liệu mới";
    updateUchiAutoBadge("UCHI: Đã nhận " + cn, true);
    return true;
  }

  function checkUrlHashUchi() {
    const hash = window.location.hash || "";
    const match = hash.match(/uchi=([^&]+)/);
    if (!match) return false;
    try {
      const b64 = decodeURIComponent(match[1]);
      const jsonStr = decodeURIComponent(escape(atob(b64)));
      const data = JSON.parse(jsonStr);
      handleIncomingUchiJson(data, "UCHI URL / Bookmarklet");
      if (history && history.replaceState) {
        history.replaceState(null, "", window.location.pathname + window.location.search);
      } else {
        window.location.hash = "";
      }
      return true;
    } catch (err) {
      console.warn("Không giải mã được dữ liệu #uchi từ URL:", err);
      return false;
    }
  }

  function initAutoUchiControls() {
    const scriptText = buildUchiBookmarkletScript();
    const linkEl = document.getElementById("uchiBookmarkletLink");
    if (linkEl) {
      linkEl.setAttribute("href", "javascript:" + encodeURIComponent(scriptText));
    }

    const copyBtn = document.getElementById("btnCopyUchiScript");
    if (copyBtn) {
      copyBtn.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(scriptText);
          showToast("Đã copy script đọc UCHI! Dán vào Console (F12) ở tab UCHI để gửi dữ liệu.");
        } catch (err) {
          showToast("Không copy tự động được — hãy kéo nút Bookmarklet lên thanh dấu trang.", "error");
        }
      });
    }

    const autoOpt = document.getElementById("optAutoListenUchi");
    if (autoOpt) {
      autoOpt.addEventListener("change", () => {
        if (!global.__HAS_AI_SERVER__) {
          updateUchiAutoBadge("UCHI: Dùng Extension / Bookmarklet", false);
          return;
        }
        updateUchiAutoBadge(
          autoOpt.checked ? "UCHI Auto: Đang lắng nghe" : "UCHI Auto: Đã tạm tắt",
          autoOpt.checked
        );
      });
    }

    window.addEventListener("hashchange", checkUrlHashUchi);
  }

  function startUchiAutoPolling() {
    if (!global.__HAS_AI_SERVER__) {
      updateUchiAutoBadge("UCHI: Dùng Extension / Bookmarklet", false);
      return;
    }

    const SESSION_SEEN_KEY = "uchi_last_seen_id";
    let lastReceivedAt = 0;
    let lastSeenId = "";
    try {
      lastSeenId = sessionStorage.getItem(SESSION_SEEN_KEY) || "";
    } catch (e) {}
    let inFlight = false;
    const autoOpt = document.getElementById("optAutoListenUchi");
    updateUchiAutoBadge(
      autoOpt && autoOpt.checked ? "UCHI Auto: Đang lắng nghe" : "UCHI Auto: Đã tạm tắt",
      Boolean(autoOpt && autoOpt.checked)
    );

    async function pollOnce() {
      if (inFlight) return;
      if (autoOpt && !autoOpt.checked) return;
      inFlight = true;
      try {
        const res = await fetch("/api/uchi-latest?after=" + encodeURIComponent(String(lastReceivedAt)), {
          cache: "no-store"
        });
        if (!res.ok) return;
        const json = await res.json();
        const payload = json && json.payload;
        if (payload && payload.receivedAt > lastReceivedAt) {
          lastReceivedAt = payload.receivedAt;
          if (payload.id && payload.id === lastSeenId) return;
          lastSeenId = payload.id || String(payload.receivedAt);
          try {
            sessionStorage.setItem(SESSION_SEEN_KEY, lastSeenId);
          } catch (e) {}
          handleIncomingUchiJson(payload.data, "Auto đọc trang UCHI");
        }
      } catch (e) {
        // Ignore transient server restart / offline errors
      } finally {
        inFlight = false;
      }
    }

    pollOnce();
    setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      pollOnce();
    }, 2200);

    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) pollOnce();
    });
  }

  document.addEventListener("DOMContentLoaded", function () {
    loadInitialStorage();
    bindEvents();
    initAutoUchiControls();
    initFormDefaults();
    applyPrivacyUI();
    assetAI.initEnvConfig().then(syncAiConfigUI);
    checkUrlHashUchi();
    startUchiAutoPolling();
  });
})(window);
