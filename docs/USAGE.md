# DSH Studio 使用说明

## 1. 安装

### 方式 A：本地目录安装（推荐）

```powershell
git clone https://github.com/<你>/dsh-studio.git
```

在 DSH 对话里说：

```
安装本地插件 C:\path\to\dsh-studio
```

DSH 会把该目录链接进当前 profile 并启用。之后刷新页面即可使用。

### 方式 B：用 archive 发布包

1. 下载 `release/dsh-studio-0.6.0.zip` 并解压。
2. 在解压目录执行：

```powershell
powershell -ExecutionPolicy Bypass -File .\install.ps1
```

3. 按脚本提示，把插件复制到的路径（`%USERPROFILE%\dsh-plugins\dsh-studio`）交给 DSH 安装：

```
安装本地插件 C:\Users\<你>\dsh-plugins\dsh-studio
```

### 方式 C：设置面板

设置 → 插件 → 添加本地目录 → 选择本仓库目录。

---

## 2. 界面入口

| 入口 | 位置 |
|---|---|
| 设置页 | 设置 → 工作台 |
| 侧边栏按钮 | 侧边栏底部，设置按钮旁（窄栏时仅显示图标） |
| 浮层 | 点击侧边栏按钮弹出，`Esc` 或点遮罩关闭 |

三处共用同一套面板，内容一致。

面板分为四块：**技能**、**GitHub 仓库**、**导入技能**、**指令台**。

---

## 3. 技能管理

### 3.1 开关：本会话 / 全局

每个技能行显示「本会话：已启用/已停用」「全局（或项目）：已启用/已停用」状态，并提供对应按钮：

- **本会话启用 / 本会话停用**：只影响当前对话，不改动技能目录。插件在当前会话的作用域里注册运行时覆盖来实现；同一个会话重新打开后仍保留。
- **全局启用 / 全局停用**：对 `~/.dsh/skills/` 下的全局技能生效，影响所有会话和所有项目。
- **项目启用 / 项目停用**：对 `<工作区>/.dsh/skills/` 下的项目技能生效，只改当前工作区。

本会话的覆盖优先于目录状态；取消覆盖后回到目录状态。目录里停用的技能也可以在单个会话里重新启用（结果会提示“全局仍是停用，只在当前会话可用”）。

全局/项目停用 = 目录移入同级 `.disabled/`。DSH 扫描不到 `SKILL.md` 即认为技能不存在；恢复时移回原处。内容不会被删除。

> 技能只要处于启用状态就已经生效：直接在对话里描述需求即可，模型会按需加载它。不需要每条消息前再输入 `/skill-on`。

### 3.2 查看

点技能行的「查看」按钮，或在指令台/会话命令中：

```
/skill-show indie-game-dev
/skill-show my-skill --project
```

返回：作用域、启用状态、`SKILL.md` 绝对路径、`description`、正文（超过 4000 字符截断）。

### 3.3 导入

面板「导入技能」卡片：填写来源 → 选择「导入到全局 / 当前项目」→ 可选「覆盖同名」→ 点导入。

等价命令：

```
/skill-import https://github.com/user/my-skill
/skill-import https://github.com/user/repo/tree/main/skills/foo
/skill-import "C:\Users\me\Downloads\skills.zip" --project
/skill-import "C:\my skill\SKILL.md" --force
```

规则：

- 来源可以是 GitHub 仓库、单个 `.md`、`.zip` / `.tar.gz` / `.tgz` / `.tar`
- 递归查找含 `SKILL.md` 的目录（最多 4 层）；多个技能会全部导入
- 目录名取 frontmatter 的 `name`，非法字符会被规整为 kebab-case 并在结果中告知
- 默认跳过同名技能；`--force` 或勾选「覆盖同名」才替换
- 仓库来源使用 `git clone --depth 1`，导入后删除临时目录
- 路径含空格时请加引号

---

## 4. GitHub 仓库

面板「GitHub 仓库」卡片显示：分支、未提交文件数、领先 / 落后远程的提交数、远程地址。

按钮与等价命令：

| 按钮 | 命令 | 说明 |
|---|---|---|
| 查看状态 | `/git-sync status` | 只读 |
| 新建仓库并推送 | `/git-sync create my-repo` | 调用 `gh repo create` 建仓并推送；仓库名可留空，默认取目录名 |
| 提交并推送 | `/git-sync push` | `git add -A` → 有变更则提交 → `git push -u origin HEAD` |
| 拉取 | `/git-sync pull` | `git pull --ff-only` |

