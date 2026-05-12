"use strict";

const WebSocket = require("ws");
const http      = require("http");
const fs        = require("fs");
const path      = require("path");
const crypto    = require("crypto");

// ─── CONFIG ──────────────────────────────────────────────────────────────────
const PORT           = Number(process.env.PORT ?? 3000);
const HOST           = process.env.HOST || "0.0.0.0";
const ROOM_TTL_MS    = 60 * 60 * 1_000;   // 1 hour
const HB_INTERVAL_MS = 20_000;
const HB_TIMEOUT_MS  = 12_000;
const MAX_MSG_BYTES  = 8_192;

// ─── ROOM REGISTRY ───────────────────────────────────────────────────────────
// code → { host: WebSocket|null, controller: WebSocket|null, expiresAt: number }
const rooms = new Map();

function genCode() {
  return crypto.randomInt(100_000, 999_999).toString();
}

function sendJSON(ws, obj) {
  if (ws && ws.readyState === WebSocket.OPEN)
    ws.send(JSON.stringify(obj));
}

function closeRoom(code, reason) {
  const room = rooms.get(code);
  if (!room) return;
  rooms.delete(code);
  sendJSON(room.host,       { type: "room_closed", reason });
  sendJSON(room.controller, { type: "room_closed", reason });
  if (room.host?.readyState       === WebSocket.OPEN) room.host.close();
  if (room.controller?.readyState === WebSocket.OPEN) room.controller.close();
}

// Periodic room expiry
setInterval(() => {
  const now = Date.now();
  for (const [code, room] of rooms)
    if (now > room.expiresAt) closeRoom(code, "expired");
}, 60_000);

// ─── STATIC HTML ─────────────────────────────────────────────────────────────
const htmlPath = path.join(__dirname, "index.html");
let cachedHtml = null, cachedMtime = 0;

function getHtml(cb) {
  fs.stat(htmlPath, (se, stat) => {
    if (se) return cb(se);
    if (cachedHtml && stat.mtimeMs === cachedMtime) return cb(null, cachedHtml);
    fs.readFile(htmlPath, (re, data) => {
      if (re) return cb(re);
      cachedHtml = data; cachedMtime = stat.mtimeMs;
      cb(null, data);
    });
  });
}

// ─── HTTP SERVER ─────────────────────────────────────────────────────────────
const httpServer = http.createServer((req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");

  if (req.method === "GET" && req.url === "/healthz") {
    res.writeHead(200, { "Content-Type": "application/json" });
    return res.end(JSON.stringify({
      ok: true, rooms: rooms.size, uptime: Math.floor(process.uptime())
    }));
  }

  if (req.method === "GET" && (req.url === "/" || req.url === "/index.html")) {
    return getHtml((err, data) => {
      if (err) { res.writeHead(500); return res.end("index.html not found"); }
      res.writeHead(200, {
        "Content-Type":  "text/html; charset=utf-8",
        "Cache-Control": "no-cache"
      });
      res.end(data);
    });
  }

  res.writeHead(404); res.end();
});

// ─── WEBSOCKET RELAY ─────────────────────────────────────────────────────────
const wss = new WebSocket.Server({
  server: httpServer,
  maxPayload: MAX_MSG_BYTES,
  perMessageDeflate: false          // disable compression → lower latency
});

// Heartbeat
const hbTimer = setInterval(() => {
  const now = Date.now();
  wss.clients.forEach(ws => {
    if (ws._awaitingPong && (now - ws._awaitingPong) > HB_TIMEOUT_MS) {
      ws.terminate(); return;
    }
    ws._awaitingPong = now;
    ws.ping();
  });
}, HB_INTERVAL_MS);

wss.on("close", () => clearInterval(hbTimer));

wss.on("connection", (ws) => {
  ws._awaitingPong = 0;
  ws.on("pong", () => { ws._awaitingPong = 0; });

  let role     = null;   // "host" | "controller"
  let roomCode = null;

  ws.on("message", (raw) => {
    if (raw.length > MAX_MSG_BYTES) return;

    let data;
    try { data = JSON.parse(raw); } catch { return; }
    if (!data || typeof data !== "object") return;

    // ── HANDSHAKE (first message only) ───────────────────────────────────────
    if (!role) {
      if (data.role === "host") {
        // Find a free code
        let code, tries = 0;
        do { code = genCode(); tries++; } while (rooms.has(code) && tries < 30);
        if (rooms.has(code)) {
          sendJSON(ws, { type: "error", msg: "Server full" });
          ws.close(); return;
        }
        role = "host"; roomCode = code;
        rooms.set(code, {
          host: ws, controller: null,
          expiresAt: Date.now() + ROOM_TTL_MS
        });
        sendJSON(ws, { type: "ready", code });
        console.log(`[+] Host   → room ${code}  (${rooms.size} active)`);
        return;
      }

      if (data.role === "controller" && typeof data.code === "string") {
        const code = data.code.trim();
        const room = rooms.get(code);
        if (!room) {
          sendJSON(ws, { type: "error", msg: "Invalid code" });
          ws.close(); return;
        }
        if (room.controller?.readyState === WebSocket.OPEN) {
          sendJSON(ws, { type: "error", msg: "Session occupied" });
          ws.close(); return;
        }
        role = "controller"; roomCode = code;
        room.controller = ws;
        sendJSON(ws,       { type: "joined" });
        sendJSON(room.host, { type: "controller_connected" });
        console.log(`[+] Ctrl   → room ${code}`);
        return;
      }

      ws.close(); return;
    }

    // ── RELAY ─────────────────────────────────────────────────────────────────
    const room = rooms.get(roomCode);
    if (!room) return;

    if (role === "controller") {
      sendJSON(room.host, JSON.parse(raw));           // forward to PC
    } else if (role === "host") {
      sendJSON(room.controller, JSON.parse(raw));     // forward to phone (acks etc.)
    }
  });

  ws.on("close", () => {
    if (!roomCode) return;
    const room = rooms.get(roomCode);
    if (!room) return;

    if (role === "host") {
      console.log(`[-] Host   left room ${roomCode}`);
      rooms.delete(roomCode);
      sendJSON(room.controller, { type: "host_disconnected" });
      if (room.controller?.readyState === WebSocket.OPEN) room.controller.close();
    } else if (role === "controller") {
      console.log(`[-] Ctrl   left room ${roomCode}`);
      room.controller = null;
      sendJSON(room.host, { type: "controller_disconnected" });
    }
  });

  ws.on("error", () => {});
});

// ─── START ────────────────────────────────────────────────────────────────────
httpServer.listen(PORT, HOST, () => {
  console.log("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━");
  console.log("  GController Relay v2");
  console.log(`  Listening on ${HOST}:${PORT}`);
  console.log(`  GET /       → mobile UI`);
  console.log(`  GET /healthz → status`);
  console.log("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━");
});
