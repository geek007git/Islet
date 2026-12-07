// Honour the clipboard privacy markers used by password managers and Windows.
async function privateCopy(clipboard) {
  if (await clipboard.has("ExcludeClipboardContentFromMonitorProcessing")) return true;
  for (const format of ["CanIncludeInClipboardHistory", "CanUploadToCloudClipboard"]) {
    if (!await clipboard.has(format)) continue;
    const value = await clipboard.readBuffer(format);
    if (value.length < 4 || value.readUInt32LE(0) === 0) return true;
  }
  return false;
}
module.exports = { privateCopy };
