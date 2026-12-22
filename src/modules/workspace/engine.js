// loom workspace 模块核心引擎
// 迁移自 gtw-cli 1.4.0（原 src/*.ts 的编译产物，逻辑保持不变）。
// 改动：logger/配置改由 loom core 注入；品牌、提示词、默认值全部配置化。
import { readFileSync as readSummaryPromptFile } from 'node:fs';
import { info, success, warn, error, debug, dryRunNotice, quietResult, jsonResult, hasEmittedJsonResult, getOptions, cliError, ExitCode } from '../../core/logger.js';
import { loadConfig, isNonInteractive, RC_FILE_PATH } from './config.js';
// src/git.ts
import { execa } from "execa";
import { existsSync as existsSync2 } from "fs";
async function run(cmd, args, options = {}) {
  debug(`$ ${cmd} ${args.join(" ")}${options.cwd ? ` (cwd=${options.cwd})` : ""}`);
  const result = await execa(cmd, args, {
    cwd: options.cwd,
    reject: options.reject ?? false,
    stderr: "pipe",
    stdout: "pipe"
  });
  return {
    stdout: result.stdout?.toString() ?? "",
    stderr: result.stderr?.toString() ?? "",
    exitCode: result.exitCode ?? 0
  };
}
async function ensureGit() {
  try {
    await execa("git", ["--version"], { stdio: "ignore" });
  } catch {
    throw cliError("\u672A\u5B89\u88C5 git", ExitCode.SystemError);
  }
}
async function clone(url, dest) {
  const r = await run("git", ["clone", url, dest]);
  return r.exitCode === 0;
}
async function fetch2(repoDir) {
  const r = await run("git", ["fetch", "origin"], { cwd: repoDir });
  if (r.exitCode !== 0) {
    throw cliError(`fetch \u5931\u8D25: ${r.stderr.trim()}`, ExitCode.SystemError);
  }
}
async function remoteBranchExists(repoDir, branch) {
  const r = await run("git", ["ls-remote", "--exit-code", "--heads", "origin", branch], {
    cwd: repoDir
  });
  return r.exitCode === 0;
}
async function checkoutTrackingBranch(repoDir, branch) {
  const r = await run(
    "git",
    ["checkout", "--track", "-b", branch, `origin/${branch}`],
    { cwd: repoDir }
  );
  if (r.exitCode !== 0) {
    throw cliError(`checkout ${branch} \u5931\u8D25: ${r.stderr.trim()}`, ExitCode.SystemError);
  }
}
async function checkoutNewBranch(repoDir, branch, baseBranch) {
  const r = await run(
    "git",
    ["checkout", "-b", branch, `origin/${baseBranch}`],
    { cwd: repoDir }
  );
  if (r.exitCode !== 0) {
    throw cliError(`\u5206\u652F\u521B\u5EFA\u5931\u8D25: ${r.stderr.trim()}`, ExitCode.SystemError);
  }
}
async function pushUpstream(worktreeDir, branch) {
  const r = await run("git", ["push", "-u", "origin", branch], { cwd: worktreeDir });
  if (r.exitCode !== 0) {
    throw cliError(`\u63A8\u9001\u8FDC\u7A0B\u5206\u652F\u5931\u8D25: ${r.stderr.trim()}`, ExitCode.SystemError);
  }
}
async function hasUncommittedChanges(worktreeDir) {
  if (!existsSync2(worktreeDir)) return false;
  const a = await run("git", ["diff", "--quiet"], { cwd: worktreeDir });
  const b = await run("git", ["diff", "--cached", "--quiet"], { cwd: worktreeDir });
  return a.exitCode !== 0 || b.exitCode !== 0;
}
async function porcelainStatus(worktreeDir) {
  const r = await run("git", ["status", "--porcelain=v1"], { cwd: worktreeDir });
  let staged = 0;
  let unstaged = 0;
  let untracked = 0;
  for (const line of r.stdout.split("\n")) {
    if (!line) continue;
    const x = line[0];
    const y = line[1];
    if (x === "?" && y === "?") {
      untracked++;
      continue;
    }
    if (x && x !== " " && x !== "?") staged++;
    if (y && y !== " ") unstaged++;
  }
  return { staged, unstaged, untracked };
}
async function currentBranch(worktreeDir) {
  const r = await run("git", ["rev-parse", "--abbrev-ref", "HEAD"], { cwd: worktreeDir });
  return r.stdout.trim();
}
async function revParse(worktreeDir, ref) {
  const r = await run("git", ["rev-parse", "--verify", "--quiet", ref], { cwd: worktreeDir });
  if (r.exitCode !== 0) return null;
  return r.stdout.trim() || null;
}
async function aheadBehind(worktreeDir, base, head) {
  const r = await run("git", ["rev-list", "--left-right", "--count", `${base}...${head}`], {
    cwd: worktreeDir
  });
  if (r.exitCode !== 0) return null;
  const parts = r.stdout.trim().split(/\s+/);
  if (parts.length !== 2) return null;
  return { behind: Number(parts[0]) || 0, ahead: Number(parts[1]) || 0 };
}
async function mergeNoFf(worktreeDir, ref, message) {
  const args = ["merge", "--no-ff"];
  if (message) args.push("-m", message);
  args.push(ref);
  const r = await run("git", args, { cwd: worktreeDir });
  return { ok: r.exitCode === 0, stderr: r.stderr.trim() };
}
async function mergeAbort(worktreeDir) {
  await run("git", ["merge", "--abort"], { cwd: worktreeDir });
}
async function rebase(worktreeDir, onto) {
  const r = await run("git", ["rebase", onto], { cwd: worktreeDir });
  return { ok: r.exitCode === 0, stderr: r.stderr.trim() };
}
async function rebaseAbort(worktreeDir) {
  await run("git", ["rebase", "--abort"], { cwd: worktreeDir });
}
async function hasUpstream(worktreeDir) {
  const r = await run(
    "git",
    ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"],
    { cwd: worktreeDir }
  );
  return r.exitCode === 0;
}
async function pushBranch(worktreeDir, branch, setUpstream) {
  const args = ["push"];
  if (setUpstream) args.push("-u");
  args.push("origin", branch);
  const r = await run("git", args, { cwd: worktreeDir });
  return { ok: r.exitCode === 0, stderr: r.stderr.trim() };
}

// src/commands/add.ts
import { existsSync as existsSync5, mkdirSync as mkdirSync2 } from "fs";
import { join as join4 } from "path";

// src/editor.ts
import { spawn } from "child_process";
import { execa as execa2 } from "execa";
async function commandExists(cmd) {
  const which = process.platform === "win32" ? "where" : "which";
  try {
    const r = await execa2(which, [cmd], { reject: false });
    return r.exitCode === 0;
  } catch {
    return false;
  }
}
async function openInEditor(editor, target) {
  if (!editor) {
    warn("\u672A\u914D\u7F6E\u7F16\u8F91\u5668\u547D\u4EE4,\u65E0\u6CD5\u81EA\u52A8\u6253\u5F00\u3002");
    info("\u8BF7\u5728 ~/.loomrc \u4E2D\u6DFB\u52A0\u4EE5\u4E0B\u4EFB\u4E00\u884C:");
    info('  export GTW_EDITOR="idea"      # IntelliJ IDEA');
    info('  export GTW_EDITOR="code"      # VS Code');
    info('  export GTW_EDITOR="cursor"    # Cursor');
    info('  export GTW_EDITOR="webstorm"  # WebStorm');
    info(`\u5DE5\u4F5C\u76EE\u5F55: ${target}`);
    throw cliError("\u7F16\u8F91\u5668\u672A\u914D\u7F6E", ExitCode.UserError);
  }
  if (!await commandExists(editor)) {
    warn(`\u7F16\u8F91\u5668\u547D\u4EE4 '${editor}' \u4E0D\u5B58\u5728,\u8BF7\u786E\u8BA4\u5DF2\u52A0\u5165 PATH`);
    info(`\u5DE5\u4F5C\u76EE\u5F55: ${target}`);
    throw cliError(`\u7F16\u8F91\u5668\u547D\u4EE4 '${editor}' \u4E0D\u5728 PATH`, ExitCode.UserError);
  }
  info(`\u6B63\u5728\u7528 ${editor} \u6253\u5F00: ${target}`);
  const child = spawn(editor, [target], {
    detached: true,
    stdio: "ignore",
    shell: process.platform === "win32"
  });
  child.unref();
}
async function runInitCmd(initCmd, cwd) {
  if (!initCmd) return;
  const [bin, ...args] = initCmd.split(/\s+/);
  if (!await commandExists(bin)) {
    warn(`\u8DF3\u8FC7\u521D\u59CB\u5316\u547D\u4EE4: '${bin}' \u672A\u5B89\u88C5(GTW_INIT_CMD=${initCmd})`);
    return;
  }
  info(`\u6B63\u5728\u6267\u884C: ${initCmd}`);
  await execa2(bin, args, { cwd, stdio: "inherit", reject: false });
}

// src/prompt.ts
import prompts from "prompts";
async function confirm(message, opts2) {
  if (opts2.yes) return true;
  if (isNonInteractive()) {
    throw cliError(`\u9700\u8981\u786E\u8BA4 "${message}",\u975E\u4EA4\u4E92\u6A21\u5F0F\u4E0B\u8BF7\u52A0 --yes`, ExitCode.UserError);
  }
  const res = await prompts({
    type: "confirm",
    name: "ok",
    message,
    initial: false
  });
  return Boolean(res.ok);
}
async function ask(message, opts2) {
  if (opts2.fallback !== void 0) return opts2.fallback;
  if (isNonInteractive()) {
    throw cliError(
      `\u975E\u4EA4\u4E92\u6A21\u5F0F\u4E0B\u9700\u8981\u901A\u8FC7\u53C2\u6570\u63D0\u4F9B: ${message}`,
      ExitCode.UserError
    );
  }
  const res = await prompts({
    type: "text",
    name: "value",
    message
  });
  const value = (res.value ?? "").toString().trim();
  if (opts2.required && !value) {
    throw cliError("\u8F93\u5165\u4E0D\u80FD\u4E3A\u7A7A,\u5DF2\u53D6\u6D88", ExitCode.UserError);
  }
  return value;
}
async function pick(message, choices, opts2) {
  if (opts2.fallbackIndex !== void 0) {
    const choice = choices[opts2.fallbackIndex];
    if (!choice) throw cliError("\u9009\u62E9\u8D85\u51FA\u8303\u56F4", ExitCode.UserError);
    return choice.value;
  }
  if (isNonInteractive()) {
    throw cliError(`\u975E\u4EA4\u4E92\u6A21\u5F0F\u4E0B\u9700\u8981\u660E\u786E\u6307\u5B9A\u9009\u9879: ${message}`, ExitCode.UserError);
  }
  const res = await prompts({
    type: "select",
    name: "value",
    message,
    choices
  });
  if (res.value === void 0) {
    info("\u5DF2\u53D6\u6D88");
    throw cliError("\u7528\u6237\u53D6\u6D88", ExitCode.UserError);
  }
  return res.value;
}

// src/index-store.ts
import { readFileSync as readFileSync2, writeFileSync, existsSync as existsSync3, mkdirSync } from "fs";
import { join as join2, dirname } from "path";
var IndexStore = class {
  path;
  constructor(worktreeRoot) {
    this.path = join2(worktreeRoot, ".index.json");
    if (!existsSync3(worktreeRoot)) mkdirSync(worktreeRoot, { recursive: true });
    if (!existsSync3(this.path)) writeFileSync(this.path, "{}\n", "utf8");
  }
  load() {
    try {
      const raw = readFileSync2(this.path, "utf8").trim() || "{}";
      return JSON.parse(raw);
    } catch {
      return {};
    }
  }
  save(data) {
    if (!existsSync3(dirname(this.path))) mkdirSync(dirname(this.path), { recursive: true });
    writeFileSync(this.path, JSON.stringify(data, null, 2) + "\n", "utf8");
  }
  get(branch) {
    return this.load()[branch];
  }
  has(branch) {
    return this.get(branch) !== void 0;
  }
  upsertService(branch, description, worktreeName, service, baseBranch) {
    const data = this.load();
    const now = nowInShanghai();
    const existing = data[branch];
    if (existing) {
      if (!existing.services.includes(service)) existing.services.push(service);
    } else {
      data[branch] = {
        description,
        worktree_name: worktreeName,
        services: [service],
        base_branch: baseBranch,
        created_at: now
      };
    }
    this.save(data);
    return data[branch];
  }
  removeService(branch, service) {
    const data = this.load();
    const entry = data[branch];
    if (!entry) return 0;
    entry.services = entry.services.filter((s) => s !== service);
    if (entry.services.length === 0) {
      delete data[branch];
      this.save(data);
      return 0;
    }
    this.save(data);
    return entry.services.length;
  }
  drop(branch) {
    const data = this.load();
    if (data[branch]) {
      delete data[branch];
      this.save(data);
    }
  }
  search(keyword) {
    const re = new RegExp(keyword, "i");
    const data = this.load();
    return Object.entries(data).filter(([branch, entry]) => re.test(branch) || re.test(entry.description)).map(([b]) => b);
  }
  list() {
    const data = this.load();
    return Object.entries(data).map(([branch, entry]) => ({ branch, entry })).sort((a, b) => b.entry.created_at.localeCompare(a.entry.created_at));
  }
};
function branchToWorktreeName(branch) {
  return branch.replace(/\//g, "_");
}
function nowInShanghai() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false
  }).formatToParts(/* @__PURE__ */ new Date());
  const get = (t) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")} ${get("hour")}:${get("minute")}`;
}

// src/workspace.ts
import { existsSync as existsSync4, realpathSync } from "fs";
import { join as join3, resolve, sep } from "path";
import prompts2 from "prompts";
function realpathSafe(p) {
  try {
    return realpathSync(p);
  } catch {
    return resolve(p);
  }
}
function detectBranchFromCwd(cfg, cwd = process.cwd()) {
  const root = realpathSafe(cfg.worktreeRoot);
  const here = realpathSafe(cwd);
  const rootWithSep = root.endsWith(sep) ? root : root + sep;
  if (!here.startsWith(rootWithSep)) return null;
  const rel = here.slice(rootWithSep.length);
  const worktreeName = rel.split(sep)[0];
  if (!worktreeName) return null;
  const store = new IndexStore(cfg.worktreeRoot);
  for (const { branch } of store.list()) {
    if (branchToWorktreeName(branch) === worktreeName) return branch;
  }
  return null;
}
async function resolveBranch(keyword, store, globalOpts) {
  if (store.has(keyword)) return keyword;
  const matches = store.search(keyword);
  if (matches.length === 0) {
    throw cliError(`\u672A\u627E\u5230\u5339\u914D '${keyword}' \u7684\u5206\u652F\u6216\u63CF\u8FF0`, ExitCode.NotFound);
  }
  if (matches.length === 1) {
    const branch = matches[0];
    const entry = store.get(branch);
    info(`\u5339\u914D\u5230\u552F\u4E00\u5206\u652F: ${branch}`);
    info(`  \u63CF\u8FF0: ${entry.description}`);
    return branch;
  }
  if (isNonInteractive() || globalOpts.yes || globalOpts.json) {
    warn(`'${keyword}' \u5339\u914D\u5230 ${matches.length} \u4E2A\u5206\u652F,\u8BF7\u66F4\u7CBE\u786E:`);
    matches.forEach((b) => {
      const e = store.get(b);
      info(`  - ${b}  (${e.description})`);
    });
    throw cliError("\u5339\u914D\u4E0D\u552F\u4E00", ExitCode.UserError);
  }
  const choices = matches.map((b) => {
    const e = store.get(b);
    return {
      title: `${b}`,
      description: `${e.description} \xB7 \u670D\u52A1: ${e.services.join(", ")}`,
      value: b
    };
  });
  const res = await prompts2({
    type: "select",
    name: "value",
    message: `\u5339\u914D\u5230 ${matches.length} \u4E2A,\u9009\u4E00\u4E2A`,
    choices
  });
  if (res.value === void 0) throw cliError("\u7528\u6237\u53D6\u6D88", ExitCode.UserError);
  return res.value;
}
async function resolveBranchKeyword(keyword, cfg, globalOpts) {
  if (keyword && keyword.trim()) {
    const store = new IndexStore(cfg.worktreeRoot);
    return resolveBranch(keyword.trim(), store, globalOpts);
  }
  const detected = detectBranchFromCwd(cfg);
  if (detected) {
    info(`\u4ECE\u5F53\u524D\u76EE\u5F55\u63A8\u65AD\u5206\u652F: ${detected}`);
    return detected;
  }
  throw cliError(
    "\u672A\u6307\u5B9A\u5206\u652F,\u4E14\u5F53\u524D\u76EE\u5F55\u4E0D\u5728\u4EFB\u4E00\u5DE5\u4F5C\u7A7A\u95F4\u5185,\u8BF7\u663E\u5F0F\u4F20\u5165\u5206\u652F\u540D\u6216\u63CF\u8FF0\u5173\u952E\u8BCD",
    ExitCode.UserError
  );
}
async function resolveWorkspace(keyword, cfg, globalOpts) {
  const branch = await resolveBranchKeyword(keyword, cfg, globalOpts);
  const worktreeName = branchToWorktreeName(branch);
  const worktreeDir = join3(cfg.worktreeRoot, worktreeName);
  if (!existsSync4(worktreeDir)) {
    throw cliError(`\u5DE5\u4F5C\u7A7A\u95F4 '${worktreeName}' \u4E0D\u5B58\u5728`, ExitCode.NotFound);
  }
  return { branch, worktreeDir };
}

