# 开发日志

记录 DSH Studio 的设计取舍、踩过的坑与验证范围。按时间顺序，从 0.1.0 到 0.4.0。

---

## 缘起

目标很具体：把「在 DSH 里管理技能」和「把 vibe coding 的项目一键传到 GitHub、下次自动继续」放进一个插件里。

拆成三件事：

1. 技能的启用 / 停用，要能按全局和项目维度区分
2. GitHub 仓库的创建、推送、拉取，以及新会话自动拉取
3. 有图形界面，同时保留指令和工具，方便人和 AI 都能操作

后续需求又追加了：多一个图形入口、命令参数补全、技能查看与导入。

---

## 0.1.0：先把核心跑通

### 实现方式的选择

**技能开关用「移动目录」而不是改配置。** 翻过 DSH 的源码后确认：文件系统技能提供者只扫描根目录下一层的 `<名字>/SKILL.md`。把技能目录移进同级的 `.disabled/` 子目录，注册表就再也扫不到它；移回来即恢复。好处是：

- 不需要重启，也不依赖任何私有 API
- 可逆，不删除内容
- 对其他读取技能目录的工具同样生效

**工具与界面的业务逻辑只写一份。** 界面按钮最终调用的是同一批斜杠命令（`/skill-on`、`/skill-off`、`/git-sync`），不是另一套实现。这样面板、指令台、智能体工具的行为永远一致，也只需要测试一条路径。

**不注册自定义 Service。** 插件只通过 `ctx.tools.register`、`ctx.commands.register`、`ctx.skills` 等既有注册表挂载能力，减少对内部 RPC 生成的依赖。

### 遇到的问题

**1. 工作目录取错了。** 最初用 `workingDirectory.defaultDirectory`，拿到的却是 profile 目录（`~/.dsh/profiles/desktop`），而不是会话工作区，导致技能根目录整体找错。改用 `workingDirectory.ensure(agent)` 后正确。

**2. git 身份缺失。** 本机没有全局 `user.name` / `user.email`，第一次 commit 直接报 `Author identity unknown`。现在缺失时只写入**当前仓库**的配置，不改全局值，并在结果里标明。

**3. 宿主模块不热更新。** 改完 `index.js` 后调用工具，返回的还是旧行为。原因是安装是符号链接，宿主加载的 ES 模块已缓存。解决办法是重新装配（`remove_bundle` → `install_bundle`），后来给 `list` 加上版本标记以便确认当前加载的是哪一代。

**4. 沙箱里跑不了 git 测试。** 沙箱禁止子进程管道，`git` 调用直接 `EPERM`。这不是插件问题——插件运行在宿主进程里不受此限。测试改为在非沙箱环境执行。

---

## 0.2.0：修掉两个真实缺陷

- cwd 解析（见上）
- git 身份缺失（见上）
- `list` 返回版本标记，用于判断重装后是否真的加载了新模块

---

## 0.3.0：加第二个界面

要把「工作台」从设置页里独立出来，让任意会话都能随手打开。看了插槽清单后选了两个落点：

- `sidebar.footer.action`：侧边栏底部按钮，接收 `wide` 属性（窄栏 56px 时只显示图标）
- `shell.overlay`：全屏浮层

两个落点共享一个极简的模块级 store（`open` + 监听器集合），避免为它引入状态库。

### 补全：能力和限制

用户想要「输入命令时补全技能名/仓库名」。查了 `CommandDefinition.input` 的类型，只有两个字段：

```ts
interface CommandInputDescriptor {
  readonly hint: string
  readonly attachments?: boolean
}
```

**没有参数补全钩子。** 输入框里的补全弹窗属于宿主 `command-popup` 槽位。要支持参数补全只能替换这个槽位，这需要准确掌握 `InputState` / `InputActions` 的内部形状，一旦猜错整个输入框弹窗会白屏。

决定不冒这个风险：在插件自己的**指令台**里实现补全（命令名、技能名、仓库名、动作词），`Tab` 接受、`Enter` 执行。输入框里的原生命令保持可用，只是没有参数补全。这个限制写进了 README 和使用说明。

### 踩的坑

`shell.overlay` 这一层默认是 click-through 的，子元素必须自己声明 `pointer-events: auto`，否则浮层看得见却点不着。这是通过阅读槽位说明发现并在 CSS 里补上的。

---

## 0.4.0：查看与导入

### 需求

- 加指令查看技能
- 能根据 GitHub 仓库网址、skill 文件、压缩包导入技能

### 实现要点

**查看**：`viewSkill` 遍历两个作用域（启用的和 `.disabled/` 里的都查），返回元信息 + 正文前 4000 字符。界面每行加了「查看」按钮，直接复用 `/skill-show`。

**导入**：统一函数 `importSkill` 处理三种来源。

- 仓库：`git clone --depth 1` 到临时目录，网址里的 `/tree/`、`/blob/` 会被截掉
- 单文件 `.md`：读 frontmatter 的 `name`，落成 `<名字>/SKILL.md`
- 压缩包：先试系统 `tar`（Windows 自带 bsdtar，zip 也能读），失败再用 PowerShell `Expand-Archive`

细节决定成败：

