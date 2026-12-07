const test = require("node:test");
const assert = require("node:assert");
const path = require("path");
const fs = require("fs");
const os = require("os");
const { score, rank, appsFromLinks, appsFromStartApps, scanFiles, withFiles, COMMANDS } = require("../src/search");

test("scores exact, prefix, word prefix, substring and in-order letters in that order", () => {
  const s = ["chrome", "chrome browser", "google chrome", "mychromebook", "chm"].map(t => score("chrome", t));
  assert.deepStrictEqual(s.slice(0, 4), [100, 90, 75, 60]);
  assert.strictEqual(score("cme", "chrome"), 40);
  assert.strictEqual(score("zzz", "chrome"), 0);
  assert.strictEqual(score("", "chrome"), 0);
});

test("matching ignores case and surrounding spaces", () => {
  assert.strictEqual(score("  CHROME ", "Chrome"), 100);
});

test("rank puts better matches first and keeps the order of equal ones", () => {
  const items = [{ title: "Notepad" }, { title: "Note" }, { title: "Keynote" }, { title: "Terminal" }];
  assert.deepStrictEqual(rank("note", items).map(i => i.title), ["Note", "Notepad", "Keynote"]);
  assert.deepStrictEqual(rank("not", [{ title: "Notes A" }, { title: "Notes B" }]).map(i => i.title), ["Notes A", "Notes B"]);
});

test("keywords find an item a little below a title match", () => {
  const found = rank("bluetooth", COMMANDS).map(i => i.id);
  assert.ok(found.includes("bluetooth-settings") && found.includes("bluetooth-toggle"));
  assert.deepStrictEqual(rank("wifi", COMMANDS).map(i => i.id).slice(0, 2).sort(), ["wifi-settings", "wifi-toggle"]);
  assert.ok(rank("volume", COMMANDS).some(i => i.id === "sound-settings"));
});

test("rank returns at most the limit, and nothing for an empty query", () => {
  const items = Array.from({ length: 20 }, (_, i) => ({ title: "App " + i }));
  assert.strictEqual(rank("app", items, 5).length, 5);
  assert.deepStrictEqual(rank("", items), []);
});

test("app list drops uninstallers and help links and keeps one per name", () => {
  const p = n => path.join("C:", "Start", n);
  const apps = appsFromLinks([p("Chrome.lnk"), p("Uninstall Chrome.lnk"), p("chrome.lnk"), p("Git Documentation.lnk"), p("Notepad.lnk"), p("Help.lnk")]);
  assert.deepStrictEqual(apps.map(a => a.name), ["Chrome", "Notepad"]);
  assert.strictEqual(apps[0].file, p("Chrome.lnk"));
});

test("every command opens something, toggles a radio or opens Islet", () => {
  for (const c of COMMANDS) assert.ok(c.uri || c.radio || c.islet, c.id);
  assert.strictEqual(new Set(COMMANDS.map(c => c.id)).size, COMMANDS.length);
});

test("letters in order only count when they are close together", () => {
  assert.strictEqual(score("chrm", "google chrome") > 0, true);
  assert.strictEqual(score("wifi", "windows defender firewall with advanced security"), 0);
  assert.strictEqual(score("ab", "a big banana"), 0); // two letters are too loose to guess
});

test("a later close fuzzy match survives an earlier distant partial match (#281)", () => {
  for (const title of ["very long prefix then acrobat", "a very long prefix then acrobat", "ac very long prefix then acrobat"]) {
    assert.strictEqual(score("acbt", title), 40, title);
    assert.deepStrictEqual(rank("acbt", [{ title }]), [{ title }]);
  }
  assert.strictEqual(score("acbt", "a very long c then b then t"), 0);
  assert.strictEqual(score("aab", "a very long prefix then axab"), 40);
  assert.strictEqual(score("aab", "ab"), 0, "one letter cannot match twice");
});

