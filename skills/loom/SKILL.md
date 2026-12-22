---
name: loom
description: Use when the user wants to operate Jenkins or multi-service feature-branch workspaces from the terminal via the `loom` CLI — e.g. "触发一下 Jenkins 构建 / 看下构建状态 / 跟踪日志 / 登录 Jenkins", or "开个新需求分支 / 加个服务 / 看下工作空间状态 / 同步 pro / 提 MR / 生成发版纪要 / 清理需求". Covers the built-in `jenkins` (jk) and `workspace` (ws) modules plus the legacy `gtw` alias.
---

# loom — 可扩展的研发工具箱 CLI

`loom` 一个入口带多个模块：`loom jk ...`（Jenkins）、`loom ws ...`（多服务工作空间，由 gtw 迁移）。
老命令 `gtw <cmd>` 仍然可用，等价于 `loom ws <cmd>`（`gtw install` / `gtw upgrade` 等价于 `loom install` / `loom upgrade`）。

## 通用约定

- 全局选项（任何子命令都可加）：`--json` 结构化输出（stdout 只有数据，日志走 stderr）、`-y/--yes` 跳过确认、`-q/--quiet` 只输出关键值、`-v/--verbose` 调试信息、`--dry-run` 只预览。
- 退出码：`0` 成功 / `1` 用户错误（参数、确认、认证失败、构建结果非 SUCCESS）/ `2` 系统错误 / `3` 未找到。
- 脚本 / AI 调用优先 `--json` 或 `--quiet`，避免交互式选择；非交互环境或 `LOOM_NON_INTERACTIVE=1` 下需要确认会直接报错，此时加 `--yes`。
- 配置在 `~/.loomrc`（JSON，可用 `LOOM_CONFIG` 换路径），按模块分节：`modules.jenkins`、`modules.workspace`。

## Jenkins 模块（loom jenkins / loom jk）

首次使用先登录一次（用户名 + Jenkins API Token；Token 在 Jenkins「设置 → API Token」生成）：

```bash
loom jk init                                   # 登录向导：地址 / 用户名 / API Token（简写：loom jk -i）
loom jk init -u <user> -t <token> --url <url>  # 非交互（一次性）
# 环境变量也可：LOOM_JENKINS_URL / LOOM_JENKINS_USER / LOOM_JENKINS_TOKEN
```

常用命令：

| 意图 | 命令 |
|---|---|
| 看登录状态 | `loom jk whoami` / `loom jk doctor` |
| 列任务 / 找任务 | `loom jk jobs [关键字]`（`--json` 可解析） |
| 看任务详情 / 参数 | `loom jk info <job>` / `loom jk params <job>` |
| 触发构建 | `loom jk build <job>` |
| 触发并等结果 | `loom jk build <job> -w`（非 SUCCESS 退出码 1） |
| 带参数触发并等结果 | `loom jk build <job> -p env=test -p version=1.2.3 -w` |
| 触发并实时看日志 | `loom jk build <job> -f` |
| 看最近一次构建状态 | `loom jk status <job>`（`-q` 只输出 SUCCESS/FAILURE/BUILDING） |
| 看日志 / 追日志 | `loom jk log <job> [build]` / `loom jk log <job> -f` |
| 停止构建 | `loom jk stop <job> [build]`（非交互需 `--yes`） |
| 看队列 | `loom jk queue` |
| 任意 API | `loom jk api "/api/json?tree=jobs[name]"` |

- 任务名支持 `folder/job` 完整路径；只写任务名/关键字且唯一匹配时自动识别，多个候选时交互选择（`--json`/非交互会报错列候选）。
- 参数化任务不传 `-p` 时会用默认值触发；`-p` 可重复多次。
- 人在终端里想要"仪表盘"时用 `loom jk ui [关键字] [--interval 秒]`：全屏 TUI（任务列表 + 预览窗 + 队列标签页 + Space 多选批量触发 + 收藏/最近使用 + 定时刷新；Enter 操作菜单、数字键 1-11 直接选动作、`b` 批量、`s` 收藏、`r` 刷新、`Tab` 切页、`q` 退出）。AI/脚本不要调用 TUI。
- 交互终端里 `loom jk jobs [关键字]` 会进入交互选择器（↑↓ 移动 / 输入过滤 / Enter 操作菜单：触发构建、等待结果、追日志、状态、参数、详情、浏览器打开、停止等）；`loom jk build/status/log/stop` 不传任务名也会弹选择器，参数化任务选完后按表单填参数。**AI / 脚本调用请加 `--json` 或 `--no-interactive`**，避免进入交互选择器。
- 在交互终端里，未登录时直接运行任意 loom jk <命令>（如 loom jk jobs）会自动进入登录向导并在登录后继续执行；凭据失效时自动重新登录。非交互（管道 / --json / --yes）时则直接报错提示先 loom jk init。

## workspace 模块（loom workspace / loom ws，原 gtw）

分支即需求：同一需求下多个服务用同一分支名（如 `feat/molei/login`），每个服务是一份独立的 clone，索引在 `<worktreeRoot>/.index.json`。

配置（一次）：

```bash
loom ws init          # 交互向导，写入 ~/.loomrc → modules.workspace
```

仍然兼容旧的 `~/.gtwrc` 和 `GTW_*` 环境变量（优先级：环境变量 > ~/.loomrc > ~/.gtwrc > 默认值）。

决策速查：

| 用户意图 | 推荐命令 |
|---|---|
| 新需求，加一个服务 | `loom ws add <service> <branch> -d "需求描述"` |
| 同一需求再加服务（在工作空间内可省略 branch） | `loom ws add <service>` |
| 列出所有需求 / 搜索 | `loom ws list` / `loom ws search <关键词>` |
| 看详情 / 看 git 状态 | `loom ws info [关键词]` / `loom ws status [关键词]`（`--no-fetch` 跳过 fetch） |
| 用编辑器打开 / 新终端进入 | `loom ws open <关键词>` / `loom ws cd <关键词>`（`-q` 只输出路径） |
| 同步基础分支（默认 rebase） | `loom ws sync [关键词] [--strategy merge]` |
| 建 MR 到 test / pro | `loom ws mr [关键词] -t test` / `-t pro`（不传 `-t` 交互询问，非交互默认 pro） |
| 发版纪要（claude + 飞书） | `loom ws summary <关键词...>`（`--background` 后台跑） |
| 移除某个服务 / 清空整个需求 | `loom ws remove <service> [关键词]` / `loom ws prune [关键词] --yes` |
| 环境体检 | `loom ws doctor`（`--fix` 自动安装 glab / lark-cli / claude） |

- `status` / `sync` / `mr` / `info` / `prune` / `remove` / `summary` 的分支参数支持关键词模糊匹配；在当前工作空间目录内执行时可直接省略。
- 危险操作（prune 等）先 `--dry-run`，确认后加 `--yes`。
- `cloneUrls` 不内置任何公司地址：在 `loom ws init` 时填写（克隆时按顺序尝试 `<前缀>/<service>.git`），或者用 `--clone-url <url>` 显式指定。

## 其他核心命令

```bash
loom modules         # 列出已加载模块及配置状态
loom doctor          # 运行环境 + 模块配置状态
loom install codex   # 把内置 skill 装到 AI 工具（claude / cursor / codex）
loom upgrade         # 检查并升级 loom 自身
```