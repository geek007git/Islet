const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { clipHistory } = require("../src/clip-history");

test("newest first, duplicates move to the front, capped at max", () => {
  const h = clipHistory({ max: 3 });
  for (const t of ["a", "b", "c", "d"]) h.add(t);
  h.add("c");
  assert.deepStrictEqual(h.view().map(v => v.text), ["c", "d", "b"]);
});

test("pinned items stay on top, survive Clear and don't count toward max", () => {
  const h = clipHistory({ max: 2 });
  h.add("a"); h.add("b");
  h.togglePin(h.view().find(v => v.text === "a").id);
  h.add("c"); h.add("d"); h.add("e"); h.add("f");
  assert.strictEqual(h.view()[0].pin, true);
  assert.strictEqual(h.view().length, 3); // a + the 2 newest
  h.clear();
  assert.strictEqual(h.view().length, 1);
  assert.strictEqual(h.view()[0].pin, true);
});

test("pins are saved, restored and unpinning updates the file", () => {
  let saved = null;
  const h = clipHistory({ save: p => (saved = p) });
  h.add("keep"); h.add("temp");
  h.togglePin(h.view().find(v => v.text === "keep").id);
  assert.deepStrictEqual(saved, ["keep"]);
  const again = clipHistory({ pins: saved });
  assert.deepStrictEqual(again.view().map(({ text, pin }) => ({ text, pin })), [{ text: "keep", pin: true }]);
  again.togglePin(again.view()[0].id);
  assert.strictEqual(again.view()[0].pin, false);
});

test("text() follows the view order and view() flattens whitespace", () => {
  const h = clipHistory();
  h.add("x"); h.add("line1\n  line2");
  assert.strictEqual(h.text(h.view()[0].id), "line1\n  line2");
  assert.strictEqual(h.view()[0].text, "line1 line2");
  assert.strictEqual(h.text(9), undefined);
});

test("search reads the full clipboard value instead of its shortened view", () => {
  const source = fs.readFileSync(path.join(__dirname, "../src/main.js"), "utf8");
  assert.match(source, /kind: "clip", text: clipStore\(\)\.text\(c\.id\)/);
});

test("stable ids survive inserts and reordering, and removed ids do nothing (#340)", () => {
  const h = clipHistory({ max: 2 }); h.add("one");
  const id = h.view()[0].id;
  h.add("two"); assert.strictEqual(h.text(id), "one");
  h.togglePin(id); assert.strictEqual(h.view()[0].id, id);
  h.add("one"); assert.strictEqual(h.view()[0].id, id);
  h.togglePin(id); h.add("three"); h.add("four");
  assert.strictEqual(h.text(id), undefined); h.togglePin(id);
  assert.ok(h.view().every(x => !x.pin));
});

{
const test = require("node:test"), assert = require("node:assert/strict");
const { privateCopy } = require("../src/clipboard-private");
test("password manager markers are honoured for async and sync clipboards (#309)", async () => {
  for (const format of ["ExcludeClipboardContentFromMonitorProcessing", "CanIncludeInClipboardHistory", "CanUploadToCloudClipboard"]) {
    assert.equal(await privateCopy({ has: async f => f === format, readBuffer: async () => Buffer.alloc(4) }), true);
  }
  assert.equal(await privateCopy({ has: () => false }), false);
  assert.equal(await privateCopy({ has: f => f === "CanIncludeInClipboardHistory", readBuffer: () => Buffer.from([1,0,0,0]) }), false);
});

const fs = require("fs"), path = require("path"), vm = require("vm");
test("the production poll skips secret text before reading or storing it (#309)", async () => {
  const source = fs.readFileSync(path.join(__dirname, "../src/main.js"), "utf8");
  const piece = source.slice(source.indexOf("async function pollClipboard()"), source.indexOf('ipcMain.on("copyClip"'));
  let reads = 0, stored = 0;
  const context = { config: { clipboardHistory: true }, lastClip: "previous", privateCopy,
    clipboard: { has: () => true, readText: () => { reads++; return "password"; } },
    clipStore: () => ({ add() { stored++; } }), sendClips() {} };
  vm.runInNewContext(piece + "; globalThis.poll = pollClipboard", context);
  await context.poll(); assert.equal(reads, 0); assert.equal(stored, 0); assert.equal(context.lastClip, "");
});
test("Pin is a normal button with pressed state and the row's stable id (#341)", () => {
  const source = fs.readFileSync(path.join(__dirname, "../renderer/notch.js"), "utf8");
  const piece = source.slice(source.indexOf("let clipItems = []"), source.indexOf("// Clipboard Actions: the wand"));
  const node = () => ({ children: [], attrs: {}, append(...x) { this.children.push(...x); }, setAttribute(k,v) { this.attrs[k]=v; } });
  const nodes = { clipSearch: { value: "" }, clipEmpty: {}, clipList: { replaceChildren(...x) { this.children=x; } } }, pins = [];
  const context = { $: id => nodes[id], document: { createElement: node }, window: { bridge: { pinClip: id => pins.push(id) } } };
  vm.runInNewContext(piece + '; clipItems = [{id:"clip-7",text:"hello",pin:false}]; drawClips();', context);
  const button = nodes.clipList.children[0].children[1];
  assert.equal(button.textContent, "Pin"); assert.equal(button.attrs["aria-pressed"], "false");
  button.onclick(); assert.deepEqual(pins, ["clip-7"]);
});

}