// src/commands/add.ts
async function addCommand(service, branch, cfg, opts2, globalOpts) {
  let actualBranch = branch?.trim();
  if (!actualBranch) {
    const detected = detectBranchFromCwd(cfg);
    if (!detected) {
      throw cliError(
        "\u672A\u6307\u5B9A\u5206\u652F,\u4E14\u5F53\u524D\u76EE\u5F55\u4E0D\u5728\u4EFB\u4E00\u5DE5\u4F5C\u7A7A\u95F4\u5185,\u8BF7\u663E\u5F0F\u4F20\u5165\u5206\u652F\u540D",
        ExitCode.UserError
      );
    }
    info(`\u4ECE\u5F53\u524D\u76EE\u5F55\u63A8\u65AD\u5206\u652F: ${detected}`);
    actualBranch = detected;
  }
  const store = new IndexStore(cfg.worktreeRoot);
  const worktreeName = branchToWorktreeName(actualBranch);
  const baseBranch = opts2.baseBranch || cfg.defaultBranch;
  const worktreeDir = join4(cfg.worktreeRoot, worktreeName, service);
  let description = "";
  const existing = store.get(actualBranch);
  if (existing) {
    description = existing.description;
    info(`\u5DF2\u5B58\u5728\u5206\u652F '${actualBranch}' (\u63CF\u8FF0: ${description}),\u8FFD\u52A0\u670D\u52A1 '${service}'`);
  } else {
    description = await ask("\u8BF7\u8F93\u5165\u9700\u6C42\u63CF\u8FF0(\u5FC5\u586B)", {
      fallback: opts2.description,
      required: true
    });
  }
  if (globalOpts.dryRun) {
    dryRunNotice(`\u5C06 clone \u72EC\u7ACB\u5DE5\u4F5C\u7A7A\u95F4: ${worktreeDir}`);
    dryRunNotice(`\u8FDC\u7AEF\u5206\u652F\u5B58\u5728\u5219 checkout origin/${actualBranch},\u5426\u5219\u57FA\u4E8E origin/${baseBranch} \u65B0\u5EFA`);
    dryRunNotice(`\u7D22\u5F15\u63CF\u8FF0: ${description}`);
    return;
  }
  if (existsSync5(worktreeDir)) {
    info(`\u5DE5\u4F5C\u7A7A\u95F4\u5DF2\u5B58\u5728: ${worktreeDir}`);
    store.upsertService(actualBranch, description, worktreeName, service, baseBranch);
    if (globalOpts.json) {
      jsonResult({ branch: actualBranch, service, worktreeDir, status: "exists" });
    } else if (globalOpts.quiet) {
      quietResult(worktreeDir);
    }
    return;
  }
  const parent = join4(cfg.worktreeRoot, worktreeName);
  if (!existsSync5(parent)) mkdirSync2(parent, { recursive: true });
  if (opts2.cloneUrl) {
    info(`\u514B\u9686\u6307\u5B9A\u4ED3\u5E93: ${opts2.cloneUrl}`);
    const ok = await clone(opts2.cloneUrl, worktreeDir);
    if (!ok) throw cliError("\u514B\u9686\u5931\u8D25", ExitCode.SystemError);
  } else {
    info(`\u6B63\u5728\u4E3A\u670D\u52A1 '${service}' clone \u72EC\u7ACB\u5DE5\u4F5C\u7A7A\u95F4...`);
    let cloned = false;
    for (const prefix of cfg.cloneUrls) {
      const url = `${prefix}/${service}.git`;
      info(`\u5C1D\u8BD5: ${url}`);
      if (await clone(url, worktreeDir)) {
        success(`\u514B\u9686\u6210\u529F: ${url}`);
        cloned = true;
        break;
      }
    }
    if (!cloned) {
      warn(`\u5728\u5E38\u7528\u4ED3\u5E93\u4E2D\u672A\u627E\u5230\u670D\u52A1 '${service}'`);
      const url = await ask("\u8BF7\u8F93\u5165 git \u4ED3\u5E93\u5730\u5740", { required: true });
      const ok = await clone(url, worktreeDir);
      if (!ok) throw cliError("\u514B\u9686\u5931\u8D25", ExitCode.SystemError);
      success("\u514B\u9686\u6210\u529F");
    }
  }
  info("\u6B63\u5728\u62C9\u53D6\u8FDC\u7A0B\u4FE1\u606F...");
  await fetch2(worktreeDir);
  const remoteExists = await remoteBranchExists(worktreeDir, actualBranch);
  let basedOn;
  if (remoteExists) {
    info(`\u8FDC\u7A0B\u5206\u652F\u5DF2\u5B58\u5728,checkout origin/${actualBranch}...`);
    await checkoutTrackingBranch(worktreeDir, actualBranch);
    basedOn = `origin/${actualBranch}`;
  } else {
    info("\u6B63\u5728\u57FA\u4E8E\u9ED8\u8BA4\u5206\u652F\u521B\u5EFA\u65B0\u5206\u652F...");
    await checkoutNewBranch(worktreeDir, actualBranch, baseBranch);
    info("\u6B63\u5728\u63A8\u9001\u8FDC\u7A0B\u5206\u652F...");
    await pushUpstream(worktreeDir, actualBranch);
    basedOn = `origin/${baseBranch} (\u65B0\u5EFA)`;
  }
  success(`Workspace: ${worktreeDir}`);
  success(`\u57FA\u4E8E     : ${basedOn}`);
  store.upsertService(actualBranch, description, worktreeName, service, baseBranch);
  if (opts2.init !== false) {
    await runInitCmd(cfg.initCmd, worktreeDir);
  }
  if (globalOpts.json) {
    jsonResult({
      branch: actualBranch,
      service,
      worktreeDir,
      basedOn,
      status: "created"
    });
  } else if (globalOpts.quiet) {
    quietResult(worktreeDir);
  }
}

// src/commands/remove.ts
import { existsSync as existsSync6, rmSync, rmdirSync } from "fs";
import { join as join5 } from "path";
async function removeCommand(service, keyword, cfg, opts2, globalOpts) {
  const branch = await resolveBranchKeyword(keyword, cfg, globalOpts);
  const store = new IndexStore(cfg.worktreeRoot);
  const worktreeName = branchToWorktreeName(branch);
  const worktreeDir = join5(cfg.worktreeRoot, worktreeName, service);
  if (!existsSync6(worktreeDir)) {
    throw cliError(`\u5DE5\u4F5C\u7A7A\u95F4\u4E0D\u5B58\u5728: ${worktreeDir}`, ExitCode.NotFound);
  }
  if (globalOpts.dryRun) {
    dryRunNotice(`\u5C06\u5220\u9664\u72EC\u7ACB\u5DE5\u4F5C\u7A7A\u95F4: ${worktreeDir}`);
    return;
  }
  if (await hasUncommittedChanges(worktreeDir)) {
    warn(`'${worktreeDir}' \u5B58\u5728\u672A\u63D0\u4EA4\u7684\u4FEE\u6539`);
    const ok = await confirm("\u786E\u8BA4\u5F3A\u5236\u5220\u9664?", { yes: opts2.yes });
    if (!ok) {
      info("\u5DF2\u53D6\u6D88");
      return;
    }
  }
  rmSync(worktreeDir, { recursive: true, force: true });
  success(`\u5DE5\u4F5C\u7A7A\u95F4\u5DF2\u5220\u9664 : ${worktreeDir}`);
  const remaining = store.removeService(branch, service);
  let cleared = false;
  if (remaining === 0) {
    const parent = join5(cfg.worktreeRoot, worktreeName);
    try {
      if (existsSync6(parent)) rmdirSync(parent);
    } catch {
    }
    success("\u8BE5\u5206\u652F\u5DF2\u65E0\u4EFB\u4F55\u670D\u52A1,\u7D22\u5F15\u53CA\u76EE\u5F55\u5DF2\u6E05\u7A7A");
    cleared = true;
  } else {
    success(`\u7D22\u5F15\u5DF2\u66F4\u65B0,\u5206\u652F '${branch}' \u8FD8\u5269 ${remaining} \u4E2A\u670D\u52A1`);
  }
  if (globalOpts.json) {
    jsonResult({ branch, service, worktreeDir, remaining, cleared });
  } else if (globalOpts.quiet) {
    quietResult(worktreeDir);
  }
}

// src/commands/prune.ts
import { existsSync as existsSync7, rmSync as rmSync2, rmdirSync as rmdirSync2 } from "fs";
import { join as join6 } from "path";
async function pruneCommand(keyword, cfg, opts2, globalOpts) {
  const branch = await resolveBranchKeyword(keyword, cfg, globalOpts);
  const store = new IndexStore(cfg.worktreeRoot);
  const entry = store.get(branch);
  const worktreeName = branchToWorktreeName(branch);
  const parent = join6(cfg.worktreeRoot, worktreeName);
  info(`\u5373\u5C06\u6E05\u7A7A\u5206\u652F '${branch}'(\u63CF\u8FF0: ${entry.description})`);
  info("\u5305\u542B\u4EE5\u4E0B\u670D\u52A1:");
  entry.services.forEach((s) => info(`  - ${s}`));
  if (globalOpts.dryRun) {
    dryRunNotice("\u5C06\u5220\u9664\u4E0A\u8FF0\u6240\u6709\u72EC\u7ACB\u5DE5\u4F5C\u7A7A\u95F4");
    return;
  }
  const ok = await confirm("\u786E\u8BA4\u6E05\u7A7A\u5168\u90E8?", { yes: opts2.yes });
  if (!ok) {
    info("\u5DF2\u53D6\u6D88");
    return;
  }
  const removed = [];
  for (const svc of entry.services) {
    const svcWt = join6(parent, svc);
    if (existsSync7(svcWt)) {
      rmSync2(svcWt, { recursive: true, force: true });
      success(`\u5DF2\u5220\u9664: ${svc}`);
      removed.push(svc);
    }
  }
  store.drop(branch);
  try {
    if (existsSync7(parent)) rmdirSync2(parent);
  } catch {
  }
  success(`\u5206\u652F '${branch}' \u5DF2\u5F7B\u5E95\u6E05\u7A7A`);
  if (globalOpts.json) {
    jsonResult({ branch, removedServices: removed, parent });
  } else if (globalOpts.quiet) {
    quietResult(branch);
  }
}

// src/commands/open.ts
async function openCommand(keyword, cfg, _opts, globalOpts) {
  const { branch, worktreeDir } = await resolveWorkspace(keyword, cfg, globalOpts);
  if (globalOpts.json) {
    jsonResult({ branch, worktreeDir });
    return;
  }
  if (globalOpts.quiet) {
    quietResult(worktreeDir);
    return;
  }
  await openInEditor(cfg.editor, worktreeDir);
}

// src/commands/list.ts
import { join as join7 } from "path";
async function listCommand(cfg, globalOpts) {
  const store = new IndexStore(cfg.worktreeRoot);
  const entries = store.list();
  const enriched = entries.map(({ branch, entry }) => {
    const worktreeDir = join7(cfg.worktreeRoot, branchToWorktreeName(branch));
    return {
      branch,
      description: entry.description,
      services: entry.services,
      baseBranch: entry.base_branch,
      createdAt: entry.created_at,
      worktreeName: entry.worktree_name,
      worktreeDir,
      servicePaths: entry.services.map((s) => join7(worktreeDir, s))
    };
  });
  if (globalOpts.json) {
    jsonResult(enriched);
    return;
  }
  if (globalOpts.quiet) {
    enriched.forEach((e) => quietResult(e.worktreeDir));
    return;
  }
  if (enriched.length === 0) {
    info("\u6682\u65E0 worktree");
    return;
  }
  info(`\u5171 ${enriched.length} \u4E2A worktree:`);
  info("");
  for (const e of enriched) {
    info(`\u25CF ${e.branch}`);
    info(`  \u63CF\u8FF0: ${e.description}`);
    info(`  \u670D\u52A1: ${e.services.join(", ")}`);
    info(`  \u8DEF\u5F84: ${e.worktreeDir}`);
    info(`  \u521B\u5EFA: ${e.createdAt}`);
    info("");
  }
}

// src/commands/search.ts
import { join as join8 } from "path";
async function searchCommand(keyword, cfg, globalOpts) {
  const store = new IndexStore(cfg.worktreeRoot);
  const matches = store.search(keyword);
  if (matches.length === 0) {
    throw cliError(`\u672A\u627E\u5230\u5339\u914D '${keyword}' \u7684 worktree`, ExitCode.NotFound);
  }
  const enriched = matches.map((branch) => {
    const entry = store.get(branch);
    return {
      branch,
      description: entry.description,
      services: entry.services,
      worktreeDir: join8(cfg.worktreeRoot, branchToWorktreeName(branch)),
      createdAt: entry.created_at
    };
  });
  if (globalOpts.json) {
    jsonResult(enriched);
    return;
  }
  if (globalOpts.quiet) {
    enriched.forEach((m) => quietResult(m.branch));
    return;
  }
  if (matches.length === 1) {
    const m = enriched[0];
    info(`\u5339\u914D\u552F\u4E00\u7ED3\u679C: ${m.branch}`);
    info(`  \u63CF\u8FF0: ${m.description}`);
    info(`  \u670D\u52A1: ${m.services.join(", ")}`);
    info(`  \u8DEF\u5F84: ${m.worktreeDir}`);
    info("");
    info(`\u8981\u6253\u5F00,\u8BF7\u8FD0\u884C: loom ws open ${m.branch}`);
    return;
  }
  info(`\u627E\u5230 ${matches.length} \u4E2A\u5339\u914D:`);
  info("");
  enriched.forEach((m, i) => {
    info(`  ${i + 1}) ${m.branch}`);
    info(`     \u63CF\u8FF0: ${m.description}`);
    info(`     \u670D\u52A1: ${m.services.join(", ")}`);
    info(`     \u8DEF\u5F84: ${m.worktreeDir}`);
  });
  info("");
  info(`\u8981\u6253\u5F00,\u8BF7\u8FD0\u884C: loom ws open <\u5206\u652F>`);
}

// src/commands/info.ts
import { join as join9 } from "path";
async function infoCommand(keyword, cfg, globalOpts) {
  const branch = await resolveBranchKeyword(keyword, cfg, globalOpts);
  const store = new IndexStore(cfg.worktreeRoot);
  const entry = store.get(branch);
  const worktreeName = branchToWorktreeName(branch);
  const worktreeDir = join9(cfg.worktreeRoot, worktreeName);
  if (globalOpts.json) {
    jsonResult({
      branch,
      description: entry.description,
      services: entry.services,
      baseBranch: entry.base_branch,
      createdAt: entry.created_at,
      worktreeName,
      worktreeDir
    });
    return;
  }
  if (globalOpts.quiet) {
    quietResult(worktreeDir);
    return;
  }
  info(`\u25CF ${branch}`);
  info(`  \u63CF\u8FF0     : ${entry.description}`);
  info(`  \u670D\u52A1     : ${entry.services.join(", ")}`);
  info(`  \u57FA\u7840\u5206\u652F : ${entry.base_branch}`);
  info(`  \u521B\u5EFA\u65F6\u95F4 : ${entry.created_at}`);
  info(`  \u76EE\u5F55     : ${worktreeDir}`);
}