**自动拉取**：工作区是带 `origin` 的 git 仓库时，新会话启动会自动执行 `git pull --ff-only`，失败不阻塞会话。

首次推送会自动补齐 `.gitignore`（node_modules、dist、.env 等常见条目）。缺少 git 身份时只写入**当前仓库**的 `user.name` / `user.email`，不改全局配置。

一键新建仓库需要 GitHub CLI：

```powershell
winget install --id GitHub.cli
gh auth login
```

装完重开终端。

---

## 5. 指令台与补全

面板底部的指令输入框：

- 输入 `/` 补全命令名
- 输入空格后补全技能名、仓库名、动作词
- `Tab` 接受第一个候选，`Enter` 执行，或点击候选
- 执行结果直接显示在下方

> 注意：DSH 的消息输入框本身不支持命令参数补全；补全只在这个指令台里生效。

### 命令速查

```
/skills                                   列出所有技能的启用状态
/skill-show <名字> [--project]            查看技能
/skill-import <来源> [--project] [--force] 导入技能
/skill-on <名字> [--session|--project]    启用：默认全局；--session 仅当前会话；--project 当前工作区
/skill-off <名字> [--session|--project]   停用：默认全局；--session 仅当前会话；--project 当前工作区
/git-sync [status|push|pull|create] [仓库名]  仓库同步
/studio-state                             输出机器可读状态 JSON
```

`/skill-on` 和 `/skill-off` 是幂等的：技能已经处于目标状态时也会返回成功提示，不会报错。技能名支持大小写不敏感，也接受 `<名字>`、引号等包裹写法；名字后面多写的文字会被忽略并提示。`--session` 与 `--project` 不能同时使用。

### 工具速查（供 AI 调用）

| 工具 | 参数 |
|---|---|
| `studio_skills` | `action`: `list` / `view` / `disable` / `enable` / `import`；`name`；`scope`: `global` / `project` / `session`；`source`；`force` |
| `studio_git` | `action`: `status` / `init` / `push` / `pull` / `create`；`message`；`name`；`visibility` |

---

## 6. 数据存储

| 路径 | 内容 |
|---|---|
| `~/.dsh/skills/<名字>/` | 全局技能 |
| `~/.dsh/skills/.disabled/<名字>/` | 被停用的全局技能 |
| `<工作区>/.dsh/skills/` | 项目技能 |
| `~/.dsh/studio-session-skills.json` | 按会话保存的技能覆盖（`on` / `off`） |
| `~/.dsh/studio-repos.json` | 最近使用的仓库名（仅名字，不含凭据） |
| 插件目录 | 由 DSH 链接安装，勿手动编辑 profile 的 package.json / cordis.patch.yml |

---

## 7. 故障排查

| 现象 | 处理 |
|---|---|
| 设置里没有「工作台」 | 插件未装配成功；重装并刷新页面 |
| 侧边栏没有按钮 | 客户端产物未刷新；刷新页面，仍无则重装插件 |
| 浮层出现但点不动 | 刷新页面；确认插件为 0.3.0 以上 |
| 技能列表为空 | 当前项目与全局都没有技能；导入一个或手动放置 `SKILL.md` |
| 导入被跳过 | 同名技能已存在；用「覆盖同名」或 `--force` |
| 导入后名称变化 | 原名称非法，被规整为 kebab-case；结果里会显示新名称 |
| 导入 GitHub 仓库失败 | 检查网络、仓库是否私有、仓库中是否确实有 `SKILL.md` |
| 压缩包导入失败 | 确认是 zip / tar 系列；检查路径是否含特殊字符并加引号 |
| `create` 提示未检测到 gh | 安装 GitHub CLI 并 `gh auth login`，或手动建空仓库后 `git remote add origin <url>` 再 push |
| push 报 “no upstream branch” | 使用 `/git-sync push`（带 `-u origin HEAD`） |
| 自动拉取没发生 | 目录不是 git 仓库，或没有 `origin` |

---

## 8. 卸载

1. 让 DSH 移除装配（对话里说「从 profile 移除 `@local/dsh-studio` 这个 bundle」），或把本仓库目录从插件管理器移除。
2. 如使用了安装脚本：

```powershell
powershell -ExecutionPolicy Bypass -File .\install.ps1 -Uninstall
```

> 卸载不会删除 `~/.dsh/skills/` 下的技能，也不会删除 `.disabled/` 中停用的技能。
