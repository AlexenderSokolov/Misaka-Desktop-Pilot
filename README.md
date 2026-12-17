# Misaka Desktop Pilot 0.6.0

[桌面与 CLI 操作对照](agent/docs/desktop/cli-coverage.md) · [发行检查](agent/release/desktop/README.md)。本仓使用锁定的公开上游与源码覆盖层。本次源文件清单由 source-lock.json 固定，需要重新运行本版本的原生检查。

社区实验版，面向研究者的本地共读与研究工作台。保留浏览器入口和独立桌面端。桌面端随附配套的本机服务。

- 共读和普通研究可使用获准的原文。相关共读成果默认只提示存在，逐条选中的笔记或问题才会进入指定研究。独立初读保持隔离。
- 可以先使用示例材料演练。正式研究需要自行配置模型，开工前检查参与者、发出的内容、页码和调用上限。
- 成员可提出带依据的问题。总管记录处理理由。保留待核事项、稿件版本和原文定位，交付前请自行复核引文和数值。

## 从源码启动浏览器版

在工作目录旁克隆本仓库，使用 Git、Python 3.13、uv 和版本表指定的 Node.js、pnpm。以下命令在一个空的工作目录运行。

```sh
python ../Misaka-Desktop-Pilot/prepare.py
cd agent
uv sync --locked --group dev --extra serve
cd ../gui
pnpm install --frozen-lockfile
pnpm run build
cd ..
python ../Misaka-Desktop-Pilot/start.py --check
python ../Misaka-Desktop-Pilot/start.py
```

窗口将显示本机地址与两分钟内有效的配对码。把配对码填入浏览器，进入“共读与研究”。服务仅监听本机。此入口在 Windows 使用当前用户的 LocalAppData 目录，在其他系统使用用户主目录，单独保存到 Misaka-Research-Pilot。命令行版、桌面版与此入口各用独立配置。保存工作后按 Ctrl+C 停止服务。

## 开发与验证

[Agent](agent/) 与 [GUI](gui/) 分别存放 Agent 的改动文件和完整的 GUI 源码。Agent 其余文件取自公开的 [Misaka-Agent 固定提交](https://github.com/Luciole-Studio/Misaka-Agent/commit/59e4aad78c91f02d74f78c7b152ff35b92f8cd1c)。[版本表](agent/release/desktop/versions.json) 记录构建工具和目标平台。[准备脚本](prepare.py) 校验上游 Git 树，并从品牌图形的几何定义生成安装图标。

在仓库的同级空目录下运行 `python ../Misaka-Desktop-Pilot/prepare.py`，即可得到供 [桌面构建说明](gui/apps/desktop/README.md) 使用的独立 agent 和 gui 工作区。需要 Python 3.13、Git 和首次访问上游仓库的网络连接。构建使用已提交的源码。详见 [工作台使用方法](agent/docs/joint-pilot.md)。

[Desktop verification](https://github.com/AlexenderSokolov/Misaka-Desktop-Pilot/actions/workflows/pilot.yml) 由维护者手动启动，在 Windows x64、Linux x64 和 Apple Silicon 上分别进行原生验证。详情以各次运行结果为准。手动全量构建上传候选安装包，各原生任务上传构建清单与校验值，tests 任务上传测试日志，均保留 7 天；无自动发布。预览构建尚无公开发行签名和公证。请勿在公开的提交、问题或日志中包含个人材料、模型配置、密钥或本机工作记录。

### 桌面端运行条件

| 系统 | 内测格式 | 说明 |
| --- | --- | --- |
| Windows x64 | Setup.exe | 按用户安装，启动自检通过后才切换快捷方式。升级前先退出旧版。 |
| macOS Apple Silicon | DMG | 没有开发者签名或公证。尚未验证 Intel Mac。 |
| Linux x64 | deb、AppImage | Ubuntu 24.04 优先使用 deb。AppImage 依赖系统允许用户命名空间。若无法启用 Chromium 沙箱，改用 deb。 |

Linux 在两版 Ubuntu 上分别验证 deb 的 X11 和 Wayland 启动。22.04 要求 AppImage 实际启动。24.04 若限制用户命名空间，则检查便携版明确拒绝无沙箱启动。两版系统都在原生任务里打开已安装的工作台，检查窗口、重新加载和退出。直接从 npm 启动 Electron 的六项开发测试在 Linux 上使用 22.04，24.04 的托管环境无法直接启动 npm 版本。完整验证请选择 `all`。

## 来源与许可

基于 [Luciole Studio 的 Misaka Agent](https://github.com/Luciole-Studio/Misaka-Agent) 和社区贡献，修改了研究流程、上下文处理、图形界面、桌面运行时和构建流程。感谢 xinmo114514 的原始界面贡献，详见 [GUI 来源说明](gui/docs/provenance.md)。

Apache-2.0 · [Agent 许可](LICENSE) · [Agent 署名](NOTICE) · [GUI 许可](gui/LICENSE) · [GUI 署名](gui/NOTICE)。第三方组件适用各自的许可。
