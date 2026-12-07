const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const source = fs.readFileSync(path.join(__dirname, "../src/main.js"), "utf8");
const start = source.indexOf("// ---- file shelf:");
const end = source.indexOf("// ---- phone drop:", start);
const piece = source.slice(start, end);

function setup(existing = []) {
  const handlers = new Map(), writes = [], sent = [], drags = [];
  const files = new Set(existing);
  const icon = { isEmpty: () => false, toDataURL: () => "data:image/png;base64,a" };
  const context = {
    fs: {
      existsSync: p => files.has(p),
      writeFileSync: (p, text) => writes.push([p, text]),
    },
    path,
    app: {
      getPath: () => "C:/profile",
      getFileIcon: async () => icon,
    },
    readShelf: () => [],
    send: (channel, value) => sent.push([channel, structuredClone(value)]),
    ipcMain: { on: (name, fn) => handlers.set(name, fn) },
    dialog: { showOpenDialog: async () => ({ canceled: true, filePaths: [] }) },
    shell: { showItemInFolder() {} },
    nativeImage: { createFromDataURL: () => icon },
    EMPTY_PNG: "data:image/png;base64,empty",
    console,
    Set,
    Map,
  };
  vm.runInNewContext(`${piece}; globalThis.shelfApi = { shelfAdd, saveShelf, loadShelf };`, context);
  const emit = (name, ...args) => handlers.get(name)({ sender: { startDrag: value => drags.push(value) } }, ...args);
  return { ...context.shelfApi, emit, writes, sent, drags, files, context };
}

test("Shelf add ignores missing and duplicate paths and persists the result", async () => {
  const shelf = setup(["C:/a.txt", "C:/b.txt"]);
  await shelf.shelfAdd(["C:/a.txt", "C:/missing.txt", "C:/a.txt", "C:/b.txt"]);
  assert.deepStrictEqual(JSON.parse(shelf.writes.at(-1)[1]), ["C:/a.txt", "C:/b.txt"]);
  assert.deepStrictEqual(shelf.sent.at(-1)[1].map(f => f.name), ["a.txt", "b.txt"]);
});

test("Shelf keeps only the twelve most recently added files", async () => {
  const paths = Array.from({ length: 14 }, (_, i) => `C:/file-${i}.txt`);
  const shelf = setup(paths);
  await shelf.shelfAdd(paths);
  assert.deepStrictEqual(JSON.parse(shelf.writes.at(-1)[1]), paths.slice(-12));
});

test("Shelf removal updates storage and blocks drag-out for removed paths", async () => {
  const shelf = setup(["C:/keep.txt", "C:/remove.txt"]);
  await shelf.shelfAdd(["C:/keep.txt", "C:/remove.txt"]);
  shelf.emit("shelfRemove", "C:/remove.txt");
  shelf.emit("shelfDrag", "C:/remove.txt");
  shelf.emit("shelfDrag", "C:/keep.txt");
  assert.deepStrictEqual(JSON.parse(shelf.writes.at(-1)[1]), ["C:/keep.txt"]);
  assert.strictEqual(shelf.drags.length, 1);
  assert.strictEqual(shelf.drags[0].file, "C:/keep.txt");
});

test("shelf overflow names the dropped entries and keeps originals (#317)", async () => {
  const paths = Array.from({length:14}, (_,i) => "C:/"+i+".txt"), s=setup(paths);
  await s.shelfAdd(paths); assert.match(s.sent.find(x=>x[0]==="shelfNotice")[1], /removed 2/);
  assert.strictEqual(s.files.size,14);
});
test("shelf retains offline-drive paths and prunes deleted files on present drives (#318)", async () => {
  const s=setup(["C:/", "C:/keep.txt", "E:/offline.txt"]);
  await s.shelfAdd(["C:/keep.txt", "E:/offline.txt"]);
  s.files.delete("E:/offline.txt"); s.saveShelf();
  assert.ok(JSON.parse(s.writes.at(-1)[1]).includes("E:/offline.txt"));
  assert.ok(s.sent.at(-1)[1].find(f=>f.path==="E:/offline.txt").unavailable);
  s.files.add("E:/"); s.saveShelf();
  assert.ok(!JSON.parse(s.writes.at(-1)[1]).includes("E:/offline.txt"));
  s.context.readShelf=()=>["E:/later.txt"]; s.files.delete("E:/");
  await s.loadShelf(); assert.deepStrictEqual(JSON.parse(s.writes.at(-1)[1]), ["E:/later.txt"]);
});

test("dropping more files than fit reports the retained addition count (#317)", async () => {
  const paths=Array.from({length:20},(_,i)=>"C:/"+i+".txt"),s=setup(paths);await s.shelfAdd(paths);
  assert.ok(s.sent.some(([ch,msg])=>ch==="shelfNotice" && /Added 12 of 20/.test(msg)));
});
