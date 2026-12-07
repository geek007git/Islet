const test = require("node:test");
const assert = require("node:assert");
const { actionsOf } = require("../src/notifications");

test("actions: a protocol launch is the toast's own link, a text input means a reply", () => {
  const xml = '<toast launch="ms-phone:conv?id=1&amp;x=2" activationType="protocol"><visual/><actions><input id="reply" type="text"/><action content="Send" arguments="send" activationType="background"/></actions></toast>';
  assert.deepStrictEqual(actionsOf(xml), { link: "ms-phone:conv?id=1&x=2", reply: true });
});

test("actions: foreground (COM) launches and missing links give no link", () => {
  assert.deepStrictEqual(actionsOf('<toast launch="0|0|Default|0|https://x.test"><visual/></toast>'), { link: null, reply: false });
  assert.deepStrictEqual(actionsOf("<toast><visual/></toast>"), { link: null, reply: false });
  assert.deepStrictEqual(actionsOf(""), { link: null, reply: false });
});

test("actions: a link that isn't a scheme is refused, choice inputs aren't replies", () => {
  assert.strictEqual(actionsOf('<toast launch="just text" activationType="protocol"/>').link, null);
  assert.strictEqual(actionsOf('<toast><actions><input id="c" type="selection"/></actions></toast>').reply, false);
});

test("known-folder GUIDs use the right root and unknown or escaping paths fall back (#331)", () => {
  const {knownFolderPath}=require("../src/known-folders"), env={WINDIR:"C:\\Windows",ProgramFiles:"C:\\Program Files","ProgramFiles(x86)":"C:\\Program Files (x86)"};
  assert.strictEqual(knownFolderPath("{6d809377-6af0-444b-8957-a3773f02200e}\\Vendor\\app.exe",env),"C:\\Program Files\\Vendor\\app.exe");
  assert.strictEqual(knownFolderPath("{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\calc.exe",env),"C:\\Windows\\System32\\calc.exe");
  assert.strictEqual(knownFolderPath("{UNKNOWN}\\app.exe",env),null);
  assert.strictEqual(knownFolderPath("{6D809377-6AF0-444B-8957-A3773F02200E}\\..\\other.exe",env),null);
});
