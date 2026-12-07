const path = require("path");
// Shared by notification icons and launching; unknown GUIDs use AppsFolder.
function knownFolderPath(aumid, env = process.env) {
  const match = String(aumid).match(/^(\{[0-9A-F-]+\})\\(.+)$/i);
  if (!match) return null;
  const folders = {
    "{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}": env.WINDIR && path.win32.join(env.WINDIR, "System32"),
    "{6D809377-6AF0-444B-8957-A3773F02200E}": env.ProgramFiles,
    "{7C5A40EF-A0FB-4BFC-874A-C0F2E0B9FA8E}": env["ProgramFiles(x86)"]
  };
  const folder = folders[match[1].toUpperCase()];
  if (!folder) return null;
  const root = path.win32.resolve(folder), full = path.win32.resolve(root, match[2]);
  return full.toLowerCase().startsWith(root.toLowerCase() + "\\") ? full : null;
}
module.exports = { knownFolderPath };
