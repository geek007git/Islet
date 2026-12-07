const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { loadLinks, saveLinks, clean } = require("../src/links");
const { lanAddress, safeName, freePath } = require("../src/phone-drop");

test("links keep only http(s) and name them after the host", () => {
  assert.deepStrictEqual(clean({ url: "https://www.github.com/x" }), { title: "github.com", url: "https://www.github.com/x" });
  assert.strictEqual(clean({ url: "javascript:alert(1)" }), null);
  assert.strictEqual(clean({ url: "file:///C:/x" }), null);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "links-"));
  saveLinks(dir, [{ url: "https://a.com" }, { url: "nope" }]);
  assert.deepStrictEqual(loadLinks(dir), [{ title: "a.com", url: "https://a.com/" }]);
});

test("phone drop picks a private LAN address and safe file names", () => {
  const ifaces = { lo: [{ family: "IPv4", internal: true, address: "127.0.0.1" }], vpn: [{ family: "IPv4", internal: false, address: "8.8.8.8" }], wifi: [{ family: "IPv4", internal: false, address: "192.168.1.20" }] };
  assert.strictEqual(lanAddress(ifaces), "192.168.1.20");
  assert.strictEqual(lanAddress({}), "");
  assert.strictEqual(safeName("../../evil.exe"), "evil.exe");
  assert.strictEqual(safeName('a<b>:"c".txt'), "a_b___c_.txt");
  assert.strictEqual(safeName(".."), "file");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "drop-"));
  fs.writeFileSync(path.join(dir, "a.txt"), "");
  assert.strictEqual(path.basename(freePath(dir, "a.txt")), "a (2).txt");
});

test("links: a failed save throws and keeps the stored list", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "islet-links-"));
  saveLinks(dir, [{ url: "https://a.com" }]);
  fs.mkdirSync(path.join(dir, "links.json.tmp"));
  assert.throws(() => saveLinks(dir, [{ url: "https://b.com" }]));
  assert.deepStrictEqual(loadLinks(dir).map(l => l.url), ["https://a.com/"]);
});

test("physical LAN adapters win regardless of enumeration order, virtual-only still works (#286)", () => {
  const ip=address=>[{family:"IPv4",internal:false,address}];
  const adapters={"vEthernet (WSL)":ip("172.23.240.1"),"Docker":ip("172.18.0.1"),"Wi-Fi":ip("192.168.1.4")};
  assert.strictEqual(lanAddress(adapters),"192.168.1.4");
  assert.strictEqual(lanAddress({"WireGuard VPN":ip("10.0.0.1"),"Ethernet":ip("192.168.0.4")}),"192.168.0.4");
  assert.strictEqual(lanAddress({"vEthernet (WSL)":ip("172.23.240.1")}),"172.23.240.1");
});
test("Phone drop reuses a tab key on reload and tells missing-key users to rescan (#314)", async () => {
  const vm=require("vm"),crypto=require("crypto"), html=require("../src/phone-drop").page();
  // This is the fixed generated fixture, not untrusted HTML to filter or sanitize.
  const start=html.indexOf("<script>"),end=html.indexOf("</script>",start);
  assert.ok(start>=0 && end>start,"generated fixture has its expected script markers");
  const script=html.slice(start+"<script>".length,end);
  const saved=new Map(), requests=[];
  const open=hash=>{
    const nodes={s:{textContent:""},f:{},files:{append(){}}};
    const context={location:{hash,pathname:"/session/",href:"http://pc/session/"},history:{replaceState(){}},sessionStorage:{getItem:k=>saved.get(k),setItem:(k,v)=>saved.set(k,v)},TextEncoder,URL,Uint8Array,Uint32Array,DataView,crypto:crypto.webcrypto,document:{getElementById:id=>nodes[id]},fetch:async (url,opts)=>{requests.push({url:String(url),opts});return {ok:true,json:async()=>[]};},setTimeout};
    vm.runInNewContext(script,context);return nodes;
  };
  const key="a".repeat(64); open("#"+key); await new Promise(r=>setImmediate(r));
  open(""); await new Promise(r=>setImmediate(r)); assert.strictEqual(requests.length,2);
  assert.ok(requests.every(r=>!r.url.includes(key) && r.opts.headers["X-Islet-Proof"]));
  saved.clear(); const empty=open(""); assert.match(empty.s.textContent,/Scan the QR code again/); assert.ok(empty.f.disabled);
});
