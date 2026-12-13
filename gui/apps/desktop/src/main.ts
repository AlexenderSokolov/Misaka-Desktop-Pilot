import { app, dialog, Menu, safeStorage, shell, Tray } from "electron";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { Worker } from "node:worker_threads";
import { developmentBundle, verifyBundle, type VerifiedBundle } from "./bundle.js";
import { diagnosticText, guidance, type Stage } from "./diagnostics.js";
import { requestExit } from "./lifecycle.js";
import { selectProfile, singleInstance } from "./profile.js";
import { probeBundledTools, startManagedService, validateOrigin, type ManagedService } from "./service-process.js";
import { DesktopState, protectedStorage } from "./state.js";
import { migrateProfile, openVersion } from "./upgrade.js";
import { createWindow, icon } from "./window.js";

app.setName("Misaka");
if (app.isPackaged && process.platform === "linux" && app.commandLine.hasSwitch("no-sandbox")) {
  console.error("Misaka requires the Chromium sandbox.");
  app.exit(2);
}
const guiVersion = app.isPackaged
  ? JSON.parse(readFileSync(join(app.getAppPath(), "package.json"), "utf8")).misakaGuiVersion
  : app.getVersion();
app.setAppUserModelId("studio.luciole.misaka.desktop");
const probe = process.argv.includes("--misaka-verify-install");
const external = !app.isPackaged && !probe ? process.env.MISAKA_DEV_ORIGIN : undefined;
// Remove the key from the environment before creating Chromium renderers,
// diagnostic workers or a system browser. Only the owned service receives it.
const stepApi = !probe && !external ? process.env.STEP_5_API : undefined;
delete process.env.STEP_5_API;
const probeDir = probe ? mkdtempSync(join(tmpdir(), "misaka-check-")) : undefined;
const testHome = !app.isPackaged ? process.env.MISAKA_HOME : undefined;
if (probeDir || !app.isPackaged) {
  const home = probeDir ?? testHome;
  if (!home || !isAbsolute(home)) {
    console.error("Development mode requires an absolute, isolated MISAKA_HOME.");
    app.exit(2);
  } else {
    const profile = join(home, "desktop-profile");
    mkdirSync(profile, { recursive: true, mode: 0o700 });
    app.setPath("userData", profile);
  }
}

let service: ManagedService | undefined;
let opening: Promise<ManagedService> | undefined;
let state: DesktopState | undefined;
let view: ReturnType<typeof createWindow> | undefined;
let tray: Tray | undefined;
let starting = false;
let closing = false;
let quitting = false;
let reporting = false;
const cancellation = new AbortController();

async function loadBundle(): Promise<VerifiedBundle> {
  if (!app.isPackaged) {
    return developmentBundle(process.env.MISAKA_DEV_AGENT_DIR ?? "",
      process.env.MISAKA_DEV_UI_DIR ?? resolve(__dirname, "../../web/dist"));
  }
  const input = {
    resources: process.resourcesPath, guiVersion,
    manifest: JSON.parse(readFileSync(join(__dirname, "bundle.json"), "utf8")),
    platform: process.platform, arch: process.arch
  };
  if (input.manifest.agentVersion !== app.getVersion()) throw new Error("integrity");
  // The runtime may contain tens of thousands of files. Keep the splash responsive.
  return new Promise((resolve, reject) => {
    const worker = new Worker(join(__dirname, "verify-worker.js"), { workerData: input });
    worker.once("message", resolve);
    worker.once("error", error => {
      // Some Electron builds don't resolve worker entrypoints inside asar.
      if ((error as NodeJS.ErrnoException).code !== "MODULE_NOT_FOUND") return reject(error);
      try { resolve(verifyBundle(input)); } catch { reject(new Error("integrity")); }
    });
    worker.once("exit", code => { if (code !== 0) reject(new Error("integrity")); });
  });
}

