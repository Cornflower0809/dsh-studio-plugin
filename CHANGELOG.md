# Changelog

本项目遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/) 风格，版本号使用语义化版本。

## [0.6.0] - 2026-12-17

### 新增
- 技能开关支持「本会话」与「全局」两种方式：
  - **本会话启用 / 停用**：只影响当前对话，不改技能目录，也不影响其他会话。
  - **全局启用 / 停用**：对全局或项目目录生效，影响所有会话与项目。
- 面板每行显示「本会话：已启用/已停用」与「全局（或项目）：已启用/已停用」状态，并提供「本会话启用/停用」「全局启用/停用」按钮。
- `/skill-on`、`/skill-off` 支持 `--session` 参数；`studio_skills` 工具的 `scope` 增加 `session`。
- 会话级覆盖保存在 `~/.dsh/studio-session-skills.json`；会话恢复或插件重新装配时自动恢复。
- `/skills` 与 `/studio-state` 增加「本会话生效」状态和会话覆盖信息。

### 实现
- 会话级开关通过当前 agent 作用域的运行时技能覆盖实现：启用时提供技能正文，停用时注册同名但不可调用的影子，遮蔽全局/项目提供者。
- 全局/项目开关变更后刷新所有活动会话的运行时覆盖，避免技能目录移动后资源路径失效。

## [0.5.0] - 2026-12-17

### 改进
- 技能行由开关改为明确的「已启用 / 已停用」状态标签加「启用 / 停用」按钮，点击即可完成，不再需要输入 `/skill-on`、`/skill-off`。
- `/skill-on` 与 `/skill-off` 改为幂等：目标状态已达成时返回成功提示，而不是「找不到技能」。
- 技能名支持大小写不敏感和 `<name>`、引号等常见包裹写法；技能名后附加的文字会被忽略并提示单独发送。
- 启用成功后的提示会说明：直接描述需求即可，模型会自动加载该技能。

## [0.4.1] - 2026-12-17

### 修复
- 客户端插件未注入 `remote` 与 `remote.commands` 服务，面板显示 `cannot get property "remote" without inject`。
- 客户端调用命令时未传当前会话 ID，且把 `ctx.remote.commands.execute` 的返回值按错误结构解析；现按 `{ ok, value }` 处理并通过 `useSessions` 取当前会话。

## [0.4.0] - 2026-12-13

### 新增
- `/skill-show <名字> [--project]` 命令与面板「查看」按钮：显示作用域、启用状态、`SKILL.md` 路径、描述与正文（超过 4000 字符截断并标注总字节数）。
- `/skill-import <来源> [--project] [--force]` 命令与面板「导入技能」卡片，支持三种来源：
  - GitHub 仓库地址（`git clone --depth 1`，自动去掉 `/tree/`、`/blob/` 后缀）
  - 单个 `.md` 文件（按 frontmatter `name` 落成 `<名字>/SKILL.md`）
  - `.zip` / `.tar.gz` / `.tgz` / `.tar` 压缩包（优先系统 `tar`，失败回退 `Expand-Archive`）
- 递归查找含 `SKILL.md` 的目录（最深 4 层），一个来源含多个技能时全部导入。
- 技能名自动规整为 kebab-case；默认不覆盖同名技能，`force` 才覆盖。
- 指令台补全池加入 `/skill-show`、`/skill-import`。

### 测试
- 集成测试由 23 项增至 38 项，新增查看、导入各来源、跳过与覆盖、错误路径等用例。

## [0.3.0] - 2026-12-13

### 新增
- 侧边栏底部「工作台」按钮（`sidebar.footer.action`），窄栏仅显示图标。
- 独立浮层界面（`shell.overlay`），Esc 与点击遮罩关闭。
- 指令台：输入斜杠命令，命令名 / 技能名 / 仓库名 / 动作词带补全，`Tab` 接受、`Enter` 执行。
- 仓库名输入框支持 datalist 补全（当前目录名与最近使用记录）。
- 最近使用的仓库名记录到 `~/.dsh/studio-repos.json`。

### 修复
- 浮层遮罩未设置 `pointer-events` 导致点击穿透、界面不可操作。

### 接口变更
- `/git-sync create [仓库名]` 支持指定仓库名。

## [0.2.0] - 2026-12-13

### 修复
- 工具与命令解析的工作目录错误地取到 profile 目录，现改用 `workingDirectory.ensure(agent)` 与会话实际工作区一致。
- 缺少 git 身份时 `git commit` 失败（Author identity unknown）：缺失时写入仓库级 `user.name` / `user.email`，不改全局配置。

### 改进
- `studio_skills list` 返回版本标记，便于确认运行中的模块代。

## [0.1.0] - 2026-12-13

### 新增
- 宿主插件：`studio_skills` 工具（list / disable / enable）与 `studio_git` 工具（status / init / push / pull / create）。
- 斜杠命令：`/skills`、`/skill-on`、`/skill-off`、`/git-sync`、`/studio-state`。
- 设置页「工作台」：技能开关列表与 GitHub 同步按钮。
- 新会话自动 `git pull`（工作区存在 origin 时）。
- 停用技能通过移动到同级 `.disabled/` 实现，恢复即移回。
- 自动补 `.gitignore`。
