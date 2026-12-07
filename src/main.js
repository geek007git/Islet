const { app, BrowserWindow, globalShortcut, ipcMain, screen, Tray, Menu, nativeImage, shell, clipboard, dialog, powerMonitor, powerSaveBlocker } = require("electron");
const { spawn, spawnSync, execFile } = require("child_process");
const { StringDecoder } = require("string_decoder");
const fs = require("fs");
const path = require("path");
const os = require("os");
const spotify = require("./spotify-web");
const { knownFolderPath } = require("./known-folders");
const notifications = require("./notifications");
const calendar = require("./calendar");
const icons = require("./icons");
const bridge = require("./claude-bridge");
const lyrics = require("./lyrics");
const weather = require("./weather");
const usage = require("./usage");
const pomodoro = require("./pomodoro");
const focusLog = require("./focus-log");
const { clipHistory } = require("./clip-history");
const { privateCopy } = require("./clipboard-private");
const clipActions = require("./clip-actions");
const { loadNotes, saveNotes } = require("./notes");
const windowGuard = require("./window-guard");
const { projectToOpen } = require("./open-project");
const universalSearch = require("./search");
const quickSettings = require("./quick-settings");
const lidAwake = require("./lid-awake");
const downloads = require("./downloads");
const screenshots = require("./screenshots");
const devices = require("./devices");
const btConnect = require("./bt-connect");
const agentUpdates = require("./agent-updates");
const volumeHud = require("./volume-hud");
const { readShelf } = require("./shelf-file");
const fileActions = require("./file-actions");
const { helperLifecycle } = require("./helper-lifecycle");
const { audioTarget } = require("./audio-target");
const { needsWelcome, finishWelcome } = require("./welcome");
const { loadLinks, saveLinks } = require("./links");
const phoneDrop = require("./phone-drop");
const { missedLog } = require("./missed");
const { shapeRect, sameRect } = require("./shape");
const QRCode = require("qrcode");
const petPack = require("./pet-pack");
const petsDir = () => path.join(app.getPath("userData"), "pets");
// pets that ship with Islet; one the user imported with the same id wins
const BUILTIN_PETS = path.join(__dirname, "..", "builtin-pets");
const loadPet = id => id ? petPack.loadPack(fs.existsSync(path.join(petsDir(), petPack.safeId(id))) ? petsDir() : BUILTIN_PETS, id) : null;

const BASE_W = 672, BASE_H = 270;
const SCALES = { compact: 0.85, normal: 1, large: 1.2 };
const scale = () => SCALES[config.size] || 1;
const PS = ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File"];
const MEDIA = [...PS, path.join(__dirname, "media.ps1")];
let win, tray;

// a second copy exits at once (quit() is async and would start helpers first)
if (!app.requestSingleInstanceLock()) app.exit(0);
// starting Islet again while it runs opens its settings
app.on("second-instance", () => (welcomePending ? openWelcome() : openSettings()));

// ---- settings (userData/config.json) ----
const { checkConfig, clock } = require("./config-check");
const devTools = require("./dev-tools");
const githubNotify = require("./github-notify");
const ghActivity = require("./gh-activity");
const mixer = require("./mixer");
const recording = require("./recording");
const studio = require("./theme-studio");
const configPath = () => path.join(app.getPath("userData"), "config.json");
const DEFAULTS = { spotifyClientId: "", calendarIcsUrl: "", displayId: null, notifications: true, githubNotify: true, githubLive: true, hideInFullscreen: true, lyrics: true, permissionWaitSeconds: 8, dnd: false, dndFrom: "", dndTo: "", dndSkipUntil: 0, clipboardHistory: true, volumeHud: true, focusDnd: true, universalSearch: true, weatherCity: "", weatherUnit: "C", downloadsFolder: "", size: "normal", accent: "album", idleHide: false, hideWindowsBanners: true, powerAnim: true, powerAnimStyle: "cinematic", themeBase: "midnight", pillShape: "notch", motion: "bouncy", pet: true, userName: "", customPet: "", screenshotShelf: true, agentUpdates: true };
let config = { ...DEFAULTS };
// only a missing file is created; one that can't be read or parsed (a hand edit in
// progress, a half-written save) is left alone and the current settings stay in use.
// The settings-file watcher reads it again when it changes.
function loadConfig() {
  let text;
  try { text = fs.readFileSync(configPath(), "utf8"); } catch (e) {
    if (e.code === "ENOENT") saveConfig();
    else console.warn("config: can't read, keeping current settings:", e.message);
    return;
  }
  try {
    const v = JSON.parse(text);
    if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error("not an object");
    const checked = checkConfig(v, DEFAULTS);
    config = checked.config;
    if (checked.invalid.length) {
      console.warn("config: using defaults for invalid settings:", checked.invalid.join(", "));
      // the next save rewrites these, so keep what the user typed
      fs.writeFileSync(configPath() + ".invalid", text);
    }
  } catch (e) { console.warn("config: invalid JSON, keeping current settings and the file:", e.message); }
}
// written to a temp file first, so a crash mid-save never leaves half a file
function saveConfig() {
  const tmp = configPath() + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(config, null, 2));
  fs.renameSync(tmp, configPath());
}
// a helper line or timer can land after the window is gone during quit; sending then would throw
const send = (ch, d) => { if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send(ch, d); };

// ---- window, on the chosen monitor ----
function targetDisplay() {
  return screen.getAllDisplays().find(d => d.id === config.displayId) || screen.getPrimaryDisplay();
}
function placeWindow() {
  const { bounds, workArea } = targetDisplay();
  const W = Math.round(BASE_W * scale()), H = Math.round(BASE_H * scale());
  win.setBounds({ x: Math.round(bounds.x + (bounds.width - W) / 2), y: workArea?.y ?? bounds.y, width: W, height: H });
  win.webContents.setZoomFactor(scale());
  appliedShape = null; applyShape(); // a new size or zoom moves the notch's pixels
}
function createWindow() {
  win = new BrowserWindow({
    width: BASE_W, height: BASE_H,
    frame: false, transparent: true, resizable: false, movable: false,
    skipTaskbar: true, hasShadow: false, focusable: true, show: false,
    webPreferences: { preload: path.join(__dirname, "preload.js") },
  });
  placeWindow();
  win.setAlwaysOnTop(true, "screen-saver");
  win.setVisibleOnAllWorkspaces(true);
  // click-through until the page reports the notch's box; then the window takes the notch's shape (applyShape)
  win.setIgnoreMouseEvents(true, { forward: true });
  const notchPage = path.join(__dirname, "..", "renderer", "index.html");
  windowGuard.guard(win, notchPage);
  win.loadFile(notchPage);
  win.once("ready-to-show", () => win.showInactive());
  // Alt+F4 would destroy the notch while the app keeps running; only the tray's Quit closes it
  win.on("close", e => { if (!app.isQuitting) e.preventDefault(); });
}

// ---- window shape: only the notch itself takes the mouse (shape.js) ----
// Once shaped, the window never needs click-through again, so files can be dropped on the pill straight away.
// If setShape fails, the old way stays: click-through, taking the mouse only while it is over the notch.
let notchBox = null, appliedShape = null, shaped = false;
function applyShape() {
  if (!win || win.isDestroyed() || !notchBox) return;
  const [width, height] = win.getSize();
  const r = shapeRect(notchBox, scale(), { width, height });
  if (!r || sameRect(r, appliedShape)) return;
  try {
    win.setShape([r]);
    appliedShape = r;
    if (!shaped) { shaped = true; win.setIgnoreMouseEvents(false); }
  } catch (e) { console.warn("shape", e.message); }
}
ipcMain.on("notchBox", (_, r) => { notchBox = r; applyShape(); });
// ---- Spotify via Windows media session ----
function lines(stream, fn) {
  // one decoder for the whole stream: a character split across chunks stays whole
  const decoder = new StringDecoder("utf8");
  let buf = "";
  stream.on("data", d => {
    buf += decoder.write(d);
    const parts = buf.split("\n");
    buf = parts.pop();
    for (const l of parts) if (l.trim()) fn(l.trim());
  });
}
let lastTitle = "", iconFor = null; // player whose logo the page has
// lyrics follow both the song and the "lyrics" setting, so turning the setting on or off
// applies to the current song
let lastMedia = null;
const lyricsNow = lyrics.follower(l => send("lyrics", l));
function updateLyrics() {
  const d = lastMedia;
  lyricsNow.update(d?.active && config.lyrics && d.title && d.duration > 30 ? d : null);
}
let lastMediaLine = "", capturing = null;
// the wave follows the player on show
function captureFor(source) {
  const name = audioTarget(source);
  if (name === capturing) return;
  capturing = name;
  helpers.current()?.stdin.write(`target ${name}\n`);
}
function onMediaLine(l) {
  // a paused player or an empty session repeats itself, and each line can carry the whole cover
  if (l === lastMediaLine && !l.includes('"playing":true')) return;
  lastMediaLine = l;
  let d; try { d = JSON.parse(l); } catch { return; }
  // logo of whichever player is shown (Spotify, a browser, VLC...)
  if (d.active && d.source && d.source !== iconFor) {
    const src = iconFor = d.source;
    (/spotify/i.test(src) ? icons.forSpotify() : icons.forNotification(src))
      .then(icon => send("spotifyIcon", icon || null));
  }
  send("media", d);
  lastMedia = d;
  captureFor(d.active ? d.source : "");
  const key = d.active ? `${d.title}|${d.artist}` : "";
  if (key !== lastTitle) { lastTitle = key; refreshSpotifyExtras(); }
  updateLyrics();
}
// a media command that fails to launch is logged, not an uncaught crash
const media = (...args) => spawn("powershell.exe", [...MEDIA, ...args], { windowsHide: true }).on("error", e => console.warn("media", e.message));
ipcMain.on("control", (_, cmd) => {
  if (["toggle", "next", "prev"].includes(cmd)) media(cmd);
});
ipcMain.on("seek", (_, sec) => {
  if (Number.isFinite(sec)) media("seek", String(Math.max(0, sec)));
});

