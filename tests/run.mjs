/**
 * dsh-studio 宿主侧集成测试：用假 ctx 加载真实模块，走真实的文件与 git 操作。
 * 只操作临时目录，不碰用户的 ~/.dsh/skills。
 */
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, rmSync, readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const pluginDir = process.argv[2]
const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`)
}

const workspace = mkdtempSync(join(tmpdir(), 'studio-test-'))
process.chdir(workspace)
process.env.DSH_HOME = join(workspace, 'dsh-home')

// 造一个项目级技能
const projectSkills = join(workspace, '.dsh', 'skills')
mkdirSync(join(projectSkills, 'demo-skill'), { recursive: true })
writeFileSync(
  join(projectSkills, 'demo-skill', 'SKILL.md'),
  '---\nname: demo-skill\ndescription: 测试用技能\n---\n\n# Demo\n',
  'utf8',
)
mkdirSync(join(projectSkills, '.disabled', 'session-demo'), { recursive: true })
writeFileSync(
  join(projectSkills, '.disabled', 'session-demo', 'SKILL.md'),
  '---\nname: session-demo\ndescription: 测试会话级启用\n---\n\n# Session Only\n',
  'utf8',
)

const tools = new Map()
const commands = new Map()
const runtimeFibers = []
const fakeAgent = {
  id: 'test-agent',
  ctx: {
    inject(deps, callback) {
      const state = { defs: [], disposed: false }
      runtimeFibers.push(state)
      callback({
        skills: {
          register(def) {
            state.defs.push(def)
            return () => {}
          },
        },
      })
      return { dispose: async () => { state.disposed = true } }
    },
  },
}
const ctx = {
  tools: { register: (def) => { tools.set(def.name, def); return () => {} } },
  get: (name) => (name === 'commands' ? { register: (def) => { commands.set(def.name, def); return () => {} } } : undefined),
  on: () => () => {},
  effect: (execute) => {
    const cleanup = execute()
    return () => (typeof cleanup === 'function' ? cleanup() : undefined)
  },
}

const mod = await import(pathToFileURL(join(pluginDir, 'index.js')).href)
const pkgVersion = JSON.parse(readFileSync(join(pluginDir, 'package.json'), 'utf8')).version
mod.apply(ctx, {})

check('注册了 studio_skills 工具', tools.has('studio_skills'))
check('注册了 studio_git 工具', tools.has('studio_git'))
check('注册了 /studio-state 命令', commands.has('studio-state'))
check('注册了 /skill-off 命令', commands.has('skill-off'))
check('注册了 /skill-show 命令', commands.has('skill-show'))
check('注册了 /skill-import 命令', commands.has('skill-import'))

const exec = { agent: fakeAgent }
const run = (name, args) => tools.get(name).execute(args, exec)

// --- 列表
let out = await run('studio_skills', { action: 'list' })
check('list 返回版本标记', out.plugin === `dsh-studio@${pkgVersion}`, String(out.plugin))
check('list 的 cwd 是工作区', out.cwd === workspace, out.cwd)
const project = out.roots.find((r) => r.scope === 'project')
check('项目作用域发现 demo-skill', !!project?.enabled.find((s) => s.name === 'demo-skill'))

// --- 停用
out = await run('studio_skills', { action: 'disable', name: 'demo-skill', scope: 'project' })
check('停用成功', out.ok === true, out.error ?? '')
check('目录已移入 .disabled', existsSync(join(projectSkills, '.disabled', 'demo-skill', 'SKILL.md')))
check('原目录已不存在', !existsSync(join(projectSkills, 'demo-skill')))

out = await run('studio_skills', { action: 'list' })
const project2 = out.roots.find((r) => r.scope === 'project')
check('停用后进入 disabled 列表', !!project2.disabled.find((s) => s.name === 'demo-skill'))
check('停用后不在 enabled 列表', !project2.enabled.find((s) => s.name === 'demo-skill'))

// --- 启用回去
out = await run('studio_skills', { action: 'enable', name: 'demo-skill', scope: 'project' })
check('启用成功', out.ok === true, out.error ?? '')
check('目录已复原', existsSync(join(projectSkills, 'demo-skill', 'SKILL.md')))

// --- 幂等：对已启用的技能再次启用应直接成功
out = await run('studio_skills', { action: 'enable', name: 'demo-skill', scope: 'project' })
check('重复启用是幂等的', out.ok === true && out.noop === true, out.error ?? '')

// --- 用户可能把技能名写成 <name> 或大小写不一致
out = await run('studio_skills', { action: 'disable', name: '<demo-skill>', scope: 'project' })
check('尖括号包裹的技能名可用', out.ok === true && out.action === 'disabled', out.error ?? '')
out = await run('studio_skills', { action: 'disable', name: 'demo-skill', scope: 'project' })
check('重复停用是幂等的', out.ok === true && out.noop === true, out.error ?? '')
out = await run('studio_skills', { action: 'enable', name: 'DEMO-SKILL', scope: 'project' })
check('技能名大小写不敏感', out.ok === true, out.error ?? '')

// --- 幂等性：停用不存在的技能应报错而不是崩溃
out = await run('studio_skills', { action: 'disable', name: 'nope', scope: 'project' })
check('停用不存在的技能返回错误', out.ok === false && typeof out.error === 'string')

// --- git
out = await run('studio_git', { action: 'status' })
check('未初始化时 status 提示 repo=false', out.repo === false)

out = await run('studio_git', { action: 'init' })
check('init 创建仓库', out.ok === true && existsSync(join(workspace, '.git')))

writeFileSync(join(workspace, 'hello.txt'), 'hello\n', 'utf8')
out = await run('studio_git', { action: 'push' })
check('无远程时 push 明确报错', out.ok === false && /origin/.test(out.error ?? ''), out.error ?? '')
check('push 已自动补 .gitignore', existsSync(join(workspace, '.gitignore')))

out = await run('studio_git', { action: 'status' })
check('status 报告已提交无改动', out.repo === true && out.dirty === 0, `dirty=${out.dirty}`)

// --- 命令装态
const state = await commands.get('studio-state').handler({ agent: { id: 'test-agent' }, rawInput: '' })
const parsed = JSON.parse(state.text)
check('studio-state 返回合法 JSON', state.kind === 'success' && Array.isArray(parsed.skills.roots))

const off = await commands.get('skill-off').handler({ agent: { id: 'test-agent' }, rawInput: 'demo-skill --project' })
check('/skill-off --project 生效', off.kind === 'success', off.text)
const offState = JSON.parse((await commands.get('studio-state').handler({ agent: { id: 'a' }, rawInput: '' })).text)
check('命令停用后状态同步', !!offState.skills.roots.find((r) => r.scope === 'project').disabled.length)

// --- 查看
out = await run('studio_skills', { action: 'view', name: 'demo-skill', scope: 'project' })
check('view 返回元信息与正文', out.ok === true && /# Demo/.test(out.content), out.error ?? '')
// 此时 demo-skill 已被上面的 /skill-off 命令停用，view 应如实反映
check('view 如实报告停用状态', out.enabled === false)

// --- 指令层面的幂等与容错
const offAgain = await commands.get('skill-off').handler({ agent: { id: 'test-agent' }, rawInput: 'demo-skill --project' })
check('/skill-off 对已停用技能幂等', offAgain.kind === 'success' && /已经是停用状态/.test(offAgain.text), offAgain.text)
const onAgain = await commands.get('skill-on').handler({ agent: { id: 'test-agent' }, rawInput: 'demo-skill --project' })
check('/skill-on 重新启用成功', onAgain.kind === 'success', onAgain.text)
const onAgain2 = await commands.get('skill-on').handler({ agent: { id: 'test-agent' }, rawInput: 'demo-skill --project' })
check('/skill-on 对已启用技能幂等', onAgain2.kind === 'success' && /已经是启用状态/.test(onAgain2.text), onAgain2.text)
const onWithTrailing = await commands.get('skill-on').handler({ agent: { id: 'test-agent' }, rawInput: 'demo-skill --project 我想做个游戏' })
check('/skill-on 容忍附加文字并提示', onWithTrailing.kind === 'success' && /已忽略/.test(onWithTrailing.text), onWithTrailing.text)

// --- 会话级开启/停用：不改技能目录，只在当前会话作用域注册运行时覆盖
out = await run('studio_skills', { action: 'disable', name: 'demo-skill', scope: 'session' })
check('会话级停用成功', out.ok === true && out.action === 'disabled' && out.sessionOverride === 'off', JSON.stringify(out))
let activeFiber = [...runtimeFibers].reverse().find((item) => !item.disposed)
check(
  '会话级停用注册了不可调用的影子',
  !!activeFiber && activeFiber.defs.some((def) => def.name === 'demo-skill' && def.invocation?.modelInvocable === false),
)
out = await run('studio_skills', { action: 'list' })
let projectView = out.roots.find((root) => root.scope === 'project')
let demoEntry = projectView.enabled.find((skill) => skill.name === 'demo-skill')
check('列表显示会话状态为停用', !!demoEntry && demoEntry.directoryEnabled === true && demoEntry.effective === false && demoEntry.sessionOverride === 'off')

out = await run('studio_skills', { action: 'enable', name: 'demo-skill', scope: 'session' })
check('会话级重新启用成功', out.ok === true && out.noop === false && out.sessionOverride === null, JSON.stringify(out))
check('取消覆盖时释放会话影子', runtimeFibers[runtimeFibers.length - 1]?.disposed === true)
out = await run('studio_skills', { action: 'list' })
projectView = out.roots.find((root) => root.scope === 'project')
demoEntry = projectView.enabled.find((skill) => skill.name === 'demo-skill')
check('列表显示会话状态为启用', !!demoEntry && demoEntry.effective === true && demoEntry.sessionOverride === null)

out = await run('studio_skills', { action: 'enable', name: 'session-demo', scope: 'session' })
check(
  '会话级启用全局停用的技能',
  out.ok === true && out.action === 'enabled' && out.globalEnabled === false && out.sessionOverride === 'on',
  JSON.stringify(out),
)
activeFiber = [...runtimeFibers].reverse().find((item) => !item.disposed)
check(
  '会话级启用注册了可调用的运行时技能',
  !!activeFiber && activeFiber.defs.some((def) => def.name === 'session-demo' && def.invocation?.modelInvocable === true && def.content.includes('Session Only')),
)
out = await run('studio_skills', { action: 'list' })
projectView = out.roots.find((root) => root.scope === 'project')
const sessionDemo = projectView.disabled.find((skill) => skill.name === 'session-demo')
check(
  '列表显示停用技能在本会话启用',
  !!sessionDemo && sessionDemo.directoryEnabled === false && sessionDemo.effective === true && sessionDemo.sessionOverride === 'on',
)

const sessionOn = await commands.get('skill-on').handler({ agent: fakeAgent, rawInput: 'session-demo --session' })
check('/skill-on --session 幂等成功', sessionOn.kind === 'success', sessionOn.text)
const sessionOff = await commands.get('skill-off').handler({ agent: fakeAgent, rawInput: 'session-demo --session' })
check('/skill-off --session 生效', sessionOff.kind === 'success', sessionOff.text)
const conflictingFlags = await commands.get('skill-on').handler({ agent: fakeAgent, rawInput: 'session-demo --session --project' })
check('--session 与 --project 互斥', conflictingFlags.kind === 'error' && /不能同时/.test(conflictingFlags.text), conflictingFlags.text)
const stateWithSession = JSON.parse((await commands.get('studio-state').handler({ agent: fakeAgent, rawInput: '' })).text)
check('studio-state 含会话覆盖信息', stateWithSession.skills.sessionId === 'test-agent' && typeof stateWithSession.skills.sessionOverrides === 'object')

out = await run('studio_skills', { action: 'view', name: 'no-such-skill' })
check('view 不存在的技能报错', out.ok === false && typeof out.error === 'string')

// --- 导入：单个 .md
const singleFile = join(workspace, 'single-skill.md')
writeFileSync(singleFile, '---\nname: from-file\ndescription: 单文件导入\n---\n\n# From File\n', 'utf8')
out = await run('studio_skills', { action: 'import', source: singleFile, scope: 'project' })
check('导入单个 .md', out.ok === true && out.imported.includes('from-file'), JSON.stringify(out))
check('单文件落盘为目录形态', existsSync(join(projectSkills, 'from-file', 'SKILL.md')))

// --- 导入：目录
const bundleRoot = join(workspace, 'bundle-src')
mkdirSync(join(bundleRoot, 'my-bundle'), { recursive: true })
writeFileSync(join(bundleRoot, 'my-bundle', 'SKILL.md'), '---\nname: from-dir\ndescription: 目录导入\n---\n# Dir\n', 'utf8')
out = await run('studio_skills', { action: 'import', source: bundleRoot, scope: 'project' })
check('导入目录', out.ok === true && out.imported.includes('from-dir'), JSON.stringify(out))

// --- 重复导入应跳过而不是覆盖
out = await run('studio_skills', { action: 'import', source: bundleRoot, scope: 'project' })
check('重复导入被跳过', out.ok === false && (out.skipped ?? []).some((s) => s.name === 'from-dir'), JSON.stringify(out))

// --- 覆盖导入
out = await run('studio_skills', { action: 'import', source: bundleRoot, scope: 'project', force: true })
check('force 覆盖导入', out.ok === true && out.imported.includes('from-dir'), JSON.stringify(out))

// --- 导入：tar.gz
const packRoot = join(workspace, 'pack-src')
mkdirSync(join(packRoot, 'zipped-skill'), { recursive: true })
writeFileSync(join(packRoot, 'zipped-skill', 'SKILL.md'), '---\nname: from-tgz\ndescription: 压缩包导入\n---\n# Tgz\n', 'utf8')
const tgzPath = join(workspace, 'pack.tar.gz')
execFileSync('tar', ['-czf', tgzPath, '-C', packRoot, '.'], { windowsHide: true })
out = await run('studio_skills', { action: 'import', source: tgzPath, scope: 'project' })
check('导入 tar.gz', out.ok === true && out.imported.includes('from-tgz'), JSON.stringify(out))

// --- 导入：zip（用 bsdtar 打包，验证 zip 分支）
const zipPath = join(workspace, 'pack.zip')
execFileSync('tar', ['-a', '-cf', zipPath, '-C', packRoot, '.'], { windowsHide: true })
out = await run('studio_skills', { action: 'import', source: zipPath, scope: 'project', force: true })
check('导入 zip', out.ok === true && out.imported.includes('from-tgz'), JSON.stringify(out))

// --- 导入：来源不存在
out = await run('studio_skills', { action: 'import', source: join(workspace, 'nope.zip'), scope: 'project' })
check('来源不存在时报错', out.ok === false && /不存在/.test(out.error ?? ''), out.error ?? '')

// --- 命令路径
const shown = await commands.get('skill-show').handler({ agent: { id: 'a' }, rawInput: 'demo-skill --project' })
check('/skill-show 输出内容', shown.kind === 'success' && /# Demo/.test(shown.text), shown.text?.slice(0, 60))
const imported = await commands.get('skill-import').handler({ agent: { id: 'a' }, rawInput: `"${singleFile}" --project --force` })
check('/skill-import 支持引号路径', imported.kind === 'success', imported.text?.slice(0, 80))

try {
  rmSync(workspace, { recursive: true, force: true })
} catch {
  console.log('（临时目录清理失败，可忽略）')
}

const failed = results.filter((r) => !r.ok)
console.log(`\n${results.length - failed.length}/${results.length} 通过`)
process.exit(failed.length === 0 ? 0 : 1)
