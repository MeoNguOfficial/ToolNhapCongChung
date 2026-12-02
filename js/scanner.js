(function (global) {
  const NotaryApp = global.NotaryApp || (global.NotaryApp = {});
  const { toUpperVi, cleanText, removeVietnameseTones, parseMoneyNumber } = NotaryApp.utils;

  const KNOWN_SPECIALISTS = ["Trinh", "Trung", "Nguyên", "Vy", "Na", "Hà", "Tín", "My", "Tùng", "Trâm"];

  const BANK_KEYWORDS = [
    "ngan hang", "agribank", "sacombank", "vietcombank", "bidv", "vietinbank",
    "techcombank", "mb bank", "mbbank", "acb", "vpbank", "hdbank", "shb",
    "tpbank", "vib", "ocb", "msb", "lpbank", "lienviet", "eximbank", "seabank",
    "nam a", "bac a", "kienlong", "abbank", "pvcombank", "vbsp", "chinh sach xa hoi",
    "saigonbank", "dong a", "shinhan", "woori", "hsbc", "uob", "standard chartered",
    "scb", "vietcapital", "ban viet", "bao viet", "pgbank", "ncb", "oceanbank",
    "gpbank", "cb bank", "cbbank", "vikki", "public bank", "indovina"
  ];

  // Labels that can appear mid-line in 2-column UCHI layouts
  const INLINE_SPLIT_LABELS = [
    "Ngày công chứng",
    "Công chứng viên",
    "Nơi cấp",
    "Đăng kí thay đổi lần thứ",
    "Đăng ký thay đổi lần thứ",
    "Theo",
    "Ngoài văn phòng",
    "Số trang HĐ",
    "Số bản công chứng"
  ];

  // All known UCHI field labels / structural headers (used so empty fields don't swallow the next label)
  const ALL_KNOWN_LABELS = [
    "Chi tiết hợp đồng công chứng",
    "Thông tin hợp đồng",
    "Nhóm hợp đồng",
    "Tên hợp đồng",
    "Số hợp đồng",
    "Số công chứng",
    "Ngày thụ lý",
    "Ngày công chứng",
    "Chuyên viên soạn thảo",
    "Công chứng viên",
    "Tóm tắt nội dung",
    "Giá trị hợp đồng",
    "Địa điểm công chứng",
    "Tại văn phòng",
    "Ngoài văn phòng",
    "Thời hạn",
    "Giải chấp",
    "Thông tin đương sự",
    "Bên A",
    "Bên B",
    "Ông/Bà",
    "Ông",
    "Bà",
    "Họ và tên",
    "Tên đương sự",
    "Ngày sinh",
    "CMND/Hộ chiếu/CCCD",
    "CMND/CCCD",
    "Số CCCD",
    "Số CMND",
    "Ngày cấp",
    "Nơi cấp",
    "Địa chỉ công ty",
    "Địa chỉ trụ sở",
    "Địa chỉ",
    "Nơi thường trú",
    "Hộ khẩu thường trú",
    "Mô tả",
    "Tên công ty",
    "Tên tổ chức",
    "Tên doanh nghiệp",
    "Mã số thuế",
    "MST",
    "Đăng kí lần đầu ngày",
    "Đăng ký lần đầu ngày",
    "Đăng kí thay đổi lần thứ",
    "Đăng ký thay đổi lần thứ",
    "Ngày đăng kí thay đổi",
    "Ngày đăng ký thay đổi",
    "Theo",
    "Họ tên người đại diện",
    "Người đại diện",
    "Chức vụ",
    "Thông tin tài sản",
    "Loại tài sản",
    "Thông tin chi tiết",
    "Số giấy chứng nhận",
    "Biển kiểm soát",
    "Số giấy đăng ký",
    "Số khung",
    "Số máy",
    "Thông tin chủ sở hữu",
    "Thông tin khác",
    "Ngân hàng",
    "Tình trạng hợp đồng",
    "Tên ngân hàng",
    "Cán bộ tín dụng",
    "Thông tin lưu trữ",
    "Số tờ HĐ",
    "Số trang HĐ",
    "Số bản công chứng",
    "File đính kèm",
    "Lưu trữ bản gốc",
    "Thu phí (VNĐ)",
    "Thu phí",
    "Phí công chứng",
    "Thù lao công chứng",
    "Dịch vụ công chứng ngoài",
    "Dịch vụ xác minh khác",
    "Tổng phí",
    "Ghi chú",
    "Chỉnh sửa",
    "Sao chép HĐ",
    "Tạo phụ lục",
    "Hủy hợp đồng",
    "Xóa hợp đồng",
    "Quay lại danh sách"
  ];

  const UI_NOISE_LINES = new Set([
    "chỉnh sửa", "sao chép hđ", "tạo phụ lục", "hủy hợp đồng",
    "xóa hợp đồng", "quay lại danh sách", "thông tin chi tiết",
    "tại văn phòng", "ngoài văn phòng", "không có file đính kèm",
    "hợp đồng cần bổ sung hồ sơ", "hợp đồng lỗi"
  ]);

  function unwrapChromeViewSource(html) {
    if (!html || !html.includes('class="line-content"')) return html;
    const doc = new DOMParser().parseFromString(html, "text/html");
    const cells = doc.querySelectorAll("td.line-content");
    if (!cells.length) return html;
    return Array.from(cells).map(td => td.textContent || "").join("\n");
  }

  function htmlToStructuredText(html) {
    if (!html || typeof DOMParser === "undefined") return "";
    const unwrapped = unwrapChromeViewSource(html);
    const doc = new DOMParser().parseFromString(unwrapped, "text/html");

    doc.querySelectorAll("script, style, noscript, svg, nav, aside, .sidebar, .main-sidebar, .navbar, .select2-container, .ng-hide").forEach(el => el.remove());

    doc.querySelectorAll("input").forEach(inp => {
      const type = (inp.getAttribute("type") || "text").toLowerCase();
      if (type === "hidden" || type === "button" || type === "submit" || type === "reset") {
        inp.remove();
        return;
      }
      if (type === "checkbox" || type === "radio") {
        const isChecked = inp.checked || inp.hasAttribute("checked");
        inp.replaceWith(doc.createTextNode(isChecked ? " [x] " : " "));
        return;
      }
      const val = inp.getAttribute("value") || inp.value || "";
      inp.replaceWith(doc.createTextNode(" " + val + " "));
    });

    doc.querySelectorAll("select").forEach(sel => {
      const opt = sel.querySelector("option[selected]") || sel.options[sel.selectedIndex];
      let text = opt ? (opt.getAttribute("label") || opt.textContent || opt.value || "") : "";
      if (/^(?:string|number):/.test(text)) text = "";
      sel.replaceWith(doc.createTextNode(" " + text + " "));
    });

    doc.querySelectorAll("textarea").forEach(ta => {
      const text = ta.textContent || ta.value || "";
      ta.replaceWith(doc.createTextNode(" " + text + " "));
    });

    doc.querySelectorAll("button").forEach(btn => {
      const txt = (btn.textContent || "").trim().toLowerCase();
      if (UI_NOISE_LINES.has(txt)) btn.remove();
    });

    const BLOCK_TAGS = new Set(["TR", "DIV", "P", "LI", "H1", "H2", "H3", "H4", "H5", "H6", "SECTION", "ARTICLE", "HEADER", "FOOTER"]);
    const lines = [];
    let currentLine = "";

    function flushLine() {
      const trimmed = currentLine.replace(/\s+/g, " ").trim();
      if (trimmed) lines.push(trimmed);
      currentLine = "";
    }

    function walk(node) {
      if (!node) return;
      if (node.nodeType === Node.TEXT_NODE) {
        currentLine += node.textContent;
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return;

      const tag = node.tagName;
      if (tag === "BR") {
        flushLine();
        return;
      }
      if (tag === "TD" || tag === "TH") {
        currentLine += "\t";
      }

      const isBlock = BLOCK_TAGS.has(tag);
      if (isBlock) flushLine();
      node.childNodes.forEach(walk);
      if (isBlock) flushLine();
    }

    walk(doc.body);
    flushLine();
    return lines.join("\n");
  }

  function isBankName(name) {
    const norm = removeVietnameseTones(name);
    if (!norm) return false;
    return BANK_KEYWORDS.some(kw => norm.includes(kw));
  }

  function splitBankNameAndBranch(rawBankName) {
    const clean = cleanText(rawBankName);
    if (!clean) return { bankName: "", bankBranch: "" };

    // Match separator before branch keywords: "- CHI NHÁNH ...", "- PGD ...", "CHI NHÁNH ..."
    const branchRegex = /\s*(?:[-–—]\s*)?(?=(?:CHI\s*NHÁNH|CHI\s*NHANH|CN\s|PGD\s|PHÒNG\s*GIAO\s*DỊCH|PHONG\s*GIAO\s*DICH))/i;
    const match = clean.match(branchRegex);
    if (match && match.index > 0) {
      const bankName = clean.slice(0, match.index).replace(/[-–—\s]+$/, "").trim();
      const bankBranch = clean.slice(match.index).replace(/^[-–—\s]+/, "").trim();
      return { bankName, bankBranch };
    }

    // Fallback: split by first " - "
    const dashIdx = clean.indexOf(" - ");
    if (dashIdx > 0) {
      return {
        bankName: clean.slice(0, dashIdx).trim(),
        bankBranch: clean.slice(dashIdx + 3).trim()
      };
    }

    return { bankName: clean, bankBranch: "" };
  }

  function shortenContractNumber(rawNo) {
    const s = cleanText(rawNo);
    if (!s) return "";
    // e.g. "004528/2026" -> "4528"
    const m = s.match(/^0*(\d+)\s*(?:\/\s*\d{2,4})?$/);
    if (m) return m[1];
    return s;
  }

  function shortenSpecialist(rawName) {
    const s = cleanText(rawName);
    if (!s) return "";
    const parts = s.split(/\s+/).filter(Boolean);
    const lastWord = parts.length ? parts[parts.length - 1] : s;
    const normLast = removeVietnameseTones(lastWord);

    // Match given name (last word in Vietnamese full names) first so surname "Nguyễn" does not collide with "Nguyên"
    for (const sp of KNOWN_SPECIALISTS) {
      if (removeVietnameseTones(sp) === normLast) return sp;
    }

    const normFull = removeVietnameseTones(s);
    for (const sp of KNOWN_SPECIALISTS) {
      const normSp = removeVietnameseTones(sp);
      const regex = new RegExp(`(?:^|\\s)${normSp}(?:$|\\s)`, "i");
      if (regex.test(normFull)) return sp;
    }
    return parts.length > 1 ? lastWord : s;
  }

  function extractPhoiFromText(rawText) {
    const s = cleanText(rawText);
    if (!s) return "";
    const explicit = s.match(/(?:số\s*phôi|số\s*hiệu|số\s*seri|GCN\s*(?:QSDĐ|QSDD|QSHNƠ)?\s*:?\s*|số\s*phát\s*hành\s*:?\s*)([A-Z]{1,3}\s*\d{5,9})/i);
    if (explicit) return explicit[1].replace(/\s+/g, " ").trim().toUpperCase();
    const standalone = s.match(/\b([A-Z]{2}\s*\d{6,9})\b/);
    return standalone ? standalone[1].replace(/\s+/g, " ").trim().toUpperCase() : "";
  }

  function extractVehicleFieldsFromText(rawText) {
    const s = cleanText(rawText);
    if (!s) return { bks: "", sdk: "" };
    const bksMatch = s.match(/(?:biển(?:\s*số)?(?:\s*kiểm\s*soát)?|BKS|BS)\s*:?\s*([0-9]{2}[A-Z]{1,2}\d?\s*[-–.]?\s*[0-9]{3,5}(?:\.[0-9]{2})?)/i)
      || s.match(/\b([0-9]{2}[A-Z]{1,2}\d?[-–][0-9]{3,5}(?:\.[0-9]{2})?)\b/i);
    const sdkMatch = s.match(/(?:số(?:\s*giấy)?\s*đăng\s*ký(?:\s*xe)?|ĐK\s*số|SĐK)\s*:?\s*([A-Z0-9./-]{4,25})/i);
    return {
      bks: bksMatch ? bksMatch[1].replace(/\s+/g, "").toUpperCase() : "",
      sdk: sdkMatch ? sdkMatch[1].replace(/[,.;]+$/, "").trim().toUpperCase() : ""
    };
  }

  function formatCompactAsset(asset) {
    const a = typeof asset === "string" ? { text: asset } : (asset || {});
    const raw = cleanText(a.text || "");
    const typeCode = String(a.type || "").trim();
    const typeNorm = removeVietnameseTones(a.assetType || "");
    const textNorm = removeVietnameseTones(raw);

    const isVehicle =
      typeCode === "02" ||
      /oto|o to|xe may|mo to|phuong tien/.test(typeNorm) ||
      /\b(?:bks|bien kiem soat|bien so|xe o to|o to|xe mo to|xe may|so dang ky)\b/.test(textNorm);

    const isLand =
      typeCode === "01" ||
      /nha dat|chung cu|dat|qsdd/.test(typeNorm) ||
      /\b(?:gcn|qsdd|quyen su dung dat|so phoi|thua dat|to ban do)\b/.test(textNorm);

    if (isVehicle) {
      const parsedVeh = extractVehicleFieldsFromText(raw);
      const bks = cleanText(a.vehicleLicense || parsedVeh.bks).toUpperCase();
      const sdk = cleanText(a.vehicleRegist || parsedVeh.sdk).toUpperCase();

      let prefix = "Xe";
      if (/\b(?:xe o to|o to|xe tai|ban tai|xe hoi)\b/.test(textNorm)) prefix = "Xe ô tô";
      else if (/\b(?:xe mo to|mo to|xe may|xe gan may)\b/.test(textNorm)) prefix = "Xe mô tô";

      const parts = [];
      if (bks) parts.push(`BKS: ${bks}`);
      if (sdk) parts.push(`Số ĐK: ${sdk}`);
      if (parts.length) return `${prefix} ${parts.join(", ")}`;
    }

    if (isLand) {
      const phoi = cleanText(a.landCertificate || extractPhoiFromText(raw)).toUpperCase();
      if (phoi) {
        return /^GCN\b/i.test(phoi) ? phoi : `GCN QSDĐ: ${phoi}`;
      }
    }

    return raw;
  }

  function splitTwoColumnLines(rawText) {
    const inputLines = String(rawText || "").replace(/\r\n/g, "\n").split("\n");
    const result = [];

    const splitPattern = new RegExp(
      `\\s+(?=(?:${INLINE_SPLIT_LABELS.map(l => l.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})(?:\\s*:|\\s+|$))`,
      "gi"
    );

    inputLines.forEach(line => {
      const trimmed = line.trim();
      if (!trimmed) return;

      // First split by tabs if present with >= 3 parts (Label1 \t Val1 \t Label2 \t Val2)
      if (trimmed.includes("\t")) {
        const tabParts = trimmed.split("\t").map(s => s.trim()).filter(Boolean);
        if (tabParts.length >= 3 && isKnownLabelOnly(tabParts[0]) && isKnownLabelOnly(tabParts[2])) {
          result.push(`${tabParts[0]} ${tabParts[1]}`);
          result.push(`${tabParts[2]} ${tabParts.slice(3).join(" ")}`);
          return;
        }
        result.push(tabParts.join(" "));
        return;
      }

      const subLines = trimmed.split(splitPattern).map(s => s.trim()).filter(Boolean);
      subLines.forEach(s => result.push(s));
    });

    return result;
  }

  function isKnownLabelOnly(line) {
    const norm = removeVietnameseTones(line).replace(/[:\s]+$/, "");
    if (!norm) return false;
    if (/^(duong su|tai san)\s*\d+$/i.test(norm)) return true;
    if (/^ben\s+(?:the chap|nhan the chap|chuyen nhuong|nhan chuyen nhuong|tang cho|nhan tang cho|ban|mua|uy quyen|duoc uy quyen|thue|cho thue|thu ba|a|b)\b/i.test(norm)) return true;
    return ALL_KNOWN_LABELS.some(lbl => removeVietnameseTones(lbl) === norm);
  }

  function matchLabelAndInlineValue(line, labelVariants) {
    const nfcLine = String(line || "").normalize("NFC");
    const normLine = removeVietnameseTones(nfcLine);
    // Sort longest first so "Dia chi cong ty" matches before "Dia chi"
    const sorted = [...labelVariants].sort((a, b) => b.length - a.length);
    for (const lbl of sorted) {
      const nfcLbl = lbl.normalize("NFC");
      const normLbl = removeVietnameseTones(nfcLbl);
      if (normLine === normLbl || normLine === normLbl + ":") {
        return { matched: true, label: lbl, inlineValue: "" };
      }
      if (normLine.startsWith(normLbl)) {
        const restChar = normLine.charAt(normLbl.length);
        if (restChar === ":" || restChar === " " || restChar === "\t") {
          const origRest = nfcLine.slice(nfcLbl.length).replace(/^[\s:]+/, "").trim();
          return { matched: true, label: lbl, inlineValue: origRest };
        }
      }
    }
    return { matched: false, label: "", inlineValue: "" };
  }

  function isAnyKnownLineStart(line) {
    if (!line) return true;
    const norm = removeVietnameseTones(line);
    if (/^(duong su|tai san)\s*\d+\b/i.test(norm)) return true;
    if (/^ben\s+(?:the chap|nhan the chap|chuyen nhuong|nhan chuyen nhuong|tang cho|nhan tang cho|ban|mua|uy quyen|duoc uy quyen|thue|cho thue|thu ba|a\b|b\b)/i.test(norm)) return true;
    return ALL_KNOWN_LABELS.some(lbl => {
      const nl = removeVietnameseTones(lbl);
      return norm === nl || norm.startsWith(nl + ":") || norm.startsWith(nl + " ");
    });
  }

  function consumeValue(lines, index, inlineValue, allowMultiLine) {
    if (inlineValue) {
      if (!allowMultiLine) return { value: inlineValue, nextIndex: index };
      const extra = [inlineValue];
      let j = index + 1;
      while (j < lines.length && !isAnyKnownLineStart(lines[j])) {
        const low = lines[j].trim().toLowerCase();
        if (UI_NOISE_LINES.has(low)) break;
        extra.push(lines[j].trim());
        j++;
      }
      return { value: extra.join("\n").trim(), nextIndex: j - 1 };
    }

    // Look ahead to next line if it is NOT a known label
    if (index + 1 < lines.length && !isAnyKnownLineStart(lines[index + 1])) {
      const nextLow = lines[index + 1].trim().toLowerCase();
      if (UI_NOISE_LINES.has(nextLow)) {
        return { value: "", nextIndex: index };
      }
      if (!allowMultiLine) {
        return { value: lines[index + 1].trim(), nextIndex: index + 1 };
      }
      const extra = [];
      let j = index + 1;
      while (j < lines.length && !isAnyKnownLineStart(lines[j])) {
        const low = lines[j].trim().toLowerCase();
        if (UI_NOISE_LINES.has(low)) break;
        extra.push(lines[j].trim());
        j++;
      }
      return { value: extra.join("\n").trim(), nextIndex: j - 1 };
    }

    return { value: "", nextIndex: index };
  }

  function parseUchiText(rawText, options) {
    const opts = Object.assign({
      shortenContractNumber: true,
      extractBankFromParty: true,
      shortenSpecialistName: true,
      compactAsset: true
    }, options || {});

    const lines = splitTwoColumnLines(rawText);

    const parsed = {
      soHopDongRaw: "",
      soCongChung: "",
      ngayThuLy: "",
      ngayCongChung: "",
      tenHopDong: "",
      nhomHopDong: "",
      tomTatNoiDung: "",
      giaTriHopDong: "",
      congChungVien: "",
      chuyenVienRaw: "",
      tenChuyenVien: "",
      parties: [],
      assets: [],
      bank: { bankName: "", bankBranch: "", bankRep: "" },
      phiCongChung: "",
      thuLaoCongChung: "",
      dichVuNgoai: "",
      dichVuXacMinh: "",
      ghiChu: "",
      otherBankName: "",
      otherCreditOfficer: ""
    };

    let section = "contract"; // contract | parties | assets | other
    let otherSub = ""; // bank | storage | fees
    let currentGroupRole = "A"; // A | B | other
    let currentParty = null;
    let currentAsset = null;

    function pushCurrentParty() {
      if (!currentParty) return;
      if (currentParty.name || currentParty.code || currentParty.address || currentParty.companyAddress) {
        parsed.parties.push(currentParty);
      }
      currentParty = null;
    }

    function pushCurrentAsset() {
      if (!currentAsset) return;
      if (currentAsset.text || currentAsset.landCertificate || currentAsset.vehicleLicense || currentAsset.vehicleRegist) {
        parsed.assets.push(currentAsset);
      }
      currentAsset = null;
    }

    function ensureParty() {
      if (!currentParty) {
        currentParty = {
          role: currentGroupRole,
          type: "individual",
          name: "",
          code: "",
          address: "",
          companyAddress: "",
          repName: "",
          repCccd: "",
          repAddress: "",
          hasMst: false
        };
      }
      return currentParty;
    }

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;
      const norm = removeVietnameseTones(line);
      if (UI_NOISE_LINES.has(line.toLowerCase())) continue;

      // Major section switches
      if (/^thong tin hop dong$/i.test(norm)) {
        section = "contract";
        continue;
      }
      if (/^thong tin duong su$/i.test(norm)) {
        section = "parties";
        continue;
      }
      if (/^thong tin tai san$/i.test(norm)) {
        pushCurrentParty();
        section = "assets";
        continue;
      }
      if (/^thong tin khac$/i.test(norm)) {
        pushCurrentParty();
        pushCurrentAsset();
        section = "other";
        otherSub = "";
        continue;
      }
      if (/^thu phi(?:\s*\(vn[dđ]\))?$/i.test(norm)) {
        pushCurrentParty();
        pushCurrentAsset();
        section = "other";
        otherSub = "fees";
        continue;
      }

      // Subsections inside "Thông tin khác"
      if (section === "other") {
        if (/^ngan hang$/i.test(norm)) { otherSub = "bank"; continue; }
        if (/^thong tin luu tru$/i.test(norm)) { otherSub = "storage"; continue; }
        if (/^thu phi/i.test(norm)) { otherSub = "fees"; continue; }
      }

      // Party group headers
      if (section === "parties") {
        if (/^ben\b.*(?:ben a|the chap|chuyen nhuong|tang cho|uy quyen|ban|cho thue)\b/i.test(norm) && !norm.includes("nhan") && !norm.includes("duoc")) {
          pushCurrentParty();
          currentGroupRole = "A";
          continue;
        }
        if (/^ben\b.*(?:ben b|nhan the chap|nhan chuyen nhuong|nhan tang cho|duoc uy quyen|mua|thue)\b/i.test(norm)) {
          pushCurrentParty();
          currentGroupRole = "B";
          continue;
        }
        if (/^duong su\s*\d+/i.test(norm)) {
          pushCurrentParty();
          ensureParty();
          continue;
        }
      }

      // Asset items
      if (section === "assets" && /^tai san\s*\d+/i.test(norm)) {
        pushCurrentAsset();
        currentAsset = { assetType: "", text: "", landCertificate: "", vehicleLicense: "", vehicleRegist: "" };
        continue;
      }

      // CONTRACT SECTION FIELDS
      if (section === "contract") {
        let m = matchLabelAndInlineValue(line, ["Nhóm hợp đồng"]);
        if (m.matched) {
          const res = consumeValue(lines, i, m.inlineValue, false);
          parsed.nhomHopDong = res.value;
          i = res.nextIndex;
          continue;
        }
        m = matchLabelAndInlineValue(line, ["Tên hợp đồng"]);
        if (m.matched) {
          const res = consumeValue(lines, i, m.inlineValue, false);
          parsed.tenHopDong = res.value;
          i = res.nextIndex;
          continue;
        }
        m = matchLabelAndInlineValue(line, ["Số hợp đồng", "Số công chứng"]);
        if (m.matched) {
          const res = consumeValue(lines, i, m.inlineValue, false);
          parsed.soHopDongRaw = res.value;
          parsed.soCongChung = opts.shortenContractNumber ? shortenContractNumber(res.value) : res.value;
          i = res.nextIndex;
          continue;
        }
        m = matchLabelAndInlineValue(line, ["Ngày thụ lý"]);
        if (m.matched) {
          const res = consumeValue(lines, i, m.inlineValue, false);
          parsed.ngayThuLy = res.value;
          i = res.nextIndex;
          continue;
        }
        m = matchLabelAndInlineValue(line, ["Ngày công chứng"]);
        if (m.matched) {
          const res = consumeValue(lines, i, m.inlineValue, false);
          parsed.ngayCongChung = res.value;
          i = res.nextIndex;
          continue;
        }
        m = matchLabelAndInlineValue(line, ["Chuyên viên soạn thảo"]);
        if (m.matched) {
          const res = consumeValue(lines, i, m.inlineValue, false);
          parsed.chuyenVienRaw = res.value;
          parsed.tenChuyenVien = opts.shortenSpecialistName ? shortenSpecialist(res.value) : res.value;
          i = res.nextIndex;
          continue;
        }
        m = matchLabelAndInlineValue(line, ["Công chứng viên"]);
        if (m.matched) {
          const res = consumeValue(lines, i, m.inlineValue, false);
          parsed.congChungVien = toUpperVi(res.value);
          i = res.nextIndex;
          continue;
        }
        m = matchLabelAndInlineValue(line, ["Tóm tắt nội dung"]);
        if (m.matched) {
          const res = consumeValue(lines, i, m.inlineValue, true);
          parsed.tomTatNoiDung = res.value;
          i = res.nextIndex;
          continue;
        }
        m = matchLabelAndInlineValue(line, ["Giá trị hợp đồng"]);
        if (m.matched) {
          const res = consumeValue(lines, i, m.inlineValue, false);
          parsed.giaTriHopDong = res.value;
          i = res.nextIndex;
          continue;
        }
      }

      // PARTIES SECTION FIELDS
      if (section === "parties") {
        let m = matchLabelAndInlineValue(line, ["Tên công ty", "Tên tổ chức", "Tên doanh nghiệp"]);
        if (m.matched) {
          const p = ensureParty();
          p.type = "company";
          const res = consumeValue(lines, i, m.inlineValue, false);
          p.name = toUpperVi(res.value);
          i = res.nextIndex;
          continue;
        }
        m = matchLabelAndInlineValue(line, ["Mã số thuế", "MST"]);
        if (m.matched) {
          const p = ensureParty();
          p.type = "company";
          p.hasMst = true;
          const res = consumeValue(lines, i, m.inlineValue, false);
          p.code = res.value;
          i = res.nextIndex;
          continue;
        }
        m = matchLabelAndInlineValue(line, ["Địa chỉ công ty", "Địa chỉ trụ sở"]);
        if (m.matched) {
          const p = ensureParty();
          p.type = "company";
          const res = consumeValue(lines, i, m.inlineValue, false);
          p.companyAddress = res.value;
          p.address = res.value;
          i = res.nextIndex;
          continue;
        }
        m = matchLabelAndInlineValue(line, ["Họ tên người đại diện", "Người đại diện"]);
        if (m.matched) {
          const p = ensureParty();
          const res = consumeValue(lines, i, m.inlineValue, false);
          p.repName = toUpperVi(res.value);
          i = res.nextIndex;
          continue;
        }
        m = matchLabelAndInlineValue(line, ["Ông/Bà", "Ông", "Bà", "Họ và tên", "Tên đương sự"]);
        if (m.matched) {
          const p = ensureParty();
          const res = consumeValue(lines, i, m.inlineValue, false);
          if (!p.name) p.name = toUpperVi(res.value);
          i = res.nextIndex;
          continue;
        }
        m = matchLabelAndInlineValue(line, ["CMND/Hộ chiếu/CCCD", "CMND/CCCD", "Số CCCD", "Số CMND"]);
        if (m.matched) {
          const p = ensureParty();
          const res = consumeValue(lines, i, m.inlineValue, false);
          if (p.type === "company" && (p.hasMst || p.repName)) {
            p.repCccd = res.value;
          } else {
            p.code = res.value;
          }
          i = res.nextIndex;
          continue;
        }
        m = matchLabelAndInlineValue(line, ["Địa chỉ", "Nơi thường trú", "Hộ khẩu thường trú"]);
        if (m.matched) {
          const p = ensureParty();
          const res = consumeValue(lines, i, m.inlineValue, false);
          if (p.type === "company" && (p.companyAddress || p.repName)) {
            p.repAddress = res.value;
          } else {
            p.address = res.value;
          }
          i = res.nextIndex;
          continue;
        }
      }

      // ASSETS SECTION FIELDS
      if (section === "assets") {
        if (!currentAsset) currentAsset = { assetType: "", text: "", landCertificate: "", vehicleLicense: "", vehicleRegist: "" };
        let m = matchLabelAndInlineValue(line, ["Loại tài sản"]);
        if (m.matched) {
          const res = consumeValue(lines, i, m.inlineValue, false);
          currentAsset.assetType = res.value;
          i = res.nextIndex;
          continue;
        }
        m = matchLabelAndInlineValue(line, ["Số giấy chứng nhận"]);
        if (m.matched) {
          const res = consumeValue(lines, i, m.inlineValue, false);
          currentAsset.landCertificate = res.value;
          i = res.nextIndex;
          continue;
        }
        m = matchLabelAndInlineValue(line, ["Biển kiểm soát"]);
        if (m.matched) {
          const res = consumeValue(lines, i, m.inlineValue, false);
          currentAsset.vehicleLicense = res.value;
          i = res.nextIndex;
          continue;
        }
        m = matchLabelAndInlineValue(line, ["Số giấy đăng ký"]);
        if (m.matched) {
          const res = consumeValue(lines, i, m.inlineValue, false);
          currentAsset.vehicleRegist = res.value;
          i = res.nextIndex;
          continue;
        }
        m = matchLabelAndInlineValue(line, ["Thông tin tài sản"]);
        if (m.matched) {
          const res = consumeValue(lines, i, m.inlineValue, true);
          currentAsset.text = res.value.replace(/\s*\n\s*/g, " ").trim();
          i = res.nextIndex;
          continue;
        }
      }

      // OTHER SECTION FIELDS (Bank + Fees + Notes)
      if (section === "other") {
        let m = matchLabelAndInlineValue(line, ["Tên ngân hàng"]);
        if (m.matched) {
          const res = consumeValue(lines, i, m.inlineValue, false);
          parsed.otherBankName = res.value;
          i = res.nextIndex;
          continue;
        }
        m = matchLabelAndInlineValue(line, ["Cán bộ tín dụng"]);
        if (m.matched) {
          const res = consumeValue(lines, i, m.inlineValue, false);
          parsed.otherCreditOfficer = res.value;
          i = res.nextIndex;
          continue;
        }
        m = matchLabelAndInlineValue(line, ["Phí công chứng"]);
        if (m.matched) {
          const res = consumeValue(lines, i, m.inlineValue, false);
          parsed.phiCongChung = res.value;
          i = res.nextIndex;
          continue;
        }
        m = matchLabelAndInlineValue(line, ["Thù lao công chứng"]);
        if (m.matched) {
          const res = consumeValue(lines, i, m.inlineValue, false);
          parsed.thuLaoCongChung = res.value;
          i = res.nextIndex;
          continue;
        }
        m = matchLabelAndInlineValue(line, ["Dịch vụ công chứng ngoài"]);
        if (m.matched) {
          const res = consumeValue(lines, i, m.inlineValue, false);
          parsed.dichVuNgoai = res.value;
          i = res.nextIndex;
          continue;
        }
        m = matchLabelAndInlineValue(line, ["Dịch vụ xác minh khác"]);
        if (m.matched) {
          const res = consumeValue(lines, i, m.inlineValue, false);
          parsed.dichVuXacMinh = res.value;
          i = res.nextIndex;
          continue;
        }
        m = matchLabelAndInlineValue(line, ["Ghi chú"]);
        if (m.matched) {
          const res = consumeValue(lines, i, m.inlineValue, true);
          parsed.ghiChu = res.value;
          i = res.nextIndex;
          continue;
        }
      }
    }

    pushCurrentParty();
    pushCurrentAsset();
    return finalizeParsedUchi(parsed, opts);
  }

  function finalizeParsedUchi(parsed, opts) {
    // Post-process parties vs bank
    const finalPersons = [];
    let extractedBank = null;

    (parsed.parties || []).forEach(p => {
      const shouldMoveToBank =
        opts.extractBankFromParty &&
        p.type === "company" &&
        isBankName(p.name) &&
        !extractedBank;

      if (shouldMoveToBank) {
        const split = splitBankNameAndBranch(p.name);
        extractedBank = {
          bankName: split.bankName,
          bankBranch: split.bankBranch,
          bankRep: parsed.otherCreditOfficer || p.repName || ""
        };
      } else {
        finalPersons.push({
          type: p.type,
          name: p.name,
          code: p.code,
          address: p.companyAddress || p.address
        });
      }
    });

    if (!extractedBank && (parsed.otherBankName || parsed.otherCreditOfficer)) {
      const split = splitBankNameAndBranch(parsed.otherBankName);
      extractedBank = {
        bankName: toUpperVi(split.bankName),
        bankBranch: toUpperVi(split.bankBranch),
        bankRep: toUpperVi(parsed.otherCreditOfficer)
      };
    }

    // Format assets (compact: Xe -> BKS + Số ĐK; Nhà đất -> Số phôi)
    const finalAssets = (parsed.assets || [])
      .map(a => {
        const text = opts.compactAsset !== false ? formatCompactAsset(a) : cleanText(a.text || "");
        return text ? { text } : null;
      })
      .filter(Boolean);

    // Calculate combined Thu lao (thuLaoCongChung + dichVuNgoai + dichVuXacMinh)
    const tl1 = parseMoneyNumber(parsed.thuLaoCongChung) || 0;
    const tl2 = parseMoneyNumber(parsed.dichVuNgoai) || 0;
    const tl3 = parseMoneyNumber(parsed.dichVuXacMinh) || 0;
    const totalThuLao = tl1 + tl2 + tl3;

    const phiNum = parseMoneyNumber(parsed.phiCongChung);

    return {
      soCongChung: parsed.soCongChung,
      ngayCongChung: parsed.ngayCongChung || parsed.ngayThuLy,
      loaiHopDong: parsed.tenHopDong || parsed.tomTatNoiDung,
      congChungVien: parsed.congChungVien,
      tenChuyenVien: parsed.tenChuyenVien,
      persons: finalPersons,
      assets: finalAssets,
      bank: extractedBank || { bankName: "", bankBranch: "", bankRep: "" },
      thuLao: totalThuLao > 0 ? totalThuLao.toLocaleString("vi-VN") : "",
      phiCongChung: phiNum !== null && phiNum > 0 ? phiNum.toLocaleString("vi-VN") : "",
      ghiChu: parsed.ghiChu || ""
    };
  }

  function parseUchiStructuredJson(payload, options) {
    const opts = Object.assign({
      shortenContractNumber: true,
      extractBankFromParty: true,
      shortenSpecialistName: true,
      compactAsset: true
    }, options || {});

    const raw = payload || {};
    const parties = [];
    (raw.privys || []).forEach(group => {
      const persons = Array.isArray(group.persons) ? group.persons : [group];
      persons.forEach(p => {
        const orgName = p.org_name || p.orgName || "";
        const orgCode = p.org_code || p.orgCode || "";
        const orgAddr = p.org_address || p.orgAddress || "";
        const isCompany = Boolean(orgName || orgCode || orgAddr || p.template === 2 || p.template === "2");
        if (isCompany) {
          parties.push({
            type: "company",
            name: toUpperVi(orgName || p.name || ""),
            code: cleanText(orgCode || p.passport || ""),
            companyAddress: cleanText(orgAddr || p.address || ""),
            address: cleanText(orgAddr || p.address || ""),
            repName: toUpperVi(p.name || "")
          });
        } else {
          parties.push({
            type: "individual",
            name: toUpperVi(p.name || ""),
            code: cleanText(p.passport || ""),
            address: cleanText(p.address || "")
          });
        }
      });
    });

    const assets = (raw.properties || []).map(prop => ({
      type: String(prop.type || ""),
      assetType: cleanText(prop.assetType || prop.typeText || ""),
      text: cleanText(prop.property_info || prop.propertyInfo || ""),
      landCertificate: cleanText(prop.land_certificate || prop.landCertificate || (prop.land && prop.land.land_certificate) || ""),
      vehicleLicense: cleanText(prop.car_license_number || prop.carLicenseNumber || (prop.vehicle && prop.vehicle.car_license_number) || ""),
      vehicleRegist: cleanText(prop.car_regist_number || prop.carRegistNumber || (prop.vehicle && prop.vehicle.car_regist_number) || "")
    }));

    const contractNoRaw = cleanText(raw.contract_number || raw.contractNumber || "");
    const drafterRaw = cleanText(raw.drafter_name || raw.drafterName || "");

    const parsed = {
      soHopDongRaw: contractNoRaw,
      soCongChung: opts.shortenContractNumber ? shortenContractNumber(contractNoRaw) : contractNoRaw,
      ngayThuLy: cleanText(raw.received_date || raw.receivedDate || ""),
      ngayCongChung: cleanText(raw.notary_date || raw.notaryDate || ""),
      tenHopDong: cleanText(raw.template_name || raw.kind_name || raw.contractName || ""),
      tomTatNoiDung: cleanText(raw.summary || ""),
      congChungVien: toUpperVi(raw.notary_name || raw.notaryName || ""),
      chuyenVienRaw: drafterRaw,
      tenChuyenVien: opts.shortenSpecialistName ? shortenSpecialist(drafterRaw) : drafterRaw,
      parties,
      assets,
      otherBankName: cleanText(raw.bank_name || raw.bankName || ""),
      otherCreditOfficer: cleanText(raw.crediter_name || raw.crediterName || ""),
      phiCongChung: (raw.cost_tt91 !== undefined ? raw.cost_tt91 : raw.costTt91) !== undefined ? String(raw.cost_tt91 !== undefined ? raw.cost_tt91 : raw.costTt91) : "",
      thuLaoCongChung: (raw.cost_draft !== undefined ? raw.cost_draft : raw.costDraft) !== undefined ? String(raw.cost_draft !== undefined ? raw.cost_draft : raw.costDraft) : "",
      dichVuNgoai: (raw.cost_notary_outsite !== undefined ? raw.cost_notary_outsite : raw.costNotaryOutsite) !== undefined ? String(raw.cost_notary_outsite !== undefined ? raw.cost_notary_outsite : raw.costNotaryOutsite) : "",
      dichVuXacMinh: (raw.cost_other_determine !== undefined ? raw.cost_other_determine : raw.costOtherDetermine) !== undefined ? String(raw.cost_other_determine !== undefined ? raw.cost_other_determine : raw.costOtherDetermine) : "",
      ghiChu: cleanText(raw.note || "")
    };

    return finalizeParsedUchi(parsed, opts);
  }

  function parseCccdQr(rawText) {
    const clean = String(rawText || "").trim();
    if (!clean.includes("|")) return null;
    const parts = clean.split("|").map(s => s.trim());
    if (parts.length < 6) return null;
    const cccd = parts[0].replace(/\s+/g, "");
    if (!/^\d{9,12}$/.test(cccd)) return null;
    const name = toUpperVi(parts[2] || "");
    const address = parts[5] || "";
    if (!name && !address) return null;
    return {
      type: "individual",
      name,
      code: cccd,
      address,
      dob: parts[3] || "",
      gender: parts[4] || "",
      issueDate: parts[6] || ""
    };
  }

  let tesseractPromise = null;
  function loadTesseract() {
    if (global.Tesseract) return Promise.resolve(global.Tesseract);
    if (tesseractPromise) return tesseractPromise;

    tesseractPromise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js";
      script.async = true;
      script.onload = () => {
        if (global.Tesseract) resolve(global.Tesseract);
        else reject(new Error("Không khởi tạo được Tesseract.js"));
      };
      script.onerror = () => {
        tesseractPromise = null;
        reject(new Error("Không tải được thư viện OCR (kiểm tra kết nối mạng)."));
      };
      document.head.appendChild(script);
    });
    return tesseractPromise;
  }

  async function detectQrFromImage(fileOrBlob) {
    if (!("BarcodeDetector" in global)) return null;
    try {
      const detector = new global.BarcodeDetector({ formats: ["qr_code"] });
      const bitmap = await createImageBitmap(fileOrBlob);
      const barcodes = await detector.detect(bitmap);
      bitmap.close();
      for (const b of barcodes) {
        const qrPerson = parseCccdQr(b.rawValue);
        if (qrPerson) return { raw: b.rawValue, person: qrPerson };
      }
    } catch (e) {
      // Ignore and continue to OCR
    }
    return null;
  }

  async function runImageOcr(fileOrBlob, onProgress) {
    const Tesseract = await loadTesseract();
    const logger = m => {
      if (typeof onProgress === "function") onProgress(m);
    };
    if (typeof Tesseract.createWorker === "function") {
      const worker = await Tesseract.createWorker("vie", 1, { logger });
      try {
        const res = await worker.recognize(fileOrBlob);
        return (res && res.data && res.data.text) ? res.data.text : "";
      } finally {
        await worker.terminate();
      }
    }
    const res = await Tesseract.recognize(fileOrBlob, "vie", { logger });
    return (res && res.data && res.data.text) ? res.data.text : "";
  }

  function getSampleUchiText() {
    return [
      "Thông tin hợp đồng",
      "Nhóm hợp đồng\tHợp đồng bảo đảm thực hiện nghĩa vụ dân sự",
      "Tên hợp đồng\tHợp đồng Thế Chấp Quyền Sử Dụng Đất",
      "Số hợp đồng\t004528/2026",
      "Ngày thụ lý\t12/10/2026\tNgày công chứng\t12/10/2026",
      "Chuyên viên soạn thảo\tNguyễn Thị Ánh My\tCông chứng viên\tThái Công Bình",
      "Tóm tắt nội dung\tHợp đồng thế chấp QSDĐ",
      "Giá trị hợp đồng\t0",
      "Địa điểm công chứng\tVPCC PHÙ CÁT",
      "Thông tin đương sự",
      "Bên thế chấp (sau đây gọi là Bên A):",
      "Đương sự 1",
      "Bà\tĐẶNG NGỌC THỊNH",
      "Ngày sinh\t20/12/1990",
      "CMND/Hộ chiếu/CCCD\t052090000379",
      "Ngày cấp\t13/02/2025\tNơi cấp\tCục cảnh sát quản lý hành chính về TTXH",
      "Địa chỉ\tThôn Hoà Đông, xã Phù Cát, tỉnh Gia Lai",
      "Đương sự 2",
      "Bà\tNGUYỄN THỊ MINH HIẾU",
      "Ngày sinh\t26/12/1991",
      "CMND/Hộ chiếu/CCCD\t052191000621",
      "Ngày cấp\t26/05/2021\tNơi cấp\tCục cảnh sát quản lý hành chính về TTXH",
      "Địa chỉ\tThôn Hòa Bình, xã Phù Cát, tỉnh Gia Lai",
      "Bên nhận thế chấp (sau đây gọi là Bên B):",
      "Đương sự 1",
      "Tên công ty\tNGÂN HÀNG TMCP SÀI GÒN TÀI LỘC - CHI NHÁNH BÌNH ĐỊNH - PGD PHÙ CÁT (SACOMBANK)",
      "Mã số thuế\t0301103908",
      "Địa chỉ công ty\t64-36 Quang Trung, xã Phù Cát, tỉnh Gia Lai",
      "Họ tên người đại diện\tNGUYỄN LẠI",
      "Chức vụ\tGiám đốc PGD",
      "CMND/Hộ chiếu/CCCD\t052068010388",
      "Thông tin tài sản",
      "Tài sản 1",
      "Loại tài sản\tNhà đất",
      "Thông tin tài sản\tGCN QSDĐ: AA 89263305, số cấp GCN: GCN CH8655. Cấp ngày: 29/05/2026. a. Thửa đất số: 196, tờ bản đồ số: 198. b. Diện tích: 125,5m²",
      "Thông tin khác",
      "Thu phí (VNĐ)",
      "Phí công chứng\t167,000",
      "Thù lao công chứng\t0",
      "Dịch vụ công chứng ngoài\t0",
      "Dịch vụ xác minh khác\t0",
      "Tổng phí\t167,000",
      "Ghi chú\t"
    ].join("\n");
  }

  NotaryApp.scanner = {
    htmlToStructuredText,
    parseUchiText,
    parseUchiStructuredJson,
    formatCompactAsset,
    parseCccdQr,
    detectQrFromImage,
    runImageOcr,
    getSampleUchiText,
    shortenContractNumber,
    shortenSpecialist
  };
})(window);
