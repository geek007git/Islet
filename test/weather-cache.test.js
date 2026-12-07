const test = require("node:test");
const assert = require("node:assert");
const { fromCache, toCache } = require("../src/weather");

const W = { place: "Chennai", temp: 30, unit: "C", icon: "☀️", label: "Clear" };

test("the last forecast comes back for the same city and unit", () => {
  const text = toCache("Chennai", "C", W, 1000);
  assert.deepStrictEqual(fromCache(text, "Chennai", "C", 1000 + 60000), { ...W, cached: 1000, stale: false, wind: undefined });
});
test("another city, another unit or an old forecast is not used", () => {
  const text = toCache("Chennai", "C", W, 1000);
  assert.strictEqual(fromCache(text, "London", "C", 2000), null);
  assert.strictEqual(fromCache(text, "Chennai", "F", 2000), null);
  assert.strictEqual(fromCache(text, "Chennai", "C", 1000 + 6 * 3600e3), null);
});
test("a broken or missing file is ignored", () => {
  assert.strictEqual(fromCache("", "Chennai", "C"), null);
  assert.strictEqual(fromCache("{not json", "Chennai", "C"), null);
  assert.strictEqual(fromCache(toCache("Chennai", "C", { error: "x" }, 1), "Chennai", "C", 2), null);
});

{
const test = require("node:test");
const assert = require("node:assert/strict");
const calendar = require("../src/calendar"), weather = require("../src/weather");
const tick = () => new Promise(r => setImmediate(r));
test("calendar failures clear the previous event with a reason (#319)", async t => {
  const original = global.fetch;
  t.after(() => { global.fetch = original; calendar.poll("", () => {}); });
  for (const response of [{ ok: false, status: 404 }, { ok: true, text: async () => "<html>Login</html>" }, new Error("offline")]) {
    global.fetch = async () => { if (response instanceof Error) throw response; return response; };
    const got = []; calendar.poll("https://calendar.test/feed", x => got.push(x));
    await tick(); await tick();
    assert.match(got[0].error, /Couldn't read the calendar link/);
    assert.equal(got[0].start, undefined);
  }
  global.fetch = async () => ({ ok: true, text: async () => "BEGIN:VCALENDAR\nEND:VCALENDAR" });
  const got = []; calendar.poll("https://calendar.test/feed", x => got.push(x));
  await tick(); await tick(); assert.equal(got[0], null);
});
test("weather reports HTTP errors, requests the wind unit and marks stale cache (#325, #326)", async t => {
  const original = global.fetch;
  t.after(() => { global.fetch = original; weather.poll("", "C", () => {}); });
  for (const unit of ["F", "C"]) {
    let query;
    global.fetch = async url => {
      if (String(url).includes("geocoding")) return { ok: true, json: async () => ({ results: [{ name: unit, latitude: 1, longitude: 2 }] }) };
      query = new URL(url).searchParams;
      return { ok: true, json: async () => ({ current: { temperature_2m: 22, wind_speed_10m: 7.4, weather_code: 0, is_day: 1 } }) };
    };
    const got = []; weather.poll(unit, unit, w => got.push(w)); await tick(); await tick();
    assert.equal(query.get("wind_speed_unit"), unit === "F" ? "mph" : "kmh");
    assert.equal(got[0].windUnit, unit === "F" ? "mph" : "km/h");
    global.fetch = async () => ({ ok: false, status: 500 });
    weather.poll(unit, unit, w => got.push(w)); await tick(); await tick();
    assert.match(got.at(-1).error, /HTTP 500/);
  }
  const text = weather.toCache("city", "C", { temp: 20, wind: 9 }, 1000);
  const cached = weather.fromCache(text, "city", "C", 1000 + 3600e3);
  assert.equal(cached.stale, true);
  assert.equal(cached.wind, undefined, "old caches must not mislabel their wind value");
});

}