// ---- mic / camera / screen capture in use + fullscreen apps ----
let fullscreen = false, lastSystem = null; // the helper only reports changes: a reloaded page gets the last one
function onSystemLine(l) {
  let d; try { d = JSON.parse(l); } catch { return; }
  lastSystem = d;
  send("system", d);
  fullscreen = d.fullscreen;
  applyVisibility();
}
// ---- system volume / brightness HUD ----
let hudPrev = null;
function onVolumeHudLine(line) {
  const next = volumeHud.parse(line);
  if (!next) return;
  const shown = volumeHud.change(hudPrev, next);
  hudPrev = next;
  if (shown && config.volumeHud) send("volumeHud", shown);
}
// ---- media, system and the shown player's audio share one PowerShell (helpers.ps1) ----
function startHelpers() {
  const helpers = spawn("powershell.exe", [...PS, path.join(__dirname, "helpers.ps1"), "-ParentPid", String(process.pid)], { windowsHide: true });
  helpers.stdin.on("error", e => console.warn("helpers", e.message)); // a write as it stops
  lastMediaLine = ""; capturing = null; // the page gets the current state from the new helper's first line
  let latest = null, sent = null;
  lines(helpers.stdout, l => {
    if (l.startsWith("M ")) onMediaLine(l.slice(2));
    else if (l.startsWith("S ")) onSystemLine(l.slice(2));
    else if (l.startsWith("H ")) onVolumeHudLine(l.slice(2));
    else if (l.startsWith("VOL ")) send("volume", Number(l.slice(4)));
    else latest = l;
  });
  // forward only the newest levels, at most ~30/s; paused Spotify repeats the same zeros
  const timer = setInterval(() => {
    if (latest && latest !== sent) { send("levels", latest.split(",").map(Number)); sent = latest; }
    latest = null;
  }, 33);
  helpers.on("exit", () => clearInterval(timer));
  helpers.on("error", () => clearInterval(timer));
  return helpers;
}
const helpers = helperLifecycle(startHelpers);
// out of the way during games and videos (unless turned off in settings)
function applyVisibility() {
  if (!win || win.isDestroyed()) return;
  const hide = fullscreen && config.hideInFullscreen;
  if (hide && win.isVisible()) win.hide();
  else if (!hide && !win.isVisible()) win.showInactive();
}

ipcMain.on("volume",(_, delta) => {
  if (Number.isFinite(delta)) helpers.current()?.stdin.write(`vol ${delta}\n`);
});

// ---- Spotify Web API: like + up next ----
async function refreshSpotifyExtras() {
  if (!spotify.connected()) return send("spotifyExtras", { connected: false });
  try {
    const extras = await spotify.extras();
    if (extras) send("spotifyExtras", { connected: true, ...extras });
  }
  catch (e) { console.warn("spotify web", e.message); }
}
ipcMain.on("like", async () => {
  // Web API needs a Premium developer account; without it, use Spotify's own shortcut
  if (!spotify.connected()) return media("like");
  try { await spotify.toggleLike(); refreshSpotifyExtras(); } catch (e) { console.warn("like", e.message); }
});

// ---- Claude Code: every session active in the last 30 min ----
const projectsDir = path.join(os.homedir(), ".claude", "projects");
const RECENT_MS = 30 * 60 * 1000, FULL_SCAN_MS = 30 * 1000;
// paths active in the last 30 min, from the last full walk; between walks only these are re-stat'd
let transcriptCandidates = new Set(), lastFullScan = 0;
async function statTranscript(p) {
  try { const s = await fs.promises.stat(p); return { p, m: s.mtimeMs, size: s.size, ino: s.ino }; } catch { return null; } // deleted or locked
}
async function recentTranscripts(full) {
  if (full || Date.now() - lastFullScan > FULL_SCAN_MS) {
    lastFullScan = Date.now();
    const files = [];
    const walk = async dir => {
      let entries = [];
      try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); } catch { return; }
      for (const e of entries) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) await walk(p);
        else if (e.name.endsWith(".jsonl")) files.push(p);
      }
    };
    await walk(projectsDir);
    transcriptCandidates = new Set(files);
  }
  const found = [];
  const list = [...transcriptCandidates];
  for (let i = 0; i < list.length; i += 64) { // bounded concurrency, yields between batches
    for (const t of await Promise.all(list.slice(i, i + 64).map(statTranscript))) {
      if (t && Date.now() - t.m < RECENT_MS) found.push(t);
    }
  }
  // keep only recent files as candidates until the next full walk picks up older ones again
  transcriptCandidates = new Set(found.map(t => t.p));
  return found.sort((a, b) => b.m - a.m);
}
// parsed tail per transcript, reused while its identity, size and mtime are unchanged
const sessionCache = new Map();
async function transcriptEntries(t) {
  const hit = sessionCache.get(t.p);
  if (hit && hit.m === t.m && hit.size === t.size && hit.ino === t.ino) return hit.entries;
  let text;
  try {
    const len = Math.min(t.size, 256 * 1024), b = Buffer.alloc(len);
    const fh = await fs.promises.open(t.p, "r");
    try { await fh.read(b, 0, len, t.size - len); } finally { await fh.close(); }
    text = b.toString("utf8");
  } catch { sessionCache.delete(t.p); return null; }
  const entries = [];
  for (const l of text.split("\n").reverse()) {
    try { const e = JSON.parse(l); if (e.type === "assistant" || e.type === "user") entries.push(e); } catch {}
  }
  sessionCache.set(t.p, { m: t.m, size: t.size, ino: t.ino, entries });
  return entries;
}
function describe(block) {
  const i = typeof block.input === "string" ? { command: block.input } : block.input || {};
  const short = value => String(value || "").replace(/\s+/g, " ").trim().slice(0, 60);
  const file = i.file_path ? path.basename(i.file_path) : "";
  switch (block.name) {
    case "Edit": case "MultiEdit": return `Edited ${file}`;
    case "Write": return `Wrote ${file}`;
    case "Read": return `Read ${file}`;
    // Codex hooks canonicalize shell tools to Bash; accept raw tool names too.
    case "Bash": case "PowerShell": case "exec_command": case "shell": case "shell_command":
      return short(i.description) || `Ran ${short(Array.isArray(i.command) ? i.command.join(" ") : i.command || i.cmd) || "shell command"}`;
    case "Grep": case "Glob": return `Searched for ${i.pattern}`;
    case "WebSearch": return `Searched the web for ${i.query}`;
    case "WebFetch": return `Fetched ${i.url}`;
    case "Agent": case "Task": return `Started agent: ${i.description || ""}`;
    case "spawn_agent": return `Started agent: ${short(i.description || i.message) || "task"}`;
    case "update_plan": return "Updated plan";
    case "apply_patch": {
      // Hooks send the patch in command; include deletions and rename targets.
      const files = [...String(i.command || i.input || "").matchAll(/^\*\*\* (?:Update File|Add File|Delete File|Move to): (.+)$/gm)].map(m => path.basename(m[1].trim()));
      return files.length ? `Edited ${[...new Set(files)].join(", ")}` : "Edited files";
    }
    default: return `Used ${block.name}`;
  }
}
// status is worked out on every call from cached entries, so time-based waiting/done still change
function readSession(t, entries) {
  if (!entries?.length) return null;
  const sessionId = path.basename(t.p, ".jsonl");
  // status from the very last entry + how long the transcript has been quiet:
  // a tool call nobody answered for a while usually means a permission prompt
  const last = entries[0];
  const idle = Date.now() - t.m;
  let status = "working";
  if (last.type === "assistant" && Array.isArray(last.message?.content)) {
    const tool = last.message.content.find(b => b.type === "tool_use");
    const hasTool = !!tool;
    // shell commands can legitimately run a while; give them longer before assuming a prompt
    const wait = ["Bash", "PowerShell"].includes(tool?.name) ? 30000 : 6000;
    if (hasTool && idle > wait) status = "waiting";
    else if (!hasTool && idle > 4000) status = "done";
  }
  // exact status from Claude Code hooks beats the guess
  const hooked = bridge.status.get(sessionId);
  if (hooked) {
    if (hooked.status === "ended") return null;
    status = hooked.status;
  }
  const actions = [];
  let cwd = "";
  for (const e of entries) {
    cwd ||= e.cwd || "";
    if (e.type !== "assistant" || !Array.isArray(e.message?.content)) continue;
    const blocks = e.message.content;
    const tool = [...blocks].reverse().find(b => b.type === "tool_use");
    const txt = blocks.find(b => b.type === "text" && b.text.trim());
    const action = tool ? describe(tool) : txt ? txt.text.replace(/\s+/g, " ").slice(0, 120) : null;
    if (action && actions[actions.length - 1]?.action !== action) actions.push({ action, time: Date.parse(e.timestamp) || t.m });
    if (actions.length === 3) break;
  }
  if (!actions.length) return null;
  return { id: t.p, agent: "claude", project: cwd ? path.basename(cwd) : "Claude", cwd, status, actions, time: actions[0].time, context: usage.contextOf(entries) };
}
// ---- plan limits and usage for the AI coding panel ----
// Codex: the limits it logs itself. Claude: tokens from local transcripts over the plan windows.
const turnCache = new Map(); // path -> { m, turns }
async function claudeUsage() {
  if (!transcriptCandidates.size) await recentTranscripts(true);
  const all = [];
  for (const p of transcriptCandidates) {
    const t = await statTranscript(p);
    if (!t || Date.now() - t.m > 7 * 864e5) { turnCache.delete(p); continue; }
    let c = turnCache.get(p);
    if (!c || c.m !== t.m) {
      try { c = { m: t.m, turns: usage.claudeTurns(await fs.promises.readFile(p, "utf8")) }; } catch { continue; }
      turnCache.set(p, c);
    }
    all.push(...c.turns);
  }
  return usage.tally(all);
}
async function codexLimits() {
  const root = path.join(os.homedir(), ".codex", "sessions");
  const newest = async dir => (await fs.promises.readdir(dir).catch(() => [])).sort().reverse();
  // sessions/YYYY/MM/DD/rollout-*.jsonl: newest few days, newest log that has limits
  let checked = 0;
  for (const y of await newest(root)) for (const mo of await newest(path.join(root, y))) for (const d of await newest(path.join(root, y, mo))) {
    const dir = path.join(root, y, mo, d);
    const files = await Promise.all((await newest(dir)).filter(f => f.endsWith(".jsonl")).map(f => statTranscript(path.join(dir, f))));
    for (const f of files.filter(Boolean).sort((a, b) => b.m - a.m)) {
      if (++checked > 20) return null;
      const l = usage.codexLimits(await fs.promises.readFile(f.p, "utf8").catch(() => ""));
      if (l) return l;
    }
  }
  return null;
}
// Uses the login Claude Code already keeps; the token only ever goes to api.anthropic.com.
// Never refreshed here: an expired token just means no percentages until Claude Code renews it.
let planCache = { at: 0, v: null };
async function claudePlan() {
  if (Date.now() - planCache.at < 60000) return planCache.v;
  planCache.at = Date.now();
  try {
    const c = JSON.parse(await fs.promises.readFile(path.join(os.homedir(), ".claude", ".credentials.json"), "utf8")).claudeAiOauth;
    if (!c?.accessToken || (c.expiresAt && c.expiresAt < Date.now())) return (planCache.v = null);
    const r = await fetch("https://api.anthropic.com/api/oauth/usage", { headers: { Authorization: `Bearer ${c.accessToken}`, "anthropic-beta": "oauth-2025-04-20" }, signal: AbortSignal.timeout(8000) });
    planCache.v = r.ok ? usage.claudeLimits(await r.json()) : null;
  } catch { planCache.v = null; }
  return planCache.v;
}
ipcMain.handle("aiLimits", async () => {
  const [claude, codex, claudePlanNow] = await Promise.all([claudeUsage().catch(() => null), codexLimits().catch(() => null), claudePlan()]);
  return { claude, codex, claudePlan: claudePlanNow };
});
// Codex sessions come straight from its hooks (claude-bridge.js)
function codexSessions() {
  const out = [];
  for (const [id, s] of bridge.codex) {
    if (Date.now() - s.at > 30 * 60 * 1000) { bridge.codex.delete(id); continue; }
    const actions = s.actions.map(a => ({ action: a.text ? a.text.replace(/\s+/g, " ").slice(0, 120) : describe({ name: a.tool, input: a.toolInput || {} }), time: a.time }));
    if (!actions.length) actions.push({ action: "Started", time: s.at });
    out.push({ id, agent: "codex", project: s.cwd ? path.basename(s.cwd) : "Codex", cwd: s.cwd, status: s.status, actions, time: s.at });
  }
  return out;
}
let lastClaude = "", knownCwds = new Set();
// one refresh at a time: calls during a run (hook bursts, the 2 s poll) fold into a single rerun
let claudeRun = null, claudeAgain = null;
function readClaude({ force = false, full = false } = {}) {
  if (claudeRun) {
    claudeAgain = { force: force || !!claudeAgain?.force, full: full || !!claudeAgain?.full };
    return claudeRun;
  }
  claudeRun = (async () => {
    const recent = (await recentTranscripts(full)).slice(0, 12);
    for (const p of sessionCache.keys()) if (!recent.some(t => t.p === p)) sessionCache.delete(p);
    const claude = await Promise.all(recent.map(async t => readSession(t, await transcriptEntries(t))));
    const sessions = bridge.pickSessions([...claude, ...codexSessions()].filter(Boolean));
    const key = JSON.stringify(sessions);
    knownCwds = new Set(sessions.map(s => s.cwd).filter(Boolean));
    if (force || key !== lastClaude) { lastClaude = key; send("claude", sessions); }
  })().catch(e => console.warn("claude sessions", e.message)).finally(() => {
    claudeRun = null;
    const again = claudeAgain; claudeAgain = null;
    if (again) readClaude(again);
  });
  return claudeRun;
}
ipcMain.on("permissionAnswer", (_, id, decision) => bridge.answer(id, decision, gone => send("permissionGone", gone)));
function startBridge() {
  const started = bridge.start({
    // a session we don't know yet (new or resumed transcript) needs a full walk to be found
    onStatus: session => readClaude({ force: true, full: !bridge.codex.has(session) && ![...transcriptCandidates].some(p => path.basename(p, ".jsonl") === session) }),
    onPermission: p => send("permission", p),
    onPermissionGone: id => send("permissionGone", id),
    onBuild: b => send("build", b),
    permissionWait: () => Number(config.permissionWaitSeconds ?? 8) * 1000,
  });
  if (!started) { console.warn("hook bridge disabled: couldn't secure its authentication token"); return; }
  if (welcomePending) return; // the welcome window asks first
  // hooks are installed once automatically; the tray item can remove them
  const flag = path.join(app.getPath("userData"), "hooks-set");
  if (!fs.existsSync(flag)) {
    // the flag is only set once it worked, so a broken settings file is retried next start
    try { bridge.install(); fs.writeFileSync(flag, "1"); } catch (e) { console.warn("hook install", e.message); }
  }
  // Codex support came later: add its hooks once for people who already had Claude's
  const codexFlag = path.join(app.getPath("userData"), "codex-hooks-set");
  if (!fs.existsSync(codexFlag) && bridge.installed()) {
    try { bridge.install(); fs.writeFileSync(codexFlag, "1"); } catch (e) { console.warn("codex hook install", e.message); }
  }
  // hooks from before 2.3.2 gave permission requests only 5 s; raise Islet's own to 30 s
  bridge.fixPermissionTimeouts();
  bridge.fixShellMatchers();
  // test/build status came later still: add the PreToolUse hook for people who kept the others
  const buildFlag = path.join(app.getPath("userData"), "build-hooks-set");
  if (!fs.existsSync(buildFlag) && bridge.installedBefore()) {
    try { bridge.install(); fs.writeFileSync(buildFlag, "1"); } catch (e) { console.warn("build hook install", e.message); }
  }
}
// clicked notification: open its link, or bring up the app that sent it
const notifTargets = new Map();
let notifCount = 0;
// a meeting link comes from calendar text, so it is checked again here before anything is opened
ipcMain.on("joinMeeting", (_, url) => { if (typeof url === "string" && calendar.isMeetingUrl(url)) shell.openExternal(url); });
// Dismiss: also remove it from the Windows notification centre
ipcMain.on("dismissNotification", (_, id) => {
  const w = notifTargets.get(id)?.win;
  if (!w?.tag || !w.aumid) return;
  execFile("powershell.exe", [...PS, path.join(__dirname, "notif-dismiss.ps1")],
    { windowsHide: true, timeout: 15000, env: { ...process.env, ISLET_TAG: w.tag, ISLET_GROUP: w.group || "", ISLET_AUMID: w.aumid } },
    (err, out) => { if (err || String(out).trim() !== "ok") console.warn("dismiss notification", err?.message || String(out).trim()); });
});
ipcMain.on("openNotification", (_, id) => {
  const t = notifTargets.get(id);
  if (!t) return;
  if (t.file) shell.showItemInFolder(t.file);
  else if (t.url && /^(https?|ms-[\w-]+|whatsapp|tg|slack|discord|msteams|mailto):/i.test(t.url)) shell.openExternal(t.url);
  else if (t.aumid) {
    const exe = knownFolderPath(t.aumid) || (!t.aumid.startsWith("{") && path.isAbsolute(t.aumid) ? t.aumid : null);
    spawn(exe || "explorer.exe", exe ? [] : ["shell:AppsFolder" + String.fromCharCode(92) + t.aumid], { detached: true, windowsHide: true }).on("error", e => console.warn("open", e.message));
  }
});
// only folders a session reported (knownCwds, filled by readClaude) are opened
ipcMain.on("openProject", (_, cwd) => { const dir = projectToOpen(cwd, knownCwds); if (dir) shell.openPath(dir); });

