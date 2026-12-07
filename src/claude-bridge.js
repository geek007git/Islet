// Receives Claude Code and Codex hook events (hooks/islet-hook.js) on 127.0.0.1:47321
// and installs/removes those hooks in ~/.claude/settings.json and ~/.codex/hooks.json.
const http = require("http");
const { StringDecoder } = require("string_decoder");
const fs = require("fs");
const path = require("path");
const os = require("os");
const hookAuth = require("../hooks/hook-auth");
const build = require("./build-status");

const PORT = 47321;
const SETTINGS = path.join(os.homedir(), ".claude", "settings.json");
const HOOK = path.join(__dirname, "..", "hooks", "islet-hook.js");
const EVENTS = ["PermissionRequest", "Notification", "Stop", "UserPromptSubmit", "PreToolUse", "PostToolUse", "SessionEnd"];
const MARK = "islet-hook.js";
const CODEX_DIR = path.join(os.homedir(), ".codex");
const CODEX_HOOKS = path.join(CODEX_DIR, "hooks.json");
const CODEX_EVENTS = ["SessionStart", "UserPromptSubmit", "PermissionRequest", "PostToolUse", "Stop", "SessionEnd"];

// session id -> { status, at }
const status = new Map();
const pending = new Map(); // request id -> { res, timer }
// Codex has no transcript Islet reads, so its sessions are kept from the hooks:
// session id -> { cwd, status, at, actions: [{ tool, toolInput, text, time }] } (newest first)
const codex = new Map();
function trackCodex(e, st) {
  const s = codex.get(e.session) || { cwd: "", actions: [] };
  s.cwd = e.cwd || s.cwd;
  s.status = st;
  s.at = Date.now();
  const add = a => { s.actions.unshift({ ...a, time: Date.now() }); s.actions.length = Math.min(s.actions.length, 3); };
  if (e.event === "UserPromptSubmit" && e.prompt) add({ text: `You: ${e.prompt}` });
  if (e.event === "PostToolUse" && e.tool) add({ tool: e.tool, toolInput: e.toolInput });
  if (e.event === "Stop" && e.lastMessage) add({ text: e.lastMessage });
  if (st === "ended") codex.delete(e.session); else codex.set(e.session, s);
}
let nextId = 1;

// One entry per agent + project folder: its most recent session, unless an older one there
// is waiting for input. Claude and Codex mixed, newest first. Keyed by the full folder, so
// two "app" folders stay apart.
function pickSessions(all) {
  const byProject = new Map();
  for (const s of [...all].sort((a, b) => b.time - a.time)) {
    s.key = `${s.agent}:${s.cwd ? path.resolve(s.cwd).toLowerCase() : s.project}`; // Windows paths ignore case
    const kept = byProject.get(s.key);
    if (!kept || (s.status === "waiting" && kept.status !== "waiting")) byProject.set(s.key, s);
  }
  // at most 5, but a session waiting for input always gets in (then newest first)
  return [...byProject.values()].sort((a, b) => (b.status === "waiting") - (a.status === "waiting")).slice(0, 5).sort((a, b) => b.time - a.time);
}

function statusFor(event, message) {
  switch (event) {
    case "PermissionRequest": return "waiting";
    // idle "waiting for your input" counts as done; permission notices as waiting
    case "Notification": return /permission/i.test(message) ? "waiting" : "done";
    case "Stop": return "done";
    case "SessionEnd": return "ended";
    default: return "working";
  }
}

// what the hook sends; anything else gets a 400 and changes nothing
const TEXT = ["cwd", "transcript", "message", "tool", "prompt", "lastMessage", "nonce", "output"];
function validEvent(e) {
  if (!e || typeof e !== "object" || Array.isArray(e)) return false;
  if (typeof e.event !== "string" || !e.event || typeof e.session !== "string" || !e.session) return false;
  if (e.agent !== undefined && e.agent !== "claude" && e.agent !== "codex") return false;
  if (TEXT.some(k => e[k] !== undefined && typeof e[k] !== "string")) return false;
  if (e.failed !== undefined && typeof e.failed !== "boolean") return false;
  return e.toolInput === undefined || e.toolInput === null || (typeof e.toolInput === "object" && !Array.isArray(e.toolInput));
}

