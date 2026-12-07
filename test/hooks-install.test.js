const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");

// point the bridge at a throwaway home folder, so real settings are never touched
function withHome(files, fn) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "islet-home-"));
  const realHome = os.homedir;
  os.homedir = () => home;
  delete require.cache[require.resolve("../src/claude-bridge")];
  try {
    for (const [rel, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(home, rel)), { recursive: true });
      fs.writeFileSync(path.join(home, rel), text);
    }
    return fn(require("../src/claude-bridge"), rel => fs.readFileSync(path.join(home, rel), "utf8"));
  } finally {
    os.homedir = realHome;
    fs.rmSync(home, { recursive: true, force: true });
  }
}

test("invalid settings.json is left unchanged and install throws", () => {
  withHome({ ".claude/settings.json": "{invalid" }, (bridge, read) => {
    assert.throws(() => bridge.install(), /isn't valid JSON/);
    assert.strictEqual(read(".claude/settings.json"), "{invalid");
  });
});

test("a bad Codex file stops the install before Claude's file is written", () => {
  const claude = JSON.stringify({ model: "x" });
  withHome({ ".claude/settings.json": claude, ".codex/hooks.json": "[1,2]" }, (bridge, read) => {
    assert.throws(() => bridge.install(), /doesn't look like/);
    assert.strictEqual(read(".claude/settings.json"), claude);
    assert.strictEqual(read(".codex/hooks.json"), "[1,2]");
  });
});

test("uninstall leaves an invalid file unchanged", () => {
  withHome({ ".claude/settings.json": "{invalid" }, (bridge, read) => {
    assert.throws(() => bridge.uninstall());
    assert.strictEqual(read(".claude/settings.json"), "{invalid");
  });
});

test("missing settings.json is created, other settings kept when present", () => {
  withHome({}, bridge => { bridge.install(); assert.ok(bridge.installed()); });
  withHome({ ".claude/settings.json": JSON.stringify({ model: "x", hooks: { Stop: [{ hooks: [{ type: "command", command: "other" }] }] } }) }, (bridge, read) => {
    bridge.install();
    const s = JSON.parse(read(".claude/settings.json"));
    assert.strictEqual(s.model, "x");
    assert.ok(JSON.stringify(s.hooks.Stop).includes("other"));
    assert.ok(bridge.installed());
  });
});

test("installed() is false, not an error, for an unreadable file", () => {
  withHome({ ".claude/settings.json": "{invalid" }, bridge => assert.strictEqual(bridge.installed(), false));
});

test("install and uninstall keep other handlers in a group shared with Islet", () => {
  const shared = JSON.stringify({ hooks: { Stop: [{ matcher: "x", hooks: [{ type: "command", command: "node islet-hook.js Stop" }, { type: "command", command: "echo keep-me" }] }] } });
  withHome({ ".claude/settings.json": shared }, (bridge, read) => {
    bridge.install();
    let stop = JSON.parse(read(".claude/settings.json")).hooks.Stop;
    assert.deepStrictEqual(stop[0], { matcher: "x", hooks: [{ type: "command", command: "echo keep-me" }] });
    assert.strictEqual(stop.filter(g => JSON.stringify(g).includes("islet-hook.js")).length, 1);
    bridge.uninstall();
    stop = JSON.parse(read(".claude/settings.json")).hooks.Stop;
    assert.deepStrictEqual(stop, [{ matcher: "x", hooks: [{ type: "command", command: "echo keep-me" }] }]);
  });
});

test("Codex permission hooks wait long enough for an Islet decision", () => {
  withHome({ ".codex/config.toml": "" }, (bridge, read) => {
    bridge.install();
    const hooks = JSON.parse(read(".codex/hooks.json")).hooks.PermissionRequest;
    const handler = hooks.flatMap(group => group.hooks).find(h => h.command.includes("islet-hook.js"));
    assert.strictEqual(handler.timeout, 30);
    assert.match(handler.command, /PermissionRequest codex$/);
  });
});

// an install from before 2.3.2: Islet's PermissionRequest handler has a 5 s timeout,
// and the same group holds another tool's handler that must not change
const oldCodex = JSON.stringify({
  hooks: {
    PermissionRequest: [{ hooks: [
      { type: "command", command: "other-tool approve", timeout: 5 },
      { type: "command", command: 'node "C:/x/hooks/islet-hook.js" PermissionRequest codex', timeout: 5 },
    ] }],
    Stop: [{ hooks: [{ type: "command", command: 'node "C:/x/hooks/islet-hook.js" Stop codex', timeout: 5 }] }],
  },
}, null, 2);

test("an upgrade raises only Islet's old 5 s permission timeout, in both files", () => {
  const oldClaude = oldCodex.replace(/ codex/g, "");
  withHome({ ".codex/hooks.json": oldCodex, ".claude/settings.json": oldClaude }, (bridge, read) => {
    assert.strictEqual(bridge.fixPermissionTimeouts().length, 2);
    for (const [file, before] of [[".codex/hooks.json", oldCodex], [".claude/settings.json", oldClaude]]) {
      const after = JSON.parse(read(file)), want = JSON.parse(before);
      want.hooks.PermissionRequest[0].hooks[1].timeout = 30;
      assert.deepStrictEqual(after, want, file);
      assert.strictEqual(read(file + ".islet-backup"), before, "the old file is kept as a backup");
    }
  });
});

test("current hooks and unreadable files are left alone by the timeout fix", () => {
  withHome({ ".codex/config.toml": "", ".claude/settings.json": "{invalid" }, (bridge, read) => {
    assert.deepStrictEqual(bridge.fixPermissionTimeouts(), []);
    assert.strictEqual(read(".claude/settings.json"), "{invalid");
  });
  withHome({ ".codex/config.toml": "" }, (bridge, read) => {
    bridge.install();
    const before = read(".codex/hooks.json");
    assert.deepStrictEqual(bridge.fixPermissionTimeouts(), []);
    assert.strictEqual(read(".codex/hooks.json"), before);
  });
});

test("new and existing Islet shell hooks include PowerShell without widening other hooks (#308)", () => {
  withHome({},(bridge,read)=>{bridge.install();assert.ok(JSON.parse(read(".claude/settings.json")).hooks.PreToolUse.some(g=>g.matcher==="Bash|PowerShell"));});
  const old={hooks:{PreToolUse:[{matcher:"Bash",hooks:[{type:"command",command:"node islet-hook.js PreToolUse"},{type:"command",command:"echo other"}]}]}};
  withHome({".claude/settings.json":JSON.stringify(old)},(bridge,read)=>{
    bridge.fixShellMatchers(); const groups=JSON.parse(read(".claude/settings.json")).hooks.PreToolUse;
    assert.ok(groups.find(g=>g.matcher==="Bash").hooks.every(h=>h.command==="echo other"));
    assert.ok(groups.find(g=>g.matcher==="Bash|PowerShell").hooks.every(h=>h.command.includes("islet-hook.js")));
    const once=read(".claude/settings.json");bridge.fixShellMatchers();assert.strictEqual(read(".claude/settings.json"),once);
  });
});
