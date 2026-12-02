(function () {
  if (window.__UCHI_CONTENT_SCRIPT_LOADED__) return;
  window.__UCHI_CONTENT_SCRIPT_LOADED__ = true;

  let autoReadEnabled = true;
  let lastExtracted = null;
  let pillEl = null;
  let statusTextEl = null;

  chrome.storage.local.get({ autoRead: true }, res => {
    autoReadEnabled = res.autoRead !== false;
    updatePillLabel();
  });

  function injectPageHook() {
    const script = document.createElement("script");
    script.src = chrome.runtime.getURL("page-reader.js");
    script.onload = () => script.remove();
    (document.head || document.documentElement).appendChild(script);
  }

  function ensurePill() {
    if (pillEl) return;
    if (!/\/uchi\/contract\//i.test(location.pathname) && !document.querySelector('[ng-model="contract.contract_number"]')) {
      return;
    }

    pillEl = document.createElement("div");
    pillEl.id = "uchi-notary-bridge-pill";
    pillEl.style.cssText = [
      "position:fixed", "right:16px", "bottom:16px", "z-index:99999",
      "background:#1b5e20", "color:#fff", "border-radius:10px",
      "padding:8px 12px", "box-shadow:0 6px 20px rgba(0,0,0,0.25)",
      "font-family:'Segoe UI',Arial,sans-serif", "font-size:12.5px",
      "display:flex", "align-items:center", "gap:8px"
    ].join(";");

    statusTextEl = document.createElement("span");
    statusTextEl.textContent = autoReadEnabled ? "⚡ Sổ CC: Auto đọc BẬT" : "⏸️ Sổ CC: Auto đọc TẮT";

    const btnSend = document.createElement("button");
    btnSend.type = "button";
    btnSend.textContent = "📤 Gửi sang Sổ CC";
    btnSend.style.cssText = "border:none;border-radius:6px;padding:4px 9px;background:#ffd43b;color:#1f2328;font-weight:700;cursor:pointer;font-size:12px;";
    btnSend.addEventListener("click", () => {
      window.postMessage({ type: "UCHI_READER_MANUAL_TRIGGER" }, "*");
    });

    pillEl.appendChild(statusTextEl);
    pillEl.appendChild(btnSend);
    document.body.appendChild(pillEl);
  }

  function updatePillLabel(msg) {
    ensurePill();
    if (!statusTextEl) return;
    if (msg) {
      statusTextEl.textContent = msg;
      return;
    }
    statusTextEl.textContent = autoReadEnabled ? "⚡ Sổ CC: Auto đọc BẬT" : "⏸️ Sổ CC: Auto đọc TẮT";
  }

  function pushDataToServer(payload, manual) {
    chrome.runtime.sendMessage(
      {
        type: "PUSH_UCHI",
        sourceUrl: payload.sourceUrl,
        data: payload.data
      },
      resp => {
        if (chrome.runtime.lastError) {
          updatePillLabel("⚠️ Lỗi extension: thử tải lại trang");
          return;
        }
        if (resp && resp.ok) {
          const no = (payload.data && payload.data.contract_number) || "mới";
          updatePillLabel(`✅ Đã gửi HĐ ${no} sang Sổ CC`);
        } else {
          updatePillLabel(`⚠️ ${resp && resp.error ? resp.error : "Chưa kết nối được Sổ CC"}`);
          if (manual && resp && resp.serverUrl) {
            const encoded = btoa(unescape(encodeURIComponent(JSON.stringify(payload.data))));
            window.open(`${resp.serverUrl}/#uchi=${encodeURIComponent(encoded)}`, "_blank");
          }
        }
      }
    );
  }

  window.addEventListener("message", ev => {
    if (ev.source !== window || !ev.data || ev.data.type !== "UCHI_READER_DATA") return;
    lastExtracted = ev.data;
    ensurePill();
    if (ev.data.manual || autoReadEnabled) {
      pushDataToServer(ev.data, ev.data.manual);
    }
  });

  chrome.storage.onChanged.addListener(changes => {
    if (changes.autoRead) {
      autoReadEnabled = changes.autoRead.newValue !== false;
      updatePillLabel();
    }
  });

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg) return false;
    if (msg.type === "TRIGGER_READ_NOW") {
      window.postMessage({ type: "UCHI_READER_MANUAL_TRIGGER" }, "*");
      sendResponse({ ok: true, hasData: Boolean(lastExtracted) });
      return false;
    }
    return false;
  });

  injectPageHook();
  setTimeout(ensurePill, 900);
})();
