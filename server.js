const http = require("http");
const https = require("https");
const fs = require("fs");
const path = require("path");

const ROOT_DIR = __dirname;
const ENV_PATH = path.join(ROOT_DIR, ".env");
const MAX_BODY_BYTES = 25 * 1024 * 1024; // 25 MB (hỗ trợ ảnh & PDF)

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon"
};

function parseEnvContent(raw) {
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

function getEnvConfig() {
  let fileEnv = {};
  try {
    if (fs.existsSync(ENV_PATH)) {
      fileEnv = parseEnvContent(fs.readFileSync(ENV_PATH, "utf8"));
    }
  } catch (e) {}

  return {
    apiKey: (process.env.GEMINI_API_KEY || fileEnv.GEMINI_API_KEY || "").trim(),
    model: (process.env.GEMINI_MODEL || fileEnv.GEMINI_MODEL || "gemini-3.8-flash").trim(),
    port: parseInt(process.env.PORT || fileEnv.PORT || "3000", 10) || 3000
  };
}

let latestUchiPayload = null;

function sendJson(res, statusCode, payload, extraHeaders) {
  const body = JSON.stringify(payload);
  res.writeHead(
    statusCode,
    Object.assign(
      {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store"
      },
      extraHeaders || {}
    )
  );
  res.end(body);
}

const UCHI_CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Allow-Private-Network": "true"
};

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", chunk => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error("Dữ liệu gửi lên vượt quá giới hạn 15MB."));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const raw = Buffer.concat(chunks).toString("utf8");
        resolve(raw ? JSON.parse(raw) : {});
      } catch (err) {
        reject(new Error("JSON không hợp lệ."));
      }
    });
    req.on("error", reject);
  });
}

function postJsonHttps(urlStr, headers, bodyObj) {
  return new Promise((resolve, reject) => {
    const url = new URL(urlStr);
    const bodyStr = JSON.stringify(bodyObj);
    const req = https.request(
      {
        hostname: url.hostname,
        path: url.pathname + url.search,
        method: "POST",
        headers: Object.assign({}, headers, {
          "Content-Length": Buffer.byteLength(bodyStr)
        })
      },
      res => {
        const chunks = [];
        res.on("data", c => chunks.push(c));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          let json = null;
          try {
            json = JSON.parse(text);
          } catch (e) {}
          resolve({ status: res.statusCode, ok: res.statusCode >= 200 && res.statusCode < 300, json, text });
        });
      }
    );
    req.on("error", reject);
    req.write(bodyStr);
    req.end();
  });
}

async function handleAnalyzeAssetApi(req, res) {
  const env = getEnvConfig();
  if (!env.apiKey) {
    sendJson(res, 400, { error: "Chưa cấu hình GEMINI_API_KEY trong file .env." });
    return;
  }

  let body;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    sendJson(res, 400, { error: err.message });
    return;
  }

  const model = (body.model || env.model || "gemini-3.8-flash").replace(/[^a-zA-Z0-9._-]/g, "");
  const parts = [{ text: String(body.prompt || "") }];
  if (body.imageBase64 && body.mimeType) {
    parts.push({
      inline_data: {
        mime_type: String(body.mimeType),
        data: String(body.imageBase64)
      }
    });
  }

  const apiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const resp = await postJsonHttps(
    apiUrl,
    {
      "Content-Type": "application/json",
      "x-goog-api-key": env.apiKey
    },
    {
      contents: [{ parts }],
      generationConfig: {
        temperature: 0.1,
        responseMimeType: "application/json"
      }
    }
  );

  if (!resp.ok) {
    const msg = (resp.json && resp.json.error && resp.json.error.message) || `Gemini HTTP ${resp.status}`;
    sendJson(res, resp.status || 502, { error: msg });
    return;
  }

  sendJson(res, 200, { model, data: resp.json });
}

