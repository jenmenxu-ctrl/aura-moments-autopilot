# AURA 懒人发圈台

面向日常内容运营的本地发圈辅助工作台，支持队列管理、图文准备与桌面端自动化配合。

## 目录结构
- `server.mjs`：本地管理后台服务
- `public/`：极简队列管理界面
- `autopublish.py`、`local-create.py`、`seed-queue.mjs`：内容编排与辅助发布脚本
- `wechat_ui_helper.swift`：macOS 原生辅助脚本

> 说明：个人发圈历史图片与运行状态目录 `data/` 已默认排除。
