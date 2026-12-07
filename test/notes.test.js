const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { loadNotes, saveNotes, MAX } = require("../src/notes");

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "islet-notes-"));

test("missing file loads as empty", () => {
  assert.strictEqual(loadNotes(tmp()), "");
});

test("saved text round-trips, including unicode and newlines", () => {
  const d = tmp();
  saveNotes(d, "buy milk\n✓ call mum");
  assert.strictEqual(loadNotes(d), "buy milk\n✓ call mum");
});

test("text is clamped and non-strings are stored as empty", () => {
  const d = tmp();
  assert.strictEqual(saveNotes(d, "x".repeat(MAX + 50)).length, MAX);
  assert.strictEqual(saveNotes(d, 42), "");
  assert.strictEqual(loadNotes(d), "");
});

test("a write failure throws and keeps the stored text", () => {
  const d = tmp();
  saveNotes(d, "kept");
  fs.mkdirSync(path.join(d, "notes.txt.tmp"));
  assert.throws(() => saveNotes(d, "lost?"));
  assert.strictEqual(loadNotes(d), "kept");
  fs.rmdirSync(path.join(d, "notes.txt.tmp"));
  saveNotes(d, "retried");
  assert.strictEqual(loadNotes(d), "retried");
});

test("a folder that doesn't exist throws instead of pretending to save", () => {
  assert.throws(() => saveNotes(path.join(tmp(), "no", "such", "dir"), "hi"));
});

test("Notes sends the latest input immediately and flushes it synchronously on close (#320)", async () => {
  const vm=require("vm"),source=fs.readFileSync(path.join(__dirname,"../renderer/notch.js"),"utf8"),listeners={},saved=[];
  const nodes={notesText:{value:"latest"},notesErr:{},notesClear:{}};
  const context={$:id=>nodes[id],document:{activeElement:null},clearTimeout(){},window:{addEventListener:(n,f)=>listeners[n]=f,bridge:{onNotes(){},saveNotes:async text=>{saved.push(text);return {ok:true};},flushNotes:text=>{saved.push("flush:"+text);return {ok:true};}}}};
  const a=source.indexOf("// ---- notes:"),b=source.indexOf("window.bridge.onShelf",a);
  vm.runInNewContext(source.slice(a,b),context);
  await nodes.notesText.oninput();listeners.beforeunload({});assert.deepStrictEqual(saved,["latest","flush:latest"]);
});