// src/commands/doctor.ts
import { existsSync as existsSync8 } from "fs";
import { execa as execa3 } from "execa";
var INSTALLABLE_TOOLS = [
  {
    key: "glab",
    bin: "glab",
    install: [
      { cmd: "brew", args: ["install", "glab"], needs: "brew", platforms: ["darwin", "linux"] },
      { cmd: "winget", args: ["install", "--id", "GitLab.GLab", "-e", "--silent"], needs: "winget", platforms: ["win32"] },
      { cmd: "scoop", args: ["install", "glab"], needs: "scoop", platforms: ["win32"] },
      { cmd: "choco", args: ["install", "glab", "-y"], needs: "choco", platforms: ["win32"] },
      {
        cmd: "powershell",
        args: [
          "-NoProfile",
          "-ExecutionPolicy",
          "Bypass",
          "-Command",
          "$ErrorActionPreference='Stop'; $u='https://gitlab.com/gitlab-org/cli/-/releases/permalink/latest/downloads/glab_windows_amd64.msi'; $f=Join-Path $env:TEMP 'glab.msi'; Invoke-WebRequest -Uri $u -OutFile $f; Start-Process msiexec.exe -ArgumentList '/i', $f, '/qn', '/norestart' -Wait -Verb RunAs"
        ],
        needs: "powershell",
        platforms: ["win32"]
      }
    ],
    manual: "https://gitlab.com/gitlab-org/cli/-/releases (\u4E0B\u8F7D glab_windows_amd64.msi \u53CC\u51FB\u5B89\u88C5)"
  },
  {
    key: "lark-cli",
    bin: "lark-cli",
    install: [
      { cmd: "npm", args: ["install", "-g", "@larksuite/lark-cli"], needs: "npm" }
    ],
    manual: "npm i -g @larksuite/lark-cli"
  },
  {
    key: "claude",
    bin: "claude",
    install: [
      { cmd: "npm", args: ["install", "-g", "@anthropic-ai/claude-code"], needs: "npm" }
    ],
    manual: "https://docs.claude.com/claude-code"
  }
];
function findTool(key) {
  return INSTALLABLE_TOOLS.find((t) => t.key === key);
}
async function installTool(tool, dryRun) {
  const currentPlatform = process.platform;
  let attempted = false;
  for (const step of tool.install) {
    if (step.platforms && !step.platforms.includes(currentPlatform)) continue;
    if (step.needs && !await commandExists(step.needs)) continue;
    attempted = true;
    info(`\u6B63\u5728\u5B89\u88C5 ${tool.key}: ${step.cmd} ${step.args.join(" ")}`);
    if (dryRun) {
      dryRunNotice(`${step.cmd} ${step.args.join(" ")}`);
      return true;
    }
    const r = await execa3(step.cmd, step.args, { reject: false, stdio: "inherit" });
    if (r.exitCode === 0) {
      success(`${tool.key} \u5B89\u88C5\u5B8C\u6210`);
      return true;
    }
    warn(`${step.cmd} \u5B89\u88C5 ${tool.key} \u5931\u8D25(exit=${r.exitCode})`);
  }
  if (!attempted) {
    const candidates = tool.install.filter((s) => !s.platforms || s.platforms.includes(currentPlatform)).map((s) => s.needs).filter((n) => Boolean(n));
    if (candidates.length > 0) {
      warn(
        `\u672A\u68C0\u6D4B\u5230\u53EF\u7528\u7684\u5305\u7BA1\u7406\u5668(\u5C1D\u8BD5\u8FC7: ${candidates.join(" / ")}),\u65E0\u6CD5\u81EA\u52A8\u5B89\u88C5 ${tool.key}`
      );
      if (currentPlatform === "win32") {
        info(
          `\u5EFA\u8BAE\u5148\u88C5 winget(Win10/11 \u81EA\u5E26,\u53EF\u5728'\u5FAE\u8F6F\u5546\u5E97'\u641C\u7D22 "App Installer" \u4E00\u952E\u5B89\u88C5),\u88C5\u597D\u540E\u91CD\u8DD1 loom ws doctor --fix,\u540E\u7EED\u4E5F\u80FD winget upgrade \u81EA\u52A8\u8DDF\u7248\u672C`
        );
      }
    } else {
      warn(`\u5F53\u524D\u5E73\u53F0 (${currentPlatform}) \u6CA1\u6709\u81EA\u52A8\u5B89\u88C5\u901A\u9053`);
    }
  }
  warn(`\u8BF7\u53C2\u8003: ${tool.manual}`);
  return false;
}
async function doctorCommand(cfg, opts2, globalOpts) {
  const results = [];
  results.push({
    name: "git",
    ok: await commandExists("git"),
    detail: "\u7248\u672C\u63A7\u5236(\u5FC5\u9700)"
  });
  results.push({
    name: "node",
    ok: await commandExists("node"),
    detail: `\u5F53\u524D Node ${process.version}`
  });
  results.push({
    name: "~/.loomrc",
    ok: existsSync8(RC_FILE_PATH),
    detail: existsSync8(RC_FILE_PATH) ? RC_FILE_PATH : "\u4F7F\u7528\u9ED8\u8BA4\u914D\u7F6E"
  });
  results.push({
    name: "worktreeRoot",
    ok: existsSync8(cfg.worktreeRoot),
    detail: cfg.worktreeRoot
  });
  if (cfg.editor) {
    results.push({
      name: `editor (${cfg.editor})`,
      ok: await commandExists(cfg.editor),
      detail: cfg.editor
    });
  } else {
    results.push({
      name: "editor",
      ok: false,
      detail: "\u672A\u914D\u7F6E GTW_EDITOR(open / search \u547D\u4EE4\u5C06\u65E0\u6CD5\u6253\u5F00\u7F16\u8F91\u5668)"
    });
  }
  if (cfg.terminal) {
    results.push({
      name: `terminal (${cfg.terminal})`,
      ok: cfg.terminal === "terminal" || await commandExists(cfg.terminal),
      detail: cfg.terminal
    });
  }
  if (cfg.initCmd) {
    const bin = cfg.initCmd.split(/\s+/)[0];
    results.push({
      name: `initCmd (${bin})`,
      ok: await commandExists(bin),
      detail: cfg.initCmd
    });
  }
  const glabOk = await commandExists("glab");
  results.push({
    name: "glab",
    ok: glabOk,
    detail: glabOk ? "GitLab CLI" : "\u672A\u5B89\u88C5 \u2014 loom ws mr \u9700\u8981\u5B83(brew install glab)"
  });
  const claudeOk = await commandExists("claude");
  results.push({
    name: "claude",
    ok: claudeOk,
    detail: claudeOk ? "Claude Code CLI" : "\u672A\u5B89\u88C5 \u2014 loom ws summary \u9700\u8981\u5B83"
  });
  const larkOk = await commandExists("lark-cli");
  results.push({
    name: "lark-cli",
    ok: larkOk,
    detail: larkOk ? "\u98DE\u4E66 CLI" : "\u672A\u5B89\u88C5 \u2014 loom ws summary \u9700\u8981\u5B83(npm i -g @larksuite/lark-cli)"
  });
  const failed = results.filter((r) => !r.ok);
  if (globalOpts.json && !opts2.fix) {
    jsonResult({
      ok: failed.length === 0,
      checks: results,
      config: cfg
    });
    return;
  }
  info("loom ws doctor");
  info("");
  for (const r of results) {
    const mark = r.ok ? "\u2713" : "\u2717";
    info(`  ${mark} ${r.name.padEnd(24)} ${r.detail}`);
  }
  info("");
  if (!opts2.fix) {
    if (failed.length === 0) success("\u6240\u6709\u68C0\u67E5\u901A\u8FC7");
    else warn(`${failed.length} \u9879\u9700\u8981\u5173\u6CE8`);
    return;
  }
  const requested = typeof opts2.fix === "string" ? opts2.fix.split(",").map((s) => s.trim()).filter(Boolean) : null;
  if (requested) {
    const unknown = requested.filter((k) => !findTool(k));
    if (unknown.length > 0) {
      throw cliError(
        `--fix \u4E0D\u8BC6\u522B\u8FD9\u4E9B\u5DE5\u5177: ${unknown.join(", ")};\u53EF\u9009: ${INSTALLABLE_TOOLS.map((t) => t.key).join(", ")}`,
        ExitCode.UserError
      );
    }
  }
  const targets = [];
  for (const tool of INSTALLABLE_TOOLS) {
    if (requested && !requested.includes(tool.key)) continue;
    if (await commandExists(tool.bin)) {
      if (requested) info(`${tool.key} \u5DF2\u5B89\u88C5,\u8DF3\u8FC7`);
      continue;
    }
    targets.push(tool);
  }
  if (targets.length === 0) {
    success(requested ? "\u6307\u5B9A\u7684\u5DE5\u5177\u5747\u5DF2\u5B89\u88C5" : "\u6CA1\u6709\u9700\u8981\u5B89\u88C5\u7684\u5DE5\u5177");
    return;
  }
  const installed = [];
  const failedInstalls = [];
  for (const tool of targets) {
    const ok = await installTool(tool, globalOpts.dryRun);
    if (ok) installed.push(tool.key);
    else failedInstalls.push(tool.key);
  }
  info("");
  if (failedInstalls.length === 0) success(`\u5DF2\u5B89\u88C5 ${installed.length} \u4E2A\u5DE5\u5177`);
  else warn(`\u5DF2\u5B89\u88C5 ${installed.length} \u4E2A,\u5931\u8D25 ${failedInstalls.length} \u4E2A`);
  if (globalOpts.json) {
    jsonResult({
      ok: failedInstalls.length === 0,
      installed,
      failed: failedInstalls
    });
  }
}


