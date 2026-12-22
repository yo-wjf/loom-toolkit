# loom

[![CI](https://github.com/yo-wjf/loom-toolkit/actions/workflows/ci.yml/badge.svg)](https://github.com/yo-wjf/loom-toolkit/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](./LICENSE)
[![Node.js](https://img.shields.io/badge/node-%3E%3D18-339933.svg)](./package.json)

> 可扩展的研发工具箱 CLI —— 一个入口、多个模块。
> 内置模块：**Jenkins** 与 **workspace**（多服务需求分支工作空间，由 `gtw` 迁移而来）。

[English](./README.md)

`loom` 希望成为日常研发事务的统一命令行入口，并通过不断接入模块 / 插件来扩展，而不是再造一堆彼此独立的工具。

- **登录一次，之后直接操作** —— `loom jk init` 配好 Jenkins 地址 + 用户名 + API Token 后，每条命令自动认证。
- **AI / 脚本友好** —— `--json`、`--quiet`、`--yes`、`--dry-run`、非交互模式与明确退出码；内置 `SKILL.md`，`loom install codex` 一键装给 AI 工具。
- **天生可扩展** —— 内置模块 + 外部 npm 插件（`loom-plugin-*`），见 [docs/plugin-dev.md](./docs/plugin-dev.md)。
- **开源、全量配置化** —— 不内置任何公司地址 / 私有源 / 默认值；配置都在 `~/.loomrc` 或环境变量里。
- **兼容老 gtw** —— `gtw <cmd>` ≡ `loom ws <cmd>`，`gtw install` / `gtw upgrade` 等价于 `loom install` / `loom upgrade`。

## 环境要求

- Node.js ≥ 18（使用内置 `fetch`）
- Git ≥ 2.30（仅 workspace 模块需要）
- 可选：`glab`（`mr` 需要）、`claude` + `lark-cli`（`summary` 需要）

## 安装

```bash
# 从本仓库
npm install
npm link            # 或 npm install -g .

# 发布到 npm 后
npm install -g loom-toolkit
```

验证：`loom --version`、`loom doctor`、`loom --help`。

## 快速上手

### Jenkins（loom jk ...）

> 完整使用说明（三种用法：交互选择器 / 全屏 TUI / 命令行直球 + 脚本姿势 + 常见问题）见 **[src/modules/jenkins/README.md](./src/modules/jenkins/README.md)**。

1. 在 Jenkins 生成 API Token：右上角用户名 → 设置(Configure) → **API Token** → 添加新 Token。
2. 登录一次：

   ```bash
   loom jk init      # 或简写: loom jk -i
   ```

   非交互方式：`loom jk init -u <用户名> -t <API Token> --url <Jenkins 地址>`。

   > 小技巧：先把 Jenkins 地址写进 `~/.loomrc` 的 `modules.jenkins.url`（见下方「配置」），`loom jk init` 就不会再询问地址，只问用户名和 API Token（要临时更换地址加 `--url`）。
   >
   > 另外：在交互终端里直接运行任意 loom jk <命令>（如 loom jk jobs）时，如果还没登录，会自动进入登录向导，登录完成后继续执行原命令；凭据失效时也会自动重新登录。
3. 开始操作：

   ```bash
   loom jk jobs                      # 列任务（支持文件夹）
   loom jk build demo-app -w         # 触发并等待结果
   loom jk build demo-app -p env=test -p version=1.2.3 -w
   loom jk status demo-app -q        # 只输出 SUCCESS / FAILURE / BUILDING
   loom jk log demo-app -f           # 实时跟踪控制台日志
   loom jk stop demo-app --yes       # 停止正在运行的构建
   ```

### 工作空间（`loom ws ...`，原 gtw）

```bash
loom ws init                                       # 交互配置 → ~/.loomrc
loom ws add usercenter feat/molei/login -d "登录验证码"
loom ws add brmcenter                              # 同一分支，目录内可省略分支
loom ws list
loom ws status feat/molei/login --no-fetch
loom ws sync feat/molei/login
loom ws mr feat/molei/login -t pro
loom ws summary feat/molei/login
loom ws prune feat/molei/login --dry-run           # 先预览
loom ws prune feat/molei/login --yes               # 确认清理
```

老的 `gtw` 命令继续可用：`gtw list`、`gtw add ...`、`gtw mr ...`、`gtw install codex`、`gtw upgrade`。

## 全局选项

| 选项 | 说明 |
|---|---|
| `--json` | stdout 输出 JSON；日志走 stderr |
| `-y, --yes` | 跳过所有交互确认 |
| `-q, --quiet` | 只输出关键结果（构建号、工作空间路径等） |
| `-v, --verbose` | 输出 HTTP 请求 / git 命令等调试信息 |
| `--dry-run` | 只打印将要执行的操作 |

## 配置

统一配置在 **`~/.loomrc`**（JSON，可用 `LOOM_CONFIG` 指定其他路径）。结构示例：

```json
{
  "version": 1,
  "modules": {
    "jenkins": { "url": "https://jenkins.example.com", "user": "alice", "token": "<api-token>" },
    "workspace": {
      "worktreeRoot": "~/Documents/workspace/worktree",
      "defaultBranch": "main",
      "editor": "code",
      "terminal": "wt",
      "initCmd": "",
      "cloneUrls": ["https://git.example.com/backend"],
      "summaryPromptFile": ""
    }
  },
  "plugins": []
}
```

> 文件里有 API Token：POSIX 下以 `0600` 权限写入，Windows 下继承用户目录 ACL；请勿提交或分享。CI 中建议改用环境变量。

> 配置示例文件：[loomrc.example.json](./loomrc.example.json)（只有占位值）。**真实的 ~/.loomrc、Token 等敏感信息不要提交到 git**——仓库的 .gitignore 已忽略 loomrc.json、.loomrc、.env、*.key 等常见敏感文件名，真实配置请始终放在用户目录 ~/.loomrc。

环境变量：

| 变量 | 说明 |
|---|---|
| `LOOM_CONFIG` | 配置文件路径 |
| `LOOM_NON_INTERACTIVE=1` | 强制非交互模式 |
| `LOOM_JENKINS_URL` / `LOOM_JENKINS_USER` / `LOOM_JENKINS_TOKEN` | Jenkins 模块覆盖 |
| `LOOM_PLUGINS` | 逗号分隔的插件包名 |
| `LOOM_UPGRADE_REGISTRY` | `loom upgrade` 使用的 registry |
| `GTW_WORKTREE_ROOT`、`GTW_DEFAULT_BRANCH`、`GTW_EDITOR`、`GTW_TERMINAL`、`GTW_INIT_CMD`、`GTW_CLONE_URLS` | workspace 模块兼容的旧环境变量 |

workspace 模块仍会读取旧的 `~/.gtwrc`。优先级：环境变量 > `~/.loomrc` > `~/.gtwrc` > 默认值。

## 命令一览

### 核心

| 命令 | 说明 |
|---|---|
| `loom modules` | 列出已加载模块及配置状态 |
| `loom doctor` | 运行环境与模块配置状态 |
| `loom install <tool>` | 把内置 `loom` skill 装到 `claude` / `cursor` / `codex`（`--dir` 可改目录） |
| `loom upgrade [--check] [--registry <url>]` | 检查并升级 loom |

### jenkins（`jk`）

| 命令 | 说明 |
|---|---|
| `loom jk init`（别名 `login`）/ `loom jk -i` [-u 用户名] [-t Token] [--url 地址] | 登录向导：保存并验证登录（`-i` 是 `init` 的快捷写法） |
| `loom jk whoami` / `loom jk doctor` | 查看当前登录 / 健康检查 |
| `loom jk jobs [关键字]`（`ls`） | 列任务（递归文件夹，可过滤） |
| `loom jk info <任务>` | 任务详情（状态、最近构建、地址） |
| `loom jk params <任务>` | 查看构建参数 |
| `loom jk build <任务> [-p k=v ...] [-w] [-f] [--timeout 秒]`（`b`） | 触发构建；`-w` 等待结果；`-f` 等待并追日志 |
| `loom jk status <任务> [构建号]` | 构建状态（默认最近一次） |
| `loom jk log <任务> [构建号] [-f]` | 控制台日志 / 实时跟踪 |
| `loom jk stop <任务> [构建号]` | 停止构建（非交互需 `--yes`） |
| `loom jk queue` | 构建队列 |
| `loom jk api <路径>` | 直接 GET 任意 Jenkins 路径 |

任务名支持 `folder/job` 完整路径与模糊关键字（唯一后缀 / 包含匹配）；`-p` 可重复多次；参数化任务不传 `-p` 时用默认值触发。
**交互式选择器（TTY）**：`loom jk jobs [关键字]` 会进入选择器 —— 输入继续过滤、↑↓ 移动光标、Enter 对选中任务弹出操作菜单，Esc 退出；执行完动作自动回到列表刷新。操作菜单包含：触发构建 / 触发并等待结果 / 触发并实时追日志 / 查看最近状态 / 查看最新日志 / 跟踪最新日志 / 查看构建参数 / 查看任务详情 / 在浏览器打开 / 停止正在进行的构建 / 返回列表 / 退出。

- 参数化任务：选择「触发构建」后会按参数定义生成表单（Choice → 下拉选择，Boolean → 是否，String/其他 → 文本，默认值直接回车），确认参数摘要后触发。
- 不传任务名时，`loom jk build` / `status` / `log` / `stop` 也会弹出同一个选择器（`loom jk build` 选到参数化任务时同样弹参数表单）。
- `--json`、`--quiet`、非 TTY（管道）、`LOOM_NON_INTERACTIVE=1` 或全局 `--no-interactive`：退回原来的纯文本输出，不影响脚本。
**全屏 TUI（`loom jk ui`）**：`loom jk ui [关键字] [--interval 15]` 打开全屏界面（需要交互终端）。

- **任务标签页**：左侧任务列表（★ 收藏置顶 → 最近使用 → 其余），顶部过滤（`/` 输入），右侧预览窗（状态 / 描述 / 最近构建 / 参数 / 最近 8 次构建历史）。
- **队列标签页**：`Tab` 或 `2` 切到「队列」，查看排队中的构建、等待原因、已等待时间；`Enter` 跳到任务页查看该任务。
- **操作菜单**：`Enter` 打开（可直接按编号 1–11）：触发构建 / 触发并等待结果 / 触发并实时追日志 / 查看最近状态 / 查看最新日志 / 跟踪最新日志 / 查看构建参数 / 查看任务详情 / 在浏览器打开 / 停止正在进行的构建 / 关闭。停止了正在进行的构建前会弹确认（`y` 确认）。
- **多选批量触发**：`Space` 勾选多个任务，`b` 弹出确认后批量触发（参数化任务使用默认参数）。
- **收藏 / 最近使用**：`s` 收藏或取消收藏；触发过的任务自动计入「最近使用」；保存在 `~/.loomrc` 的 `modules.jenkins.ui`。
- **自动刷新**：默认每 15 秒刷新任务状态与队列（`--interval <秒>` 可调）；`r` 手动刷新。
- 按键：`↑↓` 或 `j/k` 移动 · `Enter` 操作/执行 · `Esc` 关闭菜单 · `/` 过滤 · `Tab`/`1`/`2` 切页 · `Space` 多选 · `b` 批量触发 · `s` 收藏 · `r` 刷新 · `q`/`Ctrl+C` 退出。
- 需要参数的构建、查看日志/详情等会临时退出全屏在普通终端输出，按 Enter 返回 TUI。

### workspace（`ws`，别名 `gtw`）

| 命令 | 说明 |
|---|---|
| `loom ws init` | 配置向导（写入 `~/.loomrc` 的 `modules.workspace`） |
| `loom ws add <服务> [分支]`（`a`） | 新建 / 追加工作空间（`-d`、`-b`、`--clone-url`、`--no-init`） |
| `loom ws remove <服务> [关键词]`（`rm`） | 移除单个服务 |
| `loom ws prune [关键词]` | 清空整个分支（危险操作） |
| `loom ws list`（`ls`） | 列出所有工作空间 |
| `loom ws search <关键词>`（`s`） | 按描述 / 分支名搜索 |
| `loom ws info [关键词]` | 查看详情 |
| `loom ws status [关键词] [--all] [--no-fetch]` | 各服务 git 状态（vs test / 基础分支） |
| `loom ws sync [关键词] [-b 基础分支] [--strategy rebase\|merge] [--no-fetch] [-s 服务...]` | 同步基础分支 |
| `loom ws mr [关键词] [-t 目标分支] [--no-fetch] [--no-wait] [-s 服务...]` | 通过 `glab` 创建 MR |
| `loom ws summary [关键词...] [--background]` | 通过 `claude` + `lark-cli` 生成发版纪要 |
| `loom ws open <关键词>`（`o`）/ `loom ws cd <关键词>` | 编辑器打开 / 新终端进入 |
| `loom ws doctor [--fix [工具]]` | 依赖与配置体检 |

分支参数在工作空间目录内可省略（从当前目录推断），并支持分支名 / 描述模糊匹配。
`cloneUrls` **不内置任何地址**：用 `loom ws init` 填你自己的 git 仓库前缀，或 `--clone-url` 显式指定。

## 退出码

| 码 | 含义 |
|---|---|
| 0 | 成功 |
| 1 | 用户错误（参数、取消、认证失败、构建结果非 SUCCESS） |
| 2 | 系统错误（网络、git 失败等） |
| 3 | 未找到（任务 / 构建 / 分支 / 工作空间） |

## 开发

```bash
npm install
npm test          # node:test：内置 mock Jenkins + 临时 git 仓库，不依赖真实 Jenkins
```

```
bin/                   loom 主入口 + gtw 兼容入口
src/core/              logger · config · prompt · run（以 loom-toolkit/core 导出给插件）
src/commands/          核心命令：modules、doctor、install、upgrade
src/modules/jenkins/   Jenkins 模块（REST 客户端 + 命令）
src/modules/workspace/ workspace 模块（gtw 1.4.0 引擎迁入 + loom 配置/init）
skills/loom/           `loom install <tool>` 安装的 SKILL.md
docs/                  插件开发指南
test/                  node:test 测试 + 内置 mock Jenkins
```

贡献指南见 [CONTRIBUTING.md](./CONTRIBUTING.md)，模块开发见 [docs/plugin-dev.md](./docs/plugin-dev.md)。

## License

[MIT](./LICENSE)