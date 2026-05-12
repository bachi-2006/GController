"use strict";

const WebSocket = require("ws");
const { spawn } = require("child_process");
const fs        = require("fs");
const path      = require("path");

// ─── CONFIG ──────────────────────────────────────────────────────────────────
let cfg = {};
try { cfg = JSON.parse(fs.readFileSync(path.join(__dirname, "config.json"), "utf8")); } catch {}

const RELAY_URL           = process.env.RELAY_URL || cfg.relay_url || "ws://localhost:3000";
const PS_RESTART_DELAY_MS = (cfg.ps_restart_delay_seconds ?? 2) * 1_000;
const RECONNECT_BASE_MS   = 2_000;
const RECONNECT_MAX_MS    = 30_000;

// ─── POWERSHELL INPUT WORKER ──────────────────────────────────────────────────
let ps = null, psRestarting = false;

function spawnWorker() {
  psRestarting = false;
  ps = spawn("powershell.exe", [
    "-NoProfile", "-ExecutionPolicy", "Bypass",
    "-File", path.join(__dirname, "input.ps1")
  ], { stdio: ["pipe", "pipe", "pipe"] });

  ps.stderr.on("data", d => {
    const m = d.toString().trim();
    if (m) console.error("[PS]", m);
  });

  ps.on("exit", code => {
    ps = null;
    console.warn(`[PS] Worker exited (${code}). Restarting in ${PS_RESTART_DELAY_MS / 1000}s…`);
    if (!psRestarting) { psRestarting = true; setTimeout(spawnWorker, PS_RESTART_DELAY_MS); }
  });

  console.log("[PS] Worker started");
}

spawnWorker();

function sendInput(cmd) {
  if (!ps) return;
  try { ps.stdin.write(JSON.stringify(cmd) + "\n"); }
  catch (err) { if (err.code !== "EPIPE") console.error("[PS] Write error:", err.message); }
}

// ─── VALIDATION ──────────────────────────────────────────────────────────────
const ALLOWED = new Set([
  "move", "click", "keyboard", "text", "scroll",
  "keypress", "keydown", "keyup", "combo"
]);

const VALID_KEYS = new Set([
  "UP","DOWN","LEFT","RIGHT","HOME","END","PGUP","PGDN","DEL","INS",
  "ENTER","ESC","TAB","BACK","SPACE","SHIFT","CTRL","ALT","WIN",
  "F1","F2","F3","F4","F5","F6","F7","F8","F9","F10","F11","F12",
  "A","B","C","D","E","F","G","H","I","J","K","L","M",
  "N","O","P","Q","R","S","T","U","V","W","X","Y","Z",
  "0","1","2","3","4","5","6","7","8","9",
  "PLAY","NEXT","PREV","STOP","VOLUP","VOLDN","MUTE"
]);

function validate(d) {
  if (!d || !ALLOWED.has(d.type)) return false;
  switch (d.type) {
    case "move":     return typeof d.dx === "number" && typeof d.dy === "number"
                         && Math.abs(d.dx) <= 2000 && Math.abs(d.dy) <= 2000;
    case "click":    return ["left","right","double"].includes(d.button);
    case "scroll":   return typeof d.dy === "number" && Math.abs(d.dy) <= 200;
    case "keyboard": return typeof d.key === "string" && d.key.length <= 256;
    case "text":     return typeof d.key === "string" && d.key.length <= 512;
    case "combo":    return Array.isArray(d.keys) && d.keys.length <= 5
                         && d.keys.every(k => VALID_KEYS.has(k));
    default:         return typeof d.key === "string" && VALID_KEYS.has(d.key);
  }
}

// ─── WEB SOCKET AGENT ─────────────────────────────────────────────────────────
let ws = null;
let reconnectDelay = RECONNECT_BASE_MS;
let stopped = false;

function connect() {
  if (stopped) return;
  console.log(`[→] Connecting to relay: ${RELAY_URL}`);

  ws = new WebSocket(RELAY_URL, { perMessageDeflate: false });

  ws.on("open", () => {
    reconnectDelay = RECONNECT_BASE_MS;
    ws.send(JSON.stringify({ role: "host" }));
  });

  ws.on("message", raw => {
    let data;
    try { data = JSON.parse(raw); } catch { return; }
    if (!data || typeof data !== "object") return;

    switch (data.type) {
      case "ready":
        printBanner(data.code);
        break;
      case "controller_connected":
        console.log("[✓] Controller connected");
        break;
      case "controller_disconnected":
        console.log("[-] Controller disconnected — waiting for new connection…");
        break;
      case "room_closed":
        console.log("[!] Room closed by relay:", data.reason);
        break;
      case "error":
        console.error("[!] Relay error:", data.msg);
        break;
      default:
        if (!validate(data)) return;
        sendInput(data);
    }
  });

  ws.on("close", () => {
    ws = null;
    if (stopped) return;
    console.log(`[~] Disconnected. Reconnecting in ${(reconnectDelay / 1000).toFixed(1)}s…`);
    setTimeout(connect, reconnectDelay);
    reconnectDelay = Math.min(reconnectDelay * 1.5, RECONNECT_MAX_MS);
  });

  ws.on("error", err => console.error("[WS]", err.message));
}

function printBanner(code) {
  const relayHttp = RELAY_URL.replace(/^wss?/, s => s.endsWith("s") ? "https" : "http");
  console.log("\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━");
  console.log("  GController PC Agent");
  console.log("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━");
  console.log(`  Relay : ${RELAY_URL}`);
  console.log(`  URL   : ${relayHttp}`);
  console.log(`  ┌──────────────────────┐`);
  console.log(`  │   Room code: ${code}   │`);
  console.log(`  └──────────────────────┘`);
  console.log("  Open the URL on your phone,");
  console.log("  then enter the code above.");
  console.log("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n");
}

connect();

process.on("SIGINT", () => {
  stopped = true;
  if (ws) ws.close();
  if (ps) ps.kill();
  process.exit(0);
});