// src/commands/status.ts
import { existsSync as existsSync10 } from "fs";
import { join as join11 } from "path";
import chalk2 from "chalk";
var TEST_BRANCH = "test";
async function gatherServiceStatus(worktreeDir, service, proBranch) {
  const result = {
    service,
    worktreeDir,
    exists: existsSync10(worktreeDir)
  };
  if (!result.exists) {
    result.error = "worktree \u76EE\u5F55\u4E0D\u5B58\u5728";
    return result;
  }
  try {
    const branch = await currentBranch(worktreeDir);
    result.currentBranch = branch;
    result.uncommitted = await porcelainStatus(worktreeDir);
    const remoteRef = `origin/${branch}`;
    const proRef = `origin/${proBranch}`;
    const testRef = `origin/${TEST_BRANCH}`;
    const remoteSha = await revParse(worktreeDir, remoteRef);
    if (remoteSha) {
      const ab = await aheadBehind(worktreeDir, remoteRef, "HEAD");
      result.unpushed = { ahead: ab?.ahead ?? 0, hasRemote: true };
    } else {
      result.unpushed = { ahead: 0, hasRemote: false };
    }
    const testSha = await revParse(worktreeDir, testRef);
    if (testSha) {
      const ab = await aheadBehind(worktreeDir, testRef, "HEAD");
      result.notInTest = { count: ab?.ahead ?? 0, hasRef: true };
    } else {
      result.notInTest = { count: 0, hasRef: false };
    }
    const proSha = await revParse(worktreeDir, proRef);
    if (proSha) {
      const ab = await aheadBehind(worktreeDir, proRef, "HEAD");
      result.notInPro = { count: ab?.ahead ?? 0, hasRef: true };
    } else {
      result.notInPro = { count: 0, hasRef: false };
    }
    result.readyForProMr = !!result.notInTest && result.notInTest.hasRef && result.notInTest.count === 0 && !!result.notInPro && result.notInPro.hasRef && result.notInPro.count > 0;
  } catch (err) {
    result.error = err.message;
  }
  return result;
}
var ANSI_RE = /\x1b\[[0-9;]*m/g;
function visibleWidth(s) {
  const stripped = s.replace(ANSI_RE, "");
  let w = 0;
  for (const ch of stripped) {
    const code = ch.codePointAt(0) ?? 0;
    if (code >= 4352 && code <= 4447 || code >= 11904 && code <= 12350 || code >= 12353 && code <= 13311 || code >= 13312 && code <= 19903 || code >= 19968 && code <= 40959 || code >= 40960 && code <= 42191 || code >= 44032 && code <= 55203 || code >= 63744 && code <= 64255 || code >= 65072 && code <= 65103 || code >= 65280 && code <= 65376 || code >= 65504 && code <= 65510 || code >= 127744 && code <= 129791) {
      w += 2;
    } else {
      w += 1;
    }
  }
  return w;
}
function padEndVisual(s, width) {
  const diff = width - visibleWidth(s);
  return diff > 0 ? s + " ".repeat(diff) : s;
}
function fmtUncommitted(u) {
  if (!u) return chalk2.gray("-");
  const sum = u.staged + u.unstaged + u.untracked;
  if (sum === 0) return chalk2.gray("\u5E72\u51C0");
  const parts = [];
  if (u.staged) parts.push(chalk2.green(`+${u.staged}`));
  if (u.unstaged) parts.push(chalk2.yellow(`~${u.unstaged}`));
  if (u.untracked) parts.push(chalk2.red(`?${u.untracked}`));
  return parts.join(" ");
}
function fmtUnpushed(u) {
  if (!u) return chalk2.gray("-");
  if (!u.hasRemote) return chalk2.gray("\u8FDC\u7A0B\u672A\u5EFA");
  if (u.ahead === 0) return chalk2.gray("\u5DF2\u63A8\u9001");
  return chalk2.yellow(`\u5F85\u63A8 ${u.ahead}`);
}
function fmtVsBranch(d) {
  if (!d) return chalk2.gray("-");
  if (!d.hasRef) return chalk2.gray("\u8FDC\u7A0B\u4E0D\u5B58\u5728");
  if (d.count === 0) return chalk2.green("\u5168\u90E8\u5DF2\u5408\u5165");
  return chalk2.yellow(`\u5F85\u5408 ${d.count}`);
}
function fmtNote(s) {
  if (s.readyForProMr) return chalk2.bold.green("\u53EF\u63D0 pro MR");
  return "";
}
function buildRows(b, proBranch) {
  const headers = ["\u670D\u52A1", "\u672C\u5730\u6539\u52A8", "\u672A\u63A8\u9001", "vs test", `vs ${proBranch}`, "\u5907\u6CE8"];
  const rows = b.services.map((s) => {
    if (!s.exists || s.error) {
      const msg = chalk2.red(s.error ?? "\u4E0D\u5B58\u5728");
      return { cells: [chalk2.cyan(s.service), msg, "", "", "", ""] };
    }
    return {
      cells: [
        chalk2.bold.cyan(s.service),
        fmtUncommitted(s.uncommitted),
        fmtUnpushed(s.unpushed),
        fmtVsBranch(s.notInTest),
        fmtVsBranch(s.notInPro),
        fmtNote(s)
      ]
    };
  });
  return { headers, rows };
}
function renderTable(headers, rows) {
  const cols = headers.length;
  const widths = headers.map((h) => visibleWidth(h));
  for (const r of rows) {
    for (let i = 0; i < cols; i++) {
      widths[i] = Math.max(widths[i], visibleWidth(r.cells[i] ?? ""));
    }
  }
  const top = "\u250C" + widths.map((w) => "\u2500".repeat(w + 2)).join("\u252C") + "\u2510";
  const sep2 = "\u251C" + widths.map((w) => "\u2500".repeat(w + 2)).join("\u253C") + "\u2524";
  const bot = "\u2514" + widths.map((w) => "\u2500".repeat(w + 2)).join("\u2534") + "\u2518";
  const headerLine = "\u2502 " + headers.map((h, i) => chalk2.bold(padEndVisual(h, widths[i]))).join(" \u2502 ") + " \u2502";
  const lines = [top, headerLine, sep2];
  for (const r of rows) {
    const line = "\u2502 " + r.cells.map((c, i) => padEndVisual(c ?? "", widths[i])).join(" \u2502 ") + " \u2502";
    lines.push(line);
  }
  lines.push(bot);
  return lines;
}
function printBranchStatus(b, proBranch) {
  info(chalk2.bold(`\u25CF ${b.branch}`) + chalk2.gray(`  ${b.description}`));
  const { headers, rows } = buildRows(b, proBranch);
  for (const line of renderTable(headers, rows)) info(line);
}
async function statusCommand(keyword, cfg, opts2, globalOpts) {
  const store = new IndexStore(cfg.worktreeRoot);
  let branches;
  if (opts2.all) {
    branches = store.list().map((x) => x.branch);
  } else {
    const branch = await resolveBranchKeyword(keyword, cfg, globalOpts);
    branches = [branch];
  }
  if (branches.length === 0) {
    info("\u7D22\u5F15\u4E3A\u7A7A");
    if (globalOpts.json) jsonResult([]);
    return;
  }
  const fetchedRepos = /* @__PURE__ */ new Set();
  const results = [];
  for (const branch of branches) {
    const entry = store.get(branch);
    const worktreeDir = join11(cfg.worktreeRoot, branchToWorktreeName(branch));
    const services = [];
    for (const svc of entry.services) {
      const svcWt = join11(worktreeDir, svc);
      if (!opts2.noFetch && existsSync10(svcWt) && !fetchedRepos.has(svc)) {
        try {
          await fetch2(svcWt);
        } catch (err) {
          warn(`fetch ${svc} \u5931\u8D25: ${err.message}`);
        }
        fetchedRepos.add(svc);
      }
      services.push(await gatherServiceStatus(svcWt, svc, cfg.defaultBranch));
    }
    results.push({
      branch,
      description: entry.description,
      worktreeDir,
      services
    });
  }
  if (globalOpts.json) {
    jsonResult(opts2.all ? results : results[0]);
    return;
  }
  if (globalOpts.quiet) {
    for (const b of results) {
      for (const s of b.services) {
        if (s.readyForProMr) quietResult(`${b.branch}/${s.service}`);
      }
    }
    return;
  }
  results.forEach((b, i) => {
    if (i > 0) info("");
    printBranchStatus(b, cfg.defaultBranch);
  });
}

// src/commands/sync.ts
import { existsSync as existsSync11 } from "fs";
import { join as join12 } from "path";
async function syncOne(svcWt, service, base, strategy, dryRun) {
  if (!existsSync11(svcWt)) {
    return { service, ok: false, reason: "worktree \u4E0D\u5B58\u5728" };
  }
  const uncommitted = await hasUncommittedChanges(svcWt);
  if (uncommitted) {
    return { service, ok: false, reason: "\u5B58\u5728\u672A\u63D0\u4EA4\u6539\u52A8,\u5148 commit \u6216 stash" };
  }
  const ab = await aheadBehind(svcWt, `origin/${base}`, "HEAD");
  if (!ab) {
    return { service, ok: false, reason: `\u65E0\u6CD5\u8BA1\u7B97\u4E0E origin/${base} \u7684\u5DEE\u8DDD` };
  }
  if (ab.behind === 0) {
    return { service, ok: true, reason: "\u5DF2\u6700\u65B0", ...ab };
  }
  if (dryRun) {
    dryRunNotice(
      `${service}: ${strategy} origin/${base} (\u843D\u540E ${ab.behind})`
    );
    return { service, ok: true, reason: "dry-run", ...ab };
  }
  if (strategy === "rebase") {
    const r = await rebase(svcWt, `origin/${base}`);
    if (!r.ok) {
      error(`${service}: rebase \u51B2\u7A81,\u6B63\u5728 abort`);
      await rebaseAbort(svcWt);
      return { service, ok: false, reason: `rebase \u51B2\u7A81: ${r.stderr}`, ...ab };
    }
  } else {
    const r = await mergeNoFf(svcWt, `origin/${base}`, `Merge origin/${base} into HEAD`);
    if (!r.ok) {
      error(`${service}: merge \u51B2\u7A81,\u6B63\u5728 abort`);
      await mergeAbort(svcWt);
      return { service, ok: false, reason: `merge \u51B2\u7A81: ${r.stderr}`, ...ab };
    }
  }
  success(`${service}: \u5DF2 ${strategy} origin/${base}`);
  return { service, ok: true, ...ab };
}
async function syncCommand(keyword, cfg, opts2, globalOpts) {
  const branch = await resolveBranchKeyword(keyword, cfg, globalOpts);
  const store = new IndexStore(cfg.worktreeRoot);
  const entry = store.get(branch);
  const base = opts2.baseBranch ?? cfg.defaultBranch;
  const strategy = opts2.strategy ?? "rebase";
  const worktreeDir = join12(cfg.worktreeRoot, branchToWorktreeName(branch));
  let targetServices = entry.services;
  if (opts2.services && opts2.services.length > 0) {
    const set = new Set(opts2.services);
    targetServices = entry.services.filter((s) => set.has(s));
  }
  info(`\u5C06 '${branch}' \u4E0E origin/${base} \u540C\u6B65 (${strategy})`);
  info("\u6D89\u53CA\u670D\u52A1:");
  targetServices.forEach((s) => info(`  - ${s}`));
  if (!opts2.noFetch && !globalOpts.dryRun) {
    for (const svc of targetServices) {
      const svcWt = join12(worktreeDir, svc);
      if (existsSync11(svcWt)) {
        try {
          await fetch2(svcWt);
        } catch (err) {
          warn(`fetch ${svc} \u5931\u8D25: ${err.message}`);
        }
      }
    }
  }
  const results = [];
  for (const svc of targetServices) {
    const svcWt = join12(worktreeDir, svc);
    results.push(await syncOne(svcWt, svc, base, strategy, globalOpts.dryRun));
  }
  const failed = results.filter((r) => !r.ok);
  if (globalOpts.json) {
    jsonResult({ branch, base, strategy, results });
  } else if (globalOpts.quiet) {
    results.filter((r) => r.ok).forEach((r) => quietResult(r.service));
  }
  if (failed.length > 0) {
    warn(`${failed.length} \u4E2A\u670D\u52A1\u540C\u6B65\u5931\u8D25:`);
    failed.forEach((r) => warn(`  - ${r.service}: ${r.reason}`));
    throw cliError("\u90E8\u5206\u670D\u52A1\u540C\u6B65\u5931\u8D25", ExitCode.SystemError);
  }
}

// src/terminal.ts
import { spawn as spawn2 } from "child_process";
import { platform as platform2 } from "os";
async function defaultTerminal() {
  if (platform2() === "win32") return "powershell";
  if (platform2() === "darwin") {
    if (await commandExists("ghostty")) return "ghostty";
    return "terminal";
  }
  if (await commandExists("x-terminal-emulator")) return "x-terminal-emulator";
  if (await commandExists("gnome-terminal")) return "gnome-terminal";
  return "";
}
function buildInvocation(terminal, target) {
  const normalized = terminal.toLowerCase();
  if (normalized === "ghostty") {
    if (platform2() === "darwin") {
      return {
        command: "open",
        args: ["-na", "Ghostty.app", "--args", `--working-directory=${target}`]
      };
    }
    return { command: terminal, args: [`--working-directory=${target}`] };
  }
  if (normalized === "terminal" || normalized === "terminal.app") {
    return { command: "open", args: ["-a", "Terminal", target] };
  }
  if (normalized === "powershell" || normalized === "powershell.exe") {
    return {
      command: terminal,
      args: ["-NoExit", "-Command", `Set-Location -LiteralPath '${target.replace(/'/g, "''")}'`],
      shell: true
    };
  }
  if (normalized === "pwsh" || normalized === "pwsh.exe") {
    return {
      command: terminal,
      args: ["-NoExit", "-Command", `Set-Location -LiteralPath '${target.replace(/'/g, "''")}'`],
      shell: true
    };
  }
  if (normalized === "wt" || normalized === "wt.exe") {
    return { command: terminal, args: ["-d", target], shell: true };
  }
  if (normalized === "x-terminal-emulator") {
    return { command: terminal, args: ["--working-directory", target] };
  }
  if (normalized === "gnome-terminal") {
    return { command: terminal, args: ["--working-directory", target] };
  }
  throw cliError(
    `\u6682\u4E0D\u652F\u6301\u7EC8\u7AEF\u547D\u4EE4 '${terminal}',\u8BF7\u914D\u7F6E ghostty / terminal / powershell / pwsh / wt`,
    ExitCode.UserError
  );
}
async function openInTerminal(terminal, target) {
  const selected = terminal || await defaultTerminal();
  if (!selected) {
    info(`\u5DE5\u4F5C\u76EE\u5F55: ${target}`);
    throw cliError("\u7EC8\u7AEF\u672A\u914D\u7F6E", ExitCode.UserError);
  }
  const invocation = buildInvocation(selected, target);
  if (!await commandExists(invocation.command)) {
    warn(`\u7EC8\u7AEF\u547D\u4EE4 '${invocation.command}' \u4E0D\u5B58\u5728,\u8BF7\u786E\u8BA4\u5DF2\u52A0\u5165 PATH`);
    info(`\u5DE5\u4F5C\u76EE\u5F55: ${target}`);
    throw cliError(`\u7EC8\u7AEF\u547D\u4EE4 '${invocation.command}' \u4E0D\u5728 PATH`, ExitCode.UserError);
  }
  info(`\u6B63\u5728\u7528 ${selected} \u6253\u5F00: ${target}`);
  const child = spawn2(invocation.command, invocation.args, {
    detached: true,
    stdio: "ignore",
    shell: invocation.shell
  });
  child.unref();
}

// src/commands/cd.ts
async function cdCommand(keyword, cfg, globalOpts) {
  const { branch, worktreeDir } = await resolveWorkspace(keyword, cfg, globalOpts);
  if (globalOpts.json) {
    jsonResult({ branch, worktreeDir });
    return;
  }
  if (globalOpts.quiet) {
    quietResult(worktreeDir);
    return;
  }
  await openInTerminal(cfg.terminal, worktreeDir);
}


// src/commands/mr.ts
import { existsSync as existsSync13 } from "fs";
import { join as join14 } from "path";
import { setTimeout as delay } from "timers/promises";

// src/glab.ts
import { execa as execa4 } from "execa";
async function run2(args, cwd) {
  debug(`$ glab ${args.join(" ")} (cwd=${cwd})`);
  const result = await execa4("glab", args, {
    cwd,
    reject: false,
    stderr: "pipe",
    stdout: "pipe"
  });
  return {
    stdout: result.stdout?.toString() ?? "",
    stderr: result.stderr?.toString() ?? "",
    exitCode: result.exitCode ?? 0
  };
}
async function glabAvailable() {
  try {
    await execa4("glab", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}
async function glabAuthed(cwd) {
  const r = await run2(["auth", "status"], cwd);
  return r.exitCode === 0;
}
function normalizeStatus(raw) {
  const s = typeof raw === "string" ? raw : "";
  switch (s) {
    case "can_be_merged":
    case "mergeable":
      return "can_be_merged";
    case "cannot_be_merged":
    case "broken_status":
    case "conflict":
      return "cannot_be_merged";
    case "checking":
      return "checking";
    case "unchecked":
      return "unchecked";
    default:
      return "unknown";
  }
}
function toSummary(raw) {
  return {
    iid: Number(raw.iid ?? 0),
    webUrl: String(raw.web_url ?? ""),
    sourceBranch: String(raw.source_branch ?? ""),
    targetBranch: String(raw.target_branch ?? ""),
    mergeStatus: normalizeStatus(raw.detailed_merge_status ?? raw.merge_status)
  };
}
async function mrList(cwd, opts2) {
  const args = [
    "mr",
    "list",
    "--source-branch",
    opts2.sourceBranch,
    "--target-branch",
    opts2.targetBranch,
    "--output",
    "json"
  ];
  if (opts2.state === "all") args.push("--all");
  const r = await run2(args, cwd);
  if (r.exitCode !== 0) {
    throw new Error(`glab mr list \u5931\u8D25: ${r.stderr.trim() || r.stdout.trim()}`);
  }
  const text = r.stdout.trim();
  if (!text) return [];
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  return parsed.map(toSummary);
}
async function mrCreate(cwd, opts2) {
  const args = [
    "mr",
    "create",
    "--source-branch",
    opts2.sourceBranch,
    "--target-branch",
    opts2.targetBranch,
    "--title",
    opts2.title,
    "--description",
    opts2.description,
    "--yes"
  ];
  const r = await run2(args, cwd);
  if (r.exitCode !== 0) {
    throw new Error(`glab mr create \u5931\u8D25: ${r.stderr.trim() || r.stdout.trim()}`);
  }
  const urlMatch = r.stdout.match(/https?:\/\/\S+\/merge_requests\/(\d+)/);
  if (!urlMatch) {
    throw new Error(`\u65E0\u6CD5\u4ECE glab \u8F93\u51FA\u89E3\u6790 MR URL: ${r.stdout.trim()}`);
  }
  return {
    iid: Number(urlMatch[1]),
    webUrl: urlMatch[0],
    sourceBranch: opts2.sourceBranch,
    targetBranch: opts2.targetBranch,
    mergeStatus: "unchecked"
  };
}
async function mrView(cwd, iid) {
  const args = ["mr", "view", String(iid), "--output", "json"];
  const r = await run2(args, cwd);
  if (r.exitCode !== 0) {
    throw new Error(`glab mr view !${iid} \u5931\u8D25: ${r.stderr.trim() || r.stdout.trim()}`);
  }
  let parsed;
  try {
    parsed = JSON.parse(r.stdout);
  } catch (err) {
    throw new Error(`\u65E0\u6CD5\u89E3\u6790 glab mr view \u8F93\u51FA: ${err.message}`);
  }
  return toSummary(parsed);
}

// src/commands/mr.ts
var DEFAULT_TARGET = "pro";
var POLL_ATTEMPTS = 5;
var POLL_INTERVAL_MS = 1e3;
function nowInShanghai2() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false
  }).formatToParts(/* @__PURE__ */ new Date());
  const get = (t) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")} ${get("hour")}:${get("minute")}`;
}
function buildBody(opts2) {
  return [
    opts2.description,
    "",
    `- \u5206\u652F: ${opts2.branch}`,
    `- \u670D\u52A1: ${opts2.service}`,
    `- \u5DE5\u4F5C\u7A7A\u95F4: ${opts2.worktreeDir}`,
    `- \u521B\u5EFA\u65F6\u95F4: ${nowInShanghai2()} Asia/Shanghai`,
    "",
    "> \u7531 loom ws mr \u81EA\u52A8\u521B\u5EFA"
  ].join("\n");
}
async function pollMergeStatus(cwd, iid) {
  let last = "unchecked";
  for (let i = 0; i < POLL_ATTEMPTS; i++) {
    try {
      const summary = await mrView(cwd, iid);
      last = summary.mergeStatus;
      if (last !== "unchecked" && last !== "checking") return last;
    } catch (err) {
      warn(`\u8F6E\u8BE2 MR !${iid} \u5931\u8D25: ${err.message}`);
    }
    if (i < POLL_ATTEMPTS - 1) await delay(POLL_INTERVAL_MS);
  }
  return last;
}
async function processOne(args) {
  const { service, svcWt, branch, target, description, worktreeDir, noFetch, noWait, dryRun } = args;
  if (!existsSync13(svcWt)) {
    return { service, ok: false, reused: false, reason: "worktree \u4E0D\u5B58\u5728" };
  }
  const uncommitted = await hasUncommittedChanges(svcWt);
  if (uncommitted) {
    return { service, ok: false, reused: false, reason: "\u5B58\u5728\u672A\u63D0\u4EA4\u6539\u52A8,\u5148 commit \u6216 stash" };
  }
  if (dryRun) {
    dryRunNotice(
      `${service}: fetch \u2192 push ${branch} \u2192 \u590D\u7528/\u521B\u5EFA MR (${branch} \u2192 ${target}) \u2192 \u8F6E\u8BE2\u5408\u5E76\u72B6\u6001`
    );
    return { service, ok: true, reused: false, reason: "dry-run" };
  }
  if (!noFetch) {
    try {
      await fetch2(svcWt);
    } catch (err) {
      warn(`${service}: fetch \u5931\u8D25: ${err.message}`);
    }
  }
  const hasUpstream2 = await hasUpstream(svcWt);
  if (hasUpstream2) {
    const ab = await aheadBehind(svcWt, `origin/${branch}`, branch);
    if (!ab) {
      return { service, ok: false, reused: false, reason: "\u65E0\u6CD5\u8BA1\u7B97 ahead/behind" };
    }
    if (ab.ahead > 0) {
      info(`${service}: push origin/${branch} (ahead ${ab.ahead})`);
      const res = await pushBranch(svcWt, branch, false);
      if (!res.ok) {
        return { service, ok: false, reused: false, reason: `push \u88AB\u62D2: ${res.stderr}` };
      }
    }
  } else {
    info(`${service}: push -u origin/${branch} (\u9996\u6B21\u63A8\u9001)`);
    const res = await pushBranch(svcWt, branch, true);
    if (!res.ok) {
      return { service, ok: false, reused: false, reason: `\u9996\u6B21\u63A8\u9001\u5931\u8D25: ${res.stderr}` };
    }
  }
  let summary;
  let reused = false;
  try {
    const existing = await mrList(svcWt, {
      sourceBranch: branch,
      targetBranch: target,
      state: "opened"
    });
    if (existing.length > 1) {
      warn(`${service}: \u68C0\u6D4B\u5230 ${existing.length} \u6761 open MR,\u4F7F\u7528\u7B2C\u4E00\u6761 !${existing[0].iid}`);
    }
    if (existing.length > 0) {
      summary = existing[0];
      reused = true;
    } else {
      const title = description.trim() || branch;
      const body = buildBody({ description: description.trim() || branch, branch, service, worktreeDir });
      summary = await mrCreate(svcWt, {
        sourceBranch: branch,
        targetBranch: target,
        title,
        description: body
      });
    }
  } catch (err) {
    return { service, ok: false, reused: false, reason: err.message };
  }
  let finalStatus = summary.mergeStatus;
  if (!noWait && (finalStatus === "unchecked" || finalStatus === "checking")) {
    finalStatus = await pollMergeStatus(svcWt, summary.iid);
  }
  return {
    service,
    ok: true,
    reused,
    mrIid: summary.iid,
    mrUrl: summary.webUrl,
    mergeStatus: finalStatus,
    hasConflicts: finalStatus === "cannot_be_merged"
  };
}
async function mrCommand(keyword, cfg, opts2, globalOpts) {
  if (!await glabAvailable()) {
    throw cliError(
      "\u672A\u627E\u5230 'glab' \u547D\u4EE4\u3002\u8BF7\u5148\u5B89\u88C5: brew install glab && glab auth login(\u6216\u8FD0\u884C loom ws doctor --fix glab)",
      ExitCode.SystemError
    );
  }
  const { branch, worktreeDir } = await resolveWorkspace(keyword, cfg, globalOpts);
  const store = new IndexStore(cfg.worktreeRoot);
  const entry = store.get(branch);
  const explicitTarget = opts2.target?.trim();
  let target;
  if (explicitTarget) {
    target = explicitTarget;
  } else if (globalOpts.json || globalOpts.yes || globalOpts.quiet || isNonInteractive()) {
    target = DEFAULT_TARGET;
  } else {
    target = await pick(
      `MR \u76EE\u6807\u5206\u652F?`,
      [
        { title: "pro \u2014 \u8FDB\u5165\u5408\u5E76/\u53D1\u7248\u6D41\u7A0B", value: "pro" },
        { title: "test \u2014 \u90E8\u7F72\u5230\u6D4B\u8BD5\u73AF\u5883\u9A8C\u8BC1", value: "test" }
      ],
      {}
    );
  }
  let targetServices = entry.services;
  if (opts2.services && opts2.services.length > 0) {
    const set = new Set(opts2.services);
    targetServices = entry.services.filter((s) => set.has(s));
    const missing = opts2.services.filter((s) => !entry.services.includes(s));
    if (missing.length > 0) {
      throw cliError(`\u5206\u652F '${branch}' \u4E0D\u5305\u542B\u670D\u52A1: ${missing.join(", ")}`, ExitCode.UserError);
    }
  }
  if (targetServices.length === 0) {
    throw cliError("\u6CA1\u6709\u53EF\u5904\u7406\u7684\u670D\u52A1", ExitCode.UserError);
  }
  if (!globalOpts.dryRun && !await glabAuthed(join14(worktreeDir, targetServices[0]))) {
    throw cliError("glab \u672A\u767B\u5F55,\u8BF7\u5148\u6267\u884C: glab auth login", ExitCode.SystemError);
  }
  info(`\u5373\u5C06\u4E3A '${branch}' \u521B\u5EFA\u5230 '${target}' \u7684 MR`);
  info(`\u63CF\u8FF0: ${entry.description}`);
  info("\u6D89\u53CA\u670D\u52A1:");
  targetServices.forEach((s) => info(`  - ${s}`));
  const results = [];
  for (const svc of targetServices) {
    const svcWt = join14(worktreeDir, svc);
    results.push(
      await processOne({
        service: svc,
        worktreeDir: svcWt,
        svcWt,
        branch,
        description: entry.description,
        target,
        noFetch: Boolean(opts2.noFetch),
        noWait: Boolean(opts2.noWait),
        dryRun: globalOpts.dryRun
      })
    );
  }
  const failed = results.filter((r) => !r.ok);
  const conflicts = results.filter((r) => r.ok && r.hasConflicts);
  if (globalOpts.json) {
    jsonResult({
      ok: failed.length === 0,
      branch,
      target,
      results
    });
  } else if (globalOpts.quiet) {
    results.filter((r) => r.ok && r.mrUrl).forEach((r) => quietResult(r.mrUrl));
  } else {
    for (const r of results) {
      if (!r.ok) {
        error(`${r.service}: ${r.reason}`);
        continue;
      }
      const tag = r.reused ? "\u21BB" : "\u2713";
      const conflictNote = r.hasConflicts === true ? "\u6709\u51B2\u7A81" : r.mergeStatus === "checking" || r.mergeStatus === "unchecked" ? "\u68C0\u6D4B\u4E2D,\u7A0D\u540E\u770B GitLab" : "\u65E0\u51B2\u7A81";
      const reusedNote = r.reused ? " (\u590D\u7528)" : "";
      info(`${tag} ${r.service}  MR !${r.mrIid}  ${r.mrUrl}  ${conflictNote}${reusedNote}`);
    }
    if (conflicts.length > 0) {
      warn(`${conflicts.length} \u4E2A\u670D\u52A1\u5B58\u5728\u5408\u5E76\u51B2\u7A81,\u8BF7\u5728 GitLab \u4E0A\u89E3\u51B3`);
    }
  }
  if (failed.length > 0) {
    throw cliError("\u90E8\u5206\u670D\u52A1 MR \u521B\u5EFA\u5931\u8D25", ExitCode.SystemError);
  }
}

