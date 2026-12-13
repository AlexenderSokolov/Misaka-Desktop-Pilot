# Misaka Desktop Pilot

社区实验版，面向研究者的本地共读与研究工作台。保留浏览器入口和独立桌面端。桌面端随附配套的本机服务。

- 共读和普通研究可使用获准的原文。相关共读成果默认只提示存在，逐条选中的笔记或问题才会进入指定研究。独立初读保持隔离。
- 可以先使用示例材料演练。正式研究需要自行配置模型，开工前检查参与者、发出的内容、页码和调用上限。
- 成员可提出带依据的问题。总管记录处理理由。保留待核事项、稿件版本和原文定位，交付前请自行复核引文和数值。

## 开发与验证

[Agent](agent/) 与 [GUI](gui/) 是同时测试的两棵源码树。[版本表](agent/release/desktop/versions.json) 记录构建工具和目标平台。两棵树的 Git 标识见 [source-lock.json](source-lock.json)。

在仓库的同级空目录下运行 `python ../Misaka-Desktop-Pilot/prepare.py`，即可得到供 [桌面构建说明](gui/apps/desktop/README.md) 使用的独立 agent 和 gui 工作区。修改源代码之后运行 `python prepare.py --lock` 更新锁定文件，再一起提交。构建使用已提交的源码。

[Desktop verification](../../actions/workflows/pilot.yml) 由维护者手动启动，在 Windows x64、Linux x64 和 Apple Silicon 上分别进行原生验证。详情以各次运行结果为准。工作流仅保留校验值和构建清单，无自动发布。预览构建尚无公开发行签名和公证。请勿在公开的提交、问题或日志中包含个人材料、模型配置、密钥或本机工作记录。

## 来源与许可

基于 [Luciole Studio 的 Misaka Agent](https://github.com/Luciole-Studio/Misaka-Agent) 和社区贡献，修改了研究流程、上下文处理、图形界面、桌面运行时和构建流程。感谢 xinmo114514 的原始界面贡献，详见 [GUI 来源说明](gui/docs/provenance.md)。

Apache-2.0 · [Agent 许可](agent/LICENSE) · [Agent 署名](agent/NOTICE) · [GUI 许可](gui/LICENSE) · [GUI 署名](gui/NOTICE)。第三方组件适用各自的许可。
