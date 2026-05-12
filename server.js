const WebSocket = require("ws");
const { spawn }  = require("child_process");
const http       = require("http");
const fs         = require("fs");
const os         = require("os");
const path       = require("path");

// ─── CONFIG ───────────────────────────────────────────────────────────────────
let cfg = {};
try { cfg = JSON.parse(fs.readFileSync(path.join(__dirname, "config.json"), "utf8")); } catch {}

const PORT                = Number(process.env.PORT ?? cfg.port ?? 3000);
const HOST                = process.env.HOST || "0.0.0.0";
const CODE_TTL_MS         = (cfg.code_ttl_minutes           ?? 30) * 60_000;
const HB_INTERVAL_MS      = (cfg.heartbeat_interval_seconds ?? 25) * 1_000;
const HB_TIMEOUT_MS       = (cfg.heartbeat_timeout_seconds  ?? 10) * 1_000;
const PS_RESTART_DELAY_MS = (cfg.ps_restart_delay_seconds   ?? 2)  * 1_000;

let   SESSION_CODE = generateCode();
let   activeClient = null;

// ─── LOCAL IP ─────────────────────────────────────────────────────────────────
function getLocalIP() {
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name]) {
      if (net.family === "IPv4" && !net.internal) return net.address;
    }
  }
  return "127.0.0.1";
}

// ─── POWERSHELL INPUT WORKER ──────────────────────────────────────────────────
let ps           = null;
let psRestarting = false;

function spawnWorker() {
  psRestarting = false;
  ps = spawn("powershell.exe", [
    "-NoProfile",
    "-ExecutionPolicy", "Bypass",
    "-File", path.join(__dirname, "input.ps1")
  ], { stdio: ["pipe", "pipe", "pipe"] });

  ps.stderr.on("data", (d) => {
    const msg = d.toString().trim();
    if (msg) console.error("[PS ERR]", msg);
  });

  ps.on("exit", (code) => {
    ps = null;
    console.error(`[PS] Worker exited (${code}). Restarting in ${PS_RESTART_DELAY_MS / 1000}s…`);
    if (!psRestarting) {
      psRestarting = true;
      setTimeout(spawnWorker, PS_RESTART_DELAY_MS);
    }
  });

  console.log("[PS] Worker started");
}

spawnWorker();

function sendInput(cmd) {
  if (!ps) return;
  try { ps.stdin.write(JSON.stringify(cmd) + "\n"); }
  catch (err) { if (err.code !== "EPIPE") console.error("[PS] Write error:", err.message); }
}

// ─── VALIDATION ───────────────────────────────────────────────────────────────
const ALLOWED_TYPES = new Set(["join", "move", "click", "keyboard", "scroll", "keypress", "keydown", "keyup"]);

const VALID_KEYS = new Set([
  "UP","DOWN","LEFT","RIGHT","HOME","END","PGUP","PGDN","DEL","INS",
  "ENTER","ESC","TAB","BACK","SPACE","SHIFT","CTRL","ALT",
  "F1","F2","F3","F4","F5","F11",
  "A","B","C","D","E","F","G","H","I","J","K","L","M",
  "N","O","P","Q","R","S","T","U","V","W","X","Y","Z",
  "1","2","3","4","5","6",
  "PLAY","NEXT","PREV","STOP","VOLUP","VOLDN","MUTE"
]);

function validate(data) {
  if (!data || !ALLOWED_TYPES.has(data.type)) return false;
  if (data.type === "move")                    return typeof data.dx === "number" && typeof data.dy === "number" && Math.abs(data.dx) <= 2000 && Math.abs(data.dy) <= 2000;
  if (data.type === "click")                   return data.button === "left" || data.button === "right";
  if (data.type === "keyboard")                return typeof data.key === "string" && data.key.length <= 256;
  if (data.type === "scroll")                  return typeof data.dy === "number" && Math.abs(data.dy) <= 100;
  if (data.type === "join")                    return typeof data.code === "string";
  if (data.type === "keypress" ||
      data.type === "keydown"  ||
      data.type === "keyup")                   return typeof data.key === "string" && VALID_KEYS.has(data.key);
  return false;
}

// ─── HTTP SERVER (serves index.html) ──────────────────────────────────────────
const htmlPath = path.join(__dirname, "index.html");
let cachedHtml = null;
let cachedHtmlMtime = 0;

function getHtmlBuffer(cb) {
  fs.stat(htmlPath, (statErr, stat) => {
    if (statErr) return cb(statErr);
    const mtime = stat.mtimeMs;
    if (cachedHtml && mtime === cachedHtmlMtime) return cb(null, cachedHtml);
    fs.readFile(htmlPath, (readErr, data) => {
      if (readErr) return cb(readErr);
      cachedHtml = data;
      cachedHtmlMtime = mtime;
      cb(null, data);
    });
  });
}

