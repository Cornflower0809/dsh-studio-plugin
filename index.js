/**
 * DSH Studio —— 宿主侧。
 *
 * 两块能力：
 * 1. 技能开关：技能目录内 <root>/<name> 与 <root>/.disabled/<name> 之间移动，
 *    让某个技能在该根目录下彻底不可见（注册表扫不到 SKILL.md 即视为不存在）。
 * 2. GitHub 同步：本地 git 初始化、提交、推送；优先用 gh CLI 建仓，缺失时给出明确指引。
 */

import { execFile } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

const TRAY = '.disabled'
const DSH_HOME = process.env.DSH_HOME || join(homedir(), '.dsh')
const RECENT_FILE = join(DSH_HOME, 'studio-repos.json')
const SESSION_STATE_FILE = join(DSH_HOME, 'studio-session-skills.json')

/** 最近用过的仓库名，供界面与补全使用。 */
function readRecentRepos() {
  try {
    const parsed = JSON.parse(readFileSync(RECENT_FILE, 'utf8'))
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string').slice(0, 20) : []
  } catch {
    return []
  }
}

function rememberRepo(name) {
  if (!name) return
  try {
    const next = [name, ...readRecentRepos().filter((x) => x !== name)].slice(0, 20)
    writeFileSync(RECENT_FILE, JSON.stringify(next, null, 2), 'utf8')
  } catch {
    /* 记不住不影响主流程 */
  }
}

// ---------------------------------------------------------------- 按会话的覆盖状态

function readSessionStore() {
  try {
    const parsed = JSON.parse(readFileSync(SESSION_STATE_FILE, 'utf8'))
    if (parsed && typeof parsed === 'object' && parsed.sessions && typeof parsed.sessions === 'object') return parsed
  } catch {
    /* 首次使用或文件损坏时从空表开始 */
  }
  return { version: 1, sessions: {} }
}

function sessionSkillOverrides(sessionId) {
  if (!sessionId) return {}
  const value = readSessionStore().sessions[sessionId]
  return value && typeof value === 'object' ? { ...value } : {}
}

function setSessionSkillOverride(sessionId, name, value) {
  if (!sessionId || !name) return false
  const store = readSessionStore()
  const next = { ...(store.sessions[sessionId] ?? {}) }
  if (value === null || value === undefined) delete next[name]
  else next[name] = value
  if (Object.keys(next).length === 0) delete store.sessions[sessionId]
  else store.sessions[sessionId] = next
  try {
    mkdirSync(dirname(SESSION_STATE_FILE), { recursive: true })
    writeFileSync(SESSION_STATE_FILE, JSON.stringify(store, null, 2), 'utf8')
    return true
  } catch {
    return false
  }
}

/** 每个会话最近一次自动拉取的结果，供工具与界面展示。 */
const lastPull = new Map()

const text = (value) => [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }]

// ---------------------------------------------------------------- 技能根目录

function skillRoots(cwd) {
  const roots = [{ scope: 'global', root: join(DSH_HOME, 'skills') }]
  if (cwd) roots.push({ scope: 'project', root: join(cwd, '.dsh', 'skills') })
  return roots
}

function readSkillMeta(file) {
  try {
    const raw = readFileSync(file, 'utf8')
    if (!raw.startsWith('---')) return undefined
    const end = raw.indexOf('\n---', 3)
    const fm = end > 0 ? raw.slice(3, end) : ''
    const name = /^name:\s*(.+)$/m.exec(fm)?.[1]?.trim()
    const description = /^description:\s*(.+)$/m.exec(fm)?.[1]?.trim()
    return { name, description }
  } catch {
    return undefined
  }
}

/** 收集一个根目录下的启用 / 停用技能。 */
function scanRoot(root, scope) {
  const enabled = []
  const disabled = []
  if (!existsSync(root)) return { scope, root, enabled, disabled }

  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue
    const dir = join(root, entry.name)
    const file = join(dir, 'SKILL.md')
    if (!existsSync(file)) continue
    const meta = readSkillMeta(file) ?? {}
    enabled.push({ name: meta.name ?? entry.name, description: meta.description ?? '', scope, dir })
  }

  const tray = join(root, TRAY)
  if (existsSync(tray)) {
    for (const entry of readdirSync(tray, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      const dir = join(tray, entry.name)
      const file = join(dir, 'SKILL.md')
      if (!existsSync(file)) continue
      const meta = readSkillMeta(file) ?? {}
      disabled.push({ name: meta.name ?? entry.name, description: meta.description ?? '', scope, dir })
    }
  }

  return { scope, root, enabled, disabled }
}

function listSkills(cwd, sessionId) {
  const overrides = sessionId ? sessionSkillOverrides(sessionId) : {}
  const snapshots = skillRoots(cwd).map(({ root, scope }) => scanRoot(root, scope))
  const enabledNames = new Set()
  for (const snapshot of snapshots) for (const entry of snapshot.enabled) enabledNames.add(entry.name)

  const annotate = (entry, directoryEnabled) => {
    const override = overrides[entry.name]
    const effective = override === 'on' ? true : override === 'off' ? false : enabledNames.has(entry.name)
    return { ...entry, directoryEnabled, effective, sessionOverride: override ?? null }
  }

  const roots = snapshots.map((snapshot) => ({
    scope: snapshot.scope,
    root: snapshot.root,
    enabled: snapshot.enabled.map((entry) => annotate(entry, true)),
    disabled: snapshot.disabled.map((entry) => annotate(entry, false)),
  }))

  return {
    plugin: 'dsh-studio@0.6.0',
    cwd,
    sessionId: sessionId ?? null,
    sessionOverrides: overrides,
    roots,
  }
}

