# `loom jk` 使用说明（Jenkins 模块）

`loom jk`（全名 `loom jenkins`）是 loom 的 Jenkins 模块：登录一次，之后每条命令自动认证。
查看命令列表：`loom jk --help`；查看单条命令选项：`loom jk <命令> --help`。

## 1. 登录（只需一次）

1. 在 Jenkins 生成 API Token：右上角用户名 → 设置(Configure) → **API Token** → 添加新 Token。
2. 登录向导：

   ```bash
   loom jk init          # 也可以写 loom jk login，或简写 loom jk -i
   loom jk init -u <用户名> -t <API Token> [--url <Jenkins 地址>]
   ```

- Jenkins 地址可预填在 `~/.loomrc` → `modules.jenkins.url`，之后 `loom jk init` 只询问用户名和 API Token（`--url` 临时覆盖）。
- 交互终端下，未登录时运行任意需要认证的 `loom jk <命令>` 会自动进入登录向导，登录完成后继续执行原命令；凭据失效时自动重新登录重试一次。
- 检查状态：`loom jk whoami`、`loom jk doctor`。
- 换 Token / 换账号：`loom jk -i`（或 `loom jk init -u … -t …`）。

## 2. 三种用法，按场景选

| 场景 | 用法 |
|---|---|
| 随手选任务、顺手做操作 | `loom jk jobs [关键字]` → 轻量选择器 |
| 想要仪表盘：预览 / 队列 / 批量 / 收藏 / 历史 | `loom jk ui [关键字]` → 全屏 TUI |
| 知道任务名，或写脚本 / AI 调用 | `loom jk build/status/log/... <任务>` 直接命令 |

### 2.1 轻量选择器：`loom jk jobs [关键字]`

```bash
loom jk jobs meeting
```

- 输入继续过滤 · `↑↓` / `j k` 移动 · `Enter` 打开操作菜单 · `Esc` 退出
- 菜单：触发构建 / 触发并等待结果 / 触发并实时追日志 / 查看最近状态 / 查看最新日志 / 跟踪最新日志 / 查看构建参数 / 查看任务详情 / 在浏览器打开 / 停止正在进行的构建 / 返回列表 / 退出
- 动作做完自动回到列表刷新；单次失败只提示、不退出
- 参数化任务选「触发构建」会弹出参数表单（Choice 下拉 / String 文本 / Boolean 确认，默认值直接回车），确认参数摘要后触发

### 2.2 全屏 TUI：`loom jk ui [关键字] [--interval 秒]`

```bash
loom jk ui                 # 全部任务
loom jk ui meeting         # 关键字过滤
loom jk ui --interval 10   # 自动刷新间隔（默认 15 秒）
```

布局：左侧任务列表（★ 收藏置顶 → 最近使用 → 其它），右侧预览窗（状态 / 描述 / 最近构建 / 参数 / 最近 8 次构建历史），顶部 `任务 / 队列(N)` 标签，底部消息与按键提示。

| 按键 | 作用 |
|---|---|
| `↑↓` / `j k`、`PgUp/PgDn`、`Home/End` | 移动光标 |
| `Enter` | 打开操作菜单（队列页 = 跳到该任务）；菜单中按数字 `1–11` 直接执行 |
| `Space` | 多选当前任务（`[x]`，自动下移） |
| `b` | 触发已选任务（没选则当前任务）→ 确认框 `y/n` 批量触发（参数化任务用默认参数） |
| `s` | 收藏 / 取消收藏（★ 置顶） |
| `Tab` 或 `1` `2` | 任务 ↔ 队列 切换 |
| `/` | 过滤编辑：直接输入，`Enter` 确定，`Esc` 还原，`Backspace` 删除 |
| `r` | 手动刷新 |
| `q` / `Ctrl+C` | 退出并恢复终端 |

操作菜单：触发构建 / 触发并等待结果 / 触发并实时追日志 / 查看最近状态 / 查看最新日志 / 跟踪最新日志 / 查看构建参数 / 查看任务详情 / 在浏览器打开 / **停止正在进行的构建**（确认 `y` 后 stop）/ 关闭。
需要参数表单或输出日志 / 详情的动作会临时退出全屏在普通终端里显示，按 Enter 返回 TUI。

### 2.3 命令行直球（最常用）

**查**

