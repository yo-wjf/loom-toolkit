# loom

[![CI](https://github.com/yo-wjf/loom-toolkit/actions/workflows/ci.yml/badge.svg)](https://github.com/yo-wjf/loom-toolkit/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](./LICENSE)
[![Node.js](https://img.shields.io/badge/node-%3E%3D18-339933.svg)](./package.json)

> An extensible developer toolbox CLI — one entry point, many modules.
> Built-in modules: **Jenkins** and **workspace** (multi-service feature-branch workspaces, migrated from `gtw`).

[中文文档](./README.zh-CN.md)

`loom` aims to be the single command line entrance for daily engineering chores, and to grow by adding modules / plugins instead of yet another standalone tool.

- **One login, then just run commands** — `loom jk init` once (Jenkins URL + username + API Token), every later command authenticates automatically.
- **AI / script friendly** — `--json`, `--quiet`, `--yes`, `--dry-run`, non-interactive mode and explicit exit codes; ships with a `SKILL.md` for AI coding agents (`loom install codex`).
- **Extensible by design** — built-in modules plus external npm plugins (`loom-plugin-*`), see [docs/plugin-dev.md](./docs/plugin-dev.md).
- **Open source, configuration-driven** — no company URLs, registries or defaults baked in; everything lives in `~/.loomrc` or environment variables.
- **Backward compatible** — legacy `gtw` commands still work: `gtw <cmd>` ≡ `loom ws <cmd>`.

## Requirements

- Node.js ≥ 18 (uses built-in `fetch`)
- Git ≥ 2.30 (only for the `workspace` module)
- Optional, for specific `workspace` commands: `glab` (GitLab CLI, for `mr`), `claude` + `lark-cli` (for `summary`)

## Install

```bash
# from this repository
npm install
npm link            # or: npm install -g .

# once published to npm
npm install -g loom-toolkit
```

Verify:

```bash
loom --version
loom doctor
loom --help
```

## Quick start

### Jenkins (loom jk ...)

> Full usage guide (three modes: interactive picker / full-screen TUI / direct CLI + scripting + FAQ): **[src/modules/jenkins/README.md](./src/modules/jenkins/README.md)**.

1. Create an API Token in Jenkins: top-right user name → Configure → **API Token** → Add new Token.
2. Log in once (interactive wizard):

   ```bash
   loom jk init      # or shorthand: loom jk -i
   ```

   or non-interactively:

   ```bash
   loom jk init -u <username> -t <api-token> --url <jenkins-url>
   ```

   Tip: pre-fill the server URL in `~/.loomrc` (`modules.jenkins.url`) so `loom jk init` no longer asks for it — it will only prompt for username and API Token (pass `--url` to override):

   ```json
   { "version": 1, "modules": { "jenkins": { "url": "https://jenkins.example.com" } } }
   ``n
   Also: running any other loom jk <cmd> (e.g. loom jk jobs) in an interactive terminal when not logged in automatically starts the login wizard and then continues with the command; expired credentials trigger a re-login automatically.
   ```

3. Operate:

   ```bash
   loom jk jobs                      # list jobs (folders supported)
   loom jk build demo-app -w         # trigger and wait for the result
   loom jk build demo-app -p env=test -p version=1.2.3 -w
   loom jk status demo-app -q        # SUCCESS / FAILURE / BUILDING
   loom jk log demo-app -f           # follow console log
   loom jk stop demo-app --yes       # stop a running build
   ```

### Workspace (`loom ws ...`, formerly `gtw`)

```bash
loom ws init                                       # interactive config → ~/.loomrc
loom ws add usercenter feat/molei/login -d "login captcha"
loom ws add brmcenter                              # same branch, inferred from cwd
loom ws list                                       # list all requirements
loom ws status feat/molei/login --no-fetch
loom ws sync feat/molei/login
loom ws mr feat/molei/login -t pro
loom ws summary feat/molei/login
loom ws prune feat/molei/login --dry-run           # preview
loom ws prune feat/molei/login --yes               # clean up
```

Legacy `gtw` commands keep working:

```bash
gtw list                 # ≡ loom ws list
gtw add usercenter feat/x -d "..."
gtw mr feat/x -t pro
gtw install codex        # ≡ loom install codex
gtw upgrade              # ≡ loom upgrade
```

## Global options

| Option | Description |
|---|---|
| `--json` | Structured JSON on stdout; logs go to stderr |
| `-y, --yes` | Skip all interactive confirmations |
| `-q, --quiet` | Only print the key result (build number, workspace path, …) |
| `-v, --verbose` | Print HTTP requests / git commands for debugging |
| `--dry-run` | Only print what would be done |

## Configuration

Everything lives in **`~/.loomrc`** (JSON; override path with `LOOM_CONFIG`):

```json
{
  "version": 1,
  "modules": {
    "jenkins": {
      "url": "https://jenkins.example.com",
      "user": "alice",
      "token": "<api-token>"
    },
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

> The file contains your API token: it is written with `0600` permissions on POSIX; on Windows it inherits your user profile ACL. Do not commit or share it. Prefer environment variables in CI.

> Config example: [loomrc.example.json](./loomrc.example.json) (placeholders only). **Never commit your real ~/.loomrc or tokens** — the repo .gitignore ignores common secret file names such as loomrc.json, .loomrc, .env, *.key; keep the real config in your home directory (~/.loomrc).

Environment variables:

| Variable | Description |
|---|---|
| `LOOM_CONFIG` | Alternate config file path |
| `LOOM_NON_INTERACTIVE=1` | Force non-interactive mode |
| `LOOM_JENKINS_URL` / `LOOM_JENKINS_USER` / `LOOM_JENKINS_TOKEN` | Jenkins module overrides |
| `LOOM_PLUGINS` | Comma-separated plugin package names |
| `LOOM_UPGRADE_REGISTRY` | Registry used by `loom upgrade` |
| `GTW_WORKTREE_ROOT`, `GTW_DEFAULT_BRANCH`, `GTW_EDITOR`, `GTW_TERMINAL`, `GTW_INIT_CMD`, `GTW_CLONE_URLS` | Legacy workspace overrides (still honoured) |

The workspace module also keeps reading the legacy `~/.gtwrc`. Precedence: environment variables > `~/.loomrc` > `~/.gtwrc` > defaults.

## Commands

### Core

| Command | Description |
|---|---|
| `loom modules` | List loaded modules and their configuration status |
| `loom doctor` | Check runtime and module configuration status |
| `loom install <tool>` | Install the bundled `loom` skill for `claude` / `cursor` / `codex` (`--dir` to override) |
| `loom upgrade [--check] [--registry <url>]` | Check registry for a newer loom and upgrade |

### jenkins (`jk`)

| Command | Description |
|---|---|
| `loom jk init` (`login`) / `loom jk -i` [-u user] [-t token] [--url url] | Login wizard: save & verify Jenkins credentials (`-i` is shorthand for `init`) |
| `loom jk whoami` / `loom jk doctor` | Show current login / health check |
| `loom jk jobs [keyword]` (`ls`) | List jobs (nested folders, keyword filter) |
| `loom jk info <job>` | Job detail (status, last build, URL) |
| `loom jk params <job>` | Show build parameters |
| `loom jk build <job> [-p k=v ...] [-w] [-f] [--timeout <s>]` (`b`) | Trigger; `-w` wait; `-f` wait & follow log |
| `loom jk status <job> [build]` | Build status (default: last build) |
| `loom jk log <job> [build] [-f]` | Console text / follow |
| `loom jk stop <job> [build]` | Stop a running build (needs `--yes` in non-interactive mode) |
| `loom jk queue` | Build queue |
| `loom jk api <path>` | Raw GET against any Jenkins path |

Job names accept `folder/job` paths and fuzzy keywords (unique suffix / substring match). `-p` can be repeated. Parameterised jobs without `-p` are triggered with their default values.
**Interactive picker (TTY)**: `loom jk jobs [keyword]` opens a picker — keep typing to filter, use ↑↓ to move, Enter opens the action menu for the highlighted job, Esc quits; after an action completes the list is refreshed. Actions: trigger build / trigger & wait / trigger & follow log / last status / latest log / follow latest log / params / job detail / open in browser / stop running build / back / quit.

- Parameterised jobs: choosing a build action opens a form generated from the job's parameter definitions (Choice → select, Boolean → confirm, String/other → text with its default pre-filled), followed by a parameter summary + confirmation.
- `loom jk build` / `status` / `log` / `stop` without a job name open the same picker (`loom jk build` also shows the parameter form for parameterised jobs).
- `--json`, `--quiet`, non-TTY (pipes), `LOOM_NON_INTERACTIVE=1` or the global `--no-interactive` flag fall back to the original plain-text output for scripts.
**Full-screen TUI (`loom jk ui`)**: `loom jk ui [keyword] [--interval 15]` opens a full-screen dashboard (interactive terminal required).

- **Jobs tab**: job list on the left (★ favourites first → recently used → others), filter on top (`/` to type), preview pane on the right (status / description / last build / parameters / last 8 builds history).
- **Queue tab**: `Tab` or `2` switches to the queue view (waiting builds, reason, elapsed time); `Enter` jumps to the job in the Jobs tab.
- **Action menu**: `Enter` opens it (or press number keys 1–11): trigger build / trigger & wait / trigger & follow log / last status / latest log / follow latest log / params / detail / open in browser / stop running build / close. Stopping asks for confirmation (`y`).
- **Multi-select batch trigger**: `Space` marks several jobs, `b` confirms and triggers them (parameterised jobs use default parameters).
- **Favourites / recent**: `s` toggles a favourite; triggered jobs are added to "recent"; persisted in `modules.jenkins.ui` of `~/.loomrc`.
- **Auto refresh**: job statuses and queue refresh every 15s by default (`--interval <seconds>` to change); `r` refreshes manually.
- Keys: `↑↓` or `j/k` move · `Enter` open/execute · `Esc` close menu · `/` filter · `Tab`/`1`/`2` switch tabs · `Space` multi-select · `b` batch trigger · `s` favourite · `r` refresh · `q`/`Ctrl+C` quit.
- Actions needing parameters or printing logs/details temporarily leave the TUI, print normally, and return after pressing Enter.

### workspace (`ws`, alias `gtw`)

| Command | Description |
|---|---|
| `loom ws init` | Configuration wizard (`modules.workspace` in `~/.loomrc`) |
| `loom ws add <service> [branch]` (`a`) | Create / extend a workspace (`-d`, `-b`, `--clone-url`, `--no-init`) |
| `loom ws remove <service> [keyword]` (`rm`) | Remove one service |
| `loom ws prune [keyword]` | Remove the whole branch workspace (dangerous) |
| `loom ws list` (`ls`) | List workspaces |
| `loom ws search <keyword>` (`s`) | Search by description / branch |
| `loom ws info [keyword]` | Workspace details |
| `loom ws status [keyword] [--all] [--no-fetch]` | Git status vs test / base branch |
| `loom ws sync [keyword] [-b base] [--strategy rebase\|merge] [--no-fetch] [-s svc...]` | Sync base branch into the workspace |
| `loom ws mr [keyword] [-t target] [--no-fetch] [--no-wait] [-s svc...]` | Create GitLab merge requests via `glab` |
| `loom ws summary [keywords...] [--background]` | Generate release notes via `claude` + `lark-cli` |
| `loom ws open <keyword>` (`o`) / `loom ws cd <keyword>` | Open in editor / new terminal |
| `loom ws doctor [--fix [tools]]` | Dependency & config health check |

Branch arguments can be omitted inside a workspace (inferred from cwd) and support fuzzy matching on branch name or description. `cloneUrls` has **no built-in defaults** — configure your git host prefixes via `loom ws init`, or pass `--clone-url`.

## Exit codes

| Code | Meaning |
|---|---|
| 0 | Success |
| 1 | User error (bad arguments, cancelled, auth failed, build result not SUCCESS) |
| 2 | System error (network, git failure, …) |
| 3 | Not found (unknown job / build / branch / workspace) |

## Development

```bash
npm install
npm test          # node --test: mock Jenkins server + temp git repos, no real Jenkins needed
```

```
bin/                 loom (main entry) and gtw (legacy alias)
src/core/            logger · config · prompt · run helpers (exported as `loom-toolkit/core`)
src/commands/        core commands: modules, doctor, install, upgrade
src/modules/jenkins/ Jenkins module (REST client + commands)
src/modules/workspace/ workspace module (gtw 1.4.0 engine migrated + loom config/init)
skills/loom/         SKILL.md installed by `loom install <tool>`
docs/                plugin development guide
test/                node:test suites with a built-in mock Jenkins server
```

See [CONTRIBUTING.md](./CONTRIBUTING.md) and [docs/plugin-dev.md](./docs/plugin-dev.md).

## License

[MIT](./LICENSE)