/** 在某个根目录的技能列表里按名字找一项（大小写不敏感）。 */
function findSkillEntry(list, name) {
  const wanted = cleanSkillName(name).toLowerCase()
  if (!wanted) return undefined
  return list.find((entry) => entry.name.toLowerCase() === wanted || basename(entry.dir).toLowerCase() === wanted)
}

/**
 * 找到技能文件的实际来源。
 * 优先已启用的副本（项目目录优先于全局目录），没有已启用副本时再找停用区，
 * 这样即使某个项目目录里停用了同名技能、全局目录仍启用，也能找到真正生效的那一份。
 */
function locateSkill(cwd, name) {
  const wanted = cleanSkillName(name)
  if (!wanted) return undefined
  const ordered = skillRoots(cwd).slice().reverse()
  const enabledHits = []
  const disabledHits = []
  for (const { root, scope } of ordered) {
    const snapshot = scanRoot(root, scope)
    const enabled = findSkillEntry(snapshot.enabled, wanted)
    if (enabled) enabledHits.push({ ...enabled, enabled: true, scope, root })
    const disabled = findSkillEntry(snapshot.disabled, wanted)
    if (disabled) disabledHits.push({ ...disabled, enabled: false, scope, root })
  }
  return enabledHits[0] ?? disabledHits[0]
}

/** 读取 SKILL.md 的 frontmatter 与正文。 */
function readSkillDocument(file) {
  try {
    const raw = readFileSync(file, 'utf8')
    if (!raw.startsWith('---')) return { content: raw.trim() }
    const end = raw.indexOf('\n---', 3)
    if (end < 0) return { content: raw.trim() }
    const frontmatter = raw.slice(3, end)
    return {
      name: /^name:\s*(.+)$/m.exec(frontmatter)?.[1]?.trim(),
      description: /^description:\s*(.+)$/m.exec(frontmatter)?.[1]?.trim(),
      whenToUse: /^whenToUse:\s*(.+)$/m.exec(frontmatter)?.[1]?.trim(),
      content: raw.slice(end + 4).trim(),
    }
  } catch {
    return undefined
  }
}

/**
 * 构造按会话注册的运行时技能。
 * enabled=true 时用原文让该技能在会话目录里可用；
 * enabled=false 时注册一个同名但不可调用的影子，把全局/项目提供者遮住。
 */
function buildRuntimeSkillDefinition(hit, enabled) {
  const file = join(hit.dir, 'SKILL.md')
  const document = readSkillDocument(file) ?? {}
  const description = String(document.description || hit.description || hit.name).trim() || hit.name
  if (!enabled) {
    return {
      name: hit.name,
      description,
      content: '',
      source: 'runtime',
      invocation: { modelInvocable: false, userInvocable: false },
    }
  }
  return {
    name: hit.name,
    description,
    ...(document.whenToUse ? { whenToUse: document.whenToUse } : {}),
    content: document.content ?? '',
    source: 'runtime',
    invocation: { modelInvocable: true, userInvocable: true },
    resourceBase: { kind: 'directory', path: hit.dir },
    path: file,
  }
}

