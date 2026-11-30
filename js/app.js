(function (global) {
  const NotaryApp = global.NotaryApp;
  const { TABLE_HEADERS, utils, scanner, excel } = NotaryApp;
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

  // --- View Tabs ---
  function setActiveView(viewName) {
    const sections = {
      form: document.getElementById("sectionForm"),
      list: document.getElementById("sectionList")
    };

    document.querySelectorAll(".view-tab").forEach(btn => {
      btn.classList.toggle("active", btn.dataset.view === viewName);
    });

    if (viewName === "all") {
      Object.values(sections).forEach(el => el && el.classList.remove("section-hidden"));
    } else {
      Object.entries(sections).forEach(([key, el]) => {
        if (el) el.classList.toggle("section-hidden", key !== viewName);
      });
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
    const info = data || { text: "" };
    const container = document.getElementById("assetsContainer");
    const idx = container.children.length + 1;
    const div = document.createElement("div");
    div.className = "sub-item asset-item";

    const top = document.createElement("div");
    top.className = "sub-item-top";
    const titleSpan = document.createElement("span");
    titleSpan.textContent = "Tài sản #" + idx;
    top.appendChild(titleSpan);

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
      top.appendChild(delBtn);
    }

    const field = document.createElement("div");
    field.className = "field";
    const inp = document.createElement("input");
    inp.type = "text";
    inp.className = "a-text";
    inp.placeholder = "VD: GCN QSDĐ: BK 129527";
    inp.value = info.text || "";
    inp.addEventListener("input", updatePreviews);
    field.appendChild(inp);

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

  function initFormDefaults() {
    editingIndex = null;
    document.getElementById("editModeBadge").textContent = "Chế độ: Thêm mới";
    document.getElementById("submitBtn").textContent = "Lưu vào danh sách";
    document.getElementById("notaryForm").reset();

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

  function handleSaveRecord(e) {
    e.preventDefault();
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
  }

  function editRecord(idx) {
    const r = records[idx];
    if (!r) return;
    editingIndex = idx;
    document.getElementById("submitBtn").textContent = "Cập nhật hồ sơ";
    populateFormFromRecord(r, "Chế độ: Đang sửa hồ sơ #" + r.soCongChung);
    setActiveView("all");
    document.getElementById("sectionForm").scrollIntoView({ behavior: "smooth" });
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
    const tabBadge = document.getElementById("tabListCount");
    if (tabBadge) tabBadge.textContent = totalCount;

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
      shortenAssetGcn: document.getElementById("optShortenAsset").checked
    };
  }

  function applyScannedDataToForm(parsed, sourceLabel) {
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

    if (Array.isArray(parsed.assets) && parsed.assets.length) {
      const container = document.getElementById("assetsContainer");
      container.innerHTML = "";
      parsed.assets.forEach(a => addAsset(a));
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
      Tài sản: <strong>${parsed.assets.length}</strong> |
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
  }

  async function processUploadedImage(fileOrBlob) {
    if (!fileOrBlob) return;
    if (currentOcrImageUrl) URL.revokeObjectURL(currentOcrImageUrl);
    currentOcrImageUrl = URL.createObjectURL(fileOrBlob);

    const previewWrap = document.getElementById("ocrPreviewWrap");
    const thumb = document.getElementById("ocrThumb");
    const progressWrap = document.getElementById("ocrProgressWrap");
    const progressBar = document.getElementById("ocrProgressBar");
    const progressText = document.getElementById("ocrProgressText");
    const ocrResultText = document.getElementById("ocrResultText");

    previewWrap.classList.remove("section-hidden");
    thumb.src = currentOcrImageUrl;
    progressWrap.classList.remove("section-hidden");
    progressBar.style.width = "5%";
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
    // View tabs
    document.querySelectorAll(".view-tab").forEach(btn => {
      btn.addEventListener("click", () => setActiveView(btn.dataset.view));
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
    document.getElementById("notaryForm").addEventListener("submit", handleSaveRecord);
    document.getElementById("btnResetForm").addEventListener("click", initFormDefaults);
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

    // Scanner Paste mode (supports rich HTML from UCHI + plain text + pasted screenshot images!)
    const scanPasteArea = document.getElementById("scanPasteArea");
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
    ["optShortenContract", "optExtractBank", "optShortenSpecialist", "optShortenAsset"].forEach(id => {
      document.getElementById(id).addEventListener("change", () => {
        const activeText = currentScannerMode === "image"
          ? document.getElementById("ocrResultText").value
          : scanPasteArea.value;
        if (activeText.trim()) {
          runUchiParseAndFill(activeText, "Cập nhật tùy chọn");
        }
      });
    });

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
      runUchiParseAndFill(document.getElementById("ocrResultText").value, "Văn bản OCR đã chỉnh");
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
      if (e.key === "Escape") closeRowContextMenu();
      if (e.altKey && (e.key === "h" || e.key === "H")) {
        e.preventDefault();
        toggleGlobalPrivacy();
      }
    });

    window.addEventListener("scroll", closeRowContextMenu, true);
    window.addEventListener("resize", closeRowContextMenu);
  }

  document.addEventListener("DOMContentLoaded", function () {
    loadInitialStorage();
    bindEvents();
    initFormDefaults();
    applyPrivacyUI();
  });
})(window);