- **递归找 `SKILL.md` 最多 4 层**，且命中后不再向下——技能目录里可能还有示例，继续找会误判
- **名字自动规整**：DSH 只接受 `^[a-z0-9]+(-[a-z0-9]+)*$`，中文、大写、下划线都会被转成连字符形式，并在返回结果里说明
- **默认不覆盖**：同名就跳过并报告，`force` 才替换
- **临时目录在 finally 里清理**，不留在机器上

### 一个测试写错了

`view` 的断言写的是 `enabled === true`，但那个技能在更早的命令测试里刚被 `/skill-off` 停用。代码是对的，是测试假设错了。改成断言「如实报告停用状态」，反而是一个更好的用例。

最终测试 38 项全过。

---

## 0.4.1：客户端注入修复

用户打开面板后看到红字 `cannot get property "remote" without inject`。

根因是插件客户端在 `factory` 返回的 `inject` 里只声明了 `slots`，但组件里直接访问了 `ctx.remote` 与 `ctx.locale`。Cordis 的 context 代理对未注入的服务名会直接抛错，于是状态读取失败，面板只能显示「没有找到技能根目录」。

对照内置客户端插件的写法（例如 `dsh-client-ui-commands`），修了三处：

1. `inject` 补上 `remote`、`remote.commands`、`locale`——`remote.commands` 是独立注入的服务名，只注入 `remote` 不够。
2. `ctx.remote.commands.execute` 的调用签名是 `(sessionId, line, attachments)`，并且要传当前会话 ID；会话 ID 通过槽位标准属性 `useSessions` 取 `retainedBy.mainView > 0` 的那个会话。
3. 返回值结构是 `{ ok, value }`：失败在 `ok === false` 时带 `error`，成功时 `value` 才是 `{ commandId, result }`。

---

## 0.5.0：把开关做成图形按钮，并修正命令语义

用户在会话里执行 `/skill-on indie-game-dev` 时报「在停用区找不到技能」。查会话日志发现 `indie-game-dev` 本来就是启用状态——原始实现把 `skill-on` 实现成了「从停用区移回」，对已启用的技能直接判失败。这既反直觉，也容易让人误以为技能必须手动开启才能用。

修正：

- 开关与 `skill-on` / `skill-off` 全部改为幂等：已处于目标状态时返回成功提示，并说明「直接描述需求即可」。
- 技能名规整：去引号、尖括号、方括号，大小写不敏感；名字后多余的文字忽略并提示单独发送。
- 面板里把原来的小开关换成明确的「已启用 / 已停用」标签 +「启用 / 停用」按钮，点击即完成。

---

## 0.6.0：本会话与全局两种开关

需求是「开启 skill 分成会话开启和全局开启」。查看 `dsh-tool-skill` 后确认技能目录本来就有会话作用域：`lookupFor` 用 `scope: agent` 读取技能；`dsh-skill` 注册表按作用域分层，最近一层的同名运行时技能会覆盖全局/项目提供者。

实现选择：

- **全局/项目开关仍然移动目录**（0.1.0 以来的行为），因为这是跨会话最稳定的方式。
- **本会话开关不改目录**，改在当前 agent 作用域注册运行时技能：
  - 本会话停用一个全局启用的技能 → 注册同名、`modelInvocable: false`、`userInvocable: false` 的影子，目录里的技能仍在但只在本会话被遮住。
  - 本会话启用一个全局停用的技能 → 从 `.disabled/` 读取正文，注册同名可调用的运行时技能，只在本会话可用。
- 通过 `agent.ctx.inject(['skills'], scope => scope.skills.register(...))` 注册，运行时技能的所有权随注入 fiber 一起释放。
- 覆盖状态写入 `~/.dsh/studio-session-skills.json`，按 session id 保存；`agent/created` 时恢复，插件重装时对已存在 agent 也恢复。
- 每次切换会排队重建该会话的运行时覆盖层，避免旧影子未释放时同名注册冲突。全局开关变化后会刷新所有活动会话的覆盖，保证技能目录移动后的 `resourceBase` 仍指向真实路径。

一个容易忽略的细节：项目目录里停用同名技能并不代表技能不可用——只要全局目录仍有启用副本，它就在注册表里。因此 `locateSkill` 先找所有启用副本（项目优先），找不到才回落到停用区。

真实运行验证过：临时技能在本会话停用后从 `<available_skills>` 立刻消失，重新启用后又出现；全局目录状态没有被改动。测试从 46 项增至 59 项。

---

## 验证范围

**已验证（真实运行实例）**

- 技能停用 / 启用往返，且技能目录即时刷新
- `view` 返回正确内容
- 单文件导入后技能立刻出现在可用技能目录
- git init、提交、无远程时报错信息
- 三个界面槽位注册为 active（`settings.section`、`sidebar.footer.action`、`shell.overlay`）
- 集成测试 59 项（含会话级覆盖的注册/释放、会话级启用停用、命令参数）

**未验证**

- 界面视觉效果与点击手感（无浏览器控制，只能确认注册状态）
- GitHub 仓库导入的端到端流程（需要网络与真实仓库）
- `gh repo create` 一键建仓（本机未安装 gh，且会真实在用户账号下建仓）

---

## 后续可能的方向

- 导入支持从 GitHub 指定子路径、分支
- 导入时列出发现的所有技能让用户勾选，而不是全部导入
- 命令参数补全（若 DSH 后续为命令定义增加补全字段）
- 导入时的技能内容校验（必填 frontmatter、name 合法）
