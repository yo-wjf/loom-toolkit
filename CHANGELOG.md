# Changelog

All notable changes to this project will be documented in this file. The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [0.2.0] - 2026-12-22

### Added

- Full-screen TUI `loom jk ui [keyword] [--interval <seconds>]` (`tui`):
  - split panes: job list (filterable, status labels, multi-select checkboxes, favourite ★) + preview pane (status, description, last build, parameters, last 8 builds history);
  - tabs: **Jobs** and **Queue** (queue count, waiting reason, elapsed time; Enter jumps to the job);
  - action menu (Enter, or number keys 1–11): trigger build / trigger & wait / trigger & follow log / last status / latest log / follow latest log / params / detail / open in browser / stop running build / close (stop asks for `y` confirmation);
  - `Space` multi-select + `b` batch trigger with confirmation (parameterised jobs use defaults);
  - favourites (`s`) and recent jobs persisted in `modules.jenkins.ui` of `~/.loomrc`, pinned on top;
  - periodic auto refresh (default 15s, `--interval`), manual refresh `r`, `↑↓`/`j/k` navigation, `/` filter editing, `Tab`/`1`/`2` tab switch, `q`/`Ctrl+C` clean exit.
- Unit tests for TUI display-width helpers and favourite/recent ordering.
## [0.1.0] - 2026-12-22

### Added

- Extensible CLI core (`loom`): global options `--json`, `-y/--yes`, `-q/--quiet`, `-v/--verbose`, `--dry-run`; exit codes `0/1/2/3`; unified `~/.loomrc` config (`LOOM_CONFIG`); external plugin loading (`plugins` / `LOOM_PLUGINS`).
- Core commands: `modules`, `doctor`, `install <claude|cursor|codex>`, `upgrade`.
- **Jenkins module** (`loom jk ...`): `init/login`, `whoami`, `jobs`, `info`, `params`, `build` (`-p`, `-w`, `-f`), `status`, `log` (`-f`), `stop`, `queue`, `api`, `doctor`.
  - API Token (HTTP Basic) auth, CSRF crumb + cookie session handling, nested folder jobs, fuzzy job name resolution, parameterised builds with default fallback, progressive console log streaming.
  - Jenkins address is not hard-coded: configure via `loom jk init`, `~/.loomrc` or `LOOM_JENKINS_*` env vars.
- **Workspace module** (`loom ws ...`), migrated from `gtw-cli` 1.4.0: `add`, `remove`, `prune`, `open`, `cd`, `list`, `search`, `info`, `init`, `doctor`, `status`, `sync`, `mr`, `summary`.
  - Backward compatible: legacy `gtw` command (via `gtw` bin alias), legacy `~/.gtwrc` and `GTW_*` environment variables are still honoured.
  - Company-specific defaults removed: `cloneUrls` default to `[]`, `defaultBranch` defaults to `main`, summary prompt can be replaced via `modules.workspace.summaryPromptFile`.
  - Fixed `--no-init` handling in `add` (previously ignored).
- Skill (`skills/loom/SKILL.md`) for AI coding agents; `loom install claude|cursor|codex`.
- Documentation: English & Chinese READMEs, plugin development guide, contributing guide, security policy, MIT license.
- loom jk init skips the URL prompt when `modules.jenkins.url` is already configured in `~/.loomrc` (or `LOOM_JENKINS_URL`); pass `--url` to override.
- `loom jk -i` / `loom ws -i` shortcuts for `loom jk init` / `loom ws init`; every authenticated `loom jk <cmd>` auto-starts the login wizard when not logged in (interactive terminal) and auto re-logins once on expired credentials.
- Interactive `loom jk jobs` picker (TTY): type-to-filter autocomplete list (↑↓ move, Enter → action menu, Esc quit), action menu with build / wait / follow log / status / log / params / info / open in browser / stop / back / quit, dynamic parameter form for parameterised jobs, auto-return to the refreshed list; `build` / `status` / `log` / `stop` also accept a missing job name and open the picker. Global `--no-interactive` flag; non-TTY / `--json` / `--quiet` keep the plain output.
- Tests: `node:test` suites with a built-in mock Jenkins server and temporary git repositories.