let waitMs = () => 8000;
// a test or build the agent runs in its shell: "running" before, then "pass" / "fail"
const SHELL = /^(bash|shell|exec_command|local_shell|powershell)$/i;
function buildEvent(e) {
  if ((e.event !== "PreToolUse" && e.event !== "PostToolUse") || !SHELL.test(e.tool || "")) return null;
  const cmd = Array.isArray(e.toolInput?.command) ? e.toolInput.command.join(" ") : e.toolInput?.command;
  const k = build.kind(cmd);
  if (!k) return null;
  const base = { session: e.session, kind: k, project: e.cwd ? path.basename(path.resolve(e.cwd)) : "" };
  if (e.event === "PreToolUse") return { ...base, state: "running", label: k === "test" ? "Running tests" : "Building" };
  const r = build.result(e.output, e.failed === true);
  return { ...base, state: r.ok ? "pass" : "fail", label: build.label(k, r), passed: r.passed, failed: r.failed };
}

function start({ onStatus, onPermission, onPermissionGone, onBuild, permissionWait }) {
  const token = hookAuth.ensureToken();
  if (!token) return false;
  if (permissionWait) waitMs = permissionWait;
  // a request answered anywhere (notch, terminal, timeout) means Claude is working again
  const gone = id => {
    const p = pending.get(id);
    if (p && status.get(p.session)?.status === "waiting") { status.set(p.session, { status: "working", at: Date.now() }); onStatus(p.session, "working"); }
    onPermissionGone(id);
  };
  const server = http.createServer((req, res) => {
    // the hook checks who is listening before it sends anything
    const hello = req.method === "GET" && req.url.match(/^\/hello\?nonce=([0-9a-f]{32})$/);
    if (hello) { res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ proof: hookAuth.sign(token, "hello", hello[1]) })); return; }
    if (req.method !== "POST" || req.url !== "/claude") { res.writeHead(404).end(); return; }
    // one decoder for the whole body: a character split across chunks stays whole
    const decoder = new StringDecoder("utf8");
    let body = "", bytes = 0;
    req.on("data", d => {
      bytes += d.length;
      if (bytes > 1e6) return req.destroy();
      body += decoder.write(d);
    });
    req.on("end", () => {
      const text = body + decoder.end();
      // only Islet's own hook knows the secret, so other programs and web pages can't fake an event or a card
      if (!hookAuth.verify(token, "event", text, req.headers["x-islet-proof"])) { res.writeHead(401).end(); return; }
      let e; try { e = JSON.parse(text); } catch { res.writeHead(400).end(); return; }
      if (!validEvent(e)) { res.writeHead(400).end(); return; }
      const st = statusFor(e.event, e.message);
      status.set(e.session, { status: st, at: Date.now() });
      if (e.agent === "codex") trackCodex(e, st);
      const b = onBuild && buildEvent(e);
      if (b) onBuild(b);
      onStatus(e.session, st);
      // any new activity in a session answers its open permission card elsewhere
      if (e.event !== "PermissionRequest") {
        for (const [id, p] of pending) if (p.session === e.session) settle(id, null, gone);
      }
      if (e.event !== "PermissionRequest") { res.writeHead(200).end("{}"); return; }
      const detail = summarize(e.tool, e.toolInput, e.cwd);
      // If the exact resource cannot be described, leave approval to the agent's own UI.
      if (!detail) { res.writeHead(200).end("{}"); return; }
      const id = nextId++;
      // The agent holds its approval prompt while we wait, so keep this short.
      const ms = Math.min(Math.max(waitMs(), 0), 24000);
      if (!ms) { res.writeHead(200).end("{}"); return; }
      const timer = setTimeout(() => settle(id, null, gone), ms);
      pending.set(id, { res, timer, session: e.session, nonce: e.nonce });
      // hook gave up (Claude Code timed it out or the user answered in the terminal)
      res.on("close", () => { if (pending.has(id) && !res.writableEnded) settle(id, null, gone); });
      onPermission({ id, session: e.session, agent: e.agent === "codex" ? "codex" : "claude", project: e.cwd ? path.resolve(e.cwd) : "", tool: e.tool, detail });
    });
  });
  server.on("error", err => console.warn("claude bridge", err.message));
  server.listen(PORT, "127.0.0.1");
  return true;
}