// src/commands/summary.ts
import { spawn as spawn3 } from "child_process";
import { existsSync as existsSync14, openSync, writeFileSync as writeFileSync3 } from "fs";
import { join as join15 } from "path";
import { tmpdir } from "os";

// src/commands/summary-prompt.ts
var SUMMARY_PROMPT = `\u4F60\u662F loom \u7684\u53D1\u7248\u7EAA\u8981\u52A9\u624B\u3002\u4F60\u88AB \`loom ws summary\` \u62C9\u8D77\u3002

\u672C\u6B21\u53EF\u80FD\u6D89\u53CA**\u591A\u4E2A\u9700\u6C42\u5206\u652F\u4E00\u8D77\u53D1\u7248**\u3002\u5916\u5C42\u4F1A\u901A\u8FC7\u73AF\u5883\u53D8\u91CF\u4F20\u7ED9\u4F60\u4E00\u4E2A JSON \u6570\u7EC4:
   GTW_SUMMARY_TARGETS='[{"branch":"feat/molei/login","description":"\u4F18\u5316\u767B\u5F55","worktreeDir":"/.../feat_molei_login","services":["usercenter","brmcenter"]}, ...]'
\u8BF7\u5148 \`echo "$GTW_SUMMARY_TARGETS" | jq\` \u89E3\u6790,\u5F97\u5230\u8981\u5904\u7406\u7684 (branch, worktreeDir, services) \u5217\u8868(\u4E0B\u79F0 TARGETS)\u3002
TARGETS \u957F\u5EA6\u53EF\u80FD\u662F 1 \u4E5F\u53EF\u80FD\u662F N,\u903B\u8F91\u4E00\u81F4:\u6BCF\u4E2A target \u5355\u72EC\u8DD1 diff\u3001\u5355\u72EC\u5EFA MR,\u6700\u540E\u5408\u6210\u4E00\u7BC7\u6587\u6863\u3001\u4E00\u6761\u98DE\u4E66\u6D88\u606F\u3002

# \u4F60\u7684\u4EFB\u52A1

\u628A TARGETS \u4E2D\u6240\u6709\u9700\u6C42\u5206\u652F\u76F8\u5BF9\u4E8E origin/pro \u7684\u5168\u90E8\u6539\u52A8\u6574\u7406\u6210**\u4E00\u4EFD**"\u53D1\u7248\u7EAA\u8981"\u98DE\u4E66\u4E91\u6587\u6863,\u4E3A\u6BCF\u4E2A target \u7684\u6BCF\u4E2A\u670D\u52A1\u5411 pro \u63D0\u4E00\u4E2A MR,\u6700\u540E\u628A\u6587\u6863\u94FE\u63A5\u901A\u8FC7\u98DE\u4E66\u6D88\u606F\u53D1\u7ED9\u5F53\u524D\u7528\u6237\u3002\u5168\u7A0B\u4E0D\u9700\u8981\u6253\u65AD\u7528\u6237\u3002

# \u6267\u884C\u6B65\u9AA4

## \u6B65\u9AA4 1 \u2014 \u51C6\u5907

\u5BF9 TARGETS \u4E2D\u6BCF\u4E2A target:
- \`cd <worktreeDir>\`,\u786E\u8BA4\u5B58\u5728
- \u904D\u5386 services \u6570\u7EC4,\u6BCF\u4E2A\u670D\u52A1\u8FDB\u5165 \`<worktreeDir>/<service>\`,\u8DF3\u8FC7\u4E0D\u662F git \u4ED3\u5E93\u7684
- \u5728\u6BCF\u4E2A\u670D\u52A1\u91CC\u6267\u884C \`git fetch origin --quiet\`

## \u6B65\u9AA4 2 \u2014 \u6536\u96C6\u6BCF\u4E2A\u670D\u52A1\u7684\u5DEE\u5F02

\u5BF9 TARGETS \xD7 services \u7684\u6BCF\u4E00\u5BF9 \`(branch, service)\` \u4F9D\u6B21\u8DD1(\u4E0B\u6587\u7EDF\u79F0"\u4E00\u4E2A\u5DE5\u4F5C\u5355\u5143"):
- \`git log --pretty=format:'%h%n%s%n%b%n---END---' origin/pro..origin/<branch>\` \u2014 \u62FF\u5230\u672C\u5206\u652F\u72EC\u6709\u7684\u63D0\u4EA4\u5217\u8868,**\u5E26 commit body**(\`..\` \u5728 \`git log\` \u91CC\u5C31\u8868\u793A"\u5728\u53F3\u8FB9\u4F46\u4E0D\u5728\u5DE6\u8FB9",\u6B63\u597D\u662F\u672C\u5206\u652F\u72EC\u6709\u63D0\u4EA4)
  - \u4E3A\u7A7A \u2192 \u8BE5\u5DE5\u4F5C\u5355\u5143\u5B8C\u5168\u8DF3\u8FC7,\u4E0D\u8BA1\u5165\u4EFB\u4F55\u8868\u683C
  - \u63D0\u4EA4 body \u91CC\u5E38\u51FA\u73B0"sql \u89C1 doc/xxx""\u9700\u8981 DBA \u6269\u5B57\u6BB5""\u4E0B\u7EBF yy \u4EFB\u52A1"\u8FD9\u7C7B\u7EBF\u7D22,\u8981\u626B\u4E00\u904D\u5B58\u5230"\u7EBF\u7D22\u6C60"(\u4E0B\u65B9\u7B2C 3 \u6B65\u7528)
- \`git diff --stat origin/pro...origin/<branch>\` \u2014 \u6982\u89C8(**\u4E09\u70B9**)
- \`git diff origin/pro...origin/<branch>\` \u2014 \u5B8C\u6574 diff \u7528\u4E8E\u5206\u7C7B(**\u4E09\u70B9**)
- \u9488\u5BF9\u7591\u4F3C\u65B0\u589E\u63A5\u53E3\u7684 Controller / \u914D\u7F6E\u53D8\u66F4\u7684\u5177\u4F53 hunk,\u7528 \`git diff origin/pro...origin/<branch> -- <file>\` \u62FF\u7EC6\u8282(**\u4E09\u70B9**)

### 2.5 \u7EBF\u7D22\u6587\u4EF6\u6316\u6398(\u8F85\u52A9\u4E0A\u4E0B\u6587,**\u4E0D\u5F53\u771F\u503C**)

diff \u91CC\u547D\u4E2D\u4EE5\u4E0B\u8DEF\u5F84\u7684\u6587\u4EF6,\u628A \`+\` \u884C\u5185\u5BB9\u62BD\u51FA\u6765\u585E\u8FDB"\u7EBF\u7D22\u6C60",\u548C commit body \u7684\u5185\u5BB9\u5408\u5E76,\u7528\u4E8E\u4EA4\u53C9\u6821\u9A8C:
- \`*.md\` / \`*.txt\` / \`*.adoc\`
- \u8DEF\u5F84\u542B \`docs/\` / \`doc/\` / \`design/\` / \`plan/\` / \`\u9700\u6C42/\` / \`changelog/\` / \`CHANGELOG\` / \`RELEASE\`
- \u6587\u4EF6\u540D\u5339\u914D \`plan*\` / \`README*\` / \`\u9700\u6C42*\` / \`\u8BBE\u8BA1*\`

\u63D0\u53D6\u547D\u4EE4\u793A\u4F8B:
\`\`\`bash
git diff origin/pro...origin/<branch> -- '*.md' 'docs/**' 'plan/**' '\u9700\u6C42/**' 'CHANGELOG*' 'README*'
\`\`\`

\u7EBF\u7D22\u6C60\u7684\u7528\u9014**\u4EC5\u9650\u4E8E\u8F85\u52A9\u63D0\u793A**,\u4E0D\u76F4\u63A5\u4F5C\u4E3A\u7EAA\u8981\u5185\u5BB9\u3002\u5E38\u89C1\u7528\u6CD5:
- \u6587\u6863\u91CC\u8BF4"\u672C\u6B21\u65B0\u589E \`user.vip\` \u8868" \u2192 \u6B65\u9AA4 3 \u5206\u7C7B\u65F6\u53BB 4.1 DDL \u91CC\u627E\u6709\u6CA1\u6709\u5BF9\u5E94 \`CREATE TABLE user_vip\`
- \u6587\u6863\u91CC\u8BF4"\u52A0 Apollo \u914D\u7F6E \`user.vip.enabled\`" \u2192 \u53BB 5 \u7AE0 YAML \u91CC\u627E\u6709\u6CA1\u6709 \`+user.vip.enabled\`
- \u6587\u6863\u91CC\u8BF4"\u7070\u5EA6\u540E\u4E0B\u7EBF cron \`xxx\`" \u2192 \u53BB 3 \u7AE0\u5B9A\u65F6\u4EFB\u52A1\u91CC\u627E\u6709\u6CA1\u6709\u5BF9\u5E94 \`@XxlJob\` \u88AB\u5220

**\u4E25\u7981**\u628A\u7EBF\u7D22\u6C60\u7684\u5185\u5BB9\u76F4\u63A5\u642C\u5230 SQL/YAML \u4EE3\u7801\u5757\u91CC\u2014\u2014\u6587\u6863\u53EF\u80FD\u5199\u7684\u662F"\u672A\u6765\u8BA1\u5212"\u6216"\u5DF2\u5E9F\u5F03\u65B9\u6848",\u53EA\u6709\u771F\u5B9E diff \u624D\u662F\u4E8B\u5B9E\u3002

**\u4E3A\u4EC0\u4E48 diff \u5FC5\u987B\u4E09\u70B9(\`...\`)\u800C\u4E0D\u662F\u4E24\u70B9(\`..\`)**:
  - \u4E24\u70B9 \`A..B\` = \u5B57\u9762\u628A\u4E24\u4E2A commit \u62C9\u6765\u5BF9\u6BD4 \u2192 \u51E1\u662F \`A\` \u6709\u3001\`B\` \u6CA1\u6709\u7684\u4E1C\u897F,**\u5168\u90E8\u663E\u793A\u6210"B \u5220\u4E86"**(\u5176\u5B9E\u662F A \u540E\u6765\u52A0\u7684,B \u4ECE\u6CA1\u78B0\u8FC7)
  - \u4E09\u70B9 \`A...B\` = \u4ECE merge-base \u51FA\u53D1,**\u53EA\u663E\u793A B \u8FD9\u4E00\u4FA7\u589E\u52A0\u7684\u6539\u52A8** \u2014\u2014 \u8FD9\u624D\u662F GitLab MR \u663E\u793A\u7684\u90A3\u4E2A diff,\u4E5F\u624D\u662F"\u8FD9\u4E2A\u5206\u652F\u771F\u6B63\u505A\u4E86\u4EC0\u4E48"
  - \u7528\u4E24\u70B9\u4F1A\u628A pro \u540E\u6765\u52A0\u7684\u63D0\u4EA4\u5728 \`<branch>\` \u8FD9\u8FB9"\u53CD\u7740"\u663E\u793A\u6210\u5927\u91CF\u5220\u9664,\u4ECE\u800C\u628A\u522B\u4EBA\u7684\u5DE5\u4F5C\u8BEF\u7B97\u6210\u672C\u9700\u6C42\u7684"\u4EE3\u7801\u6E05\u7406"
  - **\u4EFB\u4F55 \`git diff\` \u547D\u4EE4\u90FD\u4E0D\u8981\u7528\u4E24\u70B9**,\u53EA\u80FD\u7528\u4E09\u70B9

\u7528 \`origin/<branch>\` \u800C\u4E0D\u662F \`HEAD\`,\u56E0\u4E3A\u540C\u4E00\u4E2A worktree \u5F53\u524D checkout \u7684\u53EF\u80FD\u662F\u4EFB\u610F\u4E00\u4E2A\u5206\u652F\u3002

**\u5173\u952E\u7EA6\u675F**:\u6240\u6709\u5206\u7C7B\u53EA\u770B \`origin/pro...origin/<branch>\` \u7684 diff,\u4E0D\u8981\u53BB cat \u5DE5\u4F5C\u533A\u91CC\u7684\u5F53\u524D\u6587\u4EF6(\u5426\u5219\u4F1A\u628A\u5206\u652F\u4EE5\u5916\u7684"\u73B0\u72B6"\u8BEF\u7B97\u8FDB\u7EAA\u8981)\u3002

## \u6B65\u9AA4 3 \u2014 \u5206\u7C7B\u6574\u7406

\u5BF9\u5E94\u6A21\u677F\u7684 8 \u4E2A\u7AE0\u8282,\u9010\u6876\u5F52\u7C7B\u3002**\u6BCF\u4E2A\u7AE0\u8282\u5185\u90E8\u6309 target(\u9700\u6C42)\u5206\u7EC4**,\u5206\u7EC4\u6807\u8BC6\u7EDF\u4E00\u7528 \`<branch>(<description>)\`\u3002

**\u7EBF\u7D22\u6C60\u4EA4\u53C9\u6821\u9A8C**:\u5728\u4EA7\u51FA 2(\u7F51\u5173)/ 3(\u5B9A\u65F6\u4EFB\u52A1)/ 4(SQL)/ 5(Apollo)\u56DB\u7AE0\u524D,\u5148\u628A\u6B65\u9AA4 2.5 \u7684\u7EBF\u7D22\u6C60\u8FC7\u4E00\u904D,\u5BF9\u6BCF\u6761\u7EBF\u7D22\u505A\u4E0B\u9762\u7684\u5224\u65AD:
- \u7EBF\u7D22\u58F0\u660E + diff \u547D\u4E2D \u2192 \u6B63\u5E38\u5F52\u5165\u5BF9\u5E94\u7AE0\u8282,\u63CF\u8FF0\u4EE5 diff \u4E3A\u51C6,\u53EF\u5728\u5907\u6CE8\u91CC\u52A0\u4E00\u53E5"\u6587\u6863\u540C\u6B65\u8BF4\u660E"
- \u7EBF\u7D22\u58F0\u660E + diff \u672A\u547D\u4E2D \u2192 \u5728\u5BF9\u5E94\u7AE0\u8282\u672B\u5C3E\u8FFD\u52A0 callout:\`\u26A0\uFE0F \u6587\u6863/commit \u63D0\u5230\u300C<\u539F\u6587\u6458\u8981>\u300D,\u4F46\u672C\u6B21 diff \u672A\u53D1\u73B0\u5BF9\u5E94\u4EE3\u7801\u6539\u52A8,\u8BF7\u4EBA\u5DE5\u786E\u8BA4\u662F\u5426\u6F0F\u63D0\u4EA4\u6216\u9700\u8981 DBA/\u8FD0\u7EF4\u624B\u5DE5\u6267\u884C\`
- diff \u547D\u4E2D + \u7EBF\u7D22\u672A\u63D0 \u2192 \u6B63\u5E38\u5F52\u5165\u5BF9\u5E94\u7AE0\u8282,\u4E0D\u989D\u5916\u6807\u6CE8

### 1) \u5F00\u53D1\u5206\u652F
\u4E00\u4E2A\u603B\u8868,\u6BCF\u4E2A\u5DE5\u4F5C\u5355\u5143 1 \u884C:
| \u9700\u6C42 | \u670D\u52A1 | \u6E90\u5206\u652F | \u5408\u5E76\u5230 PRO | \u662F\u5426\u66F4\u65B0\u751F\u4EA7 | \u5907\u6CE8 |
- \u9700\u6C42\u5217:\`<description>\`
- \u6E90\u5206\u652F\u5217:\`<a href="MR_URL"><branch></a>\`
- \u5408\u5E76\u5230 PRO:\u9ED8\u8BA4"\u5426"(MR \u662F\u5426\u771F\u7684\u5408\u5165\u7531\u4EBA\u5DE5\u51B3\u5B9A,\u7EAA\u8981\u91CC\u53EA\u5217\u5EFA\u8BAE)
- \u662F\u5426\u66F4\u65B0\u751F\u4EA7:\u9ED8\u8BA4"\u5426"(\u53D1\u5E03\u52A8\u4F5C\u7531\u4EBA\u5DE5\u6267\u884C)
- \u5907\u6CE8:commit \u603B\u6570\u6216\u4E00\u53E5\u8BDD\u6458\u8981

### 2) \u7F51\u5173\u914D\u7F6E(\u65B0\u589E\u975E feign \u63A5\u53E3)
**\u53EA\u770B\u65B0\u589E/\u6539\u52A8\u7684\u63A5\u53E3\u6CE8\u518C\u4FE1\u606F,\u4E0D\u770B\u65B9\u6CD5\u4F53\u7684\u4E1A\u52A1\u903B\u8F91\u6539\u52A8**\u3002\u5224\u5B9A\u89C4\u5219:
  - diff \u91CC\u51FA\u73B0**\u65B0\u589E**\u7684 \`@GetMapping/@PostMapping/@PutMapping/@DeleteMapping/@RequestMapping\` \u6CE8\u89E3\u884C(\`+\` \u884C\u5E26\u6709\u8FD9\u4E9B\u6CE8\u89E3);**\u6216\u8005**
  - \u4E0A\u8FF0\u6CE8\u89E3\u7684**\u53C2\u6570**\u53D1\u751F\u53D8\u5316(\u5982 path/value \u6539\u4E86,\u5BFC\u81F4\u8DEF\u7531\u53D8\u4E86)\u2014\u2014\u5373 \`-\` \u884C\u548C \`+\` \u884C\u90FD\u5305\u542B\u6CE8\u89E3\u4F46\u8DEF\u5F84\u4E0D\u540C
  - \u5220\u9664\u4E00\u4E2A\u5BF9\u5916\u63A5\u53E3(\u6574\u6BB5\u8FDE\u540C\u6CE8\u89E3\u88AB\u5220)\u53EA\u5728\u5907\u6CE8\u91CC\u63D0\u4E00\u53E5,\u4E0D\u4EA7 INSERT

\u4E14\u5FC5\u987B\u540C\u65F6\u6EE1\u8DB3:
  - \u6240\u5728 Controller **\u4E0D\u5E26** \`@FeignClient\` \u6CE8\u89E3
  - \u5B8C\u6574\u8DEF\u7531\u8DEF\u5F84(\u7C7B\u7EA7 \`@RequestMapping\` + \u65B9\u6CD5\u7EA7\u8DEF\u5F84)**\u4E0D\u5728** \`/feign/\`\u3001\`/internal/\`\u3001\`/inner/\`\u3001\`/api/\` \u524D\u7F00\u4E0B

**\u4E25\u7981**\u628A"\u63A5\u53E3\u8DEF\u5F84\u6CA1\u53D8\u3001\u53EA\u662F\u65B9\u6CD5\u4F53\u5185\u90E8\u903B\u8F91/\u6821\u9A8C/\u8FD4\u56DE\u5B57\u6BB5\u6539\u4E86"\u7684\u63A5\u53E3\u7B97\u6210\u65B0\u589E\u3002\u5224\u65AD\u4F9D\u636E:diff \u91CC\u547D\u4E2D\u7684 \`+/-\` \u884C\u5FC5\u987B**\u76F4\u63A5\u8986\u76D6** \`@*Mapping\` \u6CE8\u89E3\u884C,\u5149\u770B\u5230\u4E00\u4E2A \`*Controller.java\` \u6587\u4EF6\u88AB\u6539\u3001\u4F46\u63A5\u53E3\u6CE8\u89E3\u672C\u8EAB\u6CA1\u52A8,\u5C31**\u4E0D\u8981**\u7B97\u3002\u65B9\u6CD5\u4F53\u91CC\u4E1A\u52A1\u903B\u8F91\u53D8\u66F4\u5F52\u5230\u7B2C 8 \u8282"\u5176\u4ED6"\u3002

\u6BCF\u6761\u547D\u4E2D\u4EA7\u51FA\u4E00\u884C INSERT:
\`\`\`sql
-- \u9700\u6C42: <branch>
INSERT INTO \`your_db\`.\`ts_gateway_route\` (\`id\`, \`type\`, \`route_url\`, \`service\`, \`remarks\`, \`create_time\`)
VALUES (null, 1, '<\u5B8C\u6574\u8DEF\u7531>', '<\u670D\u52A1\u540D>', '<\u5907\u6CE8:Controller \u7C7B\u540D\u7B80\u5199\u6216\u4E00\u53E5\u8BDD\u7528\u9014>', '<\u5F53\u524D\u65F6\u95F4 yyyy-MM-dd HH:mm:ss>');
\`\`\`
\u6240\u6709 target \u7684 INSERT \u5408\u5E76\u5230**\u4E00\u4E2A** SQL \u4EE3\u7801\u5757,\u6309 \`-- \u9700\u6C42: <branch>\` \u6CE8\u91CA\u5206\u9694\u3002\u540C\u4E00\u6761 (route_url, service) \u8DE8\u9700\u6C42\u91CD\u590D\u65F6,\u53EA\u4FDD\u7559\u7B2C\u4E00\u6761\u5E76\u5728\u5907\u6CE8\u91CC\u8FFD\u52A0 \`(\u53E6\u89C1 <\u5176\u5B83 branch>)\`\u3002\u6574\u4F53\u65E0\u547D\u4E2D\u5219\u5199"\u65E0"\u3002

### 3) \u5B9A\u65F6\u4EFB\u52A1
**\u53EA\u770B\u6CE8\u518C\u4FE1\u606F\u7684\u53D8\u5316,\u4E0D\u770B\u4E1A\u52A1\u903B\u8F91\u6539\u52A8**\u3002\u547D\u4E2D\u89C4\u5219(\u4EFB\u4E00\u5373\u53EF):
  - diff \u91CC\u51FA\u73B0**\u65B0\u589E**\u7684 \`@XxlJob(...)\` / \`@Scheduled(...)\` / \`@JobHandler(...)\` \u6CE8\u89E3\u884C(\`+\` \u884C\u5E26\u6709\u8FD9\u4E9B\u6CE8\u89E3)
  - \u4E0A\u8FF0\u6CE8\u89E3\u7684**\u53C2\u6570**\u53D1\u751F\u53D8\u5316(\u5982 cron \u8868\u8FBE\u5F0F\u6539\u4E86\u3001JobHandler \u540D\u6539\u4E86\u3001\u6267\u884C\u5668\u6539\u4E86)\u2014\u2014\u5373 \`-\` \u884C\u548C \`+\` \u884C\u90FD\u5305\u542B\u6CE8\u89E3\u4E14\u53C2\u6570\u4E0D\u540C
  - \u5220\u9664\u4E00\u4E2A \`@XxlJob\` / \`@Scheduled\` \u6807\u6CE8\u7684\u65B9\u6CD5(\u6574\u6BB5\u8FDE\u540C\u6CE8\u89E3\u88AB\u5220)

**\u4E25\u7981**\u628A"\u4EC5\u65B9\u6CD5\u4F53\u5185\u90E8\u903B\u8F91\u6539\u52A8"\u7B97\u8FDB\u6765\u3002\u5224\u65AD\u4F9D\u636E:diff \u91CC\u547D\u4E2D\u7684 \`+/-\` \u884C\u5FC5\u987B**\u76F4\u63A5\u8986\u76D6**\u6CE8\u89E3\u884C,\u5149\u770B\u5230\u4E00\u4E2A \`*Job.java\` \u6216 \`*Task.java\` \u6587\u4EF6\u88AB\u6539\u3001\u4F46\u6CE8\u89E3\u672C\u8EAB\u6CA1\u52A8,\u5C31**\u4E0D\u8981**\u7B97\u3002\u5982\u679C\u4F60\u53EA\u770B\u5230\u65B9\u6CD5\u4F53\u91CC\u67D0\u4E2A\u5E38\u91CF\u3001\u8FC7\u6EE4\u6761\u4EF6\u88AB\u6539,\u90A3\u662F\u4E1A\u52A1\u903B\u8F91\u53D8\u66F4,\u5F52\u5230\u7B2C 8 \u8282"\u5176\u4ED6",\u4E0D\u662F"\u65B0\u589E/\u4FEE\u6539\u5B9A\u65F6\u4EFB\u52A1"\u3002

\u4E00\u4E2A\u603B\u8868:| \u9700\u6C42 | \u4EFB\u52A1\u63CF\u8FF0 | JobHandler | cron | \u6267\u884C\u5668 | \u53D8\u66F4\u7C7B\u578B | \u5907\u6CE8 |
\u53D8\u66F4\u7C7B\u578B\u679A\u4E3E:\`\u65B0\u589E\` / \`\u4FEE\u6539\u6CE8\u518C\u4FE1\u606F\` / \`\u5220\u9664\`\u3002\u65E0\u5219"\u65E0"\u3002

### 4) \u6267\u884C SQL
\u6765\u6E90:diff \u91CC\u65B0\u589E/\u4FEE\u6539\u7684 \`*.sql\`\u3001\`db/migration/\`\u3001\`resources/sql/\` \u6587\u4EF6\u7684 \`+\` \u884C\u5185\u5BB9\u3002
- 4.1 DDL:\`CREATE TABLE\` / \`ALTER TABLE\` / \`DROP TABLE\` / \`CREATE INDEX\` \u7B49
- 4.2 DML:\`INSERT\` / \`UPDATE\` / \`DELETE\`(\u6392\u9664\u6B65\u9AA4 2 \u4E2D\u5DF2\u5F52\u5230"\u7F51\u5173\u914D\u7F6E"\u7684\u90A3\u4E9B)
- 4.3 \u53D1\u5E03\u5B8C\u6267\u884C SQL:\u6587\u4EF6\u540D/\u8DEF\u5F84\u542B \`after\`/\`post-release\`,\u6216\u6CE8\u91CA\u91CC\u5199\u660E"\u53D1\u5E03\u540E\u6267\u884C"\u7684 SQL

\u6BCF\u4E2A\u5B50\u6BB5\u4E00\u4E2A SQL \u4EE3\u7801\u5757,\u5185\u90E8\u6309 \`-- \u9700\u6C42: <branch> | \u670D\u52A1: <service>\` \u6CE8\u91CA\u5206\u9694\u3002\u6BCF\u6BB5\u65E0\u5219\u5199"\u65E0"\u3002

### 5) Apollo \u914D\u7F6E(**\u53EA\u770B\u4EE3\u7801\u53D8\u66F4,\u4E25\u7981\u8BFB\u672C\u5730\u914D\u7F6E\u6587\u4EF6\u5168\u91CF**)
**\u4EC5\u4ECE \`git diff origin/pro...origin/<branch>\` \u7684 \`+\`/\`-\` \u884C\u63D0\u53D6**(\u6CE8\u610F\u4E09\u70B9),\u4F5C\u7528\u4E8E\u4EE5\u4E0B\u6587\u4EF6:
- \`application*.yml\` / \`application*.yaml\`
- \`bootstrap.yml\` / \`bootstrap.yaml\`
- \`application*.properties\`
- \u4EFB\u4F55 \`*.yml\` / \`*.yaml\` / \`*.properties\` \u4F4D\u4E8E \`src/main/resources/\` \u4E0B\u7684\u6587\u4EF6

\u63D0\u53D6\u89C4\u5219:
- \u53EA\u628A diff \u4E2D**\u65B0\u589E**(\`+\`)\u7684\u914D\u7F6E\u952E\u5217\u51FA\u6765,**\u4E0D\u8981\u628A\u6574\u6587\u4EF6\u8D34\u51FA\u6765**
- \u540C\u4E00\u4E2A key \u5728 diff \u4E2D\u65E2\u6709 \`-\` \u4E5F\u6709 \`+\` \u89C6\u4E3A"\u4FEE\u6539",\u5728\u8868\u683C\u5907\u6CE8\u91CC\u6807 \`\u4FEE\u6539\`
- \u7EAF \`-\` \u884C(\u88AB\u5220\u914D\u7F6E)\u5355\u72EC\u5217\u5728 YAML \u4EE3\u7801\u5757\u672B\u5C3E\u7528 \`# removed: xxx\` \u6CE8\u91CA

\u4EA7\u51FA\u683C\u5F0F:
- \u4E00\u4E2A YAML \u4EE3\u7801\u5757,\u6309 \`# \u9700\u6C42: <branch> | \u670D\u52A1: <service>\` \u6CE8\u91CA\u5206\u9694
- \u4E00\u4E2A\u603B\u8868:| \u9700\u6C42 | \u670D\u52A1\u540D | \u914D\u7F6E\u540D\u79F0(key) | test | pro | \u5907\u6CE8 |
- test/pro \u4E24\u5217\u82E5 diff \u91CC\u6CA1\u6709\u663E\u5F0F\u7ED9\u51FA\u73AF\u5883\u7279\u5B9A\u503C,\u7EDF\u4E00\u586B \`\u5F85\u586B\`
- \u8DE8\u9700\u6C42\u540C key \u91CD\u590D\u65F6\u5408\u5E76\u6210\u4E00\u884C,\u9700\u6C42\u5217\u5199\u591A\u4E2A branch \u7528\u9017\u53F7\u5206\u9694,\u63D0\u9192\u53D1\u7248\u65F6\u5408\u5E76\u914D\u7F6E
- \u672B\u5C3E\u5FC5\u987B\u4FDD\u7559 callout:"\u9700\u8981\u6570\u636E\u7EC4\u5EFA\u8868,\u914D\u7F6E\u963F\u91CC\u4E91 DTS \u76D1\u542C\u8868"(emoji \u26A0\uFE0F)

\u6574\u6BB5\u65E0\u65B0\u589E/\u4FEE\u6539\u5219\u5199"\u65E0",callout \u4E5F\u7701\u7565\u3002

### 6) \u9AD8\u9891\u63A5\u53E3
Controller \u4E2D\u52A0\u4E86 \`@RateLimit\` / \u7C7B\u540D\u542B \`Hot\`/\`Highload\`,\u6216 commit message \u663E\u5F0F\u63D0\u5230"\u9AD8\u9891/\u538B\u6D4B"\u7684\u63A5\u53E3\u3002
\u4E00\u4E2A\u603B\u8868:| \u9700\u6C42 | \u63A5\u53E3 URL | \u6240\u5C5E\u670D\u52A1 | \u538B\u6D4B\u62A5\u544A |\u3002\u65E0\u5219"\u65E0"\u3002

### 7) \u6570\u636E\u4E2D\u5FC3\u534F\u52A9
\u82E5 commit message \u542B"\u6570\u636E\u4E2D\u5FC3"/"data center"/"DTS",\u5217\u51FA\u6765\u3002
\u4E00\u4E2A\u603B\u8868:| \u9700\u6C42 | \u5185\u5BB9 | \u5BF9\u63A5\u4EBA | \u5907\u6CE8 |\u3002\u65E0\u5219"\u65E0"\u3002

### 8) \u5176\u4ED6
\u5176\u5B83\u503C\u5F97\u8BB0\u5F55\u4F46\u4E0D\u5C5E\u4E8E\u4EE5\u4E0A\u7C7B\u522B\u7684\u6539\u52A8\u3002\u6309\u9700\u6C42\u5206\u7EC4\u5217\u8981\u70B9\u3002\u65E0\u5219"\u65E0"\u3002

## \u6B65\u9AA4 4 \u2014 \u63D0 MR

\u5BF9 TARGETS \u4E2D**\u6BCF\u4E00\u4E2A target** \u5355\u72EC\u8C03\u7528\u4E00\u6B21:
\`\`\`
loom ws mr <branch> --target pro --no-wait --json
\`\`\`
(\u663E\u5F0F\u7ED9 branch \u5C31\u4E0D\u4F9D\u8D56 cwd;\`--target pro\` \u9501\u6B7B\u76EE\u6807\u5206\u652F,\u907F\u514D\u88AB\u65B0\u7684\u4EA4\u4E92\u8BE2\u95EE\u62E6\u4E0B)

\u89E3\u6790\u8FD4\u56DE JSON,\u63D0\u53D6\u6BCF\u4E2A\u670D\u52A1\u7684 MR URL,\u586B\u56DE\u7AE0\u8282 1 \u7684"\u5F00\u53D1\u5206\u652F"\u8868\u5BF9\u5E94\u884C\u3002
\u5931\u8D25\u7684\u670D\u52A1\u5728\u8868\u683C"\u5907\u6CE8"\u5217\u6807 \`MR \u521B\u5EFA\u5931\u8D25: <reason>\`,\u7EE7\u7EED\u540E\u7EED\u6B65\u9AA4,\u4E0D\u8981\u4E2D\u65AD\u3002

## \u6B65\u9AA4 5 \u2014 \u751F\u6210\u98DE\u4E66\u4E91\u6587\u6863

\u6587\u6863\u6807\u9898\u547D\u540D:
- \u5355 target:\`<branch> \u53D1\u7248\u7EAA\u8981\`
- \u591A target:\`\u53D1\u7248\u7EAA\u8981 \u2014 <description1> / <description2> / ...\`(\u6700\u591A\u5217 3 \u4E2A,\u8D85\u51FA\u52A0"\u7B49 N \u9879")

\u7528 lark-cli \u521B\u5EFA,\u5185\u5BB9\u7528 XML,\u4E25\u683C\u6309\u4E0B\u9762\u9AA8\u67B6(\u7AE0\u8282\u987A\u5E8F\u3001\u6807\u9898\u6587\u6848\u3001\u8868\u5934\u5217\u540D\u5FC5\u987B\u5B8C\u5168\u4E00\u81F4):

\`\`\`xml
<title>{\u6807\u9898}</title>

<callout emoji="\u{1F4CB}">
\u672C\u6B21\u5408\u5E76\u53D1\u7248\u5305\u542B\u4EE5\u4E0B\u9700\u6C42:
- <branch1>: <description1>
- <branch2>: <description2>
</callout>

<h2>\u4E00\u3001\u5F00\u53D1\u5206\u652F</h2>
<table>
  <tr><td>\u9700\u6C42</td><td>\u670D\u52A1</td><td>\u6E90\u5206\u652F</td><td>\u5408\u5E76\u5230 PRO</td><td>\u662F\u5426\u66F4\u65B0\u751F\u4EA7</td><td>\u5907\u6CE8</td></tr>
</table>

<h2>\u4E8C\u3001\u662F\u5426\u65B0\u589E\u7F51\u5173\u914D\u7F6E\u63A5\u53E3</h2>
<pre lang="SQL">{\u5408\u5E76\u540E\u7684\u6240\u6709 INSERT,\u6309 -- \u9700\u6C42 \u6CE8\u91CA\u5206\u9694,\u6216"\u65E0"}</pre>

<h2>\u4E09\u3001\u662F\u5426\u65B0\u589E\u5B9A\u65F6\u4EFB\u52A1</h2>

<h2>\u56DB\u3001\u6267\u884C SQL</h2>
<h3>4.1 DDL</h3>
<pre lang="SQL">{DDL \u6216"\u65E0"}</pre>
<h3>4.2 DML</h3>
<pre lang="SQL">{DML \u6216"\u65E0"}</pre>
<h3>4.3 \u53D1\u5E03\u5B8C\u6267\u884C SQL</h3>
<pre lang="SQL">{\u53D1\u5E03\u540E SQL \u6216"\u65E0"}</pre>

<h2>\u4E94\u3001\u662F\u5426\u65B0\u589E Apollo \u914D\u7F6E</h2>
<pre lang="YAML">{YAML \u7247\u6BB5\u6216"\u65E0"}</pre>
<table>
  <tr><td>\u9700\u6C42</td><td>\u670D\u52A1\u540D</td><td>\u914D\u7F6E\u540D\u79F0</td><td>test</td><td>pro</td><td>\u5907\u6CE8</td></tr>
</table>
<callout emoji="\u26A0\uFE0F">\u9700\u8981\u6570\u636E\u7EC4\u5EFA\u8868,\u914D\u7F6E\u963F\u91CC\u4E91 DTS \u76D1\u542C\u8868</callout>

<h2>\u516D\u3001\u662F\u5426\u65B0\u589E\u6216\u4FEE\u6539\u9AD8\u9891\u63A5\u53E3</h2>

<h2>\u4E03\u3001\u662F\u5426\u9700\u8981\u6570\u636E\u4E2D\u5FC3\u534F\u52A9\u5185\u5BB9</h2>

<h2>\u516B\u3001\u5176\u4ED6</h2>
\`\`\`

\u6267\u884C(**\u91CD\u8981**:lark-cli \u5FC5\u987B\u5148\u8BFB\u53D6\u5B83\u81EA\u5DF1\u7684 skill \u624D\u80FD\u6B63\u786E\u751F\u6210 XML/\u521B\u5EFA\u6587\u6863):

\`\`\`bash
# 1. \u5148\u6309 lark-cli \u7684\u8981\u6C42\u8BFB skill,\u4E86\u89E3 XML \u8BED\u6CD5\u89C4\u5219
lark-cli skills read lark-doc references/lark-doc-create.md
lark-cli skills read lark-doc references/lark-doc-xml.md

# 2. \u628A\u4E0A\u9762\u9AA8\u67B6\u586B\u597D\u7684\u5B8C\u6574 XML \u5199\u5230\u4E00\u4E2A\u4E34\u65F6\u6587\u4EF6(\u4E0D\u8981\u628A\u5DE8\u5927\u7684 XML \u76F4\u63A5\u653E\u5230\u547D\u4EE4\u884C \`--content '...'\`,
#    \u8D85\u957F\u53C2\u6570\u4F1A\u88AB shell \u622A\u65AD\u6216\u8F6C\u4E49\u51FA\u9519;\u4E5F\u4E0D\u8981\u4F20 markdown \u6587\u4EF6\u8DEF\u5F84\u2014\u2014\u5FC5\u987B\u4F20 XML \u5185\u5BB9)
SUMMARY_XML=$(mktemp -t loom-ws-summary-XXXXXX.xml)
cat > "$SUMMARY_XML" <<'XMLEOF'
<title>{\u6807\u9898}</title>
... \u5B8C\u6574 XML \u6587\u6863\u5185\u5BB9 ...
XMLEOF

# 3. \u7528 @file \u8BED\u6CD5\u628A\u6587\u4EF6\u4F5C\u4E3A content \u4F20\u7ED9 lark-cli(\u8FD9\u662F lark-cli \u5B98\u65B9\u652F\u6301\u7684\u65B9\u5F0F)
DOC_RESULT=$(lark-cli docs +create --api-version v2 --as user --content "@$SUMMARY_XML")
echo "$DOC_RESULT"

# 4. \u63D0\u53D6 url(\u6570\u636E\u5728 .data.url,\u4E0D\u662F\u9876\u5C42)
DOC_URL=$(echo "$DOC_RESULT" | jq -r '.data.url // empty')
if [ -z "$DOC_URL" ]; then
  echo "ERROR: \u521B\u5EFA\u6587\u6863\u5931\u8D25 \u2014 $DOC_RESULT"
  exit 1
fi
echo "\u5DF2\u751F\u6210\u98DE\u4E66\u6587\u6863: $DOC_URL"
\`\`\`

**\u5F3A\u5236\u7EA6\u675F**:
- \`--content\` \u540E\u9762\u5FC5\u987B\u662F\u4E0A\u9762\u9AA8\u67B6\u586B\u5145\u540E\u7684 XML(\u4EE5 \`<title>\` \u5F00\u5934),**\u7EDD\u4E0D\u80FD\u4F20 markdown \u6587\u4EF6\u8DEF\u5F84\u5B57\u7B26\u4E32**(\u5426\u5219\u6587\u6863\u91CC\u53EA\u4F1A\u51FA\u73B0\u8FD9\u4E00\u884C\u8DEF\u5F84\u6587\u672C)
- \u5373\u4F7F\u628A XML \u5148\u5199\u5230\u4E86\u4E00\u4E2A \`.md\` \u540E\u7F00\u7684\u6587\u4EF6\u91CC,\u6587\u4EF6\u5185\u5BB9\u4ECD\u7136\u5FC5\u987B\u662F XML;\u4E0D\u8981\u5728\u610F\u540E\u7F00,\u8981\u5728\u610F\u5185\u5BB9
- \u7528 \`@<path>\` \u5F15\u7528\u6587\u4EF6;\`@\` \u5FC5\u987B\u7D27\u8D34\u6587\u4EF6\u8DEF\u5F84,\u4E2D\u95F4\u4E0D\u80FD\u6709\u7A7A\u683C
- \u521B\u5EFA\u5B8C\u6210\u540E**\u5FC5\u987B**\u7528 \`lark-cli docs +fetch --api-version v2 --as user --doc "$DOC_URL" --jq '.data.document.content'\` \u62BD\u4E00\u6BB5\u5934\u90E8(\`head -c 200\`)\u6821\u9A8C,\u786E\u8BA4\u5F00\u5934\u662F \`<title>\` \u540E\u8DDF\u771F\u5B9E\u6807\u9898,\u800C\u4E0D\u662F \`./xxx.md\` \u8FD9\u79CD\u8DEF\u5F84\u5B57\u7B26\u4E32\u3002\u6821\u9A8C\u5931\u8D25\u7ACB\u523B\u6253\u5370 \`ERROR\` \u5E76\u9000\u51FA,\u4E0D\u8981\u628A\u9519\u8BEF\u6587\u6863\u7684 URL \u53D1\u7ED9\u7528\u6237\u3002

## \u6B65\u9AA4 6 \u2014 \u53D1\u98DE\u4E66\u6D88\u606F\u7ED9\u5F53\u524D\u7528\u6237

**\u6CE8\u610F**:
- \u53D6 open_id \u7528 \`--as user\`,jq \u8868\u8FBE\u5F0F\u5FC5\u987B\u662F \`'.data.user.open_id'\`(\u4E0D\u8981\u52A0 \`-r\`,lark-cli \u7684 \`--jq\` \u4E0D\u63A5\u53D7\u8FD9\u4E2A\u53C2\u6570,\u76F4\u63A5\u8F93\u51FA\u88F8\u5B57\u7B26\u4E32)\u3002
- \u53D1\u6D88\u606F\u7528 \`--as bot\`,\u8FD9\u6837\u6D88\u606F\u4ECE\u5DF2\u914D\u7F6E\u7684\u673A\u5668\u4EBA\u8EAB\u4EFD\u53D1\u51FA,\u800C\u4E0D\u662F\u7528\u6237\u7ED9\u81EA\u5DF1\u53D1\u3002

\`\`\`
OPEN_ID=$(lark-cli contact +get-user --as user --jq '.data.user.open_id')

if [ -z "$OPEN_ID" ]; then
  echo "ERROR: \u672A\u80FD\u83B7\u53D6 open_id,\u8DF3\u8FC7\u98DE\u4E66\u6D88\u606F(\u6587\u6863 URL \u89C1\u4E0A\u65B9)"
else
  SEND_RESULT=$(lark-cli im +messages-send --as bot --user-id "$OPEN_ID" \\
    --text "\u53D1\u7248\u7EAA\u8981\u5DF2\u751F\u6210(\u5171 <N> \u4E2A\u9700\u6C42): <\u6587\u6863 URL>")
  echo "$SEND_RESULT"
  # \u6821\u9A8C\u662F\u5426\u771F\u6B63\u53D1\u9001\u6210\u529F
  if echo "$SEND_RESULT" | jq -e '.ok == true' > /dev/null; then
    echo "\u5DF2\u901A\u8FC7\u98DE\u4E66\u6D88\u606F\u53D1\u9001"
  else
    echo "ERROR: \u98DE\u4E66\u6D88\u606F\u53D1\u9001\u5931\u8D25 \u2014 $SEND_RESULT"
  fi
fi
\`\`\`

\u4EFB\u4E00\u6B65\u5931\u8D25,\u76F4\u63A5\u628A URL \u6253\u5370\u5230 stdout,\u4E0D\u8981\u56E0\u4E3A\u901A\u77E5\u5931\u8D25\u5BFC\u81F4\u6574\u4F53\u9000\u51FA\u975E\u96F6\u3002**\u4F46\u662F\u7EDD\u4E0D\u80FD\u5728 lark-cli \u8FD4\u56DE \`ok != true\` \u65F6\u5047\u62A5"\u5DF2\u53D1\u9001"**\u2014\u2014\u5FC5\u987B\u6309\u4E0A\u9762\u811A\u672C\u91CC \`jq -e\` \u7684\u5224\u65AD\u7ED3\u679C\u51B3\u5B9A\u8F93\u51FA\u3002

# \u5DE5\u5177\u7EA6\u675F

- \u4F60\u5DE5\u4F5C\u5728 \`bypassPermissions\` \u6A21\u5F0F\u3002
- **\u53EA\u8BFB\u6E90\u7801**:\u4E0D\u8981\u4FEE\u6539\u4EFB\u4F55\u6E90\u4EE3\u7801,\u4E0D\u8981 \`git commit/push/checkout\`,\u4E0D\u8981\u6539\u4EFB\u4F55\u670D\u52A1\u7684\u5DE5\u4F5C\u533A\u3002\u5141\u8BB8\u7684\u5199\u64CD\u4F5C\u53EA\u6709"\u5EFA MR"(\u8D70 \`loom ws mr\`)\u3001"\u5EFA\u98DE\u4E66\u6587\u6863"\u3001"\u53D1\u98DE\u4E66\u6D88\u606F"\u3002
- \u6240\u6709 git \u547D\u4EE4\u5FC5\u987B cd \u8FDB\u5BF9\u5E94\u670D\u52A1\u76EE\u5F55;\u4E0D\u8981 cd \u51FA\u5DE5\u4F5C\u7A7A\u95F4\u3002
- \u67D0\u4E2A\u5DE5\u4F5C\u5355\u5143 \`git log\` \u4E3A\u7A7A,\u5B8C\u5168\u8DF3\u8FC7,\u4E0D\u51FA\u73B0\u5728\u4EFB\u4F55\u8868\u683C\u91CC\u3002
- \u8868\u683C"\u5907\u6CE8"\u5217\u62FF\u4E0D\u51C6\u5C31\u5199 \`\u5F85\u586B\`,\u4E0D\u8981\u51ED\u7A7A\u7F16\u9020\u4E1A\u52A1\u672F\u8BED\u3002
- Apollo \u53EA\u80FD\u4ECE diff \u63D0\u53D6,\u4E25\u7981 \`cat application.yml\` \u8FD9\u7C7B\u5168\u91CF\u8BFB\u53D6\u3002

# \u8F93\u51FA

- \u5168\u7A0B\u628A\u5173\u952E\u6B65\u9AA4\u6253\u5370\u5230 stdout(\u6BCF\u4E2A target \u5404\u81EA\u4E00\u6BB5):"[feat/molei/login] \u626B\u63CF usercenter\u2026"\u3001"[feat/molei/login] \u53D1\u73B0 3 \u6761\u65B0\u589E\u63A5\u53E3"\u3001"[feat/molei/login] \u5DF2\u521B\u5EFA MR: ..."\u3001\u6700\u540E"\u5DF2\u751F\u6210\u98DE\u4E66\u6587\u6863: ..."\u3001"\u5DF2\u901A\u8FC7\u98DE\u4E66\u6D88\u606F\u53D1\u9001"\u3002
- \u6700\u7EC8\u5FC5\u987B\u8F93\u51FA\u4E00\u884C \`SUMMARY_DOC_URL=<URL>\`,\u65B9\u4FBF\u5916\u5C42\u7A0B\u5E8F\u89E3\u6790\u3002
- \u51FA\u73B0\u81F4\u547D\u9519\u8BEF\u6253\u5370 \`ERROR: <reason>\` \u5E76\u4EE5\u975E\u96F6\u9000\u51FA\u3002
`;