// Installer mode must never touch user profiles, launch a model or update app shortcuts.
async function verifyInstall(root: string) {
  let ok = false;
  let child: ManagedService | undefined;
  try {
    const bundle = await loadBundle();
    await probeBundledTools(bundle, root);
    child = await startManagedService(bundle, { home: join(root, "agent"), probe: true });
    const response = await fetch(child.origin + "/", { redirect: "error", signal: AbortSignal.timeout(8000) });
    ok = response.ok && (await response.text()).length > 0 && (await child.activity()) === 0;
  } catch { ok = false; }
  finally {
    try { await child?.shutdown(); } catch { ok = false; }
    try { rmSync(root, { recursive: true, force: true }); } catch { /* Windows may retain a Chromium lock until exit. */ }
    app.exit(ok ? 0 : 1);
  }
}

function reveal() {
  const win = view?.win;
  if (!win || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function background() {
  if (!tray) {
    tray = new Tray(icon().resize({ width: 24, height: 24 }));
    tray.setToolTip("Misaka · 任务在后台运行");
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: "打开 Misaka", click: reveal },
      { label: "退出…", click: () => void closeApp() }
    ]));
    tray.on("click", reveal);
  }
  view?.win.hide();
}

async function closeApp() {
  if (closing || quitting) return;
  closing = true;
  try {
    if (!service && opening) {
      cancellation.abort();
      await opening.catch(() => {});
    }
    const owned = service;
    if (owned && view) {
      const result = await requestExit(owned, async active => {
        const { response } = await dialog.showMessageBox(view!.win, {
          type: "question", message: `仍有 ${active} 项任务在运行`,
          detail: "留在后台时，可通过系统托盘或重新打开 Misaka 返回。停止并退出会同时影响浏览器里的任务。",
          buttons: ["留在后台", "停止任务并退出", "返回"], defaultId: 2, cancelId: 2
        });
        return response === 0 ? "background" : response === 1 ? "stop" : "cancel";
      });
      if (result === "cancel") { reveal(); return; }
      if (result === "background") { background(); return; }
      if (result === "unconfirmed" || service !== owned) throw new Error("busy");
    }
    await owned?.shutdown();
    cancellation.abort();
    quitting = true;
    tray?.destroy();
    app.quit();
  } catch {
    reveal();
    await dialog.showMessageBox({ type: "warning", title: "Misaka", message: guidance.shutdown });
  } finally { closing = false; }
}

async function saveDiagnostics(stage: Stage) {
  const { filePath } = await dialog.showSaveDialog({
    title: "导出诊断信息", defaultPath: "Misaka-diagnostics.json",
    filters: [{ name: "诊断报告", extensions: ["json"] }], properties: ["showOverwriteConfirmation"]
  });
  if (!filePath) return;
  try { writeFileSync(filePath, diagnosticText(stage, app.getVersion()), { mode: 0o600 }); }
  catch { dialog.showErrorBox("Misaka", "无法保存诊断，请尝试其他位置。"); }
}

async function recover(stage: Stage) {
  if (reporting || closing || quitting || !view) return;
  reporting = true;
  reveal();
  try {
    await view.status(guidance[stage]).catch(() => {});
    while (!quitting) {
      const { response } = await dialog.showMessageBox(view.win, {
        type: "warning", message: guidance[stage],
        detail: "诊断只记录启动阶段、平台和版本，不包含个人路径、凭据或研究内容。",
        buttons: ["重试", "导出诊断", "退出"], defaultId: 0, cancelId: 2
      });
      if (response === 0) break;
      if (response === 1) await saveDiagnostics(stage);
      if (response === 2) { await closeApp(); if (quitting) return; }
    }
  } finally { reporting = false; }
  if (!quitting) await boot();
}

