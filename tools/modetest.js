"use strict";

// Headless smoke test for the FFA/TDM match lifecycle. Connects two bots to a lobby, drives
// one to chase and knife the other, and reports every matchState transition the server sends.
// Usage: node tools/modetest.js <code> [seconds]

const HOST = process.env.BB_HOST || "127.0.0.1:8080";
const CODE = process.argv[2];
const RUN_SEC = parseInt(process.argv[3], 10) || 60;
// --ally makes the chaser attack a SAME-team player instead of an enemy, so a TDM run should
// produce zero kills (friendly fire off) while the identical FFA run still kills (the control
// proving the bot's aim actually works).
const ALLY = process.argv.includes("--ally");
if (!CODE) { console.error("usage: node modetest.js <lobbyCode> [seconds] [--ally]"); process.exit(1); }

const REC = 49;
const dec = new TextDecoder();

function decodeState(buf) {
  const dv = new DataView(buf);
  let off = 0;
  const tick = dv.getUint32(off, true); off += 4;
  off += 1; // pickup bitmask
  const count = dv.getUint16(off, true); off += 2;
  const out = [];
  for (let i = 0; i < count; i++) {
    const base = off;
    const id = dec.decode(new Uint8Array(buf, base, 8));
    const flags = dv.getUint8(base + 8);
    out.push({
      id,
      alive: !!(flags & 1),
      team: (flags & 4) ? 1 : 0,
      x: dv.getFloat32(base + 9, true),
      y: dv.getFloat32(base + 13, true),
      z: dv.getFloat32(base + 17, true),
      hp: dv.getFloat32(base + 33, true),
      weapon: dv.getUint8(base + 39),
      kills: dv.getUint16(base + 41, true),
      deaths: dv.getUint16(base + 43, true),
    });
    off += REC;
  }
  return { tick, players: out };
}

class Bot {
  constructor(name, role) {
    this.name = name;
    this.role = role;           // "chaser" | "target"
    this.id = null;
    this.seq = 0;
    this.states = new Map();    // accumulated from deltas, same as the real client
    this.yaw = 0;
    this.pitch = 0;
    this.fire = false;
    this.ws = new WebSocket(`ws://${HOST}/ws?code=${CODE}`);
    this.ws.binaryType = "arraybuffer";
    this.ws.addEventListener("message", (ev) => this.onMessage(ev));
    this.ws.addEventListener("error", (e) => console.log(`  ${this.name} ws error`, e.message || e));
    this.ws.addEventListener("close", () => console.log(`  ${this.name} ws closed`));
  }

  onMessage(ev) {
    if (ev.data instanceof ArrayBuffer) {
      for (const p of decodeState(ev.data).players) this.states.set(p.id, p);
      return;
    }
    let msg;
    try { msg = JSON.parse(ev.data); } catch { return; }
    if (msg.type === "welcome") {
      this.id = msg.id;
      this.mode = msg.mode;
      this.team = msg.team;
      if (this.role === "chaser") {
        console.log(`welcome: mode=${msg.mode} scoreLimit=${msg.scoreLimit} timeLimitSec=${msg.timeLimitSec}`);
      }
      console.log(`  ${this.name} joined as ${this.id} team=${msg.team}`);
      this.ws.send(JSON.stringify({ type: "join", name: this.name }));
      this.loop = setInterval(() => this.tick(), 1000 / 60);
    } else if (msg.type === "matchState" && this.role === "chaser") {
      const w = msg.winner;
      console.log(`[matchState] phase=${msg.phase} teamKills=${JSON.stringify(msg.teamKills)}` +
        (w ? ` winner=${w.kind}:${w.name ?? w.team} reason=${w.reason}` : ""));
    }
  }

  me() { return this.states.get(this.id); }

  /// Who the chaser walks at: a specific player when one was pinned (the --ally scenario),
  /// otherwise just whoever else is currently alive.
  enemy() {
    if (this.targetId) {
      const t = this.states.get(this.targetId);
      return t && t.alive ? t : null;
    }
    for (const p of this.states.values()) if (p.id !== this.id && p.alive) return p;
    return null;
  }

  tick() {
    if (this.ws.readyState !== 1) return;
    const me = this.me();
    let fwd = false, sprint = false;

    if (me) {
      // The target parks on a clear spawn corner; the chaser walks at whoever is alive.
      const goal = this.role === "target" ? { x: 16, z: 0 } : this.enemy();
      if (goal) {
        const dx = goal.x - me.x, dz = goal.z - me.z;
        const dist = Math.hypot(dx, dz);
        this.yaw = Math.atan2(dx, dz);
        if (dist > 1.2) { fwd = true; sprint = true; }
        if (this.role === "chaser") {
          // Aim at the enemy's chest; knife (weapon 0) reaches 2.4 units.
          const eye = me.y + 1.6, chest = goal.y + 0.8;
          this.pitch = -Math.asin(Math.max(-1, Math.min(1, (chest - eye) / Math.max(dist, 0.001))));
          // Knife is semi-auto: the server needs a rising edge, so pulse rather than hold.
          this.fire = dist < 2.3 && !this.fire;
        }
      }
    }

    this.ws.send(JSON.stringify({
      type: "input",
      fwd, back: false, left: false, right: false,
      fire: this.fire, reload: false, sprint, jump: false,
      yaw: this.yaw, pitch: this.pitch,
      seq: ++this.seq, renderTick: 0, weapon: 0,
    }));
  }

  stop() { clearInterval(this.loop); try { this.ws.close(); } catch {} }
}

const bots = [];
if (ALLY) {
  // Three bots guarantee one same-team pair however the first coin-flip lands (counts end up
  // 2-1). Everyone parks; the chaser role is assigned below, once teams are known.
  bots.push(new Bot("A", "target"), new Bot("B", "target"), new Bot("C", "target"));
  setTimeout(() => {
    const pair = bots.flatMap((a, i) => bots.slice(i + 1).map((b) => [a, b])).find(([a, b]) => a.team === b.team);
    if (!pair) { console.log("FAIL: no same-team pair to test friendly fire with"); process.exit(1); }
    const [a, b] = pair;
    a.role = "chaser";
    a.targetId = b.id;
    console.log(`friendly-fire probe: ${a.name}(team ${a.team}) attacking ${b.name}(team ${b.team})`);
  }, 2000);
} else {
  bots.push(new Bot("Chaser", "chaser"), new Bot("Target", "target"));
}

setTimeout(() => {
  const s = bots[0].states;
  console.log("final scores:", [...s.values()].map((p) => `${p.id} k=${p.kills} d=${p.deaths}`).join(" | "));
  for (const b of bots) b.stop();
  process.exit(0);
}, RUN_SEC * 1000);
