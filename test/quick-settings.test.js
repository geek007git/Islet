const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { state, action, TILES } = require("../src/quick-settings");

test("radio states become booleans, a missing radio is null", () => {
  const s = state({ wifi: "On", airplane: false }, { vol: 0.4, mute: false, bright: 55 });
  assert.strictEqual(s.wifi, true);
  assert.strictEqual(s.bluetooth, null);
  assert.strictEqual(s.airplane, false);
  assert.strictEqual(s.bright, 55);
});

test("failed scripts give an all-null state and levels are clamped", () => {
  const s = state(null, null);
  assert.deepStrictEqual([s.wifi, s.vol, s.bright, s.mute], [null, null, null, false]);
  const c = state({}, { vol: 5, bright: -3 });
  assert.deepStrictEqual([c.vol, c.bright], [1, 0]);
});

test("actions are whitelisted and normalised", () => {
  assert.deepStrictEqual(action("vol", 2), { kind: "vol", value: 1 });
  assert.deepStrictEqual(action("bright", 33.6), { kind: "bright", value: 34 });
  assert.strictEqual(action("vol", "loud"), null);
  assert.strictEqual(action("rm -rf", 1), null);
  assert.strictEqual(action("wifi").kind, "wifi");
  assert.strictEqual(action("airplane", true).on, true);
});

test("settings tiles map to their ms-settings page, radio tiles never carry a uri", () => {
  for (const t of TILES) assert.strictEqual(!!action(t.id)?.uri, t.kind === "settings");
});

test("brightness and volume sliders keep independent debounce timers", () => {
  const source = fs.readFileSync(path.join(__dirname, "../renderer/notch.js"), "utf8");
  const sliders = source.slice(source.indexOf('for (const [id, kind, scale]'), source.indexOf('for (const b of document.querySelectorAll', source.indexOf('for (const [id, kind, scale]')));
  assert.match(sliders, /\{\s*let quickTimer;/);
});

test("airplane mode on turns the radios off, and off turns them back on", () => {
  assert.strictEqual(action("airplane", true).radios, "off");
  assert.strictEqual(action("airplane", false).radios, "on");
  assert.deepStrictEqual(action("wifi"), { kind: "wifi" });
});

// "Lid awake" tile
const os = require("os");
const { create, parseAc } = require("../src/lid-awake");

test("parseAc reads the plugged-in value from powercfg output", () => {
  assert.strictEqual(parseAc("Current AC Power Setting Index: 0x00000001\nCurrent DC Power Setting Index: 0x00000002"), 1);
  assert.strictEqual(parseAc("nothing"), null);
});

test("turning on saves the old lid action and off restores it", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lid-"));
  let ac = 1; const calls = [];
  const run = async a => { calls.push(a[0]); if (a[0] === "/setacvalueindex") ac = +a[4]; return `0x0000000${ac}\n0x00000001`; };
  const lid = create(dir, run);
  assert.strictEqual(await lid.isOn(), false);
  assert.strictEqual(await lid.turnOn(), true);
  assert.strictEqual(ac, 0);
  assert.strictEqual(await lid.isOn(), true);
  await lid.turnOn(); // a second turn-on keeps the original saved value
  await lid.turnOff();
  assert.strictEqual(ac, 1);
  assert.strictEqual(await lid.isOn(), false);
  assert.ok(!calls.some(c => c === "/setdcvalueindex"), "battery setting untouched");
});

test("quick settings know the lid tile", () => {
  assert.deepStrictEqual(action("lid"), { kind: "lid" });
  assert.strictEqual(state(null, null, true).lid, true);
  assert.strictEqual(state(null, null).lid, null);
});