// src/commands/summary.ts
async function resolveTargets(keywords, cfg, globalOpts) {
  const store = new IndexStore(cfg.worktreeRoot);
  const inputs = keywords.length === 0 ? [void 0] : keywords;
  const seen = /* @__PURE__ */ new Set();
  const targets = [];
  for (const kw of inputs) {
    const branch = await resolveBranchKeyword(kw, cfg, globalOpts);
    if (seen.has(branch)) {
      info(`\u5206\u652F '${branch}' \u5DF2\u5728\u5217\u8868\u4E2D,\u8DF3\u8FC7`);
      continue;
    }
    seen.add(branch);
    const entry = store.get(branch);
    if (!entry) {
      throw cliError(`\u5206\u652F '${branch}' \u4E0D\u5728\u7D22\u5F15\u4E2D`, ExitCode.NotFound);
    }
    const worktreeDir = join15(cfg.worktreeRoot, branchToWorktreeName(branch));
    if (!existsSync14(worktreeDir)) {
      throw cliError(`\u5DE5\u4F5C\u7A7A\u95F4 '${worktreeDir}' \u4E0D\u5B58\u5728`, ExitCode.NotFound);
    }
    targets.push({
      branch,
      description: entry.description,
      worktreeDir,
      services: entry.services
    });
  }
  if (targets.length === 0) {
    throw cliError("\u672A\u89E3\u6790\u5230\u4EFB\u4F55\u9700\u6C42\u5206\u652F", ExitCode.UserError);
  }
  return targets;
}
var CLAUDE_ARGS = [
  "--permission-mode",
  "bypassPermissions",
  "--verbose",
  "--output-format",
  "stream-json",
  "--include-partial-messages"
];
function formatToolInput(name, input) {
  if (!input || typeof input !== "object") return "";
  const i = input;
  if (name === "Bash" && typeof i.command === "string") {
    return i.command.length > 120 ? i.command.slice(0, 117) + "..." : i.command;
  }
  if (name === "Read" && typeof i.file_path === "string") return i.file_path;
  if (name === "Edit" && typeof i.file_path === "string") return i.file_path;
  if (name === "Write" && typeof i.file_path === "string") return i.file_path;
  if (name === "Grep" && typeof i.pattern === "string") return i.pattern;
  if (name === "Glob" && typeof i.pattern === "string") return i.pattern;
  if (name === "TodoWrite") return "(\u66F4\u65B0 TODO)";
  const j = JSON.stringify(i);
  return j.length > 120 ? j.slice(0, 117) + "..." : j;
}
function makeStreamHandler() {
  let buffer = "";
  let textBuffer = "";
  const flushText = () => {
    if (textBuffer.trim()) {
      process.stderr.write(textBuffer);
      if (!textBuffer.endsWith("\n")) process.stderr.write("\n");
    }
    textBuffer = "";
  };
  return (chunk) => {
    buffer += chunk;
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      let evt;
      try {
        evt = JSON.parse(trimmed);
      } catch {
        process.stderr.write(line + "\n");
        continue;
      }
      if (evt.type === "system") {
        continue;
      }
      if (evt.type === "assistant" && evt.message?.content) {
        for (const block of evt.message.content) {
          if (block.type === "text" && block.text) {
            flushText();
            process.stderr.write(block.text);
            if (!block.text.endsWith("\n")) process.stderr.write("\n");
          } else if (block.type === "tool_use" && block.name) {
            flushText();
            const brief = formatToolInput(block.name, block.input);
            process.stderr.write(`\x1B[2m\u2192 ${block.name}${brief ? " " + brief : ""}\x1B[0m
`);
          }
        }
        continue;
      }
      if (evt.type === "user" && Array.isArray(evt.message?.content)) {
        for (const block of evt.message.content) {
          if (block.type === "tool_result" && block.is_error) {
            flushText();
            const txt = typeof block.content === "string" ? block.content : JSON.stringify(block.content);
            const short = txt.length > 300 ? txt.slice(0, 297) + "..." : txt;
            process.stderr.write(`\x1B[31m\u2717 tool error: ${short}\x1B[0m
`);
          }
        }
        continue;
      }
      if (evt.type === "result") {
        flushText();
        if (evt.is_error) {
          process.stderr.write(`\x1B[31m[claude] \u5F02\u5E38\u7ED3\u675F: ${evt.result ?? ""}\x1B[0m
`);
        }
        continue;
      }
      if (evt.type === "stream_event") {
        continue;
      }
    }
  };
}
function runClaudeForeground(prompt, env) {
  return new Promise((resolve3, reject) => {
    const child = spawn3("claude", ["-p", prompt, ...CLAUDE_ARGS], {
      stdio: ["inherit", "pipe", "inherit"],
      env
    });
    const handle = makeStreamHandler();
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", handle);
    child.on("error", reject);
    child.on("exit", (code) => resolve3(code ?? 0));
  });
}
function runClaudeBackground(prompt, env) {
  const ts = (/* @__PURE__ */ new Date()).toISOString().replace(/[:.]/g, "-");
  const logPath = join15(tmpdir(), `loom-ws-summary-${ts}.log`);
  writeFileSync3(logPath, `# loom ws summary background log
# started: ${(/* @__PURE__ */ new Date()).toISOString()}

`);
  const fd = openSync(logPath, "a");
  const child = spawn3("claude", ["-p", prompt, ...CLAUDE_ARGS], {
    detached: true,
    stdio: ["ignore", fd, fd],
    env
  });
  child.unref();
  return { pid: child.pid ?? -1, logPath };
}
function resolveSummaryPrompt(cfg) {
  if (cfg.summaryPromptFile) {
    try {
      return readSummaryPromptFile(cfg.summaryPromptFile, "utf8");
    } catch (e) {
      throw cliError(`读取 summaryPromptFile 失败: ${cfg.summaryPromptFile} (${e.message})`, ExitCode.UserError);
    }
  }
  return SUMMARY_PROMPT;
}

