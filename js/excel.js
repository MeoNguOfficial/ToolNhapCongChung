(function (global) {
  const NotaryApp = global.NotaryApp || (global.NotaryApp = {});
  const { TABLE_HEADERS } = NotaryApp;
  const {
    toUpperVi,
    cleanText,
    escapeHtml,
    nlToExcelBr,
    parseMoneyNumber,
    buildMoneyTdHtml,
    showToast,
    triggerDownload,
    maskName,
    maskCode,
    maskFixed
  } = NotaryApp.utils;

  // --- Person Formatting & Parsing (shared with Form & Export) ---
  function formatPersonPlain(p) {
    if (!p || (!p.name && !p.code && !p.address)) return "";
    const upperName = toUpperVi(p.name);
    if (p.type === "company") {
      const lines = [];
      if (upperName) lines.push(upperName);
      if (p.code) {
        const cleanMst = p.code.replace(/^MST\s*:\s*/i, "");
        lines.push("MST: " + cleanMst);
      }
      if (p.address) {
        lines.push(p.address.toLowerCase().startsWith("địa chỉ công ty") ? p.address : "Địa chỉ Công ty: " + p.address);
      }
      return lines.join("\n");
    } else {
      const lines = [];
      const cleanCccd = p.code ? p.code.replace(/^CCCD\s*số\s*:\s*/i, "") : "";
      if (upperName && cleanCccd) {
        lines.push(upperName + ", CCCD số: " + cleanCccd);
      } else if (upperName) {
        lines.push(upperName);
      } else if (cleanCccd) {
        lines.push("CCCD số: " + cleanCccd);
      }
      if (p.address) {
        lines.push(p.address.toLowerCase().startsWith("thường trú tại") ? p.address : "Thường trú tại: " + p.address);
      }
      return lines.join("\n");
    }
  }

  function formatPersonHtml(p, forExcel, masked) {
    const nl = forExcel ? '<br style="mso-data-placement:same-cell;" />' : "\n";
    if (!p || (!p.name && !p.code && !p.address)) return "";
    const upperName = toUpperVi(p.name);
    const displayName = masked ? maskName(upperName) : upperName;

    if (p.type === "company") {
      const lines = [];
      if (displayName) lines.push(`<strong>${escapeHtml(displayName)}</strong>`);
      if (p.code) {
        const cleanMst = p.code.replace(/^MST\s*:\s*/i, "");
        const displayCode = masked ? maskCode(cleanMst) : cleanMst;
        lines.push(`MST: <strong>${escapeHtml(displayCode)}</strong>`);
      }
      if (p.address) {
        const addrText = masked
          ? "Địa chỉ Công ty: " + maskFixed(p.address, "•••••••• (đã ẩn)")
          : (p.address.toLowerCase().startsWith("địa chỉ công ty") ? p.address : "Địa chỉ Công ty: " + p.address);
        lines.push(escapeHtml(addrText));
      }
      return lines.join(nl);
    } else {
      const lines = [];
      const cleanCccd = p.code ? p.code.replace(/^CCCD\s*số\s*:\s*/i, "") : "";
      const displayCode = masked ? maskCode(cleanCccd) : cleanCccd;
      if (displayName && displayCode) {
        lines.push(`<strong>${escapeHtml(displayName)}</strong>, CCCD số: <strong>${escapeHtml(displayCode)}</strong>`);
      } else if (displayName) {
        lines.push(`<strong>${escapeHtml(displayName)}</strong>`);
      } else if (displayCode) {
        lines.push(`CCCD số: <strong>${escapeHtml(displayCode)}</strong>`);
      }
      if (p.address) {
        const addrText = masked
          ? "Thường trú tại: " + maskFixed(p.address, "•••••••• (đã ẩn)")
          : (p.address.toLowerCase().startsWith("thường trú tại") ? p.address : "Thường trú tại: " + p.address);
        lines.push(escapeHtml(addrText));
      }
      return lines.join(nl);
    }
  }

  function parsePersonBlockToFormData(block) {
    const lines = String(block || "").split("\n").map(s => s.trim()).filter(Boolean);
    const joined = lines.join("\n");
    const isCompany =
      /công ty|tnhh|cổ phần|tập đoàn/i.test(lines[0] || "") ||
      /\bmst\s*:/i.test(joined) ||
      /địa chỉ công ty/i.test(joined);

    if (isCompany) {
      return {
        type: "company",
        name: toUpperVi(lines[0] || ""),
        code: (lines[1] || "").replace(/^MST\s*:\s*/i, ""),
        address: (lines.slice(2).join(" ") || "").replace(/^Địa chỉ Công ty\s*:\s*/i, "")
      };
    } else {
      let name = lines[0] || "";
      let code = "";
      if (name.includes(",")) {
        const idx = name.indexOf(",");
        code = name.slice(idx + 1).trim().replace(/^CCCD\s*số\s*:\s*/i, "");
        name = name.slice(0, idx).trim();
      }
      const addr = (lines.slice(1).join(" ") || "").replace(/^Thường trú tại\s*:\s*/i, "");
      return {
        type: "individual",
        name: toUpperVi(name),
        code,
        address: addr
      };
    }
  }

  function buildPersonsString(personsList) {
    return (personsList || []).map(formatPersonPlain).filter(Boolean).join("\n---\n");
  }

  function buildPersonsHtml(personsList, forExcel, masked) {
    const nl = forExcel ? '<br style="mso-data-placement:same-cell;" />' : "\n";
    return (personsList || []).map(p => formatPersonHtml(p, forExcel, masked)).filter(Boolean).join(`${nl}---${nl}`);
  }

  function renderRecordCol3Html(r, forExcel, masked) {
    if (Array.isArray(r.rawPersons) && r.rawPersons.length) {
      return buildPersonsHtml(r.rawPersons, forExcel, masked);
    }
    const blocks = (r.nguoiYeuCau || "").split("\n---\n").filter(Boolean);
    const parsed = blocks.map(parsePersonBlockToFormData);
    return buildPersonsHtml(parsed, forExcel, masked);
  }

  // --- Export & Clipboard ---
  function getRecordRowArrayForSheet(r) {
    const thuLaoVal = r.thuLaoNum !== undefined && r.thuLaoNum !== null ? r.thuLaoNum : parseMoneyNumber(r.thuLao);
    const phiVal = r.phiCongChungNum !== undefined && r.phiCongChungNum !== null ? r.phiCongChungNum : parseMoneyNumber(r.phiCongChung);

    return [
      cleanText(r.soCongChung),
      cleanText(r.ngayCongChung),
      cleanText(r.nguoiYeuCau),
      cleanText(r.loaiHopDong),
      cleanText(r.congChungVien),
      thuLaoVal !== null ? thuLaoVal : cleanText(r.thuLao),
      phiVal !== null ? phiVal : cleanText(r.phiCongChung),
      cleanText(r.taiSan),
      cleanText(r.ghiChu),
      cleanText(r.tenChuyenVien),
      cleanText(r.nganHang)
    ];
  }

  function recordToTSVRow(r) {
    const cols = getRecordRowArrayForSheet(r).map(v => (typeof v === "number" ? String(v) : v));
    return cols.map(v => {
      const s = String(v || "").replace(/\t/g, " ");
      return s.includes("\n") || s.includes('"') ? `"${s.replace(/"/g, '""')}"` : s;
    }).join("\t");
  }

  function buildExcelHtmlTable(rows, includeHeader) {
    const thead = includeHeader
      ? `<thead><tr>${TABLE_HEADERS.map(h => `<th><b>${escapeHtml(h)}</b></th>`).join("")}</tr></thead>`
      : "";
    const tbody = rows.map(r => `
      <tr>
        <td style="mso-number-format:'\\@';">${escapeHtml(r.soCongChung)}</td>
        <td style="mso-number-format:'\\@';">${escapeHtml(r.ngayCongChung)}</td>
        <td style="mso-number-format:'\\@';">${renderRecordCol3Html(r, true)}</td>
        <td style="mso-number-format:'\\@';">${escapeHtml(r.loaiHopDong)}</td>
        <td style="mso-number-format:'\\@';">${escapeHtml(r.congChungVien)}</td>
        ${buildMoneyTdHtml(r.thuLaoNum !== undefined && r.thuLaoNum !== null ? r.thuLaoNum : r.thuLao)}
        ${buildMoneyTdHtml(r.phiCongChungNum !== undefined && r.phiCongChungNum !== null ? r.phiCongChungNum : r.phiCongChung)}
        <td style="mso-number-format:'\\@';">${nlToExcelBr(escapeHtml(r.taiSan))}</td>
        <td style="mso-number-format:'\\@';">${nlToExcelBr(escapeHtml(r.ghiChu))}</td>
        <td style="mso-number-format:'\\@';">${escapeHtml(r.tenChuyenVien)}</td>
        <td style="mso-number-format:'\\@';">${nlToExcelBr(escapeHtml(r.nganHang))}</td>
      </tr>
    `).join("");

    return `
      <html xmlns:o="urn:schemas-microsoft-com:office:office"
            xmlns:x="urn:schemas-microsoft-com:office:excel"
            xmlns="http://www.w3.org/TR/REC-html40">
      <head>
        <meta charset="UTF-8">
        <style>
          td, th { white-space: normal; vertical-align: top; }
          br { mso-data-placement: same-cell; }
        </style>
      </head>
      <body>
        <table>${thead}<tbody>${tbody}</tbody></table>
      </body>
      </html>
    `;
  }

  async function copyRichTableToClipboard(rows, includeHeader, successMsg) {
    const tsvLines = includeHeader
      ? [TABLE_HEADERS.join("\t"), ...rows.map(recordToTSVRow)].join("\n")
      : rows.map(recordToTSVRow).join("\n");
    const htmlTable = buildExcelHtmlTable(rows, includeHeader);

    try {
      if (navigator.clipboard && global.ClipboardItem) {
        const item = new global.ClipboardItem({
          "text/plain": new Blob([tsvLines], { type: "text/plain" }),
          "text/html": new Blob([htmlTable], { type: "text/html" })
        });
        await navigator.clipboard.write([item]);
        showToast(successMsg);
        return;
      }
    } catch (e) {}

    await navigator.clipboard.writeText(tsvLines);
    showToast(successMsg);
  }

  function exportXlsxFile(records) {
    if (!records.length) {
      showToast("Chưa có dữ liệu để xuất Excel.");
      return;
    }

    if (typeof XLSX === "undefined") {
      const csvRows = [TABLE_HEADERS, ...records.map(getRecordRowArrayForSheet)].map(row =>
        row.map(cell => typeof cell === "number" ? cell : `"${String(cell || "").replace(/"/g, '""')}"`).join(",")
      );
      triggerDownload("\ufeff" + csvRows.join("\n"), "so-cong-chung.csv", "text/csv;charset=utf-8;");
      showToast("Đang offline nên đã xuất sang so-cong-chung.csv (mở trực tiếp bằng Excel)!");
      return;
    }

    const aoa = [TABLE_HEADERS, ...records.map(getRecordRowArrayForSheet)];
    const ws = XLSX.utils.aoa_to_sheet(aoa);

    ws["!cols"] = [
      { wch: 15 },
      { wch: 18 },
      { wch: 45 },
      { wch: 28 },
      { wch: 24 },
      { wch: 18 },
      { wch: 16 },
      { wch: 30 },
      { wch: 25 },
      { wch: 16 },
      { wch: 30 }
    ];

    const range = XLSX.utils.decode_range(ws["!ref"]);
    for (let R = range.s.r; R <= range.e.r; ++R) {
      for (let C = range.s.c; C <= range.e.c; ++C) {
        const cellAddress = XLSX.utils.encode_cell({ r: R, c: C });
        const cell = ws[cellAddress];
        if (!cell) continue;

        if (R > 0 && (C === 5 || C === 6) && typeof cell.v === "number") {
          cell.t = "n";
          cell.z = "#,##0";
        } else {
          cell.t = "s";
        }

        cell.s = {
          alignment: {
            wrapText: true,
            vertical: "top",
            horizontal: R === 0 ? "center" : ((C === 5 || C === 6) && cell.t === "n" ? "right" : "left")
          },
          font: R === 0 ? { bold: true } : {}
        };
      }
    }

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "So_Cong_Chung");
    XLSX.writeFile(wb, "so-cong-chung.xlsx");
    showToast("Đã xuất file chuẩn Excel: so-cong-chung.xlsx");
  }

  NotaryApp.excel = {
    formatPersonPlain,
    formatPersonHtml,
    parsePersonBlockToFormData,
    buildPersonsString,
    buildPersonsHtml,
    renderRecordCol3Html,
    getRecordRowArrayForSheet,
    recordToTSVRow,
    buildExcelHtmlTable,
    copyRichTableToClipboard,
    exportXlsxFile
  };
})(window);
