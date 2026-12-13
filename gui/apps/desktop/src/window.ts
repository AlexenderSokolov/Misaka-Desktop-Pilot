import { BrowserWindow, dialog, ipcMain, nativeImage, shell, type IpcMainInvokeEvent } from "electron";
import { basename, join } from "node:path";
import { allowedDownloadName } from "./download.js";
import type { DesktopState } from "./state.js";
import type { ManagedService } from "./service-process.js";

export const icon = () => nativeImage.createFromPath(join(__dirname, "../build/brand-icon.png"));

const statusPage = (message: string) => "data:text/html;charset=utf-8," + encodeURIComponent(`<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>Misaka</title>
<meta http-equiv="Content-Security-Policy" content="default-src 'none';style-src 'unsafe-inline';base-uri 'none'">
<style>
body{display:grid;place-content:center;min-height:100vh;margin:0;background:#191a1e;color:#f1f1f4;font:16px/1.7 'Segoe UI Variable Text',system-ui,'Microsoft YaHei UI',sans-serif}
main{text-align:center;max-width:32em;padding:2em}h1{font-weight:550;font-size:30px;letter-spacing:-1px;margin:0}
p{color:#c3c4cd}progress{accent-color:#c93560;width:160px;height:6px}
</style></head><body><main><h1>Misaka-Agent</h1><p>${message}</p><progress aria-label="加载中"></progress></main></body></html>`);

function trustedDocument(url: string, origin?: string) {
  if (!origin) return false;
  try {
    const target = new URL(url);
    return target.origin === origin && target.pathname === "/" && !target.username && !target.password;
  } catch { return false; }
}

export function createWindow(
  external: boolean,
  current: () => ManagedService | undefined,
  state: () => DesktopState | undefined
) {
  let origin: string | undefined;
  let splash: string | undefined;
  const overlay = process.platform === "win32" && !external;
  const controls = (theme?: string) => ({
    color: "#00000000", height: 38, symbolColor: theme?.endsWith("light") ? "#202126" : "#eeeff1"
  });
  const win = new BrowserWindow({
    autoHideMenuBar: true,
    ...(overlay ? { titleBarStyle: "hidden" as const, titleBarOverlay: controls() } : {}),
    title: "Misaka", icon: icon(), width: 1320, height: 840, minWidth: 420, minHeight: 500,
    backgroundColor: "#191a1e",
    webPreferences: {
      partition: "misaka-session", sandbox: true, contextIsolation: true, nodeIntegration: false,
      webSecurity: true, webviewTag: false, allowRunningInsecureContent: false,
      navigateOnDragDrop: false, spellcheck: false,
      preload: external ? undefined : join(__dirname, "preload.js")
    }
  });
  const contents = win.webContents;
  const session = contents.session;
  session.setPermissionCheckHandler((_wc, permission) => permission === "clipboard-sanitized-write");
  session.setPermissionRequestHandler((_wc, permission, callback) => callback(permission === "clipboard-sanitized-write"));
  session.webRequest.onBeforeRequest(({ url, resourceType }, callback) => {
    let allowed = false;
    if (resourceType === "mainFrame") {
      allowed = url === splash || trustedDocument(url, origin);
    } else if (origin && resourceType !== "subFrame") {
      allowed = url.startsWith(origin + "/") || url.startsWith("blob:" + origin + "/")
        || (resourceType === "image" && url.startsWith("data:image/"));
    }
    callback({ cancel: !allowed });
  });
  session.on("will-download", (event, item, source) => {
    const name = basename(item.getFilename());
    const allowed = origin && source === contents && trustedDocument(contents.getURL(), origin)
      && (item.getURL().startsWith("blob:" + origin + "/") || item.getURL().startsWith(origin + "/api/"));
    if (!allowed || !allowedDownloadName(name)) {
      event.preventDefault();
      return;
    }
    item.setSaveDialogOptions({ title: "保存研究成果", defaultPath: name, properties: ["showOverwriteConfirmation"] });
  });

  async function externalLink(url: string) {
    if (!trustedDocument(contents.getURL(), origin)) return;
    let target: URL;
    try { target = new URL(url); } catch { return; }
    if (!["https:", "http:"].includes(target.protocol) || target.username || target.password
        || target.origin === origin || target.href.length > 2048) return;
    const result = await dialog.showMessageBox(win, {
      type: "question", message: "在系统浏览器中访问外部链接？", detail: target.href,
      buttons: ["取消", "打开链接"], defaultId: 0, cancelId: 0
    });
    if (result.response === 1) await shell.openExternal(target.href);
  }
  contents.setWindowOpenHandler(({ url }) => {
    void externalLink(url).catch(() => {});
    return { action: "deny" };
  });
  contents.on("will-frame-navigate", event => {
    if (event.isMainFrame && trustedDocument(event.url, origin)) return;
    event.preventDefault();
    if (event.isMainFrame) void externalLink(event.url).catch(() => {});
  });
  contents.on("will-redirect", event => event.preventDefault());
  contents.on("will-attach-webview", event => event.preventDefault());

  if (!external) {
    function authorize(event: IpcMainInvokeEvent) {
      const service = current();
      if (!service || origin !== service.origin || event.sender !== contents
          || event.senderFrame !== contents.mainFrame || !trustedDocument(event.senderFrame.url, origin)) {
        throw new Error("此操作仅限当前 Misaka 窗口。");
      }
      return service;
    }
    function authorizedState(event: IpcMainInvokeEvent) {
      authorize(event);
      const cache = state();
      if (!cache) throw new Error("本机草稿暂不可用。");
      return cache;
    }
    ipcMain.handle("misaka:load-state", event => {
      const entries = authorizedState(event).load();
      if (overlay) win.setTitleBarOverlay(controls(entries["misaka:theme"]));
      return entries;
    });
    ipcMain.handle("misaka:save-state", (event, key, value) => {
      authorizedState(event).save(key, value);
      if (overlay && key === "misaka:theme") win.setTitleBarOverlay(controls(value));
    });
    ipcMain.handle("misaka:pair", event => authorize(event).getPairCode());
    ipcMain.handle("misaka:browser", event => shell.openExternal(authorize(event).origin));
    ipcMain.handle("misaka:directory", async event => {
      const service = authorize(event);
      const selection = await dialog.showOpenDialog(win, {
        title: "选择项目目录", properties: ["openDirectory", "createDirectory"]
      });
      if (selection.canceled || !selection.filePaths[0] || service !== authorize(event)) return null;
      try { return await service.pickDirectory(selection.filePaths[0]); }
      catch {
        await dialog.showMessageBox(win, {
          type: "warning", message: "无法使用这个项目目录",
          detail: "请选择单独的本地文件夹，并检查读写权限。请避开整个用户目录、磁盘根目录和链接。"
        });
        return null;
      }
    });
  }
  return {
    win,
    async status(message: string) {
      origin = undefined;
      splash = statusPage(message);
      await win.loadURL(splash);
      if (!win.isVisible()) win.show();
    },
    async showApp(url: string) {
      origin = url;
      splash = undefined;
      await win.loadURL(url + "/");
    }
  };
}
