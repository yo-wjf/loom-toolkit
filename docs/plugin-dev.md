# loom 模块 / 插件开发

loom 的每个功能都是一个 **module**（模块）。内置模块在 `src/modules/*`，外部插件是普通的 npm 包。

## 模块接口

一个模块就是一个带 `register(program)` 方法的对象（ESM 默认导出或具名导出均可）：

```js
// loom-plugin-example/index.js
export default {
  name: 'example',            // 模块名：loom example ...
  aliases: ['ex'],            // 别名（可选）
  description: '一句话说明',   // 出现在 loom --help / loom modules
  origin: 'plugin',           // 可选，内置模块写 'builtin'
  isConfigured() {            // 可选：loom modules / loom doctor 用来显示配置状态
    return true;
  },
  register(program) {
    // program 是 commander 的根 Command 实例
    const ex = program.command('example').aliases(['ex']).description('...');
    ex.command('hello [name]')
      .description('打个招呼')
      .action(async (name, _opts, cmd) => {
        const global = cmd.optsWithGlobals(); // { json, yes, quiet, verbose, dryRun }
        // ...
      });
  },
};
```

## 推荐写法（和内置模块保持一致）

从 `loom-toolkit/core` 导入公共能力：

```js
import {
  info, success, warn, error, debug, dryRunNotice, out, quietResult, jsonResult,
  cliError, ExitCode,
  getGlobalOptions, withErrorHandling,
  askText, askPassword, askConfirm, askSelect,
  getModuleConfig, setModuleConfig, CONFIG_PATH, isNonInteractive,
} from 'loom-toolkit/core';

export default {
  name: 'example',
  register(program) {
    const ex = program.command('example');
    ex.command('publish <name>')
      .option('--dry-run', '（全局选项，可直接用）')
      .action(async (name, _opts, cmd) => {
        const global = getGlobalOptions(cmd);
        await withErrorHandling(async () => {
          if (global.dryRun) { dryRunNotice(`would publish ${name}`); return; }
          ...
          jsonResult({ ok: true, name });
          if (global.quiet) quietResult(name);
        });
      });
  },
};
```

约定：

- **stdout 只放数据**（`out` / `quietResult` / `jsonResult` / 自己 `process.stdout.write`），过程信息用 `info/success/warn`（走 stderr）。`--json` 时 stdout 只能有 JSON。
- 错误用 `cliError(message, ExitCode.UserError | ExitCode.SystemError | ExitCode.NotFound)` 抛出，由 `withErrorHandling` 统一输出与设置退出码（0 成功 / 1 用户错误 / 2 系统错误 / 3 未找到）。
- 配置放 `~/.loomrc` 的 `modules.<name>` 节里：`getModuleConfig('example')` / `setModuleConfig('example', {...})`。
- 不要用 `process.exit()`（Node 的 fetch 连接收尾时可能崩溃）；设置 `process.exitCode` 或抛错即可。
- 交互前先判断 `getGlobalOptions(cmd).json` / `getGlobalOptions(cmd).yes` / `isNonInteractive()`，非交互时直接报错并提示可用参数。

## 加载插件

方式一：在 `~/.loomrc` 里登记 npm 包名：

```json
{
  "plugins": ["loom-plugin-example"]
}
```

方式二：环境变量（逗号分隔）：`LOOM_PLUGINS=loom-plugin-example,loom-plugin-other`

loom 启动时会对每个名字执行 `await import(name)`（相对于 loom 安装位置解析，通常需要 `npm i -g loom-plugin-example` 装到全局），然后调用其 `register(program)`。
加载失败的插件只会在 stderr 给出警告，不影响其它模块。

## 内置模块参考

- `src/modules/jenkins/index.js` — 纯 HTTP 模块（Jenkins REST API：Basic Auth + CSRF crumb + cookie 会话）
- `src/modules/workspace/index.js` + `engine.js` — 由 gtw 1.4.0 迁移的 git 编排模块