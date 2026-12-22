# Contributing to loom

Thanks for your interest! Issues and pull requests are welcome.

## Development setup

```bash
git clone <your-fork-url>
cd loom-cli
npm install
npm test            # node --test, uses a mock Jenkins server and temp git repos
node bin/loom.js --help
```

Node.js ≥ 18 is required. There is **no build step** — the source is plain ESM JavaScript.

## Project layout

| Path | What |
|---|---|
| `bin/loom.js`, `bin/gtw.js` | CLI entries (`gtw` is the legacy alias for the workspace module) |
| `src/core/` | logger, config (`~/.loomrc`), prompt helpers, `withErrorHandling` — exported as `loom-toolkit/core` |
| `src/commands/` | core commands: `modules`, `doctor`, `install`, `upgrade` |
| `src/modules/jenkins/` | Jenkins REST module (auth, jobs, build, logs, stop, queue) |
| `src/modules/workspace/` | workspace module migrated from `gtw` 1.4.0 (`engine.js`) + loom config/init |
| `skills/loom/SKILL.md` | skill installed by `loom install <tool>` |
| `docs/plugin-dev.md` | how to write a module / plugin |

## Coding conventions

- Keep stdout for data and stderr for human logs. `--json` must produce only JSON on stdout.
- Throw `cliError(message, ExitCode.*)` from `loom-toolkit/core`; wrap actions in `withErrorHandling`.
- Never call `process.exit()` inside commands (breaks Node's fetch/undici cleanup); set `process.exitCode` or throw.
- No company-specific URLs, registries, tokens or defaults in source. Everything must be configurable via `~/.loomrc` or environment variables.
- Keep the dependency list small (currently: `commander`, `chalk`, `prompts`, `execa`).

## Tests

- Add tests under `test/*.test.mjs` using `node:test` and `node:assert/strict`.
- Jenkins tests use the in-repo mock server (`test/mock-jenkins.js`) — no real Jenkins or network access needed.
- Workspace tests create temporary git repos with `git init` — make sure `git` is available in CI.

## Commit / PR

- Conventional Commits are appreciated (`feat: ...`, `fix: ...`, `docs: ...`).
- Update `README.md` / `README.zh-CN.md` and `CHANGELOG.md` when behaviour changes.
- Make sure `npm test` passes before opening a PR.

## Release (maintainers)

1. Bump `version` in `package.json`, update `CHANGELOG.md`.
2. `npm test`
3. `npm publish` (or `npm publish --provenance` from CI).