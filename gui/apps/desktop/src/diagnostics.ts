export type Stage = "integrity" | "boot" | "incompatible" | "timeout" | "window" | "offline" | "shutdown" | "migration";

export const guidance: Record<Stage, string> = {
  integrity: "安装文件缺失、已更改或不适用于本机。请核实安装包并重新安装。",
  migration: "本机数据未完成升级。请退出，检查可用空间和配置目录权限，再使用先前的程序与对应数据。请勿删除备份。",
  boot: "本机服务未能启动。请检查配置目录权限和可用磁盘空间。",
  incompatible: "界面与本机服务的版本不兼容。请安装同一套完整应用。",
  timeout: "等待本机服务超时。请确认安装文件可用，然后重试。",
  window: "界面未能加载。重新打开界面不会重复发送提问。",
  offline: "本机服务意外中断。重连后请核对任务记录，应用不会自动重发。",
  shutdown: "尚未确认停止。请返回应用检查任务状态，稍后再试。"
};

// Allowlist only. Never serialize errors, environment, process output or paths.
export function diagnosticText(stage: Stage, guiVersion: string) {
  return JSON.stringify({
    timestamp: new Date().toISOString(), stage, guidance: guidance[stage],
    guiVersion, apiMajor: 1, platform: process.platform, arch: process.arch,
    electronVersion: process.versions.electron, build: process.platform === "darwin" ? "adhoc-internal" : "unsigned-internal"
  }, null, 2) + "\n";
}