function settle(id, decision, onGone) {
  const p = pending.get(id);
  if (!p) return;
  onGone?.(id); // before delete, so it can still see the session
  pending.delete(id);
  clearTimeout(p.timer);
  // signed, so the hook can tell this answer really came from Islet
  const proof = decision && p.nonce ? hookAuth.sign(hookAuth.ensureToken(), decision, p.nonce) : undefined;
  try { p.res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ decision, proof })); } catch {}
}
function answer(id, decision, onGone) {
  const p = pending.get(id);
  if (p) status.set(p.session, { status: "working", at: Date.now() });
  settle(id, decision === "allow" || decision === "deny" ? decision : null, onGone);
}

function summarize(tool, input, cwd = "") {
  if (!input) return "";
  // the command is what gets approved; the agent's description is only its own claim about it
  if (input.command) return String(input.command).slice(0, 2000) + (input.description ? `\n(${String(input.description).slice(0, 140)})` : "");
  if (input.file_path) return path.resolve(cwd || ".", String(input.file_path));
  if (input.url) return input.url;
  if (input.pattern) return input.pattern;
  return "";
}

// ---- hook install: ~/.claude/settings.json and, when Codex is set up, ~/.codex/hooks.json ----
// A missing file is an empty config. A file that can't be read or isn't a JSON object
// throws, so install/uninstall never replace it with only Islet's hooks.
function readJson(file) {
  let text;
  try { text = fs.readFileSync(file, "utf8"); } catch (e) {
    if (e.code === "ENOENT") return {};
    throw new Error(`Couldn't read ${file} (${e.code || e.message}). Islet left it unchanged.`);
  }
  let s;
  try { s = JSON.parse(text); } catch (e) {
    throw new Error(`${file} isn't valid JSON (${e.message}). Fix it and try again; Islet left it unchanged.`);
  }
  const lists = s?.hooks === undefined || (s.hooks && typeof s.hooks === "object" && !Array.isArray(s.hooks) && Object.values(s.hooks).every(Array.isArray));
  if (!s || typeof s !== "object" || Array.isArray(s) || !lists) throw new Error(`${file} doesn't look like a hooks settings file. Islet left it unchanged.`);
  return s;
}
const targets = () => [
  { file: SETTINGS, events: EVENTS, arg: "" },
  ...(fs.existsSync(CODEX_DIR) ? [{ file: CODEX_HOOKS, events: CODEX_EVENTS, arg: " codex" }] : []),
];
function hasHooks(t) {
  let s;
  try { s = readJson(t.file); } catch { return false; }
  return t.events.every(ev => JSON.stringify(s.hooks?.[ev] || []).includes(MARK));
}
function installed() { return hasHooks(targets()[0]); }
// set up by an older Islet: every hook it added then is still there
function installedBefore() { return hasHooks({ ...targets()[0], events: EVENTS.filter(ev => ev !== "PreToolUse") }); }
// drop only Islet's own handlers; a group shared with another tool keeps the rest
// (and its matcher), and is removed only once nothing is left in it
const withoutIslet = groups => groups.flatMap(g => {
  if (!g || !Array.isArray(g.hooks)) return JSON.stringify(g).includes(MARK) ? [] : [g];
  const hooks = g.hooks.filter(h => !JSON.stringify(h).includes(MARK));
  if (hooks.length === g.hooks.length) return [g];
  return hooks.length ? [{ ...g, hooks }] : [];
});
function install() {
  // read and check every file before writing any, so a bad one stops the whole install
  for (const { t, s } of targets().map(t => ({ t, s: readJson(t.file) }))) {
    if (fs.existsSync(t.file)) fs.copyFileSync(t.file, t.file + ".islet-backup");
    s.hooks ||= {};
    fs.mkdirSync(path.dirname(t.file), { recursive: true }); // ~/.claude may not exist yet
    for (const ev of t.events) {
      const list = withoutIslet(s.hooks[ev] || []);
      list.push({
        ...(ev === "PostToolUse" ? { matcher: "*" } : ev === "PreToolUse" ? { matcher: "Bash|PowerShell" } : {}),
        hooks: [{ type: "command", command: `node "${HOOK}" ${ev}${t.arg}`, timeout: ev === "PermissionRequest" ? PERMISSION_TIMEOUT : 5 }],
      });
      s.hooks[ev] = list;
    }
    fs.writeFileSync(t.file, JSON.stringify(s, null, 2));
  }
}
// Older Islet versions gave the PermissionRequest hook a 5 s timeout, shorter than the time
// Islet waits for an answer, so the agent dropped the hook before a notch decision arrived.
// Raise only Islet's own handler; everything else in the file stays as it is. Runs on every
// start; a file that can't be read is skipped and tried again next time. Returns the files fixed.
const PERMISSION_TIMEOUT = 30;
function fixPermissionTimeouts() {
  const fixed = [];
  for (const t of targets()) {
    if (!fs.existsSync(t.file)) continue;
    let s;
    try { s = readJson(t.file); } catch (e) { console.warn("hook timeout check", e.message); continue; }
    let changed = false;
    for (const g of s.hooks?.PermissionRequest || []) {
      for (const h of Array.isArray(g?.hooks) ? g.hooks : []) {
        if (h && JSON.stringify(h).includes(MARK) && !(h.timeout >= PERMISSION_TIMEOUT)) { h.timeout = PERMISSION_TIMEOUT; changed = true; }
      }
    }
    if (!changed) continue;
    try {
      fs.copyFileSync(t.file, t.file + ".islet-backup");
      fs.writeFileSync(t.file, JSON.stringify(s, null, 2));
      fixed.push(t.file);
    } catch (e) { console.warn("hook timeout fix", e.message); }
  }
  return fixed;
}
// Migrate only Islet's shell hook. Other hooks sharing its old group keep Bash.
function fixShellMatchers() {
  for (const t of targets()) {
    if (!fs.existsSync(t.file)) continue;
    try {
      const s = readJson(t.file); let changed = false;
      if (!s.hooks?.PreToolUse) continue;
      s.hooks.PreToolUse = s.hooks.PreToolUse.flatMap(g => {
        if (g?.matcher !== "Bash" || !Array.isArray(g.hooks)) return [g];
        const own = g.hooks.filter(h => JSON.stringify(h).includes(MARK));
        if (!own.length) return [g];
        changed = true;
        const other = g.hooks.filter(h => !JSON.stringify(h).includes(MARK));
        return [...(other.length ? [{ ...g, hooks: other }] : []), { ...g, matcher: "Bash|PowerShell", hooks: own }];
      });
      if (changed) { fs.copyFileSync(t.file, t.file + ".islet-backup"); fs.writeFileSync(t.file, JSON.stringify(s, null, 2)); }
    } catch (e) { console.warn("hook shell migration", e.message); }
  }
}
function uninstall() {
  for (const { t, s } of targets().map(t => ({ t, s: readJson(t.file) }))) {
    if (!s.hooks) continue;
    for (const ev of Object.keys(s.hooks)) {
      s.hooks[ev] = withoutIslet(s.hooks[ev]);
      if (!s.hooks[ev].length) delete s.hooks[ev];
    }
    if (!Object.keys(s.hooks).length) delete s.hooks;
    fs.writeFileSync(t.file, JSON.stringify(s, null, 2));
  }
}

module.exports = { start, answer, status, codex, install, uninstall, fixPermissionTimeouts, fixShellMatchers, installed, installedBefore, buildEvent, pickSessions, summarize, ensureToken: hookAuth.ensureToken };
