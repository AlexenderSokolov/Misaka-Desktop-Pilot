"""The action id never depends on the language of a menu or on model output."""

# id | slash alias | Chinese | Japanese | English
_ACTIONS = """search.all|search|跨项目搜索|プロジェクト横断検索|Search all projects
extract|find|本地检索|ローカル検索|Find in materials
chat|chat|对话|チャット|Chat
research|research|新建研究|調査を開始|Plan research
research.deep|research deep|深度研究|詳細な調査|Deep research
research.graph|research graph|多分支研究与并行复核|分岐調査と並列レビュー|Research graph and parallel review
research.history|research status|研究进度与历史|調査の履歴|Research history
board|board|项目与待办|プロジェクトとタスク|Projects and tasks
links|project|连接已有 CLI 项目|CLI プロジェクトに接続|Connect CLI project
doc.add|doc add|导入文献|資料を追加|Import documents
doc.list|doc list|材料库|資料一覧|Library
doc.verify|doc verify|逐字核对引文|原文と照合|Verify quotation
read|read|原文与共读|資料を読む|Read together
read.overview|read overview|快速了解|概要をつかむ|Overview
read.reconstruct|read reconstruct|梳理论证|論証の再構成|Reconstruct argument
read.presuppose|read presuppose|追问前提|前提を問う|Question assumptions
read.transform|read transform|换角度|視点を変える|Change perspective
read.compare|read compare|比较文献与阅读分支|資料と分岐を比較|Compare readings
read.translate|read translate|理论转译|理論の言葉で読み替える|Translate concepts
read.reread|read reread|重读|再読|Reread
read.generate|read generate|继续提问|問いを広げる|Develop questions
skill|skill|使用研究方法|手法を選ぶ|Choose a method
bundles|bundles|方法组合|手法の組み合わせ|Method bundles
market|skills|插件市场|プラグイン市場|Skill marketplace
connections|mcp|资料连接与工具|コネクタとツール|Connections and tools
model.presets|moa|多模型协作预设|複数モデルの設定|Model presets
models|model|模型与服务|モデルとサービス|Models and services
thinking|thinking|推理强度与窗口|推論とコンテキスト|Reasoning and context
task|task|项目任务板|タスクボード|Task board
sister|sister|联系成员|メンバーに連絡|Contact a member
team|create|成员与协作|メンバーと共同作業|Team
session.new|new|新对话|新しいチャット|New chat
session.resume|resume|查找对话|チャットを検索|Find a chat
session.tree|tree|原生会话树|会話ツリー|Session tree
session.clone|clone|复制整段对话|会話を複製|Clone chat
session.fork|fork|从一轮对话分支|会話を分岐|Fork a chat
session.compact|compact|手动压缩上下文|コンテキストを要約|Compact context
session.carry|new --carry|带摘要新开对话|要約から新規チャット|Start with summary
session.organize|name|整理对话与摘要|会話を整理|Organize chat
session.usage|usage|上下文与用量|使用量|Context and usage
session.copy|copy|复制最后回复|最後の回答をコピー|Copy last reply
session.export|export|导出对话|会話をエクスポート|Export conversation
settings|settings|设置|設定|Settings
appearance|theme|外观与背景|外観と背景|Appearance and background
maintenance|doctor|诊断与更新|診断と更新|Diagnostics and updates
help|help|互动教程|チュートリアル|Tutorial
feedback|feedback|反馈与建议|フィードバック|Send feedback"""
SESSION_CHANGES = {"session.clone", "session.fork", "session.compact"}
READ_ONLY = {"session.tree", "doc.verify"}


def catalog(features, has_session, has_materials):
    result = []
    for line in _ACTIONS.splitlines():
        key, alias, zh, ja, en = line.split("|")
        reason = None
        if key in {"sister", "task"} and "teamActions" not in features:
            reason = "teamActions"
        elif key.startswith("read.") and "nativeReading" not in features:
            reason = "nativeReading"
        elif key == "links" and "projectLinks" not in features:
            reason = "projectLinks"
        elif key == "feedback" and "feedback" not in features:
            reason = "feedback"
        elif (
            key.startswith("session.")
            and key not in ("session.new", "session.resume")
            and not has_session
        ):
            reason = "session"
        elif key == "doc.verify" and not has_materials:
            reason = "materials"
        effect = (
            "session"
            if key in SESSION_CHANGES
            else "read"
            if key in READ_ONLY
            else "open"
        )
        result.append(
            {
                "id": key,
                "alias": alias,
                "labels": {"zh-CN": zh, "ja": ja, "en": en},
                "effect": effect,
                "unavailable": reason,
            }
        )
    return result
