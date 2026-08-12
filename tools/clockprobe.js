"use strict";

// Joins a lobby and reports how much round time is left. Used to check that an empty lobby
// holds its clock at full instead of running down with nobody in it.
// Usage: node tools/clockprobe.js <code>

const HOST = process.env.BB_HOST || "127.0.0.1:8080";
const CODE = process.argv[2] || "PUBLIC";
const ws = new WebSocket(`ws://${HOST}/ws?code=${CODE}`);
ws.binaryType = "arraybuffer";

let start = null, limit = null, seen = false;

ws.addEventListener("message", (ev) => {
  if (ev.data instanceof ArrayBuffer) {
    if (start === null || seen) return;
    seen = true;
    const tick = new DataView(ev.data).getUint32(0, true);
    const elapsed = (tick - start) / 60;
    console.log(`matchStartTick=${start} currentTick=${tick} elapsed=${elapsed.toFixed(1)}s of ${limit}s ` +
      `-> remaining ${(limit - elapsed).toFixed(1)}s`);
    ws.close();
    process.exit(0);
  }
  const msg = JSON.parse(ev.data);
  if (msg.type === "welcome") {
    start = msg.matchStartTick;
    limit = msg.timeLimitSec;
    ws.send(JSON.stringify({ type: "join", name: "Probe" }));
  }
});

setTimeout(() => { console.log("no state received"); process.exit(1); }, 8000);
