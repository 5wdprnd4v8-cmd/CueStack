const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("electronAPI", {
  runtimeMessage: (message) => ipcRenderer.invoke("runtime-message", message),
  panelAction: (action) => ipcRenderer.invoke("panel-action", action),
  listDisplays: () => ipcRenderer.invoke("list-displays"),
  onRuntimeBroadcast: (callback) => {
    const handler = (_event, message) => callback(message);
    ipcRenderer.on("runtime-broadcast", handler);
    return () => ipcRenderer.removeListener("runtime-broadcast", handler);
  },
  onSetOpacity: (callback) => {
    const handler = (_event, opacity) => callback(opacity);
    ipcRenderer.on("set-opacity", handler);
    return () => ipcRenderer.removeListener("set-opacity", handler);
  },
});

contextBridge.exposeInMainWorld("chrome", {
  runtime: {
    sendMessage: (message, callback) => {
      ipcRenderer.invoke("runtime-message", message).then((result) => {
        if (typeof callback === "function") callback(result);
      });
      return true;
    },
    onMessage: {
      addListener: (callback) => {
        ipcRenderer.on("runtime-broadcast", (_event, message) => callback(message));
      },
      removeListener: (callback) => {
        ipcRenderer.removeListener("runtime-broadcast", callback);
      },
    },
  },
});