function serveStaticFile(reqPath, res) {
  let cleanPath = decodeURIComponent(reqPath.split("?")[0]);
  if (cleanPath === "/") cleanPath = "/index.html";

  // Block hidden/sensitive dotfiles (.env, .gitignore, .git, server.js)
  const segments = cleanPath.split("/").filter(Boolean);
  if (
    segments.some(s => s.startsWith(".")) ||
    cleanPath === "/server.js" ||
    cleanPath === "/package.json" ||
    cleanPath === "/start.bat"
  ) {
    res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("403 Forbidden");
    return;
  }

  const fullPath = path.resolve(ROOT_DIR, "." + cleanPath);
  if (!fullPath.startsWith(ROOT_DIR)) {
    res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("403 Forbidden");
    return;
  }

  fs.stat(fullPath, (err, stats) => {
    if (err || !stats.isFile()) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("404 Not Found");
      return;
    }
    const ext = path.extname(fullPath).toLowerCase();
    res.writeHead(200, {
      "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
      "Cache-Control": "no-store"
    });
    if (cleanPath === "/index.html") {
      fs.readFile(fullPath, "utf8", (readErr, html) => {
        if (readErr) {
          res.end("");
          return;
        }
        const injected = html.replace(
          "</head>",
          "  <script>window.__HAS_AI_SERVER__ = true;</script>\n</head>"
        );
        res.end(injected);
      });
      return;
    }
    fs.createReadStream(fullPath).pipe(res);
  });
}

const server = http.createServer(async (req, res) => {
  const parsedUrl = new URL(req.url || "/", "http://127.0.0.1");
  const urlPath = parsedUrl.pathname;

  if (req.method === "OPTIONS" && (urlPath === "/api/uchi-push" || urlPath === "/api/uchi-latest")) {
    res.writeHead(204, UCHI_CORS_HEADERS);
    res.end();
    return;
  }

  if (req.method === "POST" && urlPath === "/api/uchi-push") {
    try {
      const body = await readJsonBody(req);
      const data = body && body.data ? body.data : body;
      latestUchiPayload = {
        id: Date.now(),
        receivedAt: Date.now(),
        sourceUrl: String((body && body.sourceUrl) || ""),
        data
      };
      sendJson(res, 200, { ok: true, id: latestUchiPayload.id, receivedAt: latestUchiPayload.receivedAt }, UCHI_CORS_HEADERS);
    } catch (err) {
      sendJson(res, 400, { error: err.message }, UCHI_CORS_HEADERS);
    }
    return;
  }

  if (req.method === "GET" && urlPath === "/api/uchi-latest") {
    const after = parseInt(parsedUrl.searchParams.get("after") || "0", 10) || 0;
    const hit = latestUchiPayload && latestUchiPayload.receivedAt > after ? latestUchiPayload : null;
    sendJson(res, 200, { payload: hit }, UCHI_CORS_HEADERS);
    return;
  }

  if (req.method === "GET" && urlPath === "/api/ai-status") {
    const env = getEnvConfig();
    sendJson(res, 200, {
      hasEnvKey: Boolean(env.apiKey),
      model: env.model,
      source: "server-env"
    });
    return;
  }

  if (req.method === "POST" && urlPath === "/api/gemini/analyze-asset") {
    try {
      await handleAnalyzeAssetApi(req, res);
    } catch (err) {
      sendJson(res, 500, { error: "Lỗi server: " + err.message });
    }
    return;
  }

  if (req.method === "GET" || req.method === "HEAD") {
    serveStaticFile(req.url || "/", res);
    return;
  }

  res.writeHead(405, { "Content-Type": "text/plain; charset=utf-8" });
  res.end("Method Not Allowed");
});

const initialCfg = getEnvConfig();
server.listen(initialCfg.port, "127.0.0.1", () => {
  console.log(`Tool Nhap Cong Chung running at http://127.0.0.1:${initialCfg.port}`);
  console.log(`Gemini .env status: ${initialCfg.apiKey ? "API Key loaded" : "No GEMINI_API_KEY set (local fallback active)"}`);
});