// ---- Do Not Disturb: manual switch, or a daily window like 22:00 -> 07:00 ----
// the daily window: when it is on right now, the time it ends (ms), else 0
function dndWindowEnd(d = new Date()) {
  const mins = s => { const m = /^(\d{1,2}):(\d{2})$/.exec(s || ""); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
  const from = mins(config.dndFrom), to = mins(config.dndTo);
  if (from === null || to === null || from === to) return 0;
  const now = d.getHours() * 60 + d.getMinutes();
  const inside = from < to ? now >= from && now < to : now >= from || now < to; // window may cross midnight
  if (!inside) return 0;
  const end = new Date(d); end.setHours(Math.floor(to / 60), to % 60, 0, 0);
  if (end <= d) end.setDate(end.getDate() + 1);
  return end.getTime();
}
let focusDnd = false; // Pomodoro focus phase; not saved, ends with the phase
function dndActive(d = new Date()) {
  if (focusDnd || config.dnd) return true;
  const end = dndWindowEnd(d);
  return !!end && !(config.dndSkipUntil >= end); // turned off for this window by hand
}
// the button and tray item: turn whatever is on off (manual and today's window), or turn it on
function toggleDnd() {
  if (dndActive()) {
    focusDnd = false;
    config.dnd = false;
    config.dndSkipUntil = dndWindowEnd() || config.dndSkipUntil;
  }
  else { config.dnd = true; config.dndSkipUntil = 0; }
  saveConfig(); sendDnd(); buildMenu();
}
let lastDnd = null;
const missed = missedLog();
function sendDnd(force) {
  const on = dndActive();
  if (force || on !== lastDnd) {
    // turning off: one line about what came in meanwhile
    if (lastDnd && !on) { const m = missed.take(); if (m) send("dndSummary", m); }
    lastDnd = on; send("dnd", on); if (tray) buildMenu();
  }
}
ipcMain.on("toggleDnd", toggleDnd);

// ---- clipboard history: last 20 copied texts in memory, plus pinned ones kept in userData/clip-pins.json ----
// lastClip starts unset: what was already on the clipboard at launch isn't a new copy
const clipPinsPath = () => path.join(app.getPath("userData"), "clip-pins.json");
let clips = null, lastClip = null;
const clipStore = () => clips || (clips = clipHistory({
  pins: (() => { try { const p = JSON.parse(fs.readFileSync(clipPinsPath(), "utf8")); return Array.isArray(p) ? p.filter(t => typeof t === "string") : []; } catch { return []; } })(),
  save: pins => fs.writeFile(clipPinsPath(), JSON.stringify(pins), e => e && console.warn("clip pins", e.message)),
}));
const sendClips = () => send("clipboard", clipStore().view());
async function pollClipboard() {
  if (!config.clipboardHistory) { if (clipStore().size()) { clipStore().wipe(); sendClips(); } return; }
  if (await privateCopy(clipboard)) { lastClip = ""; return; }
  const t = await clipboard.readText();
  if (lastClip === null || !t || t === lastClip || t.length > 20000) { lastClip = t; return; }
  lastClip = t;
  clipStore().add(t);
  sendClips();
}
ipcMain.on("copyClip", (_, i) => { const t = clipStore().text(i); if (t !== undefined) { lastClip = t; clipboard.writeText(t).catch(e => console.warn("clipboard", e.message)); } });
ipcMain.on("pinClip", (_, i) => { clipStore().togglePin(i); sendClips(); });
// saves answer { ok, value } or { ok: false, error } so the panel can say when an edit wasn't stored
let notesText = null, snippetsCache = null;
const notesValue = () => notesText ??= loadNotes(app.getPath("userData"));
const snippetsValue = () => snippetsCache ??= devTools.loadSnippets(app.getPath("userData"));
const storeNotes = text => notesText = saveNotes(app.getPath("userData"), text);
const storeSnippets = list => snippetsCache = devTools.saveSnippets(app.getPath("userData"), list);
const saveResult = (what, fn) => { try { return { ok: true, value: fn() }; } catch (e) { console.warn(what, e.message); return { ok: false, error: e.code || e.message }; } };
ipcMain.handle("saveNotes", (_, text) => saveResult("notes", () => storeNotes(text)));
ipcMain.on("flushNotes", (e, text) => { e.returnValue = saveResult("notes", () => storeNotes(text)); });
// Clipboard Actions: offer and run transforms on the full text of an item (the view is cut to 160 chars)
ipcMain.handle("clipActions", (_, i) => clipActions.available(clipStore().text(i)));
ipcMain.handle("runClipAction", async (_, i, id) => {
  const r = clipActions.run(id, clipStore().text(i));
  if (r === null || r.length > 20000) return false;
  lastClip = r;
  await clipboard.writeText(r);
  clipStore().add(r); sendClips();
  return true;
});
ipcMain.on("clearClips", () => { clipStore().clear(); sendClips(); });

// ---- universal search: Alt+Space finds apps, Wi-Fi / Bluetooth, clipboard items and notes ----
let appIndex = [], appIndexAt = 0, searchResults = new Map();
let appRefresh = null;
function refreshApps() {
  if (appRefresh) return appRefresh;
  appIndexAt = Date.now();
  const menu = ["Microsoft", "Windows", "Start Menu", "Programs"];
  const shortcuts = universalSearch.scanStartMenuAsync([path.join(process.env.ProgramData || "C:\\ProgramData", ...menu), path.join(app.getPath("appData"), ...menu)]);
  const startApps = new Promise(resolve => execFile("powershell.exe", ["-NoProfile", "-Command", "[Console]::OutputEncoding = [Text.Encoding]::UTF8; Get-StartApps | Select-Object Name,AppID | ConvertTo-Json -Compress"], { windowsHide: true, timeout: 20000, maxBuffer: 4e6 }, (err, out) => {
    try { resolve(err ? [] : universalSearch.appsFromStartApps(JSON.parse(out))); } catch { resolve([]); }
  }));
  appRefresh = Promise.all([shortcuts, startApps]).then(([links, apps]) => {
    const seen = new Set();
    appIndex = [...apps, ...links].filter(a => !seen.has(a.name.toLowerCase()) && seen.add(a.name.toLowerCase()));
  }).catch(e => console.warn("app index", e.message)).finally(() => { appRefresh = null; });
  return appRefresh;
}
let fileIndex = [];
async function refreshFiles() {
  const names = ["desktop", "documents", "downloads", "pictures", "videos", "music"];
  fileIndex = await universalSearch.scanFiles([...new Set(names.map(n => { try { return app.getPath(n); } catch { return null; } }).filter(Boolean))]);
}
const oneLine = s => s.replace(/\s+/g, " ").trim().slice(0, 120);
ipcMain.handle("search", (_, q) => {
  if (typeof q !== "string" || !q.trim()) { searchResults = new Map(); return []; }
  if (Date.now() - appIndexAt > 600000) refreshApps();
  const notes = notesValue().split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const items = [
    ...appIndex.map(a => ({ id: "app:" + (a.appId || a.file), title: a.name, sub: "App", kind: "app", file: a.file, appId: a.appId })),
    ...universalSearch.COMMANDS.map(c => ({ ...c, kind: "command" })),
    ...universalSearch.TOOLS.map(c => ({ ...c, kind: "tool" })),
    ...snippetsValue().map((sn, i) => ({ id: "snip:" + i, title: sn.name, sub: "Snippet: copy", kind: "snip", text: sn.text })),
    ...(config.clipboardHistory ? clipStore().view().map(c => ({ id: "clip:" + c.id, title: oneLine(c.text), sub: "Clipboard: copy again", kind: "clip", text: clipStore().text(c.id) })) : []),
    ...notes.map((l, i) => ({ id: "note:" + i, title: oneLine(l), sub: "Note: copy line", kind: "note", text: l })),
  ];
  const top = universalSearch.withFiles(universalSearch.rank(q, items, 8), universalSearch.rank(q, fileIndex, 3, 60)); // files must contain what was typed
  searchResults = new Map(top.map(r => [r.id, r]));
  return top.map(({ id, title, sub, kind }) => ({ id, title, sub, kind }));
});
function toggleRadio(kind) {
  const name = kind === "wifi" ? "Wi-Fi" : "Bluetooth";
  const p = spawn("powershell.exe", [...PS, path.join(__dirname, "radios.ps1"), "toggle", kind], { windowsHide: true });
  let out = "";
  p.stdout.on("data", d => { out += d; });
  p.on("error", e => send("searchDone", `Couldn't change ${name}: ${e.message}`));
  p.on("exit", () => {
    let r = null;
    try { r = JSON.parse(out.trim()); } catch {}
    send("searchDone", r?.[kind] ? `${name} turned ${String(r[kind]).toLowerCase()}` : `No ${name} found on this PC`);
  });
}
// ---- quick settings panel: radio tiles, volume and brightness sliders ----
function runScript(file, args) {
  return new Promise(resolve => {
    execFile("powershell.exe", [...PS, path.join(__dirname, file), ...args], { windowsHide: true, timeout: 15000 }, (err, out) => {
      if (err) { console.warn(file, err.message); return resolve(null); }
      try { resolve(JSON.parse(out.trim())); } catch { resolve(null); }
    });
  });
}
// "Lid awake" (manual): plugged-in lid close does nothing, and the system is kept from sleeping, so agents keep running
let lid = null, lidBlock = null;
const lidCtl = () => lid || (lid = lidAwake.create(app.getPath("userData")));
const lidHold = on => {
  if (on && lidBlock === null) lidBlock = powerSaveBlocker.start("prevent-app-suspension");
  if (!on && lidBlock !== null) { powerSaveBlocker.stop(lidBlock); lidBlock = null; }
};
app.whenReady().then(() => lidCtl().turnOff()); // a crash or power loss may have left it on: start with it off
app.on("will-quit", () => { lidHold(false); lid?.turnOffSync(); });
const quickState = async () => quickSettings.state(...await Promise.all([runScript("radios.ps1", ["get"]), runScript("quickset.ps1", ["get"]), lidCtl().isOn()]));
ipcMain.handle("quickGet", quickState);
// per-app volume (#223)
// one helper stays up while the mixer is used (a fresh PowerShell per call took ~2 s), and
// quits after a minute without requests
let mixerProc = null, mixerIdle = null, mixerChain = Promise.resolve();
function mixerAsk(cmd) {
  const ask = () => new Promise(resolve => {
    if (!mixerProc) {
      mixerProc = spawn("powershell.exe", [...PS, path.join(__dirname, "mixer.ps1"), "serve"], { windowsHide: true });
      mixerProc.stdout.setEncoding("utf8");
      const me = mixerProc;
      me.on("exit", () => { if (mixerProc === me) mixerProc = null; });
      me.on("error", e => { console.warn("mixer", e.message); if (mixerProc === me) mixerProc = null; });
      me.stdin.on("error", () => {});
    }
    const p = mixerProc;
    let buf = "", settled = false;
    // one way out: a reply, the helper exiting or failing, or the timeout (#233)
    const done = v => {
      if (settled) return; settled = true;
      clearTimeout(t); p.stdout.off("data", onData); p.off("exit", onGone); p.off("error", onGone); p.stdin.off("error", onGone);
      resolve(v);
    };
    const onGone = () => { if (mixerProc === p) mixerProc = null; done(null); };
    const onData = d => { buf += d; const i = buf.indexOf("\n"); if (i >= 0) { try { done(JSON.parse(buf.slice(0, i))); } catch { done(null); } } };
    const t = setTimeout(() => { if (mixerProc === p) mixerProc = null; p.kill(); done(null); }, 15000);
    p.stdout.on("data", onData);
    p.once("exit", onGone); p.once("error", onGone); p.stdin.once("error", onGone);
    if (p.exitCode !== null) return onGone();
    try { p.stdin.write(cmd.join("\t") + "\n"); } catch { onGone(); }
  });
  mixerChain = mixerChain.then(ask, ask); // one question at a time
  clearTimeout(mixerIdle);
  mixerIdle = setTimeout(() => { mixerProc?.stdin.end(); }, 60000);
  return mixerChain;
}
app.on("will-quit", () => mixerProc?.kill());

// ---- screen recording (#224): OBS through its WebSocket server, "Show" for any recorder ----
const OBS_WS = path.join(process.env.APPDATA || "", "obs-studio", "plugin_config", "obs-websocket", "config.json");
const obs = recording.obsClient(() => { try { return JSON.parse(fs.readFileSync(OBS_WS, "utf8")); } catch { return null; } },
  (s, connected) => send("obsRec", { connected, state: s ?? null, at: Date.now() }));
app.on("will-quit", () => obs.stop());
ipcMain.handle("obsRec", () => obs.snapshot());
ipcMain.handle("recControl", (_, action, proc) => {
  if (action === "show") {
    if (!mixer.validApp(proc)) return false;
    // bring the recorder's window forward; the name goes in through the environment, never the command
    execFile("powershell.exe", ["-NoProfile", "-Command", "$p = Get-Process -Name $env:ISLET_PROC -ErrorAction SilentlyContinue | Where-Object MainWindowHandle -ne 0 | Select-Object -First 1; if ($p) { (New-Object -ComObject WScript.Shell).AppActivate($p.Id) | Out-Null }"],
      { windowsHide: true, timeout: 10000, env: { ...process.env, ISLET_PROC: proc } }, () => {});
    return true;
  }
  return obs.control(action);
});
ipcMain.handle("mixerGet", async () => mixer.rows(await mixerAsk(["list"])));
ipcMain.handle("mixerSet", async (_, app, kind, value) => mixer.rows(await mixerAsk(mixer.args(app, kind, value) || ["list"])));
ipcMain.handle("quickSet", async (_, kind, value) => {
  const a = quickSettings.action(kind, value);
  if (!a) return quickState();
  if (a.uri) { shell.openExternal(a.uri); return quickState(); }
  if (a.kind === "wifi" || a.kind === "bluetooth") await runScript("radios.ps1", ["toggle", a.kind]);
  else if (a.kind === "airplane") await runScript("radios.ps1", ["set", "all", a.radios]);
  else if (a.kind === "lid") lidHold(await (await lidCtl().isOn() ? lidCtl().turnOff() : lidCtl().turnOn()));
  else if (a.kind === "captions") await runScript("quickset.ps1", ["captions"]);
  else if (a.kind === "vol") await runScript("quickset.ps1", ["vol", String(a.value)]);
  else if (a.kind === "mute") await runScript("quickset.ps1", ["mute", a.on ? "on" : "off"]);
  else if (a.kind === "bright") await runScript("quickset.ps1", ["bright", String(a.value)]);
  return quickState();
});
ipcMain.on("searchRun", (_, id) => {
  const r = typeof id === "string" ? searchResults.get(id) : null;
  if (!r) { send("searchDone", "That result is no longer available. Search again."); return; }
  if (r.kind === "file") shell.openPath(r.path).then(err => err && console.warn("open file", err));
  else if (r.kind === "app") {
    if (r.appId) spawn("explorer.exe", ["shell:AppsFolder" + String.fromCharCode(92) + r.appId], { detached: true, windowsHide: true }).on("error", e => console.warn("open app", e.message)).unref();
    else shell.openPath(r.file).then(err => err && console.warn("open app", err));
  }
  else if (r.text !== undefined) { lastClip = r.text; clipboard.writeText(r.text).catch(e => console.warn("clipboard", e.message)); send("searchDone", "Copied"); }
  else if (r.uri) shell.openExternal(r.uri);
  else if (r.panel) send("openPanel", r.panel);
  else if (r.islet) openSettings();
  else if (r.radio) toggleRadio(r.radio);
});
// the notch only takes keys when its window has focus, and is click-through until the pointer is over it
let searchFocused = false;
ipcMain.on("closeSearch", () => { if (searchFocused && win && !win.isDestroyed()) win.blur(); searchFocused = false; });
function openSearch() {
  if (!win) return;
  searchFocused = true;
  win.setIgnoreMouseEvents(false);
  win.show();
  win.focus();
  send("search");
}
let searchKey = false;
function applySearchHotkey() {
  if (config.universalSearch && !searchKey) {
    searchKey = globalShortcut.register("Control+Alt+Space", openSearch);
    if (!searchKey) console.warn("Ctrl+Alt+Space is already taken by another app");
  } else if (!config.universalSearch && searchKey) { globalShortcut.unregister("Control+Alt+Space"); searchKey = false; }
}

// ---- file shelf: hold files here, drag them out anywhere ----
const shelfPath = () => path.join(app.getPath("userData"), "shelf.json");
let shelf = []; // [{ path, name, icon: dataURL }]
const dragIcons = new Map();
// paths whose icon is still loading: a second add of the same file waits its turn,
// and removing it meanwhile cancels the add
const shelfPending = new Set();
const shelfOffline = p => { const root = path.parse(p).root; return !!root && !fs.existsSync(root); };
async function shelfAdd(paths, restore = false) {
  let added = 0;
  for (const p of paths) {
    if (!p || shelf.some(f => f.path === p) || shelfPending.has(p) || (!fs.existsSync(p) && !(restore && shelfOffline(p)))) continue;
    shelfPending.add(p);
    let img = null;
    try { img = await app.getFileIcon(p, { size: "normal" }); } catch {}
    if (!shelfPending.delete(p) || shelf.some(f => f.path === p)) continue;
    dragIcons.set(p, img);
    shelf.push({ path: p, name: path.basename(p), icon: img?.toDataURL() || null, unavailable: !fs.existsSync(p) });
    added++;
  }
  saveShelf();
  if (!restore && paths.length > 12) send("shelfNotice", "Added " + Math.min(added, 12) + " of " + paths.length + " selected files (shelf limit: 12). Originals remain on disk.");
}
function saveShelf() {
  const kept = shelf.filter(f => fs.existsSync(f.path) || shelfOffline(f.path));
  const removed = kept.slice(0, Math.max(0, kept.length - 12));
  shelf = kept.slice(-12).map(f => ({ ...f, unavailable: !fs.existsSync(f.path) }));
  if (removed.length) send("shelfNotice", "Shelf full: removed " + removed.length + " " + (removed.length === 1 ? removed[0].name : "older items") + ". The files remain on disk.");
  // icons live exactly as long as their file is on the shelf (removed, evicted or deleted on disk)
  const live = new Set(shelf.map(f => f.path));
  for (const p of dragIcons.keys()) if (!live.has(p)) dragIcons.delete(p);
  fs.writeFileSync(shelfPath(), JSON.stringify(shelf.map(f => f.path)));
  send("shelf", shelf);
}
async function loadShelf() {
  shelf = [];
  const paths = readShelf(shelfPath());
  // nothing usable: shelf.json stays as it is until the shelf next changes
  if (paths.length) await shelfAdd(paths, true);
}
ipcMain.on("shelfAdd", (_, paths) => shelfAdd(Array.isArray(paths) ? paths : []));
ipcMain.on("shelfPick", async () => {
  const r = await dialog.showOpenDialog({ title: "Add files to the Islet shelf", properties: ["openFile", "multiSelections"] });
  if (!r.canceled) shelfAdd(r.filePaths);
});
ipcMain.on("shelfRemove", (_, p) => { shelfPending.delete(p); shelf = shelf.filter(f => f.path !== p); saveShelf(); });
ipcMain.on("shelfOpen", (_, p) => { if (shelf.some(f => f.path === p)) shell.showItemInFolder(p); });
ipcMain.on("shelfDrag", (e, p) => {
  if (!shelf.some(f => f.path === p) || !fs.existsSync(p)) return;
  const icon = dragIcons.get(p);
  e.sender.startDrag({ file: p, icon: icon && !icon.isEmpty() ? icon : nativeImage.createFromDataURL(EMPTY_PNG) });
});
// smart file actions: right-click a shelf file to resize, convert or compress it;
// the result lands next to the original and on the shelf
ipcMain.on("shelfMenu", (e, p) => {
  if (!shelf.some(f => f.path === p)) return;
  let dir = false;
  try { dir = fs.statSync(p).isDirectory(); } catch { return; }
  const items = fileActions.actionsFor(p, dir).map(a => ({ label: a.label, click: async () => {
    try {
      const out = await fileActions.run(p, a.id);
      await shelfAdd([out]);
      send("shelfAction", { ok: true, label: a.label, name: path.basename(out) });
    } catch (err) { send("shelfAction", { ok: false, label: a.label, error: err.message }); }
  } }));
  items.push({ type: "separator" }, { label: "Show in folder", click: () => shell.showItemInFolder(p) });
  Menu.buildFromTemplate(items).popup({ window: BrowserWindow.fromWebContents(e.sender) });
});
// ---- phone drop: a phone on the same network sends files to the shelf and takes shelf files back ----
ipcMain.handle("phoneStart", async () => {
  try {
    const url = await phoneDrop.start({ dir: path.join(app.getPath("downloads"), "Islet drop"), shelf: () => shelf, onFile: p => shelfAdd([p]) });
    return { url, qr: await QRCode.toDataURL(url, { margin: 1, width: 240, color: { dark: "#000000", light: "#ffffff" } }) };
  } catch (e) { return { error: e.message }; }
});
ipcMain.on("phoneStop", () => phoneDrop.stop());

// ---- links: saved sites, and web searches opened in the browser ----
ipcMain.handle("linksGet", () => loadLinks(app.getPath("userData")));
ipcMain.handle("linksSave", (_, list) => saveResult("links", () => saveLinks(app.getPath("userData"), list)));
ipcMain.on("copyText", (_, t) => { if (typeof t === "string" && t.length <= 100) clipboard.writeText(t); });
// ---- dev panel: git, local ports, snippets, clipboard decoding (dev-tools.js) ----
const runOut = (cmd, args, opts = {}) => new Promise(resolve => execFile(cmd, args, { windowsHide: true, timeout: 8000, maxBuffer: 4e6, ...opts }, (err, out) => resolve(err ? null : String(out))));
ipcMain.handle("devGit", async (_, cwd) => {
  if (typeof cwd !== "string" || !cwd || !path.isAbsolute(cwd)) return null;
  try { if (!fs.statSync(cwd).isDirectory()) return null; } catch { return null; }
  const out = await runOut("git", ["status", "--porcelain=v2", "--branch"], { cwd });
  if (out === null) return null;
  return { ...devTools.parseGit(out), repo: path.basename(cwd), cwd };
});
let devPorts = [];
ipcMain.handle("devPorts", async () => {
  const [net, tasks] = await Promise.all([runOut("netstat", ["-ano", "-p", "tcp"]), runOut("tasklist", ["/fo", "csv", "/nh"])]);
  const names = devTools.parseTasklist(tasks);
  devPorts = devTools.parseNetstat(net).map(p => ({ ...p, name: names.get(p.pid) || "" })).filter(p => !devTools.SYSTEM_PROCESS.test(p.name));
  return devPorts;
});
// only a process the panel just listed can be stopped, and never Islet itself
ipcMain.handle("devKill", async (_, pid) => {
  if (!devPorts.some(p => p.pid === pid) || pid === process.pid) return false;
  return (await runOut("taskkill", ["/pid", String(pid), "/t", "/f"])) !== null;
});
ipcMain.on("devOpenPort", (_, port) => { if (Number.isInteger(port) && port > 0 && port < 65536) shell.openExternal(`http://localhost:${port}`); });
ipcMain.handle("snippetsGet", () => snippetsValue());
// snippet saves answer like notes: { ok, value } or { ok: false, error }, and a failed add sends back
// the list it meant to store, so the panel keeps the edit and can retry it (#256)
ipcMain.handle("snippetsSave", (_, list) => saveResult("snippets", () => storeSnippets(list)));
ipcMain.on("copySnippet", (_, t) => { if (typeof t === "string" && t.length <= 4000) { lastClip = t; clipboard.writeText(t).catch(e => console.warn("clipboard", e.message)); } });
ipcMain.handle("devDecode", async () => devTools.decode(await clipboard.readText()));
ipcMain.handle("snippetFromClipboard", async () => {
  const dir = app.getPath("userData"), text = String(await clipboard.readText()).trim();
  if (!text) return { ok: true, value: snippetsValue() };
  const wanted = devTools.cleanSnippets([{ name: text.split(/\r?\n/)[0].slice(0, 60), text }, ...snippetsValue()]);
  const r = saveResult("snippets", () => storeSnippets(wanted));
  return r.ok ? r : { ...r, value: wanted };
});
ipcMain.on("openLink", (_, url) => { try { if (/^https?:$/.test(new URL(url).protocol)) shell.openExternal(url); } catch {} });

// ---- timer tool: the same timers as the tray menu ----
ipcMain.on("timerStart", (_, min) => { if (min === "pomodoro") startPomodoro(); else if (Number.isFinite(min) && min >= 0 && min <= 600) setTimer(min); });
ipcMain.on("stopwatchToggle", () => toggleStopwatch());
ipcMain.on("openSettings", () => openSettings());

// ---- system tool: CPU (since the last call), memory, disk and uptime ----
let lastCpu = os.cpus();
ipcMain.handle("sysStats", () => {
  const now = os.cpus();
  let idle = 0, total = 0;
  now.forEach((c, i) => {
    const was = lastCpu[i]?.times || c.times;
    for (const k of Object.keys(c.times)) total += c.times[k] - was[k];
    idle += c.times.idle - was.idle;
  });
  lastCpu = now;
  let disk = null;
  try { const s = fs.statfsSync(path.parse(os.homedir()).root); disk = { free: s.bavail * s.bsize, total: s.blocks * s.bsize }; } catch {}
  return { cpu: total ? Math.round(100 * (1 - idle / total)) : 0, cpuName: now[0]?.model.trim() || "", cores: now.length, mem: { free: os.freemem(), total: os.totalmem() }, disk, uptime: os.uptime() };
});

// 1x1 transparent fallback: startDrag needs some icon
const EMPTY_PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

// ---- settings window ----
let settingsWin = null;
const APP_ICON = path.join(__dirname, "..", "assets", "logo-apple", "icon.ico");
function openSettings() {
  if (settingsWin && !settingsWin.isDestroyed()) return settingsWin.focus();
  settingsWin = new BrowserWindow({
    width: 780, height: 620, title: "Islet settings", icon: APP_ICON, backgroundColor: "#0b0b0c", autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, "..", "settings", "preload.js") },
  });
  const settingsPage = path.join(__dirname, "..", "settings", "settings.html");
  windowGuard.guard(settingsWin, settingsPage);
  settingsWin.loadFile(settingsPage);
}
let calendarState = null;
function publishCalendar(ev) { calendarState = ev; send("calendar", ev); if (settingsWin && !settingsWin.isDestroyed()) settingsWin.webContents.send("calendarStatus", ev); }
const settingsView = () => ({ ...config, calendarState, hooks: bridge.installed(), login: login(), petName: loadPet(config.customPet)?.name || "" });
// custom pet: pick a Codex Pets pack (.zip or pet.json) the user downloaded; it is checked and copied into userData/pets
ipcMain.handle("settings:pickPet", async () => {
  const r = await dialog.showOpenDialog(settingsWin, { title: "Choose a pet", properties: ["openFile"], filters: [{ name: "Pet (zip or pet.json)", extensions: ["zip", "json"] }] });
  if (r.canceled || !r.filePaths[0]) return settingsView();
  const pet = await petPack.importPack(r.filePaths[0], petsDir()); // unpacks off the main thread (#203); a bad pack throws and the window shows the message
  config = { ...config, customPet: pet.id, pet: true };
  saveConfig(); sendTheme();
  return settingsView();
});
ipcMain.handle("settings:useBuiltinPet", (_, id) => {
  if (!loadPet(id)) throw new Error("That pet isn't available.");
  config = { ...config, customPet: petPack.safeId(id), pet: true };
  saveConfig(); sendTheme();
  return settingsView();
});
ipcMain.handle("settings:clearPet", () => { config = { ...config, customPet: "" }; saveConfig(); sendTheme(); return settingsView(); });
ipcMain.handle("settings:load", () => settingsView());
// Theme Studio presets (#222): the current look as a code, or a pasted code applied
ipcMain.handle("settings:themeCode", () => studio.encode(config));
ipcMain.handle("settings:themeApply", (_, code) => {
  const t = studio.decode(code);
  if (!t) throw new Error("not a theme code");
  config = { ...config, ...t };
  saveConfig(); // the settings-file watcher sends the new theme
  sendTheme();
  return settingsView();
});
function saveSettings(v) {
  // only known keys, each checked; the form can't write anything else
  const str = (x, max = 2000) => (typeof x === "string" ? x.trim().slice(0, max) : "");
  const time = x => (clock(x) ? x : "");
  const next = {
    ...config,
    size: ["compact", "normal", "large"].includes(v.size) ? v.size : "normal",
    accent: /^#[0-9a-f]{6}$/i.test(v.accent) ? v.accent : "album",
    idleHide: !!v.idleHide, hideInFullscreen: !!v.hideInFullscreen,
    powerAnim: !!v.powerAnim, powerAnimStyle: v.powerAnimStyle === "subtle" ? "subtle" : "cinematic", pet: !!v.pet, userName: str(v.userName, 40),
    ...studio.clean(v),
    notifications: !!v.notifications, githubNotify: v.githubNotify !== false, githubLive: v.githubLive !== false, hideWindowsBanners: !!v.hideWindowsBanners, dnd: !!v.dnd, dndFrom: time(v.dndFrom), dndTo: time(v.dndTo),
    permissionWaitSeconds: Math.min(24, Math.max(0, Math.round(Number(v.permissionWaitSeconds) || 0))),
    lyrics: !!v.lyrics, spotifyClientId: str(v.spotifyClientId, 100),
    weatherCity: str(v.weatherCity, 100), weatherUnit: v.weatherUnit === "F" ? "F" : "C",
    calendarIcsUrl: /^(https?|webcal):\/\//i.test(str(v.calendarIcsUrl)) ? str(v.calendarIcsUrl).replace(/^webcal:/i, "https:") : "",
    downloadsFolder: str(v.downloadsFolder, 500), clipboardHistory: !!v.clipboardHistory, volumeHud: !!v.volumeHud, focusDnd: !!v.focusDnd, universalSearch: !!v.universalSearch,
    screenshotShelf: !!v.screenshotShelf, agentUpdates: !!v.agentUpdates,
  };
  config = next;
  updateLyrics();
  saveConfig(); // the settings-file watcher applies the rest
  applyServices();
  if (!!v.login !== login()) setLogin(!!v.login);
  // a hooks file Islet can't read is reported in the settings window ("Couldn't save: …")
  if (!!v.hooks !== bridge.installed()) { try { v.hooks ? bridge.install() : bridge.uninstall(); } finally { buildMenu(); } }
  buildMenu();
  return settingsView();
}
ipcMain.handle("settings:save", (_, v) => saveSettings(v));
ipcMain.on("settings:saveSync", (e, v) => { try { saveSettings(v); e.returnValue = { ok: true }; } catch (err) { e.returnValue = { ok: false, error: err.message }; } });

