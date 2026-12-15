# Windows x64 桌面候选包

本流程产出**未签名内测包**，只做本地组装和只读发行预演。运行环境取自 Agent，界面及 NSIS 安装逻辑取自独立 GUI 源码。CLI 的六种目标、旧校验文件和包管理器清单仍由[原有发布流程](../../release/README.md)生成。

## 配套范围

| 项目 | 本轮约定 | 不满足时 |
| --- | --- | --- |
| 安装包版本与 Agent | 安装包 0.6.0，Agent 0.19.31，源码版本来自 `pyproject.toml` | 中止构建 |
| GUI | 根包和桌面包均为 0.6.0 | 中止构建 |
| 公开协议 | v1，双方保留相同的 Schema 和样例 | 不执行不受支持的写入 |
| 运行平台 | Windows x64，随包 CPython 与 Electron 均为 x64 | 拒绝不匹配的包 |
| 签名与来源 | `unsigned-internal`，记录两端真实的 40 位 Git 提交 | 无签名、来源不明的构建不得作为正式版 |
| 旧版数据 | 使用独立配置，保留旧安装目录。无自动迁移和自动降级 | 升级前备份，格式不兼容时还原对应版本备份 |

[配套表](../../release/desktop/versions.json)中的 `gui_repository` 与 `gui_commit` 当前均为空。本地组装时从两个干净工作目录各自的 HEAD 取得版本。此时只允许内测。原 CLI 的版本标签不能代表修改后的桌面源码。未来获得明确的组织仓库及提交后，再把已审查的 GUI 仓库名和完整提交写入配套表。Agent 提交在构建时由对应标签解析。

## 本地检查

以下命令在 Agent 源码根目录执行，假定 GUI 是同级目录 `../gui`。应使用独立测试账户、临时用户目录和虚构语料。开发依赖位于 `dev` 组。本机服务是可选的 `serve` 扩展。

```sh
python scripts/build_desktop.py --verify-only
python scripts/build_desktop.py --verify-only --gui-dir ../gui
uv sync --locked --group dev --extra serve
uv run --frozen --group dev --extra serve python scripts/export_gui_contract.py --check
uv run --frozen --group dev --extra serve python -m pytest -q tests/serve tests/test_packaging.py tests/test_release_packaging.py
git diff --check
```

第一条命令检查 Agent 和配套表，不下载 GUI，不读取个人凭据，也不生成文件。第二条再检查 GUI 版本、锁文件、协议和提交。若要核对已有制品，还需要传入下文的 `--output-dir`。使用 `--existing-assets` 传入已存在资产名称组成的 JSON 数组时，任何同名桌面资产都会阻止本次操作。

## 原生构建

使用干净的 Windows x64 构建机，准备 Git、Python 3.13、uv 0.12.22、Windows x64 C 编译环境、Node 24.24.0、pnpm 11.25.0、npm 和 NSIS 3.11，确保能找到 `makensis`。具体 CPython 和工具版本见[工具表](../../release/tool-versions.json)。下载和安装依赖需要网络，首次构建可能耗时较长。

在 GUI 根目录检查两层锁文件和桌面端测试。

```sh
pnpm install --frozen-lockfile
npm --prefix apps/desktop ci --no-audit --no-fund
pnpm run check
pnpm run build
npm --prefix apps/desktop test
```

回到 Agent 根目录，选用未使用过的输出路径。

```sh
python scripts/build_release.py --desktop --target windows-x86_64
python scripts/build_desktop.py --gui-dir ../gui --runtime-dir dist/desktop/runtime --output-dir ../candidate
python scripts/build_desktop.py --verify-only --gui-dir ../gui --output-dir ../candidate
```

第一步独立暂存 `dist/desktop/runtime`，锁定 `providers` 和 `serve`，校验依赖哈希，再由随包 Python 隔离导入服务。锁文件导出失败即中止。已有运行目录需先另存，脚本不会用新的 CLI 归档覆盖它。也可省略第一步和第二步中的 `--runtime-dir`，由组装脚本在 Windows x64 上执行暂存。

第二步在 GUI 根目录构建网页，再从 `apps/desktop` 运行 `npm run dist:win`。构建过程禁用自动签名发现和远程发布。离线缓存可通过 `MISAKA_ELECTRON_ZIP` 指向与锁定 Electron 名称及 SHA-256 完全一致的 Windows x64 压缩包。交叉构建必须显式传入预先组装好的 Windows 运行目录，并另存其来源、依赖与补丁记录。交叉构建结果仍需在 Windows 原生环境中测试。

若独立 GUI 流程已生成安装包、`bundle.json` 和 `win-unpacked`，可运行一次以下命令，核对运行目录、网页、实际嵌入应用的清单和两个源码提交，再补全发行清单与校验文件。

```sh
python scripts/build_desktop.py --collect-only --gui-dir ../gui --output-dir ../candidate
```

## 检查结果与交付范围

| 文件 | 用途 |
| --- | --- |
| `Misaka-Desktop-0.6.0-windows-x64-Setup.exe` | 每用户安装程序，含服务及其运行环境 |
| `desktop-manifest.json` | [清单格式](../../release/desktop/manifest.schema.json)规定版本、平台、源码、摘要、随附许可文件索引及签名状态 |
| `Desktop-SHA256SUMS` | 最终安装程序和发行清单的 SHA-256 |
| `bundle.json` 与 `win-unpacked` | 本地审核和重复验证使用，保留在暂存目录 |

只有前三项是候选发行资产。校验时会重新计算各项摘要，逐字节比对清单与校验文件。网页和 Agent 的目录摘要与桌面端相同。按 UTF-16 文件名在每级目录排序，依次拼入相对路径的 UTF-8 字节、零字节及文件 SHA-256 原始字节，再整体计算 SHA-256。遇到链接、私密配置、协议或源码漂移均应停止。程序包内的许可证索引涵盖 Agent、GUI、Python、Electron 和 Chromium。还需审阅工具包中的 `LICENSES`、`tools/LICENSES` 和各依赖的授权条款。

## 原生验收与发布边界

[日常检查](../../.github/workflows/desktop-check.yml)仅有读取权限。[手动候选预演](../../.github/workflows/desktop-release.yml)要求匹配的 Agent 预发布标签和已固定的 GUI 提交。在当前本地配置下预演会拒绝继续。未来可在一次性的 Windows 托管运行器中检查安装、损坏升级回退、程序自检及卸载后的测试资料。工作流只保留短期内部构建产物。请勿在个人电脑上直接运行原生回归脚本。

每次候选应另附以下实测记录。未完成的项目写明“未验证”。

- 在无开发工具的 Windows x64 普通用户机器上，使用中文用户名和含空格路径。确认首次离线启动、同名 PDF、逐页定位、Markdown 保存、托盘和重启。记录安装大小、磁盘用量及十次冷启动耗时。
- 区分浏览器、开发态 Electron 和安装后程序。留存无隐私信息的截图或操作录像，检查 150% 缩放和纯键盘操作。
- 通过模拟服务复核断线重连、过期审批、写入者冲突、停止与恢复。真实模型测试需要另行授权、专用凭据和费用上限。
- 测试失效密钥、升级中断、并存版本与卸载保留项目。按[恢复说明](troubleshooting.md)从备份演练回退。

正式发行仍需维护者确认原生记录，授权独立的签名与发布流程。签名完成后重新计算最终摘要并认证清单。当前构建器的 `--require-signed` 会拒绝未签名候选，修改状态字段无法使其通过。正式流程只向同一主仓库预发布添加三项新资产，遇到同名文件中止。保持原 CLI 资产和最近验证过的桌面下载入口不变。
