# 依赖维护

开发和 CI 使用 `.node-version` 指定的 Node.js 26.14.0。pnpm 为 workspace 脚本管理 Node 26.x，精确解析记录在锁文件中。

包管理器版本以根 `package.json` 的 `packageManager` 为准。云端、本地和 CI 使用同一个精确版本；CI setup action 从 manifest 读取，不另外填写 pnpm 版本。子包命令使用所属 workspace 的包管理器。

日常安装显式使用 `pnpm install --frozen-lockfile`；所有 CI 安装入口也保留该参数。拉取代码后先安装，再运行检查。依赖声明或配置与锁文件不一致时冻结安装应失败；保留 `verifyDepsBeforeRun: error`，不能在运行脚本时静默重装。

Renovate 从 `Starfie1d1272/.github` 继承依赖更新策略。workspace 不设置全局 `frozenLockfile`，让依赖更新工具能正常生成锁文件。按 [pnpm 的默认行为](https://pnpm.io/cli/install#--frozen-lockfile)，非 CI 中不带参数的 `pnpm install` 可以更新锁文件，不能作为日常冻结安装的替代；CI 有锁文件时默认冻结，本仓库仍显式传参以保证意图清楚。不要设置 `frozenLockfile: false`，也不要移除 CI 的冻结参数。

pnpm 从至少发布 24 小时的版本中解析依赖，校验来源信任记录并禁止非标准传递依赖来源。临时例外在失效时自动清理。

有意升级时可运行 `pnpm update -r --changeset`，或修改依赖声明后运行 `pnpm install --no-frozen-lockfile`，由 pnpm 生成并提交完整锁文件，再执行相关类型检查、测试和构建。pnpm 12 的锁文件包含包管理器 bootstrap 和项目依赖两个 YAML document；不要手工删段、排序或在命令退出时恢复旧锁文件。升级包管理器引起的一次格式转换应与升级一起提交。

验证安装稳定性：保存锁文件 SHA-256，连续执行冻结安装与日常 `pnpm exec` / `pnpm run`，确认哈希不变。需要新增、移除或升级依赖时重新生成锁文件；冻结安装不承担版本更新。

`infra/event-upload-worker` 不属于根 workspace，独立运行 `npm ci`，由 npm 自动生成其 `package-lock.json`。Python 使用 `uv lock --upgrade` 有意升级，再用 `uv sync --locked --all-extras` 安装；锁文件自动生成。Python 开发、CI 和桌面打包使用 uv-managed 3.15.2，`requires-python` 继续允许 3.14。云环境可用绝对路径 `DAK_STUDIO_DATA_DIR` 指定 Studio userdata，避免依赖可写 home；未设置时沿用默认平台目录。