// ---- welcome window: first run changes nothing on the PC until Continue ----
let welcomePending = false, welcomeWin = null;
function openWelcome() {
  if (welcomeWin && !welcomeWin.isDestroyed()) return welcomeWin.focus();
  welcomeWin = new BrowserWindow({
    width: 560, height: 660, title: "Welcome to Islet", icon: APP_ICON, backgroundColor: "#0b0b0c", autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, "..", "settings", "welcome-preload.js") },
  });
  const welcomePage = path.join(__dirname, "..", "settings", "welcome.html");
  windowGuard.guard(welcomeWin, welcomePage);
  welcomeWin.loadFile(welcomePage);
}
ipcMain.handle("welcome:load", () => ({
  agents: [".claude", ".codex"].some(d => fs.existsSync(path.join(os.homedir(), d))),
  node: spawnSync("where.exe", ["node"], { windowsHide: true }).status === 0,
}));
ipcMain.handle("welcome:finish", (_, v) => {
  if (!welcomePending) return;
  if (v.hooks) bridge.install(); // first: if it throws, nothing else has changed and the window says so
  setLogin(!!v.login);
  config.notifications = !!v.notifications;
  config.hideWindowsBanners = !!v.notifications;
  saveConfig();
  finishWelcome(app.getPath("userData"));
  welcomePending = false;
  applyBanners();
  buildMenu();
  welcomeWin?.close();
});