/** 去掉用户输入里常见的包裹符号（引号、尖括号、方括号）。 */
function cleanSkillName(raw) {
  return String(raw ?? '')
    .trim()
    .replace(/^['"<\[(]+/, '')
    .replace(/['">\])]+$/, '')
}

function toggleSkill({ cwd, name, scope, enable }) {
  const wanted = cleanSkillName(name)
  if (!wanted) return { ok: false, error: '缺少技能名 name' }
  const target = skillRoots(cwd).find((entry) => entry.scope === (scope ?? 'global'))
  if (!target) return { ok: false, error: `未知作用域：${scope}` }

  const snapshot = scanRoot(target.root, target.scope)
  const sameName = (entry) =>
    entry.name === wanted
    || basename(entry.dir) === wanted
    || entry.name.toLowerCase() === wanted.toLowerCase()
    || basename(entry.dir).toLowerCase() === wanted.toLowerCase()

  // 幂等：目标状态已经达成时直接成功，不再要求"必须处于相反状态"。
  const already = (enable ? snapshot.enabled : snapshot.disabled).find(sameName)
  if (already) {
    return { ok: true, action: enable ? 'enabled' : 'disabled', noop: true, name: already.name, path: already.dir }
  }

  const hit = (enable ? snapshot.disabled : snapshot.enabled).find(sameName)
  if (!hit) {
    const names = [...snapshot.enabled, ...snapshot.disabled].map((entry) => entry.name)
    return {
      ok: false,
      error: `找不到技能 "${wanted}"（作用域 ${target.scope}）${names.length > 0 ? '。可用：' + names.join(', ') : ''}`,
    }
  }

  const tray = join(target.root, TRAY)
  const back = join(target.root, basename(hit.dir))
  try {
    if (enable) {
      if (existsSync(back)) return { ok: false, error: `目标已存在：${back}` }
      renameSync(hit.dir, back)
      return { ok: true, action: 'enabled', name: hit.name, path: back }
    }
    mkdirSync(tray, { recursive: true })
    const into = join(tray, basename(hit.dir))
    if (existsSync(into)) return { ok: false, error: `停用区已存在同名目录：${into}` }
    renameSync(hit.dir, into)
    return { ok: true, action: 'disabled', name: hit.name, path: into }
  } catch (error) {
    return { ok: false, error: String(error?.message ?? error) }
  }
}

// ---------------------------------------------------------------- git

async function git(cwd, args) {
  const { stdout } = await execFileAsync('git', args, {
    cwd,
    windowsHide: true,
    maxBuffer: 32 * 1024 * 1024,
  })
  return stdout.trim()
}

const isRepo = (cwd) => existsSync(join(cwd, '.git'))

async function remoteUrl(cwd) {
  try {
    return await git(cwd, ['remote', 'get-url', 'origin'])
  } catch {
    return ''
  }
}

const GITIGNORE = `# --- dsh-studio 默认忽略 ---
node_modules/
dist/
build/
out/
.DS_Store
Thumbs.db
*.log
.env
.env.*
!.env.example
__pycache__/
*.pyc
.venv/
venv/
target/
.cache/
`

async function ensureRepo(cwd) {
  if (isRepo(cwd)) return false
  await git(cwd, ['init'])
  await git(cwd, ['branch', '-M', 'main'])
  return true
}

async function ensureGitignore(cwd) {
  const file = join(cwd, '.gitignore')
  if (existsSync(file)) return false
  writeFileSync(file, GITIGNORE, 'utf8')
  return true
}

/**
 * 很多人没配全局 git 身份，第一次 commit 会以 "Author identity unknown" 失败。
 * 这里只在缺失时写入仓库级身份（不动全局配置），并如实报告。
 */
async function ensureIdentity(cwd) {
  const read = async (key) => {
    try {
      return await git(cwd, ['config', key])
    } catch {
      return ''
    }
  }
  const email = await read('user.email')
  const name = await read('user.name')
  if (email && name) return false

  if (!name) await git(cwd, ['config', 'user.name', 'DSH Studio']).catch(() => {})
  if (!email) await git(cwd, ['config', 'user.email', 'dsh-studio@localhost']).catch(() => {})
  return true
}

async function status(cwd) {
  const repo = isRepo(cwd)
  if (!repo) return { ok: true, repo: false, cwd, hint: '尚未初始化 git，可用 action=init 或 create 开始' }

  const [branch, remote, porcelain] = await Promise.all([
    git(cwd, ['rev-parse', '--abbrev-ref', 'HEAD']).catch(() => '(空仓库)'),
    remoteUrl(cwd),
    git(cwd, ['status', '--porcelain']).catch(() => ''),
  ])
  const dirty = porcelain ? porcelain.split('\n').filter(Boolean).length : 0

  let ahead = 0
  let behind = 0
  if (remote) {
    try {
      const counts = await git(cwd, ['rev-list', '--left-right', '--count', 'origin/HEAD...HEAD'])
      const [left, right] = counts.split(/\s+/).map(Number)
      behind = Number.isFinite(left) ? left : 0
      ahead = Number.isFinite(right) ? right : 0
    } catch {
      /* origin/HEAD 可能尚不存在 */
    }
  }

  return { ok: true, repo: true, cwd, branch, remote, dirty, ahead, behind }
}

async function push(cwd, message) {
  const created = await ensureRepo(cwd)
  await ensureGitignore(cwd)
  await git(cwd, ['add', '-A'])

  const staged = await git(cwd, ['diff', '--cached', '--name-only']).catch(() => '')
  const identityApplied = await ensureIdentity(cwd)
  let committed = false
  if (staged) {
    await git(cwd, ['commit', '-m', message || `chore: sync ${new Date().toISOString()}`])
    committed = true
  }

  const remote = await remoteUrl(cwd)
  if (!remote) {
    return {
      ok: false,
      created,
      committed,
      identityApplied,
      error: '没有 origin 远程仓库。先执行 action=create 建仓，或手动 git remote add origin <url>',
    }
  }
  const out = await git(cwd, ['push', '-u', 'origin', 'HEAD'])
  return { ok: true, created, committed, identityApplied, remote, output: out }
}

async function pull(cwd) {
  if (!isRepo(cwd)) return { ok: false, error: '不是 git 仓库' }
  const remote = await remoteUrl(cwd)
  if (!remote) return { ok: false, error: '没有 origin 远程仓库' }
  const out = await git(cwd, ['pull', '--ff-only'])
  return { ok: true, remote, output: out }
}

async function ghAvailable() {
  try {
    await execFileAsync('gh', ['--version'], { windowsHide: true })
    return true
  } catch {
    return false
  }
}

async function createRepo(cwd, { name, visibility }) {
  await ensureRepo(cwd)
  await ensureGitignore(cwd)
  await git(cwd, ['add', '-A'])
  const staged = await git(cwd, ['diff', '--cached', '--name-only']).catch(() => '')
  await ensureIdentity(cwd)
  if (staged) await git(cwd, ['commit', '-m', 'chore: initial commit'])

  if (!(await ghAvailable())) {
    return {
      ok: false,
      error:
        '未检测到 GitHub CLI（gh）。两种做法：\n' +
        '1) 安装 gh 后执行 gh auth login（推荐，一条命令建仓并推送）\n' +
        '2) 在 GitHub 网页手动建空仓库，再执行 git remote add origin <url> 然后用 action=push',
    }
  }

  const target = name || basename(cwd)
  const args = ['repo', 'create', target, '--source', '.', '--remote', 'origin', '--push']
  args.push(visibility === 'public' ? '--public' : '--private')

  try {
    const out = await git(cwd, ['--version']).then(() => execFileAsync('gh', args, { cwd, windowsHide: true }))
    rememberRepo(target)
    return { ok: true, repo: target, output: out.stdout.trim() }
  } catch (error) {
    return { ok: false, error: String(error?.stderr || error?.message || error) }
  }
}

// ---------------------------------------------------------------- 查看与导入

/** 把任意字符串规整成合法的 kebab-case 技能名。 */
function sanitizeName(raw) {
  return String(raw ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

/** 递归找出所有含 SKILL.md 的目录；命中即不再向下。 */
function findSkillDirs(root, maxDepth = 4) {
  const found = []
  const walk = (dir, depth) => {
    if (existsSync(join(dir, 'SKILL.md'))) {
      found.push(dir)
      return
    }
    if (depth >= maxDepth) return
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue
      walk(join(dir, entry.name), depth + 1)
    }
  }
  walk(root, 0)
  return found
}

/** 查看一个技能：元信息 + 正文。 */
function viewSkill({ cwd, name, scope }) {
  if (!name) return { ok: false, error: '缺少技能名' }
  for (const { root, scope: current } of skillRoots(cwd)) {
    if (scope && current !== scope) continue
    const snapshot = scanRoot(root, current)
    const hit = snapshot.enabled.find((s) => s.name === name || basename(s.dir) === name)
      ?? snapshot.disabled.find((s) => s.name === name || basename(s.dir) === name)
    if (!hit) continue
    const file = join(hit.dir, 'SKILL.md')
    let raw = ''
    try {
      raw = readFileSync(file, 'utf8')
    } catch {
      /* 读不到就只返回元信息 */
    }
    return {
      ok: true,
      name: hit.name,
      scope: current,
      enabled: snapshot.enabled.includes(hit),
      root,
      path: file,
      description: hit.description,
      bytes: raw.length,
      truncated: raw.length > 4000,
      content: raw.slice(0, 4000),
    }
  }
  return { ok: false, error: `找不到技能 "${name}"（可用 studio_skills list 查看）` }
}

function detectSourceKind(source) {
  if (/^(https?:\/\/|git@)/i.test(source)) return 'repo'
  if (/\.(zip|tgz|tar|tar\.gz)$/i.test(source)) return 'archive'
  return 'path'
}

/** 去掉 GitHub 网页 URL 的 /tree/、/blob/ 尾巴，得到可 clone 的仓库地址。 */
function normalizeRepoUrl(input) {
  let url = String(input).trim()
  for (const marker of ['/tree/', '/blob/']) {
    const index = url.indexOf(marker)
    if (index > 0) url = url.slice(0, index)
  }
  return url.replace(/\/+$/, '')
}

/** 解压 zip / tar.gz：优先用系统 tar（Windows 自带 bsdtar），失败再退回 Expand-Archive。 */
async function extractArchive(file, dest) {
  try {
    await execFileAsync('tar', ['-xf', file, '-C', dest], { windowsHide: true, maxBuffer: 32 * 1024 * 1024 })
    return 'tar'
  } catch (error) {
    if (/\.zip$/i.test(file)) {
      const quoted = file.replace(/'/g, "''")
      const target = dest.replace(/'/g, "''")
      await execFileAsync(
        'powershell',
        ['-NoProfile', '-NonInteractive', '-Command', `Expand-Archive -LiteralPath '${quoted}' -DestinationPath '${target}' -Force`],
        { windowsHide: true, maxBuffer: 32 * 1024 * 1024 },
      )
      return 'expand-archive'
    }
    throw error
  }
}

/**
 * 从三种来源导入技能：GitHub 仓库地址、单个 SKILL.md 文件、zip/tar.gz 压缩包。
 * 落点由 scope 决定（global / project），已存在同名技能默认不覆盖。
 */
async function importSkill({ cwd, source, scope = 'global', name, force = false }) {
  if (!source) return { ok: false, error: '缺少来源：GitHub 网址、SKILL.md 路径或压缩包路径' }
  const target = skillRoots(cwd).find((entry) => entry.scope === scope)
  if (!target) return { ok: false, error: `未知作用域：${scope}` }

  const kind = detectSourceKind(source)
  let staging = null
  let cleanup = () => {}

  try {
    if (kind === 'repo') {
      staging = mkdtempSync(join(tmpdir(), 'dsh-studio-import-'))
      cleanup = () => rmSync(staging, { recursive: true, force: true })
      await execFileAsync('git', ['clone', '--depth', '1', normalizeRepoUrl(source), staging], {
        windowsHide: true,
        maxBuffer: 32 * 1024 * 1024,
      })
    } else if (kind === 'archive') {
      if (!existsSync(source)) return { ok: false, error: `文件不存在：${source}` }
      staging = mkdtempSync(join(tmpdir(), 'dsh-studio-import-'))
      cleanup = () => rmSync(staging, { recursive: true, force: true })
      await extractArchive(source, staging)
    } else {
      if (!existsSync(source)) return { ok: false, error: `路径不存在：${source}` }

      if (statSync(source).isFile()) {
        if (!/\.md$/i.test(source)) return { ok: false, error: '单文件导入只支持 .md' }
        const meta = readSkillMeta(source) ?? {}
        const chosen = sanitizeName(name || meta.name || basename(source, '.md'))
        if (!chosen) return { ok: false, error: '无法确定技能名，请用 name 指定' }
        const dest = join(target.root, chosen)
        if (existsSync(dest) && !force) return { ok: false, error: `已存在同名技能：${chosen}（加 force 覆盖）` }
        if (existsSync(dest)) rmSync(dest, { recursive: true, force: true })
        mkdirSync(dest, { recursive: true })
        cpSync(source, join(dest, 'SKILL.md'))
        return { ok: true, kind: 'file', imported: [chosen], skipped: [], root: target.root }
      }
      staging = source
    }

    mkdirSync(target.root, { recursive: true })
    const dirs = findSkillDirs(staging)
    if (dirs.length === 0) {
      return { ok: false, error: '来源里没有找到 SKILL.md' }
    }

    const imported = []
    const skipped = []
    for (const dir of dirs) {
      const meta = readSkillMeta(join(dir, 'SKILL.md')) ?? {}
      const raw = dirs.length === 1 && name ? name : (meta.name || basename(dir))
      const chosen = sanitizeName(raw)
      if (!chosen) {
        skipped.push({ dir, reason: '名字无法规整为 kebab-case' })
        continue
      }
      const dest = join(target.root, chosen)
      if (existsSync(dest) && !force) {
        skipped.push({ name: chosen, reason: '已存在同名技能' })
        continue
      }
      if (existsSync(dest)) rmSync(dest, { recursive: true, force: true })
      cpSync(dir, dest, { recursive: true })
      imported.push(chosen)
    }

    return { ok: imported.length > 0, kind, root: target.root, imported, skipped }
  } catch (error) {
    return { ok: false, error: String(error?.stderr || error?.message || error) }
  } finally {
    try {
      cleanup()
    } catch {
      /* 清理失败不影响结果 */
    }
  }
}

// ---------------------------------------------------------------- 会话工作目录

async function resolveCwd(ctx, agent) {
  const wd = ctx.get('workingDirectory')
  try {
    if (wd?.ensure && agent) return await wd.ensure(agent)
  } catch {
    /* ensure 失败时继续回退 */
  }
  try {
    if (wd?.get && agent) {
      const value = wd.get(agent)
      if (typeof value === 'string' && value) return value
    }
  } catch {
    /* get 需要 Session 而非 Agent */
  }
  try {
    if (wd?.defaultDirectory) return wd.defaultDirectory
  } catch {
    /* 服务不可用时回退 */
  }
  return process.cwd()
}

// ---------------------------------------------------------------- 插件主体

export const inject = ['tools']

export function apply(ctx) {
  const tools = ctx.tools

  // ------------------------------------------------------------ 会话级技能覆盖
  // 全局/项目开关改的是技能目录；会话开关不改目录，而是在该 agent 的
  // 技能作用域里注册一个运行时技能：启用时提供正文，停用时提供同名阴影。

  const sessionShadows = new Map()
  const sessionRefreshChains = new Map()
  const sessionIdOf = (agent) =>
    typeof agent?.id === 'string' && agent.id ? agent.id : agent?.session?.id

  function queueSessionRefresh(sessionId, task) {
    const previous = sessionRefreshChains.get(sessionId) ?? Promise.resolve()
    const next = previous.catch(() => {}).then(task)
    sessionRefreshChains.set(sessionId, next)
    next
      .catch(() => {})
      .finally(() => {
        if (sessionRefreshChains.get(sessionId) === next) sessionRefreshChains.delete(sessionId)
      })
    return next
  }

  async function disposeSessionShadow(sessionId) {
    const entry = sessionShadows.get(sessionId)
    if (!entry) return
    sessionShadows.delete(sessionId)
    try {
      await entry.fiber?.dispose?.()
    } catch {
      /* 旧代清理失败不影响重新注册 */
    }
  }

  function refreshSessionShadows(agent, cwd) {
    const sessionId = sessionIdOf(agent)
    if (!sessionId) return Promise.resolve({ ok: false, error: '没有活动会话' })
    return queueSessionRefresh(sessionId, async () => {
      await disposeSessionShadow(sessionId)
      const overrides = sessionSkillOverrides(sessionId)
      const definitions = []
      for (const [name, state] of Object.entries(overrides)) {
        if (state !== 'on' && state !== 'off') continue
        const hit = locateSkill(cwd, name)
        if (!hit) continue
        definitions.push(buildRuntimeSkillDefinition(hit, state === 'on'))
      }
      if (definitions.length === 0) return { ok: true, count: 0 }
      let fiber
      try {
        fiber = agent.ctx.inject(['skills'], (scope) => {
          for (const definition of definitions) scope.skills.register(definition)
        })
        sessionShadows.set(sessionId, { fiber, agent })
        await fiber
        return { ok: true, count: definitions.length }
      } catch (error) {
        try {
          await fiber?.dispose?.()
        } catch {
          /* ignore */
        }
        if (sessionShadows.get(sessionId)?.fiber === fiber) sessionShadows.delete(sessionId)
        return { ok: false, error: String(error?.message ?? error) }
      }
    })
  }

  async function refreshAllSessionShadows() {
    const agents = [...sessionShadows.values()].map((entry) => entry.agent)
    for (const agent of agents) {
      try {
        const cwd = await resolveCwd(ctx, agent)
        await refreshSessionShadows(agent, cwd)
      } catch {
        /* 单个会话刷新失败不影响其他会话 */
      }
    }
  }

  async function toggleSessionSkill({ cwd, agent, name, enable }) {
    const sessionId = sessionIdOf(agent)
    if (!sessionId) return { ok: false, error: '当前没有活动会话，无法设置本会话开关' }
    const wanted = cleanSkillName(name)
    if (!wanted) return { ok: false, error: '缺少技能名 name' }
    const hit = locateSkill(cwd, wanted)
    if (!hit) {
      const names = [
        ...new Set(
          skillRoots(cwd).flatMap(({ root, scope }) => {
            const snapshot = scanRoot(root, scope)
            return [...snapshot.enabled, ...snapshot.disabled].map((entry) => entry.name)
          }),
        ),
      ]
      return { ok: false, error: `找不到技能 "${wanted}"${names.length > 0 ? '。可用：' + names.join(', ') : ''}` }
    }
    const previous = sessionSkillOverrides(sessionId)[hit.name] ?? null
    const effective = previous === 'on' ? true : previous === 'off' ? false : hit.enabled
    if (effective === enable) {
      return {
        ok: true,
        noop: true,
        name: hit.name,
        scope: 'session',
        effective,
        globalEnabled: hit.enabled,
        sessionOverride: previous,
      }
    }
    // 结果与全局/目录状态一致时不需要覆盖；否则记下让本会话偏离目录状态的值。
    const nextOverride = enable === hit.enabled ? null : enable ? 'on' : 'off'
    if (!setSessionSkillOverride(sessionId, hit.name, nextOverride)) {
      return { ok: false, error: '无法保存本会话的技能设置' }
    }
    let applied
    try {
      applied = await refreshSessionShadows(agent, cwd)
    } catch (error) {
      applied = { ok: false, error: String(error?.message ?? error) }
    }
    if (!applied.ok) {
      setSessionSkillOverride(sessionId, hit.name, previous)
      try {
        await refreshSessionShadows(agent, cwd)
      } catch {
        /* ignore */
      }
      return { ok: false, error: '设置本会话技能失败：' + applied.error }
    }
    return {
      ok: true,
      noop: false,
      name: hit.name,
      scope: 'session',
      action: enable ? 'enabled' : 'disabled',
      effective: enable,
      globalEnabled: hit.enabled,
      sessionOverride: nextOverride,
    }
  }

  ctx.effect(
    () => async () => {
      const fibers = [...sessionShadows.values()].map((entry) => entry.fiber)
      sessionShadows.clear()
      await Promise.allSettled(fibers.map((fiber) => fiber?.dispose?.()))
    },
    'dsh-studio session-level skill shadows',
  )

  ctx.on('agent/disposed', ({ agent }) => {
    const sessionId = sessionIdOf(agent)
    if (sessionId) sessionShadows.delete(sessionId)
  })

  // 插件（重新）装配时，已存在的会话也要应用它保存的会话级覆盖。
  const agentsForRestore = ctx.get('agents')
  if (agentsForRestore?.list) {
    for (const agent of agentsForRestore.list()) {
      const sessionId = sessionIdOf(agent)
      if (!sessionId) continue
      if (Object.keys(sessionSkillOverrides(sessionId)).length === 0) continue
      resolveCwd(ctx, agent)
        .then((cwd) => refreshSessionShadows(agent, cwd))
        .catch(() => {})
    }
  }

  tools.register({
    name: 'studio_skills',
    description:
      '管理技能。action=list 列出；view 查看内容；disable/enable 开关（scope 默认 global；project 作用于当前工作区；session 只作用于当前会话）；import 从 GitHub 仓库地址、SKILL.md 文件或 zip/tar.gz 压缩包导入。',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'view', 'disable', 'enable', 'import'] },
        name: { type: 'string', description: '技能名（SKILL.md 的 name 或目录名）' },
        scope: {
          type: 'string',
          enum: ['global', 'project', 'session'],
          description: '默认 global；session 表示仅当前会话生效',
        },
        source: { type: 'string', description: 'import 的来源：GitHub 网址 / .md 路径 / 压缩包路径' },
        force: { type: 'boolean', description: 'import 时覆盖同名技能' },
      },
      required: ['action'],
      additionalProperties: false,
    },
    output: {
      schema: { type: 'object' },
      render: (_args, value) => text(value),
    },
    async execute(args, exec) {
      const action = args?.action
      const cwd = await resolveCwd(ctx, exec.agent)
      const sessionId = sessionIdOf(exec.agent)
      if (action === 'list') return listSkills(cwd, sessionId)
      if (action === 'view') return viewSkill({ cwd, name: args?.name, scope: args?.scope })
      if (action === 'import') {
        const result = await importSkill({
          cwd,
          source: String(args?.source ?? '').replace(/^["']|["']$/g, ''),
          scope: args?.scope ?? 'global',
          name: args?.name,
          force: args?.force === true,
        })
        if (result.ok) await refreshAllSessionShadows()
        return result
      }
      if (action === 'disable' || action === 'enable') {
        if (args?.scope === 'session') {
          return await toggleSessionSkill({ cwd, agent: exec.agent, name: args?.name, enable: action === 'enable' })
        }
        const result = toggleSkill({ cwd, name: args?.name, scope: args?.scope, enable: action === 'enable' })
        if (result.ok && !result.noop) await refreshAllSessionShadows()
        return result
      }
      return { ok: false, error: `未知 action：${action}` }
    },
  })

  tools.register({
    name: 'studio_git',
    description:
      '把项目同步到 GitHub。action=status 查看仓库状态；action=push 提交并推送；action=pull 拉取；action=create 用 gh 新建远程仓库并推送。',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['status', 'push', 'pull', 'create', 'init'] },
        message: { type: 'string', description: '提交信息，push 时可用' },
        name: { type: 'string', description: 'create 时的仓库名，默认取目录名' },
        visibility: { type: 'string', enum: ['private', 'public'], description: '默认 private' },
      },
      required: ['action'],
      additionalProperties: false,
    },
    output: {
      schema: { type: 'object' },
      render: (_args, value) => text(value),
    },
    async execute(args, exec) {
      const cwd = await resolveCwd(ctx, exec.agent)
      const action = args?.action
      try {
        if (action === 'status') return await status(cwd)
        if (action === 'init') return { ok: true, created: await ensureRepo(cwd), cwd }
        if (action === 'push') return await push(cwd, args?.message)
        if (action === 'pull') return await pull(cwd)
        if (action === 'create') return await createRepo(cwd, { name: args?.name, visibility: args?.visibility })
        return { ok: false, error: `未知 action：${action}` }
      } catch (error) {
        return { ok: false, error: String(error?.stderr || error?.message || error) }
      }
    },
  })

  // ------------------------------------------------------------ 斜杠命令

  const commands = ctx.get('commands')
  if (commands) {
    commands.register({
      name: 'skills',
      description: '列出当前项目与全局的技能开关状态',
      handler: async (invocation) => {
        const cwd = await resolveCwd(ctx, invocation.agent)
        const data = listSkills(cwd, invocation.agent?.id)
        const lines = []
        for (const root of data.roots) {
          lines.push(`【${root.scope}】${root.root}`)
          lines.push(`  目录已启用 ${root.enabled.length}：${root.enabled.map((s) => s.name).join(', ') || '（无）'}`)
          lines.push(`  目录已停用 ${root.disabled.length}：${root.disabled.map((s) => s.name).join(', ') || '（无）'}`)
          const effective = [...root.enabled, ...root.disabled].filter((s) => s.effective).map((s) => s.name)
          lines.push(`  本会话生效：${effective.join(', ') || '（无）'}`)
        }
        const overrides = Object.entries(data.sessionOverrides || {})
        lines.push(
          overrides.length > 0
            ? '本会话覆盖：' + overrides.map(([name, state]) => `${name}=${state === 'on' ? '开' : '关'}`).join('，')
            : '本会话覆盖：（无）',
        )
        return { kind: 'success', text: lines.join('\n') }
      },
    })

    commands.register({
      name: 'skill-show',
      description: '查看一个技能：元信息、路径与正文',
      input: { hint: '<技能名> [--project]' },
      handler: async (invocation) => {
        const parts = String(invocation.rawInput ?? '').trim().split(/\s+/).filter(Boolean)
        const scope = parts.includes('--project') ? 'project' : undefined
        const target = parts.find((part) => !part.startsWith('--'))
        if (!target) return { kind: 'error', text: '用法：/skill-show <技能名> [--project]' }
        const cwd = await resolveCwd(ctx, invocation.agent)
        const result = viewSkill({ cwd, name: target, scope })
        if (!result.ok) return { kind: 'error', text: result.error }
        const head = [
          `技能：${result.name}（${result.scope === 'project' ? '项目' : '全局'}，${result.enabled ? '已启用' : '已停用'}）`,
          `路径：${result.path}`,
          `描述：${result.description || '（无）'}`,
          '---',
        ].join('\n')
        return {
          kind: 'success',
          text: head + '\n' + result.content + (result.truncated ? '\n…（已截断，共 ' + result.bytes + ' 字节）' : ''),
        }
      },
    })

    commands.register({
      name: 'skill-import',
      description: '从 GitHub 地址、SKILL.md 文件或压缩包导入技能',
      input: { hint: '<网址或路径> [--project] [--force]' },
      handler: async (invocation) => {
        const raw = String(invocation.rawInput ?? '').trim()
        const tokens = []
        const pattern = /"([^"]*)"|'([^']*)'|(\S+)/g
        let match
        while ((match = pattern.exec(raw)) !== null) tokens.push(match[1] ?? match[2] ?? match[3])
        const flags = tokens.filter((token) => token.startsWith('--'))
        const source = tokens.find((token) => !token.startsWith('--'))
        if (!source) {
          return { kind: 'error', text: '用法：/skill-import <GitHub 网址 | .md 路径 | 压缩包路径> [--project] [--force]' }
        }
        const cwd = await resolveCwd(ctx, invocation.agent)
        const result = await importSkill({
          cwd,
          source,
          scope: flags.includes('--project') ? 'project' : 'global',
          force: flags.includes('--force'),
        })
        if (!result.ok) return { kind: 'error', text: result.error }
        const lines = [`已导入到 ${result.root}`]
        if (result.imported.length) lines.push('新增：' + result.imported.join(', '))
        for (const item of result.skipped ?? []) {
          lines.push(`跳过：${item.name ?? item.dir} — ${item.reason}`)
        }
        return { kind: 'success', text: lines.join('\n') }
      },
    })

    commands.register({
      name: 'studio-state',
      description: '机器可读的工作台状态（JSON）：技能目录 + git 状态，供界面刷新',
      handler: async (invocation) => {
        const cwd = await resolveCwd(ctx, invocation.agent)
        let gitState
        try {
          gitState = await status(cwd)
        } catch (error) {
          gitState = { ok: false, error: String(error?.message ?? error) }
        }
        return {
          kind: 'success',
          text: JSON.stringify({
            skills: listSkills(cwd, invocation.agent?.id),
            git: gitState,
            recentRepos: readRecentRepos(),
          }),
        }
      },
    })

    for (const [name, enable] of [['skill-on', true], ['skill-off', false]]) {
      commands.register({
        name,
        description: `${enable ? '启用' : '停用'}一个技能：默认改全局；加 --session 只改当前会话；加 --project 作用于当前工作区`,
        input: { hint: '<技能名> [--session|--project]' },
        handler: async (invocation) => {
          const parts = String(invocation.rawInput ?? '').trim().split(/\s+/).filter(Boolean)
          const sessionFlag = parts.includes('--session')
          const projectFlag = parts.includes('--project')
          if (sessionFlag && projectFlag) {
            return { kind: 'error', text: '不能同时使用 --session 和 --project' }
          }
          const scope = sessionFlag ? 'session' : projectFlag ? 'project' : 'global'
          const words = parts.filter((part) => !part.startsWith('--'))
          const target = words[0]
          if (!target) return { kind: 'error', text: '用法：/' + name + ' <技能名> [--session|--project]' }
          const trailing = words.slice(1)
          const cwd = await resolveCwd(ctx, invocation.agent)

          if (scope === 'session') {
            const result = await toggleSessionSkill({ cwd, agent: invocation.agent, name: target, enable })
            if (!result.ok) return { kind: 'error', text: result.error }
            const lines = [
              result.noop
                ? `${result.name} 本会话已经是${enable ? '启用' : '停用'}状态`
                : `${enable ? '已在本会话启用' : '已在本会话停用'} ${result.name}`,
            ]
            if (!result.globalEnabled) {
              lines.push(
                enable
                  ? '注意：该技能的全局/目录状态仍是停用，只在当前会话可用。'
                  : '注意：该技能的全局/目录状态仍是停用。',
              )
            }
            if (enable) lines.push('现在直接描述你的需求即可，模型会在本会话自动加载它。')
            if (trailing.length > 0) lines.push('技能名后面的文字已忽略；请把需求单独作为下一条消息发送。')
            return { kind: 'success', text: lines.join('\n') }
          }

          const result = toggleSkill({ cwd, name: target, scope, enable })
          if (!result.ok) return { kind: 'error', text: result.error }
          if (!result.noop) await refreshAllSessionShadows()
          const scopeLabel = scope === 'project' ? '当前项目' : '全局'
          const lines = [
            result.noop
              ? `${result.name} 已经是${enable ? '启用' : '停用'}状态（${scopeLabel}）`
              : `${enable ? '已启用' : '已停用'} ${result.name}（${scopeLabel}）`,
          ]
          if (enable) lines.push('现在直接描述你的需求即可，模型会自动加载该技能，不需要再输入 /skill-on。')
          if (trailing.length > 0) lines.push('技能名后面的文字已忽略；请把需求单独作为下一条消息发送。')
          return { kind: 'success', text: lines.join('\n') }
        },
      })
    }

    commands.register({
      name: 'git-sync',
      description: '查看仓库状态，或 push / pull / create 同步到 GitHub',
      input: { hint: '[status|push|pull|create] [仓库名]' },
      handler: async (invocation) => {
        const tokens = String(invocation.rawInput ?? '').trim().split(/\s+/).filter(Boolean)
        const action = tokens[0] || 'status'
        const repoName = tokens[1]
        const cwd = await resolveCwd(ctx, invocation.agent)
        try {
          const result =
            action === 'push'
              ? await push(cwd)
              : action === 'pull'
                ? await pull(cwd)
                : action === 'create'
                  ? await createRepo(cwd, { name: repoName })
                  : await status(cwd)
          return result.ok
            ? { kind: 'success', text: JSON.stringify(result, null, 2) }
            : { kind: 'error', text: result.error ?? '同步失败' }
        } catch (error) {
          return { kind: 'error', text: String(error?.message ?? error) }
        }
      },
    })
  }

  // ------------------------------------------------------------ 新会话自动拉取

  ctx.on('agent/created', async (payload) => {
    const agent = payload?.agent
    if (!agent) return
    let cwd
    try {
      cwd = await resolveCwd(ctx, agent)
      // 会话创建/恢复时恢复它保存的会话级技能覆盖。
      await refreshSessionShadows(agent, cwd)
    } catch (error) {
      try {
        ctx.logger?.warn?.('dsh-studio: 恢复会话级技能失败：' + String(error?.message ?? error))
      } catch {
        /* ignore */
      }
    }
    try {
      if (!cwd) return
      if (!isRepo(cwd)) return
      const remote = await remoteUrl(cwd)
      if (!remote) return
      const output = await git(cwd, ['pull', '--ff-only'])
      lastPull.set(agent.id, { at: new Date().toISOString(), ok: true, cwd, output })
    } catch (error) {
      try {
        lastPull.set(agent.id ?? 'unknown', {
          at: new Date().toISOString(),
          ok: false,
          error: String(error?.message ?? error),
        })
      } catch {
        /* 监听器绝不能抛，否则会话创建失败 */
      }
    }
  })
}
