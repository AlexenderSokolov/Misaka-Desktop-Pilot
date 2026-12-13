import { contextBridge, ipcRenderer } from "electron";

// The startup screen gets no native APIs. The main process also authenticates
// the WebContents, top-level frame and current service origin on every call.
if (process.isMainFrame && location.protocol === "http:" && location.hostname === "127.0.0.1") {
  contextBridge.exposeInMainWorld("misakaDesktop", {
    loadState: (): Promise<Record<string, string>> => ipcRenderer.invoke("misaka:load-state"),
    saveState: (key: string, value: string): Promise<void> => ipcRenderer.invoke("misaka:save-state", key, value),
    getPairCode: (): Promise<string> => ipcRenderer.invoke("misaka:pair"),
    chooseDirectory: (): Promise<string | null> => ipcRenderer.invoke("misaka:directory"),
    openBrowser: (): Promise<void> => ipcRenderer.invoke("misaka:browser")
  });
}