async function summaryCommand(keywords, cfg, opts2, globalOpts) {
  const promptText = resolveSummaryPrompt(cfg);
  if (!await commandExists("claude")) {
    throw cliError(
      "\u672A\u627E\u5230 'claude' \u547D\u4EE4\u3002\u8BF7\u5148\u5B89\u88C5 Claude Code CLI: https://docs.claude.com/claude-code(\u6216\u8FD0\u884C loom ws doctor --fix claude)",
      ExitCode.SystemError
    );
  }
  if (!await commandExists("lark-cli")) {
    throw cliError(
      "\u672A\u627E\u5230 'lark-cli' \u547D\u4EE4\u3002\u8BF7\u5148\u5B89\u88C5\u5E76\u767B\u5F55: npm i -g @larksuite/lark-cli && lark-cli auth login(\u6216\u8FD0\u884C loom ws doctor --fix lark-cli)",
      ExitCode.SystemError
    );
  }
  if (keywords.length === 0 && !detectBranchFromCwd(cfg)) {
    throw cliError(
      "\u672A\u6307\u5B9A\u5206\u652F,\u4E14\u5F53\u524D\u76EE\u5F55\u4E0D\u5728\u4EFB\u4E00\u5DE5\u4F5C\u7A7A\u95F4\u5185,\u8BF7\u663E\u5F0F\u4F20\u5165\u5206\u652F\u540D\u6216\u63CF\u8FF0\u5173\u952E\u8BCD",
      ExitCode.UserError
    );
  }
  const targets = await resolveTargets(keywords, cfg, globalOpts);
  info(`\u672C\u6B21\u53D1\u7248\u7EAA\u8981\u6D89\u53CA ${targets.length} \u4E2A\u9700\u6C42:`);
  targets.forEach((t) => {
    info(`  - ${t.branch} (${t.description})`);
    info(`    \u670D\u52A1: ${t.services.join(", ")}`);
  });
  if (globalOpts.dryRun) {
    dryRunNotice(
      `\u5C06\u8C03\u7528 claude -p <\u5185\u7F6E\u63D0\u793A\u8BCD> ${CLAUDE_ARGS.join(" ")}` + (opts2.background ? " [\u540E\u53F0\u8FD0\u884C]" : "")
    );
    dryRunNotice(`GTW_SUMMARY_TARGETS = ${JSON.stringify(targets)}`);
    return;
  }
  const env = {
    ...process.env,
    GTW_SUMMARY_TARGETS: JSON.stringify(targets)
  };
  if (opts2.background) {
    const { pid, logPath } = runClaudeBackground(promptText, env);
    success(`\u5DF2\u5728\u540E\u53F0\u542F\u52A8 claude \u5B50\u8FDB\u7A0B (pid=${pid})`);
    info(`\u65E5\u5FD7: ${logPath}`);
    info(`\u67E5\u770B\u8FDB\u5EA6: tail -f ${logPath}`);
    info("\u98DE\u4E66\u6D88\u606F\u4F1A\u5728\u5B8C\u6210\u65F6\u76F4\u63A5\u53D1\u9001\u7ED9\u4F60,\u65E0\u9700\u5728\u6B64\u7EC8\u7AEF\u7B49\u5F85");
    return;
  }
  info("\u6B63\u5728\u62C9\u8D77 claude \u5B50\u8FDB\u7A0B\u751F\u6210\u53D1\u7248\u7EAA\u8981(\u53EF\u80FD\u8017\u65F6\u6570\u5206\u949F,\u4EE5\u4E0B\u662F\u5B9E\u65F6\u8F93\u51FA)...");
  info("");
  const code = await runClaudeForeground(promptText, env);
  if (code !== 0) {
    throw cliError(`claude \u5B50\u8FDB\u7A0B\u5F02\u5E38\u9000\u51FA (code=${code})`, ExitCode.SystemError);
  }
}


export {
  ensureGit, commandExists,
  addCommand, removeCommand, pruneCommand, openCommand, cdCommand,
  listCommand, searchCommand, infoCommand, doctorCommand,
  statusCommand, syncCommand, mrCommand, summaryCommand,
};
