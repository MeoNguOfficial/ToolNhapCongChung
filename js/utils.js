(function (global) {
  const NotaryApp = global.NotaryApp || (global.NotaryApp = {});

  const TABLE_HEADERS = [
    "Số công chứng",
    "Ngày, tháng, năm công chứng",
    "Họ tên, CMND/Hộ chiếu/Căn cước công dân, Nơi cư trú của người yêu cầu công chứng",
    "Loại hợp đồng, giao dịch",
    "Họ tên công chứng viên ký văn bản công chứng",
    "Thù lao công chứng, chi phí khác",
    "Phí công chứng",
    "Tài sản là đối tượng của hợp đồng, giao dịch",
    "Ghi chú",
    "Tên chuyên viên",
    "Ngân hàng"
  ];

  function toUpperVi(str) {
    return String(str || "").toLocaleUpperCase("vi-VN");
  }

  function cleanText(val) {
    return String(val || "").replace(/\t/g, " ").trim();
  }

  function removeVietnameseTones(str) {
    return String(str || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/đ/g, "d")
      .replace(/Đ/g, "D")
      .toLowerCase();
  }

  function escapeHtml(str) {
    return String(str || "")
      .replace(/\t/g, " ")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function highlightText(str, query) {
    const raw = String(str || "");
    const qNorm = removeVietnameseTones((query || "").trim());
    if (!qNorm) return escapeHtml(raw);

    const nfc = raw.normalize("NFC");
    const chars = Array.from(nfc);
    const normList = chars.map(ch => removeVietnameseTones(ch));
    const fullNorm = normList.join("");

    // Map each position in fullNorm back to index in chars
    const posToCharIdx = [];
    normList.forEach((n, idx) => {
      for (let k = 0; k < n.length; k++) {
        posToCharIdx.push(idx);
      }
    });

    const matches = [];
    let startPos = 0;
    while (startPos < fullNorm.length) {
      const found = fullNorm.indexOf(qNorm, startPos);
      if (found === -1) break;
      const charStart = posToCharIdx[found];
      const charEnd = posToCharIdx[found + qNorm.length - 1] + 1;
      matches.push([charStart, charEnd]);
      startPos = found + qNorm.length;
    }

    if (!matches.length) return escapeHtml(raw);

    let out = "";
    let cursor = 0;
    matches.forEach(([s, e]) => {
      if (s > cursor) out += escapeHtml(chars.slice(cursor, s).join(""));
      out += `<mark class="hl">${escapeHtml(chars.slice(s, e).join(""))}</mark>`;
      cursor = e;
    });
    if (cursor < chars.length) {
      out += escapeHtml(chars.slice(cursor).join(""));
    }
    return out;
  }

  function nlToExcelBr(htmlStr) {
    return String(htmlStr || "").replace(/\r?\n/g, '<br style="mso-data-placement:same-cell;" />');
  }

  function parseMoneyNumber(raw) {
    if (raw === null || raw === undefined || raw === "") return null;
    if (typeof raw === "number") return Number.isFinite(raw) ? raw : null;
    const str = String(raw).trim();
    if (!str) return null;
    const parts = str.split("+").map(p => p.replace(/[^\d]/g, "")).filter(Boolean);
    if (!parts.length) return null;
    return parts.reduce((sum, n) => sum + Number(n), 0);
  }

  function formatMoneyDisplay(raw) {
    const num = parseMoneyNumber(raw);
    if (num !== null) return num.toLocaleString("vi-VN");
    return String(raw || "").trim();
  }

  function buildMoneyTdHtml(raw) {
    const num = parseMoneyNumber(raw);
    if (num !== null) {
      return `<td x:num="${num}" style="mso-number-format:'\\#\\,\\#\\#0';">${num.toLocaleString("en-US")}</td>`;
    }
    return `<td>${escapeHtml(raw)}</td>`;
  }

  let toastTimer = null;
  function showToast(msg) {
    const el = document.getElementById("toast");
    if (!el) return;
    el.textContent = msg;
    el.classList.add("show");
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("show"), 2800);
  }

  function triggerDownload(content, filename, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  function maskName(str) {
    const clean = cleanText(str);
    if (!clean) return "";
    return clean
      .split(/\s+/)
      .map(word => {
        const chars = Array.from(word);
        if (chars.length <= 1) return "*";
        return chars[0] + "*".repeat(Math.min(chars.length - 1, 4));
      })
      .join(" ");
  }

  function maskCode(str) {
    const clean = cleanText(str).replace(/^(?:CCCD\s*số|MST)\s*:\s*/i, "");
    if (!clean) return "";
    const chars = Array.from(clean);
    if (chars.length <= 4) return "•".repeat(chars.length);
    return "•".repeat(chars.length - 4) + chars.slice(-4).join("");
  }

  function maskFixed(str, placeholder) {
    const clean = String(str || "").trim();
    if (!clean) return "";
    return placeholder || "••••••••";
  }

  NotaryApp.TABLE_HEADERS = TABLE_HEADERS;
  NotaryApp.utils = {
    toUpperVi,
    cleanText,
    removeVietnameseTones,
    escapeHtml,
    highlightText,
    nlToExcelBr,
    parseMoneyNumber,
    formatMoneyDisplay,
    buildMoneyTdHtml,
    showToast,
    triggerDownload,
    maskName,
    maskCode,
    maskFixed
  };
})(window);