test("Start apps keep Store apps, drop junk and bad rows, and handle a single app", () => {
  const apps = appsFromStartApps([{ Name: "Notepad", AppID: "Microsoft.WindowsNotepad_8wekyb3d8bbwe!App" }, { Name: "Uninstall Foo", AppID: "x" }, { Name: "notepad", AppID: "y" }, { Name: "", AppID: "z" }, null, { Name: "Calculator" }]);
  assert.deepStrictEqual(apps, [{ name: "Notepad", appId: "Microsoft.WindowsNotepad_8wekyb3d8bbwe!App" }]);
  assert.deepStrictEqual(appsFromStartApps({ Name: "Paint", AppID: "p" }), [{ name: "Paint", appId: "p" }]);
});

test("scanFiles lists files and folders, skips hidden and bulky ones, and respects depth", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "islet-files-"));
  try {
    fs.mkdirSync(path.join(root, "Projects", "deep", "deeper", "deepest", "toolow"), { recursive: true });
    fs.mkdirSync(path.join(root, "node_modules", "pkg"), { recursive: true });
    fs.mkdirSync(path.join(root, ".git"));
    fs.writeFileSync(path.join(root, "report.docx"), "");
    fs.writeFileSync(path.join(root, ".secret"), "");
    fs.writeFileSync(path.join(root, "node_modules", "pkg", "x.js"), "");
    fs.writeFileSync(path.join(root, "Projects", "deep", "deeper", "deepest", "toolow", "gone.txt"), "");
    const files = await scanFiles([root], { depth: 3 });
    const names = files.map(f => f.title);
    assert.ok(names.includes("report.docx") && names.includes("Projects") && names.includes("node_modules"));
    assert.ok(!names.includes(".secret") && !names.includes(".git") && !names.includes("x.js"), "hidden and bulky folders are not entered");
    assert.ok(!names.includes("gone.txt"), "deeper than depth is left out");
    const doc = files.find(f => f.title === "report.docx");
    assert.deepStrictEqual({ kind: doc.kind, sub: doc.sub, path: doc.path }, { kind: "file", sub: root, path: path.join(root, "report.docx") });
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("scanFiles stops at max and survives a missing folder", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "islet-files-"));
  try {
    for (let i = 0; i < 10; i++) fs.writeFileSync(path.join(root, "f" + i), "");
    assert.strictEqual((await scanFiles([root], { max: 4 })).length, 4);
    assert.deepStrictEqual(await scanFiles([path.join(root, "nope")]), []);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("a few file matches go after the other results and never push out more than three", () => {
  const top = Array.from({ length: 8 }, (_, i) => ({ id: "a" + i }));
  const files = Array.from({ length: 4 }, (_, i) => ({ id: "f" + i }));
  assert.deepStrictEqual(withFiles(top, files).map(r => r.id), ["a0", "a1", "a2", "a3", "a4", "f0", "f1", "f2"]);
  assert.deepStrictEqual(withFiles([{ id: "a0" }], []).map(r => r.id), ["a0"]);
  assert.deepStrictEqual(withFiles([{ id: "a0" }], [{ id: "f0" }]).map(r => r.id), ["a0", "f0"]);
});

test("a minimum score keeps loose letter matches out", () => {
  const items = [{ title: "swift-build-resolver.md" }, { title: "wifi-notes.txt" }, { title: "my-wifi" }];
  assert.deepStrictEqual(rank("wifi", items, 8, 60).map(i => i.title), ["wifi-notes.txt", "my-wifi"]);
  assert.strictEqual(rank("wifi", items).length, 3);
});

test("Start Menu links can be indexed asynchronously (#338)", async () => {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"islet-menu-"));
  try {
    fs.mkdirSync(path.join(root,"Apps")); fs.writeFileSync(path.join(root,"Apps","Caf\u00e9.lnk"),"");
    const result=await require("../src/search").scanStartMenuAsync([root]);
    assert.deepStrictEqual(result.map(a=>a.name),["Caf\u00e9"]);
  } finally { fs.rmSync(root,{recursive:true,force:true}); }
});
{
const vm = require("vm");
const source=fs.readFileSync(path.join(__dirname,"../src/main.js"),"utf8");
test("search reads notes and snippets once and updates memory only after successful saves (#338)", () => {
  let reads=0;
  const context={loadNotes:()=>{reads++;return "notes";},saveNotes:(dir,t)=>{if(t==="fail")throw Error("disk");return t;},app:{getPath:()=>"dir"},devTools:{loadSnippets:()=>{reads++;return [];},saveSnippets:(dir,x)=>x}};
  const start=source.indexOf("let notesText = null"), end=source.indexOf("const saveResult",start);
  vm.runInNewContext(source.slice(start,end)+'; globalThis.api={notesValue,snippetsValue,storeNotes,storeSnippets}',context);
  for(let i=0;i<10;i++){ context.api.notesValue(); context.api.snippetsValue(); }
  assert.strictEqual(reads,2); context.api.storeNotes("new"); assert.strictEqual(context.api.notesValue(),"new");
  assert.throws(()=>context.api.storeNotes("fail")); assert.strictEqual(context.api.notesValue(),"new");
});
test("closing search releases keyboard focus and the default hotkey leaves Alt+Space free (#316, #332)", () => {
  const handlers={}, keys=[], context={ipcMain:{on:(n,f)=>handlers[n]=f},win:{isDestroyed:()=>false,blur:()=>keys.push("blur"),setIgnoreMouseEvents(){},show(){},focus(){}},send(){},config:{universalSearch:true},globalShortcut:{register:k=>{keys.push(k);return true;},unregister(){}},console};
  const start=source.indexOf("let searchFocused = false"),end=source.indexOf("// ---- file shelf:",start);
  vm.runInNewContext(source.slice(start,end)+'; openSearch(); applySearchHotkey();',context);
  handlers.closeSearch(); assert.deepStrictEqual(keys,["Control+Alt+Space","blur"]);
});
test("Enter waits for the current search and preserves an existing arrow selection (#315)", async () => {
  const renderer=fs.readFileSync(path.join(__dirname,"../renderer/notch.js"),"utf8"), requests=[], opened=[];
  const nodes={searchInput:{value:"n"},searchEmpty:{},searchList:{replaceChildren(){}}};
  const context={$:id=>nodes[id],openPanel:"searchPanel",showPanel(){},setOpen(){},PANELS:[],document:{createElement:()=>({setAttribute(){},append(){}})},window:{bridge:{search:q=>new Promise(resolve=>requests.push({q,resolve})),searchRun:id=>opened.push(id)}}};
  const start=renderer.indexOf("let searchHits = []"),end=renderer.indexOf("window.bridge.onSearch(",start);
  vm.runInNewContext(renderer.slice(start,end),context);
  nodes.searchInput.oninput(); nodes.searchInput.value="note"; nodes.searchInput.oninput();
  const enter=nodes.searchInput.onkeydown({key:"Enter",preventDefault(){}});
  requests[0].resolve([{id:"old",title:"old"}]); await new Promise(r=>setImmediate(r)); assert.deepStrictEqual(opened,[]);
  requests[1].resolve([{id:"right",title:"Notes"},{id:"second",title:"Notebook"}]); await enter; assert.deepStrictEqual(opened,["right"]);
  await nodes.searchInput.onkeydown({key:"ArrowDown",preventDefault(){}});
  await nodes.searchInput.onkeydown({key:"Enter",preventDefault(){}}); assert.deepStrictEqual(opened,["right","second"]);
});
test("GitHub services return stop functions that are used on settings changes (#336)", () => {
  const stopped=[],started=[],context={config:{githubNotify:true,githubLive:true},githubNotify:{start:()=>{started.push("notifications");return ()=>stopped.push("notifications");}},ghActivity:{start:()=>{started.push("live");return ()=>stopped.push("live");}},knownCwds:new Set(),send(){}};
  const start=source.indexOf("let stopGithubNotify"),end=source.indexOf("let applied = null",start);
  vm.runInNewContext(source.slice(start,end)+'; globalThis.start = startGithubServices',context);
  context.start(); context.config.githubNotify=false; context.config.githubLive=false; context.start();
  assert.deepStrictEqual(started,["notifications","live"]); assert.deepStrictEqual(stopped,["notifications","live"]);
});
}
