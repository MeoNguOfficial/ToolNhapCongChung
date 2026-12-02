const DEFAULT_URL = "http://127.0.0.1:3000";

document.addEventListener("DOMContentLoaded", async () => {
  const chkAuto = document.getElementById("chkAutoRead");
  const inpUrl = document.getElementById("inpServerUrl");
  const statusEl = document.getElementById("popupStatus");

  const stored = await chrome.storage.local.get({ autoRead: true, serverUrl: DEFAULT_URL });
  chkAuto.checked = stored.autoRead !== false;
  inpUrl.value = stored.serverUrl || DEFAULT_URL;

  chkAuto.addEventListener("change", () => {
    chrome.storage.local.set({ autoRead: chkAuto.checked });
    statusEl.textContent = chkAuto.checked ? "Đã bật chế độ tự động đọc khi sang trang." : "Đã tắt tự động đọc.";
  });

  inpUrl.addEventListener("change", () => {
    const clean = (inpUrl.value || DEFAULT_URL).trim().replace(/\/+$/, "");
    inpUrl.value = clean;
    chrome.storage.local.set({ serverUrl: clean });
    statusEl.textContent = "Đã lưu địa chỉ Tool.";
  });

  document.getElementById("btnTriggerRead").addEventListener("click", async () => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab || !tab.id) return;
    chrome.tabs.sendMessage(tab.id, { type: "TRIGGER_READ_NOW" }, resp => {
      if (chrome.runtime.lastError) {
        statusEl.textContent = "Tab hiện tại không phải trang UCHI hoặc cần F5 trang UCHI.";
        return;
      }
      statusEl.textContent = "Đã gửi lệnh đọc trang UCHI!";
    });
  });

  document.getElementById("btnOpenTool").addEventListener("click", () => {
    const clean = (inpUrl.value || DEFAULT_URL).trim().replace(/\/+$/, "");
    chrome.tabs.create({ url: clean });
  });
});