// ---- look: size, accent colour, hide when idle ----
// a tiny copy of the desktop wallpaper: with album colours on and nothing playing, the
// notch takes its accent from the wallpaper instead of plain grey
function wallpaperThumb() {
  try {
    const file = path.join(app.getPath("appData"), "Microsoft", "Windows", "Themes", "TranscodedWallpaper");
    const img = nativeImage.createFromBuffer(fs.readFileSync(file));
    return img.isEmpty() ? "" : img.resize({ width: 24, height: 24 }).toDataURL();
  } catch { return ""; }
}
function sendTheme() {
  if (win && !win.isDestroyed()) win.webContents.setZoomFactor(scale());
  send("theme", { wallpaper: config.accent === "album" ? wallpaperThumb() : "", accent: /^#[0-9a-f]{6}$/i.test(config.accent) ? config.accent : "album", idleHide: !!config.idleHide, pet: config.pet !== false, powerAnim: config.powerAnim !== false, powerAnimStyle: config.powerAnimStyle === "subtle" ? "subtle" : "cinematic", name: displayName(), petPack: loadPet(config.customPet), studio: studio.forNotch(config) });
}
// the name the pet and the dashboard greet you by: the one from settings, else the Windows account name
function displayName() {
  // a non-string name (a config changed while running) or a failing account lookup must not break the theme (#200)
  let account = "";
  try { account = os.userInfo().username; } catch {}
  const name = typeof config.userName === "string" && config.userName.trim() ? config.userName : account;
  const n = String(name || "").trim().split(/[\s._-]/)[0];
  return n ? n[0].toUpperCase() + n.slice(1) : "";
}

// ---- Windows banners: off while Islet shows notifications itself ----
const bannersPath = () => path.join(app.getPath("userData"), "banners.json");
let bannersSaved = null, bannersMissed = 0, locked = false;
const saveBannersJournal = v => notifications.saveJournal(bannersPath(), v);
function applyBanners(newIds) {
  if (!bannersSaved) { try { bannersSaved = JSON.parse(fs.readFileSync(bannersPath(), "utf8")); } catch { bannersSaved = {}; } }
  // banners come back while locked: Islet can't draw over the lock screen, Windows can
  const want = config.notifications && config.hideWindowsBanners && !locked && !welcomePending;
  const before = Object.keys(bannersSaved).length;
  const missed = want ? notifications.hideBanners(bannersSaved, newIds, saveBannersJournal) : (notifications.restoreBanners(bannersSaved), 0);
  // a full pass tells whether Windows accepted the change; the tray shows it
  if (!newIds && missed !== bannersMissed) { bannersMissed = missed; buildMenu(); }
  // what restoring dropped; hiding has already saved what it added
  if (!want && Object.keys(bannersSaved).length !== before) { try { saveBannersJournal(bannersSaved); } catch (e) { console.warn("banners", e.message); } }
}

// ---- move to the next screen (tray menu or Ctrl+Alt+M) ----
function nextScreen() {
  const all = screen.getAllDisplays();
  if (all.length < 2) return;
  const i = all.findIndex(d => d.id === targetDisplay().id);
  config.displayId = all[(i + 1) % all.length].id;
  saveConfig(); placeWindow(); buildMenu();
}

// ---- weather + downloads ----
const weatherPath = () => path.join(app.getPath("userData"), "weather.json");
function startWeather() {
  const city = config.weatherCity.trim(), unit = config.weatherUnit;
  let text = "";
  try { text = fs.readFileSync(weatherPath(), "utf8"); } catch {}
  const cached = weather.fromCache(text, city, unit);
  if (cached) send("weather", cached);
  weather.poll(city, unit, w => {
    send("weather", w);
    if (w && !w.error) fs.writeFile(weatherPath(), weather.toCache(city, unit, w), e => e && console.warn("weather cache", e.message));
  });
}
// restart calendar, weather and downloads when their settings differ from what they run with.
// Compared with the last applied values, not the previous `config`: the settings window
// replaces `config` before the file watcher fires.
let stopGithubNotify = null, stopGithubLive = null;
function startGithubServices() {
  stopGithubNotify?.(); stopGithubLive?.();
  stopGithubNotify = config.githubNotify ? githubNotify.start(list => send("github", list)) : null;
  stopGithubLive = config.githubLive ? ghActivity.start(() => [...knownCwds], u => send("ghLive", u)) : null;
  if (!config.githubLive) send("ghLive", { live: [], finished: [] });
}
let applied = null;
function applyServices() {
  const now = { ics: config.calendarIcsUrl, wx: [config.weatherCity, config.weatherUnit].join("|"), dl: config.downloadsFolder, shots: config.screenshotShelf, agents: config.agentUpdates, githubNotify: config.githubNotify, githubLive: config.githubLive, focusDnd: config.focusDnd };
  if (!applied) { applied = now; return; } // first run: started by did-finish-load / startDownloads()
  if (now.githubNotify !== applied.githubNotify || now.githubLive !== applied.githubLive) startGithubServices();
  if (now.ics !== applied.ics) calendar.poll(config.calendarIcsUrl, publishCalendar);
  if (now.wx !== applied.wx) startWeather();
  if (now.dl !== applied.dl) startDownloads();
  if (now.shots !== applied.shots) startScreenshots();
  if (now.agents !== applied.agents) startAgentUpdates();
  // the Focus DND setting applies to the phase already running (#201); manual/scheduled DND is separate
  if (now.focusDnd !== applied.focusDnd) { focusDnd = pomodoro.wantsDnd(pomo, config.focusDnd && timerEnd > Date.now()); sendDnd(); }
  applied = now;
}
function startDownloads() {
  const dir = config.downloadsFolder || app.getPath("downloads");
  downloads.watch(dir, list => send("downloads", list), done => {
    const id = ++notifCount;
    notifTargets.set(id, { file: done.path });
    send("downloadDone", { id, name: done.name });
  });
}
// a toast when Claude Code or Codex publishes a new release
function startAgentUpdates() {
  if (!config.agentUpdates) return agentUpdates.stop();
  agentUpdates.start(app.getPath("userData"), u => send("agentUpdate", u));
}
// a new screenshot goes on the shelf, ready to drag into a chat or send with Phone drop
function startScreenshots() {
  if (!config.screenshotShelf) return screenshots.stop();
  screenshots.watch(path.join(app.getPath("pictures"), "Screenshots"), async p => {
    await shelfAdd([p]);
    const id = ++notifCount;
    notifTargets.set(id, { file: p });
    send("screenshot", { id, name: path.basename(p) });
  });
}

// ---- Bluetooth battery levels: shown in the System tool, with a toast when one runs low ----
let btDevices = [];
function startDevices() {
  devices.poll(list => { btDevices = list; send("devices", list); }, d => send("deviceLow", d));
  // connect / disconnect pop-ups, with the battery level once Windows reports it
  btConnect.start(ev => {
    send("btConnect", { ...ev, battery: btDevices.find(d => d.name === ev.name)?.battery ?? null });
    // a newly connected device reports its battery a few seconds later: read it then
    if (ev.type === "connected") setTimeout(() => devices.poll(list => {
      btDevices = list; send("devices", list);
      const b = list.find(d => d.name === ev.name)?.battery;
      if (b != null) send("btBattery", { name: ev.name, battery: b });
    }, d => send("deviceLow", d)), 8000);
  });
}

// ---- timer + pomodoro ----
let timerEnd = 0, timerDone, timerLabel = "Timer", pomo = null, phaseId = 0; // phaseId: each finished phase is announced once (#199)
// Focus Mode 2.0 (#226): what this Pomodoro session focused, and the daily log in userData/focus.json
let focusSession = null, phaseStart = 0;
const focusPath = () => path.join(app.getPath("userData"), "focus.json");
function readFocus() { try { return focusLog.clean(JSON.parse(fs.readFileSync(focusPath(), "utf8"))); } catch { return { days: {} }; } }
function logFocus(minutes, round) {
  if (minutes < 1 && !round) return;
  const log = focusLog.add(readFocus(), minutes, round);
  try { fs.writeFileSync(focusPath() + ".tmp", JSON.stringify(log)); fs.renameSync(focusPath() + ".tmp", focusPath()); } catch {}
  if (focusSession) { focusSession.min += Math.round(minutes); if (round) focusSession.rounds++; }
}
const focusStats = () => focusLog.statsLine(focusLog.stats(readFocus()));
// leaving a Pomodoro early: count the focus minutes done so far, then one line about the whole session
function endFocusSession() {
  if (!pomo) return;
  if (pomo.phase === "focus" && phaseStart) logFocus((Date.now() - phaseStart) / 60000, false);
  const line = focusLog.summary(focusSession);
  if (line) send("focusEvent", { kind: "summary", body: line, stats: focusStats() });
  focusSession = null;
}
function runTimer(min, label) {
  timerEnd = min ? Date.now() + min * 60000 : 0;
  phaseStart = min ? Date.now() : 0;
  timerLabel = label;
  focusDnd = pomodoro.wantsDnd(pomo, config.focusDnd && min);
  sendDnd();
  send("timerLabel", timerLabel); send("timer", timerEnd); buildMenu();
  clearTimeout(timerDone);
  if (!min) return;
  // main alone decides that a phase finished and says so once, with an id; the page never infers it from the deadline
  timerDone = setTimeout(() => {
    const id = ++phaseId;
    if (pomo) {
      const done = pomo;
      if (done.phase === "focus") logFocus(done.min, true);
      pomo = pomodoro.next(pomo);
      send("focusEvent", done.phase === "focus"
        ? { id, kind: "break", plant: true, title: `${done.label} done`, body: `${pomo.label}, ${pomo.min} min. ${focusLog.breakTip(done.round)}`, stats: focusStats() }
        : { id, kind: "focus", title: "Break's over", body: `${pomo.label} starts now, ${pomo.min} min.`, stats: focusStats() });
      runTimer(pomo.min, pomo.label);
    }
    else { const label = timerLabel; timerEnd = 0; send("timer", 0); send("timerDone", { id, label }); buildMenu(); }
  }, min * 60000);
}
function setTimer(min) { endFocusSession(); pomo = null; runTimer(min, "Timer"); }
function startPomodoro() { endFocusSession(); focusSession = { rounds: 0, min: 0 }; pomo = pomodoro.next(null); runTimer(pomo.min, pomo.label); }
ipcMain.handle("focusStats", focusStats);

// ---- stopwatch ----
let stopwatchStart = 0;
function toggleStopwatch() {
  stopwatchStart = stopwatchStart ? 0 : Date.now();
  send("stopwatch", stopwatchStart); buildMenu();
}

// ---- login item ----
// unpackaged, electron.exe needs the app folder as an argument or it opens its default app
const loginOpts = { path: process.execPath, args: app.isPackaged ? [] : [path.resolve(__dirname, "..")] };
const login = () => app.getLoginItemSettings(loginOpts).openAtLogin;
const setLogin = on => app.setLoginItemSettings({ ...loginOpts, openAtLogin: on });
function enableLoginOnFirstRun() {
  const flag = path.join(app.getPath("userData"), app.isPackaged ? "login-set-installed" : "login-set");
  if (fs.existsSync(flag)) return;
  setLogin(true);
  fs.writeFileSync(flag, "1");
}

// ---- updates: downloaded in the background from GitHub Releases, installed on quit or from the tray ----
const UPDATE_EVERY = 6 * 60 * 60 * 1000;
let updater = null, updateReady = "";
function startUpdates() {
  if (!app.isPackaged) return; // a source copy updates with git
  updater = require("electron-updater").autoUpdater;
  updater.logger = console;
  updater.on("update-downloaded", info => { updateReady = info.version; buildMenu(); send("updateReady", info.version); });
  updater.on("error", e => console.warn("update", e.message));
  const check = () => updater.checkForUpdates().catch(e => console.warn("update", e.message));
  check();
  setInterval(check, UPDATE_EVERY);
}
function installUpdate() {
  if (!updateReady) return;
  app.isQuitting = true;
  updater.quitAndInstall(true, true);
}
ipcMain.on("installUpdate", installUpdate);

// ---- tray ----
function buildMenu() {
  const displays = screen.getAllDisplays();
  const current = targetDisplay().id;
  tray.setContextMenu(Menu.buildFromTemplate([
    ...(updateReady ? [{ label: `Restart to update to ${updateReady}`, click: installUpdate }, { type: "separator" }] : []),
    { label: "Show / hide Islet  (Ctrl+Alt+N)", click: () => send("toggle") },
    {
      label: timerEnd ? "Timer (running)" : "Timer", submenu: [
        ...[5, 15, 25, 50].map(m => ({ label: `${m} minutes`, click: () => setTimer(m) })),
        { label: "Pomodoro (25 / 5)", click: startPomodoro },
        { type: "separator" },
        { label: "Cancel timer", enabled: !!timerEnd, click: () => setTimer(0) },
      ],
    },
    { label: stopwatchStart ? "Stop stopwatch" : "Start stopwatch", click: toggleStopwatch },
    {
      label: "Show on screen (Ctrl+Alt+M: next)", enabled: displays.length > 1, submenu: displays.map((d, i) => ({
        label: `Screen ${i + 1} (${d.size.width}×${d.size.height})`, type: "radio", checked: d.id === current,
        click: () => { config.displayId = d.id; saveConfig(); placeWindow(); },
      })),
    },
    { type: "separator" },
    spotify.connected()
      ? { label: "Disconnect Spotify account", click: () => { spotify.disconnect(); refreshSpotifyExtras(); buildMenu(); } }
      : {
        label: config.spotifyClientId ? "Connect Spotify account…" : "Connect Spotify account (Premium only; Client ID in settings)",
        enabled: !!config.spotifyClientId,
        click: async () => {
          try { await spotify.connect(config.spotifyClientId); } catch (e) { console.warn("spotify login", e.message); }
          refreshSpotifyExtras(); buildMenu();
        },
      },
    {
      label: "Connect to Claude Code and Codex", type: "checkbox", checked: bridge.installed(),
      click: () => { try { bridge.installed() ? bridge.uninstall() : bridge.install(); } catch (e) { dialog.showErrorBox("Islet couldn't change the hooks", e.message); } buildMenu(); },
    },
    { label: "Do Not Disturb", type: "checkbox", checked: dndActive(), click: toggleDnd },
    { label: "Show notifications", type: "checkbox", checked: config.notifications, click: () => { config.notifications = !config.notifications; saveConfig(); applyBanners(); } },
    ...(bannersMissed ? [{ label: `Windows banners still on for ${bannersMissed} apps (registry write blocked)`, enabled: false }] : []),
    { label: "Settings…", click: openSettings },
    { label: "Open settings file", click: () => shell.openPath(configPath()) },
    // the guide ships beside app.asar (extraResources); from source it is at the repo root
    { label: "User guide (PDF)", click: () => shell.openPath(app.isPackaged ? path.join(process.resourcesPath, "Islet-Guide.pdf") : path.resolve(__dirname, "..", "Islet-Guide.pdf")) },
    // play one of the custom pet's stage scenes now (notch.js SCENES), to see it without waiting for its trigger
    { label: "Play pet animation", submenu: [["Run across", "run"], ["Peek-a-boo", "peek"], ["Agent finished", "victory"], ["Agent needs you", "wave"],
      ["Music dance", "dance"], ["Sleepy", "sleep"], ["Low battery", "tired"], ["Charging zoom", "zoom"], ["Focus plant", "carry"], ["Jump out", "jumpout"],
      ["Coding: typing", "typing"], ["Coding: thinking", "thinking"], ["Tests running", "testing"], ["Tests passed", "pass"], ["Tests failed", "fail"], ["CI failed: bug hunt", "bughunt"], ["Shipped", "ship"],
      ["Ooze from the notch", "ooze"], ["Cold: shiver", "shiver"], ["Hot day", "heat"], ["Meeting rush", "rush"], ["Loved song", "hearts"], ["Focus: meditate", "meditate"],
      ["Good morning", "morning"], ["Music jam", "jam"], ["Idle: stretch", "stretch"], ["Idle: look about", "lookabout"], ["Idle: yawn", "yawn"]]
      .map(([label, id]) => ({ label, click: () => send("petScene", id) })) },
    { label: "Start with Windows", type: "checkbox", checked: login(), click: () => { setLogin(!login()); buildMenu(); } },
    { type: "separator" },
    { label: "Quit", click: () => { app.isQuitting = true; app.quit(); } },
  ]));
}
function makeTray() {
  tray = new Tray(APP_ICON);
  tray.setToolTip("Islet");
  buildMenu();
}

app.whenReady().then(() => {
  loadConfig();
  spotify.init(app.getPath("userData"), () => { refreshSpotifyExtras(); buildMenu(); send("spotifyReconnect", "Spotify needs reconnecting. Choose Connect Spotify account from the tray."); });
  ipcMain.on("hover", (_, over) => { if (!shaped) win.setIgnoreMouseEvents(!over, { forward: true }); });
  welcomePending = needsWelcome(app.getPath("userData"));
  if (!welcomePending) enableLoginOnFirstRun();
  createWindow();
  startBridge();
  makeTray();
  if (welcomePending) openWelcome();
  startUpdates();
  helpers.start();
  // AC/DC: powerMonitor rides on WM_POWERBROADCAST, so no polling. The renderer dedupes and debounces;
  // resume re-sends in case the charger changed while asleep
  const sendPower = () => send("power", { ac: !powerMonitor.isOnBatteryPower() });
  for (const ev of ["on-ac", "on-battery", "resume"]) powerMonitor.on(ev, sendPower);
  powerMonitor.on("lock-screen", () => { locked = true; applyBanners(); helpers.pause("locked"); });
  powerMonitor.on("unlock-screen", () => { locked = false; applyBanners(); helpers.resume("locked"); });
  powerMonitor.on("suspend", () => { helpers.pause("asleep"); devices.stop(); btConnect.stop(); });
  powerMonitor.on("resume", () => { helpers.resume("asleep"); startDevices(); });
  win.webContents.on("did-finish-load", () => {
    if (lastSystem) send("system", lastSystem);
    sendPower();
    iconFor = null; lastMediaLine = ""; readClaude({ force: true }); refreshSpotifyExtras(); send("timerLabel", timerLabel); send("timer", timerEnd); send("stopwatch", stopwatchStart); sendDnd(true); send("shelf", shelf); sendTheme(); lyricsNow.resend();
    sendClips();
    if (!welcomePending && config.searchShortcutVersion !== 1) { send("searchDone", "Search now uses Ctrl+Alt+Space; Alt+Space stays with Windows."); config.searchShortcutVersion = 1; saveConfig(); }
    send("devices", btDevices);
    send("notes", notesValue());
    calendar.poll(config.calendarIcsUrl, publishCalendar);
    startWeather();
  });
  startDownloads();
  startScreenshots();
  startAgentUpdates();
  // GitHub notifications through the gh CLI; quiet when gh isn't installed or signed in
  startGithubServices();
  // Actions runs, PR checks and deployments in the repos the agents work in (#219)
  // Started together by startGithubServices above.
  startDevices();
  applyServices(); // remember what the services started with
  setInterval(readClaude, 2000);
  setInterval(refreshSpotifyExtras, 30000);
  setInterval(sendDnd, 30000); // schedule edges
  setInterval(() => pollClipboard().catch(e => console.warn("clipboard", e.message)), 1000);
  loadShelf().catch(e => console.warn("shelf", e.message));
  setInterval(() => { if (shelf.some(f => f.unavailable !== !fs.existsSync(f.path))) saveShelf(); }, 10000);
  applyBanners();
  notifications.watch(async ({ aumid, xml, tag, group, ...n }) => {
    if (aumid && bannersSaved && !(aumid in bannersSaved)) applyBanners([aumid]); // an app seen for the first time
    if (!config.notifications || welcomePending) return;
    if (dndActive()) return missed.add(n.app);
    // what a click opens: the toast's own link when it has one, else the app
    const { link, reply } = notifications.actionsOf(xml);
    const id = ++notifCount;
    notifTargets.set(id, { ...(link ? { url: link } : { aumid }), win: { aumid, tag, group } });
    if (notifTargets.size > 50) notifTargets.delete(notifTargets.keys().next().value);
    // the pop-up's buttons (#225): Open, Snooze, Dismiss (needs the tag to find it again), Reply in the app
    send("notification", { ...n, id, icon: await icons.forNotification(aumid, xml), actions: { dismiss: !!(tag && aumid), reply } });
  });
  // reload settings when the file is edited by hand
  fs.watchFile(configPath(), { interval: 2000 }, () => {
    loadConfig(); buildMenu(); placeWindow(); applyVisibility(); sendDnd(); sendTheme(); applyBanners(); applyServices(); updateLyrics(); applySearchHotkey();
  });
  screen.on("display-added", () => { buildMenu(); placeWindow(); });
  screen.on("display-removed", () => { buildMenu(); placeWindow(); });
  // resolution, scale or primary monitor changed with nothing plugged in. Sizes here are
  // already device-independent, so the zoom stays the size setting and isn't scaled again
  screen.on("display-metrics-changed", () => { buildMenu(); placeWindow(); });
  globalShortcut.register("Control+Alt+N", () => send("toggle"));
  globalShortcut.register("Control+Alt+M", nextScreen);
  applySearchHotkey();
  refreshApps(); // ready before the first search
  refreshFiles().catch(e => console.warn("files", e.message));
  setInterval(() => refreshFiles().catch(e => console.warn("files", e.message)), 600000);
});
app.on("window-all-closed", e => e.preventDefault());
app.on("before-quit", () => { app.isQuitting = true; });
app.on("will-quit", () => {
  phoneDrop.stop();
  btConnect.stop();
  globalShortcut.unregisterAll();
  // keeps what failed for the next start
  if (bannersSaved) { notifications.restoreBanners(bannersSaved); try { saveBannersJournal(bannersSaved); } catch (e) { console.warn("banners", e.message); } }
  helpers.quit();
});