const httpServer = http.createServer((req, res) => {
  if (req.method === "GET" && req.url === "/healthz") {
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ ok: true, activeClient: !!activeClient }));
    return;
  }

  if (req.method === "GET" && (req.url === "/" || req.url === "/index.html")) {
    getHtmlBuffer((err, data) => {
      if (err) { res.writeHead(500); res.end("index.html not found"); return; }
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-cache"
      });
      res.end(data);
    });
  } else {
    res.writeHead(404);
    res.end();
  }
});

// ─── WEBSOCKET SERVER (attached to same HTTP server) ──────────────────────────
const wss = new WebSocket.Server({ server: httpServer });

// ── Heartbeat ──
const hbInterval = setInterval(() => {
  const now = Date.now();
  wss.clients.forEach(ws => {
    if (ws.awaitingPongAt && (now - ws.awaitingPongAt) > HB_TIMEOUT_MS) {
      if (ws === activeClient) {
        activeClient = null;
        console.log("[HB] Active client timed out — slot freed");
      }
      ws.terminate();
      return;
    }
    ws.isAlive = false;
    ws.awaitingPongAt = now;
    ws.ping();
  });
}, HB_INTERVAL_MS);

wss.on("close", () => clearInterval(hbInterval));

// ── Session code TTL rotation ──
function scheduleCodeRotation() {
  setTimeout(() => {
    SESSION_CODE = generateCode();
    console.log("─────────────────────────────────");
    console.log(`  Code Rotated`);
    console.log(`  New Room Code : ${SESSION_CODE}`);
    console.log("─────────────────────────────────");
    if (activeClient && activeClient.readyState === WebSocket.OPEN) {
      activeClient.send(JSON.stringify({ type: "code_expired" }));
      activeClient.close();
      activeClient = null;
    }
    scheduleCodeRotation();
  }, CODE_TTL_MS);
}
scheduleCodeRotation();

// ── Connection handler ──
wss.on("connection", (ws, req) => {
  console.log(`[+] Connection from ${req.socket.remoteAddress}`);
  ws.isAlive = true;
  ws.awaitingPongAt = 0;
  ws.lastPongAt = Date.now();
  ws.on("pong", () => {
    ws.isAlive = true;
    ws.awaitingPongAt = 0;
    ws.lastPongAt = Date.now();
  });

  let authorized = false;

  ws.on("message", (raw) => {
    let data;
    try { data = JSON.parse(raw); } catch { return; }

    // Normalize relay-style handshake → same index.html works with both server.js and relay.js
    // {role:"controller", code:"123456"} → {type:"join", code:"123456"}
    if (data && !data.type && data.role === "controller" && data.code) {
      data.type = "join";
    }

    if (!validate(data)) return;

    // ── AUTH ──
    if (data.type === "join") {
      if (activeClient && activeClient.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: "error", msg: "Session occupied" }));
        ws.close();
        return;
      }
      if (data.code !== SESSION_CODE) {
        ws.send(JSON.stringify({ type: "error", msg: "Invalid code" }));
        ws.close();
        return;
      }
      authorized   = true;
      activeClient = ws;
      ws.send(JSON.stringify({ type: "joined" }));
      console.log("[✓] Client authenticated");
      return;
    }

    if (!authorized) return;

    // ── CONTROL ──
    sendInput(data);
  });

  ws.on("close", () => {
    if (ws === activeClient) {
      activeClient = null;
      console.log("[-] Active client disconnected");
    }
  });

  ws.on("error", () => {});
});

// ─── START ────────────────────────────────────────────────────────────────────
httpServer.listen(PORT, HOST, () => {
  const ip = getLocalIP();
  console.log("─────────────────────────────────");
  console.log(`  GController Server`);
  console.log(`  Bind      : ${HOST}:${PORT}`);
  console.log(`  Room Code : ${SESSION_CODE}`);
  console.log(`  Open on phone → http://${ip}:${PORT}`);
  console.log(`  Code expires in ${CODE_TTL_MS / 60_000} min`);
  console.log(`  Heartbeat every ${HB_INTERVAL_MS / 1_000}s`);
  console.log(`  Timeout   : ${HB_TIMEOUT_MS / 1_000}s`);
  console.log("─────────────────────────────────");
});

// ─── HELPERS ──────────────────────────────────────────────────────────────────
function generateCode() {
  return Math.floor(100000 + Math.random() * 900000).toString();
}