```bash
loom jk jobs meeting --no-interactive   # 纯文本列表（终端里也强制不交互）
loom jk jobs meeting --json             # JSON 数组
loom jk info  backend/meeting/test       # 任务详情（支持唯一后缀 / 关键字）
loom jk params param-job                # 看该任务需要哪些 -p 参数
loom jk status backend/meeting/test      # 最近一次构建
loom jk status backend/meeting/test 12   # 指定构建号
loom jk status backend/meeting/test -q   # 只输出 SUCCESS / FAILURE / BUILDING
loom jk log backend/meeting/test         # 最近一次控制台日志
loom jk log backend/meeting/test 12      # 指定构建的日志
loom jk log backend/meeting/test -f      # 实时跟踪直到结束
loom jk queue                           # 构建队列
loom jk api "/api/json?tree=jobs[name]" # 任意 Jenkins API 原始 GET
```

**建**

```bash
loom jk build backend/meeting/test                   # 立即触发，不等
loom jk build backend/meeting/test -w                # 等排队 + 等结束；结果非 SUCCESS 退出码 1
loom jk build backend/meeting/test -f                # 等待并实时追日志
loom jk build backend/meeting/test -w --timeout 3600 # 超时秒数（默认 1800）
loom jk build backend/meeting/test -p env=prod -p "note=hello world" -w
loom jk build                                       # 不写任务名 → 选择器 → 参数化任务弹表单
loom jk build backend/meeting/test --dry-run         # 只打印将要执行的操作
```

- 参数化任务不传 `-p` 时按默认值触发
- `-p` 可重复；只按第一个 `=` 拆分，值里可含 `=`；值有空格时加引号：`-p "note=hello world"`
- 不带 `=` 的 `-p` 会直接报错

**停**

```bash
loom jk stop backend/meeting/test        # 交互确认
loom jk stop backend/meeting/test --yes  # 脚本 / 非交互必须加 --yes
loom jk stop                            # 不写任务名 → 选择器
```

## 3. 任务名怎么写

- 完整路径：`folder/job`（支持多层文件夹）
- 唯一后缀或关键字：`backend/meeting/test`、`backend/other/pro` 都可以
- 多个匹配：交互终端弹选择器；非交互 / `--json` 直接报错并列出候选 → 写更完整路径
- 关键字不需要反斜杠或额外引号：`loom jk jobs meeting`

## 4. 脚本 / AI 调用姿势

```bash
loom jk jobs meeting --json                 # stdout 只有 JSON，日志走 stderr
loom jk build backend/meeting/test -w --json   # {ok, job, buildNumber, result, duration, url...}
loom jk status backend/meeting/test -q      # SUCCESS
loom jk log backend/meeting/test --json     # {ok, job, number, text}
```

- `--json`：结构化输出；`-q/--quiet`：只出关键结果（jobs → 名称每行、build -w → 构建号、status → 结果）
- `--no-interactive`（全局）：交互终端里也禁用选择器；管道 / 重定向 / `--json` / `--quiet` 自动纯文本；也可 `LOOM_NON_INTERACTIVE=1`
- 退出码：`0` 成功 · `1` 用户错误（含 `build -w` 结果非 SUCCESS）· `2` 系统错误 · `3` 未找到（任务 / 构建）
- **不要把 `-f`（跟日志）和 `--json` 一起用**——日志流会混进 stdout；要 JSON 结果用 `-w --json`

## 5. 配置与环境变量

- `~/.loomrc`：`modules.jenkins.{url,user,token}`；TUI 的收藏 / 最近使用存在 `modules.jenkins.ui`
- 配置示例见仓库根目录 [`loomrc.example.json`](../../loomrc.example.json)（占位值）；真实配置文件不要提交到 git（`.gitignore` 已忽略常见命名）
- `LOOM_JENKINS_URL` / `LOOM_JENKINS_USER` / `LOOM_JENKINS_TOKEN` 可临时覆盖；`LOOM_CONFIG` 换配置文件路径

## 6. 常见问题

- `认证失败或登录已过期` → 跑 `loom jk -i` 重新登录（Token 可在 Jenkins 设置页撤销重发）
- `任务名 [...] 匹配到多个任务` → 写完整任务路径
- 非交互下 `stop` 提示要 `--yes` → 加 `--yes`
- 脚本里 `jobs` 输出是人读格式 → 加 `--json` 或 `-q` 或 `--no-interactive`