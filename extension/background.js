const DEFAULT_SERVER_URL = "http://127.0.0.1:3000";

async function getServerUrl() {
  try {
    const res = await chrome.storage.local.get({ serverUrl: DEFAULT_SERVER_URL });
    return (res.serverUrl || DEFAULT_SERVER_URL).replace(/\/+$/, "");
  } catch (e) {
    return DEFAULT_SERVER_URL;
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.type !== "PUSH_UCHI") return false;

  (async () => {
    const serverUrl = await getServerUrl();
    try {
      const resp = await fetch(`${serverUrl}/api/uchi-push`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sourceUrl: msg.sourceUrl || "",
          data: msg.data
        })
      });
      if (!resp.ok) {
        sendResponse({ ok: false, error: `HTTP ${resp.status}`, serverUrl });
        return;
      }
      const json = await resp.json().catch(() => ({}));
      sendResponse({ ok: true, id: json.id, serverUrl });
    } catch (err) {
      sendResponse({ ok: false, error: "Chưa bật server.js tại " + serverUrl, serverUrl });
    }
  })();

  return true;
});