async function boot() {
  if (starting || reporting || closing || quitting || !view) return;
  starting = true;
  let stage: Stage = "window";
  try {
    await view.status("正在核对本机文件…");
    if (external) {
      await view.showApp(validateOrigin(external));
      return;
    }
    if (!service) {
      stage = "integrity";
      const bundle = await loadBundle();
      const home = selectProfile(app.isPackaged, app.getPath("userData"), testHome);
      const start = async () => {
        cancellation.signal.throwIfAborted();
        stage = "boot";
        await view!.status("正在启动本机研究服务…");
        return startManagedService(bundle, { home, signal: cancellation.signal, stepApi });
      };
      stage = "migration";
      opening = bundle.buildId ? openVersion(home, bundle.buildId, {
        start, stop: owned => owned.shutdown(),
        async confirmRestore() {
          const { response } = await dialog.showMessageBox(view!.win, {
            type: "question", message: "打开与这个版本配套的历史数据？",
            detail: "当前数据将另存为备份。两个版本的草稿不会自动合并。选择取消会退出本次启动。",
            buttons: ["取消", "备份当前数据并恢复"], defaultId: 0, cancelId: 0
          });
          return response === 1;
        },
        async migrate(source, candidate) {
          await view!.status("正在副本中核对项目和研究记录…");
          cancellation.signal.throwIfAborted();
          await migrateProfile(bundle, home, source, candidate);
          cancellation.signal.throwIfAborted();
          const check = await startManagedService(bundle, { home: candidate, probe: true, signal: cancellation.signal });
          try {
            if (await check.activity() !== 0) throw new Error("migration");
          } finally { await check.shutdown(); }
          cancellation.signal.throwIfAborted();
        }
      }) : start();
      const owned = await opening;
      service = owned;
      void owned.exited.then(() => {
        if (service !== owned) return;
        service = undefined;
        state = undefined;
        if (!closing && !quitting) void recover("offline");
      });
      const codec = app.isPackaged || process.platform === "win32"
        ? protectedStorage(safeStorage, process.platform) : undefined;
      state = new DesktopState(app.isPackaged ? home : app.getPath("userData"), home, codec);
      if (codec === null) {
        await dialog.showMessageBox(view.win, { type: "warning", message: "系统密钥存储不可用",
          detail: "本次未发送的草稿、排队内容和界面偏好仅保存在内存中，退出后会丢失。请先另存草稿，解锁系统密钥存储后重启。已有加密文件仍会保留。"
        });
      }
    }
    stage = "window";
    await view.showApp(service.origin);
    return;
  } catch (error) {
    if (error instanceof Error && error.message === "restore") {
      await closeApp();
      return;
    }
    if (error instanceof Error && (error.message === "incompatible" || error.message === "timeout")) {
      stage = error.message;
    }
  } finally { starting = false; opening = undefined; }
  await recover(stage);
}

function launch() {
  view = createWindow(Boolean(external), () => service, () => state);
  view.win.on("close", event => {
    if (!quitting) { event.preventDefault(); void closeApp(); }
  });
  view.win.webContents.on("render-process-gone", () => void recover("window"));
  app.on("before-quit", event => {
    if (!quitting) { event.preventDefault(); void closeApp(); }
  });
  app.on("activate", reveal);
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: "Misaka", submenu: [
      { label: "重新载入界面", accelerator: "CmdOrCtrl+R", click: () => void boot() },
      { type: "separator" },
      { label: "退出…", accelerator: "CmdOrCtrl+Q", click: () => void closeApp() }
    ] },
    { label: "编辑", submenu: [
      { label: "撤销", role: "undo" }, { label: "重做", role: "redo" }, { type: "separator" },
      { label: "剪切", role: "cut" }, { label: "复制", role: "copy" }, { label: "粘贴", role: "paste" },
      { label: "全选", role: "selectAll" }
    ] },
    { label: "显示", submenu: [
      { label: "放大", role: "zoomIn" }, { label: "缩小", role: "zoomOut" },
      { label: "实际大小", role: "resetZoom" }, { label: "全屏", role: "togglefullscreen" }
    ] },
    { label: "帮助", submenu: [
      { label: "检查更新（在浏览器中打开）", click: () => void shell.openExternal("https://github.com/Luciole-Studio/Misaka-Agent/releases") },
      { label: "关于 Misaka", click: () => void dialog.showMessageBox({
        message: "Misaka · 内测版", detail: `界面 ${guiVersion} · 本机服务接口 v1\n更新前请核对安装包签名和摘要。`
      }) }
    ] }
  ]));
  void boot();
}

if (probeDir) {
  void app.whenReady().then(() => verifyInstall(probeDir));
} else if (singleInstance(app, reveal)) {
  void app.whenReady().then(launch);
} else {
  app.exit(0);
}
