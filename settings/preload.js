const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("settings", {
  load: () => ipcRenderer.invoke("settings:load"),
  save: values => ipcRenderer.invoke("settings:save", values),
  saveSync: values => ipcRenderer.sendSync("settings:saveSync", values),
  pickPet: () => ipcRenderer.invoke("settings:pickPet"),
  clearPet: () => ipcRenderer.invoke("settings:clearPet"),
  useDoudou: () => ipcRenderer.invoke("settings:useBuiltinPet", "doudou"),
  themeCode: () => ipcRenderer.invoke("settings:themeCode"),
  themeApply: code => ipcRenderer.invoke("settings:themeApply", code),
});
