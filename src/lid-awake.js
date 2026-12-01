// "Lid awake" quick tile: a manual switch that keeps the PC running with the lid closed
// while it is plugged in, so agents keep working. It sets the plugged-in lid action to
// "Do nothing" and puts the saved value back when switched off, on quit, and on the next
// start after a crash. The battery lid action is never touched.
const fs = require("fs");
const path = require("path");
const { execFile } = require("child_process");

const ARGS = ["SCHEME_CURRENT", "SUB_BUTTONS", "LIDACTION"];

// "Current AC Power Setting Index: 0x00000001" (the label is localised, so read the hex values: AC comes first)
function parseAc(out) {
  const m = String(out || "").match(/0x[0-9a-f]{8}/gi);
  if (!m || m.length < 2) return null;
  const v = parseInt(m[0], 16);
  return v >= 0 && v <= 3 ? v : null;
}

function create(userData, run = defaultRun) {
  const file = path.join(userData, "lid-awake.json");
  const saved = () => { try { const v = JSON.parse(fs.readFileSync(file, "utf8")).ac; return Number.isInteger(v) && v >= 0 && v <= 3 ? v : null; } catch { return null; } };
  const readAc = async () => parseAc(await run(["/qh", ...ARGS]));
  const setAc = async v => { await run(["/setacvalueindex", ...ARGS, String(v)]); await run(["/setactive", "SCHEME_CURRENT"]); };

  return {
    // on when we hold a saved value and the lid action is still "Do nothing"
    async isOn() { return saved() !== null && (await readAc()) === 0; },
    async turnOn() {
      if (saved() === null) {
        const ac = await readAc();
        if (ac === null) return false;
        fs.writeFileSync(file, JSON.stringify({ ac }));
      }
      await setAc(0);
      return (await readAc()) === 0;
    },
    async turnOff() {
      const v = saved();
      if (v === null) return false;
      await setAc(v);
      try { fs.unlinkSync(file); } catch {}
      return false;
    },
    turnOffSync() { // for quit, where async work may not finish
      const v = saved();
      if (v === null) return;
      try {
        require("child_process").execFileSync("powercfg", ["/setacvalueindex", ...ARGS, String(v)], { windowsHide: true, timeout: 5000 });
        require("child_process").execFileSync("powercfg", ["/setactive", "SCHEME_CURRENT"], { windowsHide: true, timeout: 5000 });
        fs.unlinkSync(file);
      } catch (e) { console.warn("lid-awake", e.message); }
    },
  };
}

function defaultRun(args) {
  return new Promise(resolve => execFile("powercfg", args, { windowsHide: true, timeout: 10000 }, (err, out) => {
    if (err) console.warn("powercfg", err.message);
    resolve(out || "");
  }));
}

module.exports = { create, parseAc };
