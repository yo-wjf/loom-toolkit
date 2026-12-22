# Security Policy

## Reporting a vulnerability

Please do **not** open a public issue for security problems. Contact the maintainers privately (for example via GitHub "Report a vulnerability" / Security Advisories) with a description, reproduction steps and affected versions. We aim to respond within a few working days.

## Credential handling

- Jenkins credentials are stored in `~/.loomrc` under `modules.jenkins`. We strongly recommend using a **Jenkins API Token** rather than your password.
- The config file is written with `0600` permissions on POSIX systems; on Windows it relies on the ACL of your user profile. Prefer environment variables (`LOOM_JENKINS_URL`, `LOOM_JENKINS_USER`, `LOOM_JENKINS_TOKEN`) in shared machines and CI.
- loom never sends credentials anywhere except the Jenkins URL you configure.
- loom has no telemetry.
- `loom upgrade` / `loom ws upgrade` downloads the package version from the configured registry; keep `LOOM_UPGRADE_REGISTRY` pointed at a registry you trust.

## Legacy `gtw` config

The workspace module keeps reading the legacy `~/.gtwrc` and `GTW_*` environment variables for backward compatibility. You can migrate to `~/.loomrc` at any time by running `loom ws init` and then removing `~/.gtwrc`.