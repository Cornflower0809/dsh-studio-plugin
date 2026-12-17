/**
 * DSH Studio —— 浏览器侧。
 *
 * 三个落点：
 * 1. 设置 → 工作台（整页）
 * 2. 侧边栏底部「工作台」按钮 + 浮层（任意会话可唤出）
 * 3. 浮层内的指令台：输入斜杠指令，技能名 / 仓库名带补全
 */

window.__ModuleLoader__.load({
  id: '@local/dsh-studio',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useMemo, useRef, useState } = React

    const t = (ctx, key, fallback) => {
      try {
        const value = ctx?.locale?.t?.(key)
        return typeof value === 'string' && value ? value : fallback
      } catch {
        return fallback
      }
    }

    // ---------------------------------------------------------------- 共享状态

    const store = { open: false, listeners: new Set() }
    const notify = () => store.listeners.forEach((fn) => fn())
    const setOpen = (value) => {
      store.open = value
      notify()
    }
    function useOpen() {
      const [, bump] = useState(0)
      useEffect(() => {
        const listener = () => bump((n) => n + 1)
        store.listeners.add(listener)
        return () => {
          store.listeners.delete(listener)
        }
      }, [])
      return store.open
    }

    const STYLE = `
.dsws-page { display: flex; flex-direction: column; gap: 20px; padding: 4px 2px 24px; color: var(--dsw-alias-label-primary, inherit); }
.dsws-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.dsws-title { font-size: 17px; font-weight: 600; margin: 0; }
.dsws-sub { font-size: 12px; color: var(--dsw-alias-label-secondary, #888); line-height: 1.5; }
.dsws-card { border: 1px solid var(--dsw-alias-border-l1, rgba(128,128,128,.28)); border-radius: 10px; background: var(--dsw-alias-bg-layer-1, transparent); padding: 14px 16px; display: flex; flex-direction: column; gap: 10px; }
.dsws-cardtitle { font-size: 13px; font-weight: 600; }
.dsws-row { display: flex; align-items: center; flex-wrap: wrap; gap: 10px; padding: 7px 0; border-top: 1px solid var(--dsw-alias-border-l1, rgba(128,128,128,.16)); }
.dsws-row:first-of-type { border-top: none; }
.dsws-main { flex: 1 1 auto; min-width: 0; }
.dsws-name { font-size: 13px; font-weight: 500; display: flex; align-items: center; flex-wrap: wrap; gap: 4px 0; }
.dsws-desc { font-size: 12px; color: var(--dsw-alias-label-secondary, #888); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dsws-tag { font-size: 11px; padding: 1px 6px; border-radius: 999px; border: 1px solid var(--dsw-alias-border-l2, rgba(128,128,128,.4)); color: var(--dsw-alias-label-secondary, #888); flex: 0 0 auto; }
.dsws-state { font-size: 11px; font-weight: 500; margin-left: 8px; padding: 1px 6px; border-radius: 999px; background: var(--dsw-alias-bg-layer-2, rgba(128,128,128,.14)); color: var(--dsw-alias-label-secondary, #888); }
.dsws-state[data-on="true"] { color: var(--dsw-alias-state-success-primary, #2a8a4a); }
.dsws-btn { font: inherit; font-size: 12px; padding: 4px 10px; border-radius: 7px; cursor: pointer; border: 1px solid var(--dsw-alias-border-l2, rgba(128,128,128,.45)); background: transparent; color: var(--dsw-alias-label-primary, inherit); }
.dsws-btn:hover:not(:disabled) { background: var(--dsw-alias-bg-layer-2, rgba(128,128,128,.16)); }
.dsws-btn:disabled { opacity: .5; cursor: default; }
.dsws-btn[data-tone="primary"] { border-color: var(--dsw-alias-brand-primary, #247bbf); color: var(--dsw-alias-brand-primary, #247bbf); }
.dsws-btn[data-tone="danger"] { border-color: var(--dsw-alias-state-error-primary, #c33); color: var(--dsw-alias-state-error-primary, #c33); }
.dsws-switch { position: relative; width: 36px; height: 20px; border-radius: 999px; border: none; padding: 0; cursor: pointer; background: var(--dsw-alias-state-idle-primary, #999); flex: 0 0 auto; }
.dsws-switch[aria-checked="true"] { background: var(--dsw-alias-state-success-primary, #2a8a4a); }
.dsws-switch::after { content: ""; position: absolute; top: 2px; left: 2px; width: 16px; height: 16px; border-radius: 50%; background: #fff; transition: transform .16s ease; }
.dsws-switch[aria-checked="true"]::after { transform: translateX(16px); }
.dsws-empty { font-size: 12px; color: var(--dsw-alias-label-secondary, #888); }
.dsws-err { font-size: 12px; color: var(--dsw-alias-state-error-primary, #c33); white-space: pre-wrap; word-break: break-word; }
.dsws-ok { font-size: 12px; color: var(--dsw-alias-state-success-primary, #2a8a4a); white-space: pre-wrap; word-break: break-word; }
.dsws-actions { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.dsws-mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; color: var(--dsw-alias-label-secondary, #888); word-break: break-all; white-space: pre-wrap; }
.dsws-input { flex: 1 1 180px; min-width: 140px; font: inherit; font-size: 12px; padding: 5px 9px; border-radius: 7px; border: 1px solid var(--dsw-alias-border-l2, rgba(128,128,128,.45)); background: var(--dsw-alias-bg-base, transparent); color: var(--dsw-alias-label-primary, inherit); outline: none; }
.dsws-input:focus { border-color: var(--dsw-alias-brand-primary, #247bbf); }
.dsws-select { font: inherit; font-size: 12px; padding: 5px 8px; border-radius: 7px; border: 1px solid var(--dsw-alias-border-l2, rgba(128,128,128,.45)); background: var(--dsw-alias-bg-base, transparent); color: var(--dsw-alias-label-primary, inherit); outline: none; }
.dsws-check { display: flex; align-items: center; gap: 6px; font-size: 12px; color: var(--dsw-alias-label-secondary, #888); cursor: pointer; user-select: none; }
.dsws-side { display: flex; align-items: center; gap: 8px; width: 100%; height: 32px; padding: 0 8px; border: none; border-radius: 8px; background: transparent; color: var(--dsw-alias-label-secondary, #888); cursor: pointer; font: inherit; font-size: 13px; }
.dsws-side:hover { background: var(--dsw-alias-bg-layer-2, rgba(128,128,128,.16)); color: var(--dsw-alias-label-primary, inherit); }
.dsws-backdrop { position: fixed; inset: 0; z-index: 3000; pointer-events: auto; background: rgba(0,0,0,.42); display: flex; align-items: center; justify-content: center; padding: 24px; }
.dsws-modal { width: min(760px, 100%); max-height: min(80vh, 760px); display: flex; flex-direction: column; border-radius: 14px; border: 1px solid var(--dsw-alias-border-l1, rgba(128,128,128,.3)); background: var(--dsw-alias-bg-overlay, #1b1b1b); box-shadow: 0 18px 50px rgba(0,0,0,.35); overflow: hidden; }
.dsws-modalhead { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 12px 16px; border-bottom: 1px solid var(--dsw-alias-border-l1, rgba(128,128,128,.24)); }
.dsws-modaltitle { font-size: 14px; font-weight: 600; }
.dsws-modalbody { padding: 16px; overflow: auto; }
.dsws-suggest { display: flex; flex-wrap: wrap; gap: 6px; }
.dsws-chip { font: inherit; font-size: 11px; padding: 3px 8px; border-radius: 999px; cursor: pointer; border: 1px solid var(--dsw-alias-border-l2, rgba(128,128,128,.4)); background: transparent; color: var(--dsw-alias-label-secondary, #888); }
.dsws-chip:hover { border-color: var(--dsw-alias-brand-primary, #247bbf); color: var(--dsw-alias-brand-primary, #247bbf); }
`

    // ---------------------------------------------------------------- 宿主调用

    async function runCommand(ctx, sessionId, line) {
      if (!sessionId) throw new Error('没有活动会话：请先打开一个会话再操作')
      const commands = ctx.remote.commands
      if (!commands || typeof commands.execute !== 'function') {
        throw new Error('宿主命令通道不可用（ctx.remote.commands.execute）')
      }
      const outcome = await commands.execute(sessionId, line, [])
      if (!outcome || outcome.ok !== true) {
        const failure = outcome?.error
        throw new Error(failure ? `${failure.code}: ${failure.message}` : '命令执行失败')
      }
      const execution = outcome.value
      if (execution === undefined) throw new Error('未知或格式错误的命令：' + line)
      const result = execution.result
      if (!result || typeof result !== 'object') throw new Error('命令没有返回结果')
      if (result.kind === 'error') throw new Error(result.text || '命令执行失败')
      return result.text ?? ''
    }

    async function loadState(ctx, sessionId) {
      const raw = await runCommand(ctx, sessionId, '/studio-state')
      try {
        return JSON.parse(raw)
      } catch {
        throw new Error('状态返回不是合法 JSON：' + raw.slice(0, 200))
      }
    }

    // ---------------------------------------------------------------- 基础控件

    function SkillRow({ skill, checked, busy, onToggle, onToggleSession, onView }) {
      const sessionOn = typeof skill.effective === 'boolean' ? skill.effective : checked
      const directoryLabel = skill.scope === 'project' ? '项目' : '全局'
      return h('div', { className: 'dsws-row' },
        h('div', { className: 'dsws-main' },
          h('div', { className: 'dsws-name' },
            skill.name,
            h('span', { className: 'dsws-state', 'data-on': sessionOn ? 'true' : 'false' }, sessionOn ? '本会话：已启用' : '本会话：已停用'),
            h('span', { className: 'dsws-state', 'data-on': checked ? 'true' : 'false' }, `${directoryLabel}：${checked ? '已启用' : '已停用'}`),
          ),
          skill.description ? h('div', { className: 'dsws-desc', title: skill.description }, skill.description) : null,
        ),
        h('button', { type: 'button', className: 'dsws-btn', onClick: () => onView?.(skill) }, '查看'),
        h('button', {
          type: 'button',
          className: 'dsws-btn',
          'data-tone': sessionOn ? 'danger' : 'primary',
          disabled: busy,
          title: sessionOn ? '只在当前会话停用' : '只在当前会话启用',
          onClick: () => onToggleSession?.(skill, !sessionOn),
        }, busy ? '…' : sessionOn ? '本会话停用' : '本会话启用'),
        h('button', {
          type: 'button',
          className: 'dsws-btn',
          'data-tone': checked ? 'danger' : 'primary',
          disabled: busy,
          title: checked ? `在${directoryLabel}目录停用` : `在${directoryLabel}目录启用`,
          onClick: () => onToggle(skill, !checked),
        }, busy ? '…' : `${directoryLabel}${checked ? '停用' : '启用'}`),
      )
    }

    // ---------------------------------------------------------------- 指令台

    const COMMAND_POOL = [
      '/skills',
      '/skill-show',
      '/skill-import',
      '/skill-on',
      '/skill-off',
      '/git-sync',
      '/git-sync status',
      '/git-sync push',
      '/git-sync pull',
      '/git-sync create',
      '/studio-state',
    ]
    const ACTION_POOL = ['status', 'push', 'pull', 'create', '--session', '--project']

    function CommandConsole({ ctx, sessionId, skillNames, repoNames }) {
      const [text, setText] = useState('')
      const [output, setOutput] = useState('')
      const [error, setError] = useState('')
      const [busy, setBusy] = useState(false)
      const inputRef = useRef(null)

      const atStart = text.startsWith('/') || text === ''
      const tokens = text.split(' ')
      const tail = tokens[tokens.length - 1] ?? ''

      const candidates = useMemo(() => {
        if (atStart) {
          const prefix = tail.toLowerCase()
          const pool = COMMAND_POOL.filter((c) => c.toLowerCase().startsWith(prefix || '/'))
          return [...new Set(pool)].slice(0, 8)
        }
        const prefix = tail.toLowerCase()
        const pool = [...skillNames, ...repoNames, ...ACTION_POOL]
        return [...new Set(pool.filter((item) => item.toLowerCase().startsWith(prefix) && item !== tail))].slice(0, 8)
      }, [atStart, tail, skillNames, repoNames])

      const applyCandidate = (value) => {
        if (atStart) {
          setText(value.includes(' ') ? value + ' ' : value + ' ')
        } else {
          const next = [...tokens]
          next[next.length - 1] = value
          setText(next.join(' ') + ' ')
        }
        inputRef.current?.focus()
      }

      const submit = async () => {
        const line = text.trim()
        if (!line) return
        setBusy(true)
        setError('')
        setOutput('')
        try {
          setOutput(await runCommand(ctx, sessionId, line))
        } catch (err) {
          setError(String(err?.message ?? err))
        } finally {
          setBusy(false)
        }
      }

      return h('div', { className: 'dsws-card' },
        h('div', { className: 'dsws-cardtitle' }, '指令台'),
        h('div', { className: 'dsws-sub' },
          '输入斜杠指令。技能名、仓库名、动作词补全会出现在下方，点击即填入。'),
        h('div', { className: 'dsws-actions' },
          h('input', {
            ref: inputRef,
            className: 'dsws-input',
            value: text,
            spellCheck: false,
            placeholder: '/skill-off indie-game-dev',
            'aria-label': '指令',
            onChange: (event) => setText(event.target.value),
            onKeyDown: (event) => {
              if (event.key === 'Tab' && candidates.length > 0) {
                event.preventDefault()
                applyCandidate(candidates[0])
              }
              if (event.key === 'Enter') {
                event.preventDefault()
                submit()
              }
            },
          }),
          h('button', { type: 'button', className: 'dsws-btn', 'data-tone': 'primary', disabled: busy, onClick: submit },
            busy ? '执行中…' : '执行'),
        ),
        candidates.length > 0
          ? h('div', { className: 'dsws-suggest' },
              candidates.map((item) => h('button', {
                key: item,
                type: 'button',
                className: 'dsws-chip',
                onClick: () => applyCandidate(item),
              }, item)))
          : null,
        error ? h('div', { className: 'dsws-err' }, error) : null,
        output ? h('div', { className: 'dsws-mono' }, output.slice(0, 1500)) : null,
      )
    }

    // ---------------------------------------------------------------- 导入

    function ImportCard({ ctx, sessionId, onDone }) {
      const [source, setSource] = useState('')
      const [scope, setScope] = useState('global')
      const [force, setForce] = useState(false)
      const [busy, setBusy] = useState(false)
      const [message, setMessage] = useState('')
      const [failure, setFailure] = useState('')

      const submit = async () => {
        const value = source.trim()
        if (!value) return
        setBusy(true)
        setFailure('')
        setMessage('')
        try {
          const flags = (scope === 'project' ? ' --project' : '') + (force ? ' --force' : '')
          setMessage(await runCommand(ctx, sessionId, `/skill-import "${value}"${flags}`))
          setSource('')
          await onDone()
        } catch (err) {
          setFailure(String(err?.message ?? err))
        } finally {
          setBusy(false)
        }
      }

      return h('div', { className: 'dsws-card' },
        h('div', { className: 'dsws-cardtitle' }, '导入技能'),
        h('div', { className: 'dsws-sub' },
          '支持三种来源：GitHub 仓库网址、单个 SKILL.md 文件路径、zip / tar.gz 压缩包路径。'),
        h('div', { className: 'dsws-actions' },
          h('input', {
            className: 'dsws-input',
            value: source,
            spellCheck: false,
            placeholder: 'https://github.com/user/repo 或 C:\\path\\skill.zip',
            'aria-label': '导入来源',
            onChange: (event) => setSource(event.target.value),
            onKeyDown: (event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                submit()
              }
            },
          }),
          h('select', {
            className: 'dsws-select',
            value: scope,
            'aria-label': '导入到',
            onChange: (event) => setScope(event.target.value),
          },
            h('option', { value: 'global' }, '导入到全局'),
            h('option', { value: 'project' }, '导入到当前项目'),
          ),
          h('label', { className: 'dsws-check' },
            h('input', { type: 'checkbox', checked: force, onChange: (event) => setForce(event.target.checked) }),
            '覆盖同名',
          ),
          h('button', { type: 'button', className: 'dsws-btn', 'data-tone': 'primary', disabled: busy, onClick: submit },
            busy ? '导入中…' : '导入'),
        ),
        failure ? h('div', { className: 'dsws-err' }, failure) : null,
        message ? h('div', { className: 'dsws-ok' }, message) : null,
      )
    }

    // ---------------------------------------------------------------- 主面板

    function StudioPanel({ ctx, compact, useSessions }) {
      const selectSession = typeof useSessions === 'function' ? useSessions : () => undefined
      const sessionId = selectSession((state) => {
        const current = Object.values(state.byId ?? {}).find((session) => (session.retainedBy?.mainView ?? 0) > 0)
        return current?.id
      })
      const [data, setData] = useState(null)
      const [error, setError] = useState('')
      const [notice, setNotice] = useState('')
      const [busy, setBusy] = useState('')
      const [loading, setLoading] = useState(true)
      const [repoName, setRepoName] = useState('')
      const [viewing, setViewing] = useState(null)

      const refresh = useCallback(async () => {
        setLoading(true)
        setError('')
        try {
          setData(await loadState(ctx, sessionId))
        } catch (err) {
          setError(String(err?.message ?? err))
        } finally {
          setLoading(false)
        }
      }, [ctx, sessionId])

      useEffect(() => {
        let alive = true
        ;(async () => {
          try {
            const next = await loadState(ctx, sessionId)
            if (alive) setData(next)
          } catch (err) {
            if (alive) setError(String(err?.message ?? err))
          } finally {
            if (alive) setLoading(false)
          }
        })()
        return () => {
          alive = false
        }
      }, [ctx, sessionId])

      const toggle = useCallback(async (skill, enable) => {
        setBusy(skill.name)
        setNotice('')
        setError('')
        try {
          const flag = skill.scope === 'project' ? ' --project' : ''
          await runCommand(ctx, sessionId, `/${enable ? 'skill-on' : 'skill-off'} ${skill.name}${flag}`)
          setNotice(`${enable ? '已启用' : '已停用'} ${skill.name}（${skill.scope === 'project' ? '当前项目' : '全局'}）`)
          await refresh()
        } catch (err) {
          setError(String(err?.message ?? err))
        } finally {
          setBusy('')
        }
      }, [ctx, sessionId, refresh])

      const toggleSession = useCallback(async (skill, enable) => {
        setBusy(skill.name)
        setNotice('')
        setError('')
        try {
          await runCommand(ctx, sessionId, `/${enable ? 'skill-on' : 'skill-off'} ${skill.name} --session`)
          setNotice(enable ? `已为当前会话启用 ${skill.name}` : `已为当前会话停用 ${skill.name}`)
          await refresh()
        } catch (err) {
          setError(String(err?.message ?? err))
        } finally {
          setBusy('')
        }
      }, [ctx, sessionId, refresh])

      const gitAction = useCallback(async (action) => {
        setBusy('git')
        setNotice('')
        setError('')
        try {
          const arg = action === 'create' && repoName.trim() ? ' ' + repoName.trim() : ''
          const raw = await runCommand(ctx, sessionId, `/git-sync ${action}${arg}`)
          setNotice(raw.slice(0, 600))
          await refresh()
        } catch (err) {
          setError(String(err?.message ?? err))
        } finally {
          setBusy('')
        }
      }, [ctx, sessionId, refresh, repoName])

      const showSkill = useCallback(async (skill) => {
        setError('')
        try {
          const flag = skill.scope === 'project' ? ' --project' : ''
          const text = await runCommand(ctx, sessionId, `/skill-show ${skill.name}${flag}`)
          setViewing({ name: skill.name, text })
        } catch (err) {
          setError(String(err?.message ?? err))
        }
      }, [ctx, sessionId])

      const roots = data?.skills?.roots ?? []
      const git = data?.git
      const recentRepos = data?.recentRepos ?? []
      const skillNames = roots.flatMap((root) => [...root.enabled, ...root.disabled].map((s) => s.name))

      return h('div', { className: 'dsws-page' },
        h('style', null, STYLE),

        !compact
          ? h('div', { className: 'dsws-head' },
              h('h2', { className: 'dsws-title' }, t(ctx, 'studio.title', '工作台')),
              h('button', {
                type: 'button',
                className: 'dsws-btn',
                disabled: loading || busy !== '',
                onClick: () => { setNotice(''); refresh() },
              }, loading ? '读取中…' : '刷新'),
            )
          : null,

        error ? h('div', { className: 'dsws-err' }, error) : null,
        notice ? h('div', { className: 'dsws-ok' }, notice) : null,

        h('div', { className: 'dsws-card' },
          h('div', { className: 'dsws-cardtitle' }, '技能'),
          h('div', { className: 'dsws-sub' }, '「本会话启用/停用」只影响当前对话；全局/项目按钮改的是技能目录，对所有会话生效。点击立即生效，无需重启。技能已启用时直接对话即可，不用再输入 /skill-on。'),
          roots.length === 0
            ? h('div', { className: 'dsws-empty' }, loading ? '正在读取技能目录…' : '没有找到技能根目录。')
            : roots.map((root) => h('div', { key: root.scope },
              h('div', { className: 'dsws-mono', style: { marginTop: '8px' } },
                `${root.scope === 'project' ? '项目' : '全局'} · ${root.root}`),
              root.enabled.length === 0 && root.disabled.length === 0
                ? h('div', { className: 'dsws-empty' }, '（空）')
                : null,
              root.enabled.map((skill) => h(SkillRow, {
                key: 'on-' + skill.name,
                skill,
                checked: true,
                busy: busy === skill.name,
                onToggle: toggle,
                onToggleSession: toggleSession,
                onView: showSkill,
              })),
              root.disabled.map((skill) => h(SkillRow, {
                key: 'off-' + skill.name,
                skill,
                checked: false,
                busy: busy === skill.name,
                onToggle: toggle,
                onToggleSession: toggleSession,
                onView: showSkill,
              })),
            )),
        ),

        viewing
          ? h('div', { className: 'dsws-card' },
              h('div', { className: 'dsws-cardtitle' }, '内容：' + viewing.name),
              h('div', { className: 'dsws-mono', style: { maxHeight: '260px', overflow: 'auto' } }, viewing.text),
              h('div', { className: 'dsws-actions' },
                h('button', { type: 'button', className: 'dsws-btn', onClick: () => setViewing(null) }, '收起'),
              ),
            )
          : null,

        h('div', { className: 'dsws-card' },
          h('div', { className: 'dsws-cardtitle' }, 'GitHub 仓库'),
          git
            ? h('div', { className: 'dsws-mono' },
                git.repo
                  ? `${git.branch || '?'} · 未提交 ${git.dirty ?? 0} · 领先 ${git.ahead ?? 0} / 落后 ${git.behind ?? 0}\n${git.remote || '（未设置 origin）'}`
                  : git.hint || '尚未初始化仓库')
            : h('div', { className: 'dsws-empty' }, loading ? '读取中…' : '暂无状态'),
          h('div', { className: 'dsws-actions' },
            h('input', {
              className: 'dsws-input',
              value: repoName,
              list: 'dsws-repo-names',
              placeholder: '仓库名（留空则用当前目录名）',
              'aria-label': '仓库名',
              onChange: (event) => setRepoName(event.target.value),
            }),
            h('datalist', { id: 'dsws-repo-names' },
              [...new Set([repoName, ...recentRepos].filter(Boolean))].map((name) => h('option', { key: name, value: name }))),
          ),
          h('div', { className: 'dsws-actions' },
            h('button', { type: 'button', className: 'dsws-btn', disabled: busy === 'git', onClick: () => gitAction('status') }, '查看状态'),
            h('button', { type: 'button', className: 'dsws-btn', 'data-tone': 'primary', disabled: busy === 'git', onClick: () => gitAction('create') }, '新建仓库并推送'),
            h('button', { type: 'button', className: 'dsws-btn', disabled: busy === 'git', onClick: () => gitAction('push') }, '提交并推送'),
            h('button', { type: 'button', className: 'dsws-btn', disabled: busy === 'git', onClick: () => gitAction('pull') }, '拉取'),
          ),
          h('div', { className: 'dsws-sub' },
            '新建仓库需要 GitHub CLI（gh）。新会话打开时若存在 origin，会自动 git pull。'),
        ),

        h(ImportCard, { ctx, sessionId, onDone: refresh }),

        h(CommandConsole, { ctx, sessionId, skillNames, repoNames: recentRepos }),
      )
    }

    // ---------------------------------------------------------------- 侧边栏入口

    const ICON = h('svg', {
      viewBox: '0 0 20 20', width: 16, height: 16, 'aria-hidden': true, style: { flex: '0 0 auto' },
    },
      h('rect', { x: 2, y: 3, width: 16, height: 5, rx: 2.5, fill: 'currentColor', opacity: 0.9 }),
      h('circle', { cx: 15.5, cy: 5.5, r: 2, fill: 'var(--dsw-alias-brand-primary, #247bbf)' }),
      h('rect', { x: 2, y: 10, width: 16, height: 5, rx: 2.5, fill: 'currentColor', opacity: 0.45 }),
      h('circle', { cx: 4.5, cy: 12.5, r: 2, fill: 'var(--dsw-alias-brand-primary, #247bbf)' }),
    )

    function SidebarButton({ ctx, wide }) {
      return h('button', {
        type: 'button',
        className: 'dsws-side',
        title: t(ctx, 'studio.title', '工作台'),
        'aria-label': t(ctx, 'studio.title', '工作台'),
        onClick: () => setOpen(true),
      }, ICON, wide ? h('span', null, t(ctx, 'studio.title', '工作台')) : null)
    }

    function Overlay({ ctx, useSessions }) {
      const open = useOpen()

      useEffect(() => {
        if (!open) return undefined
        const onKey = (event) => {
          if (event.key === 'Escape') setOpen(false)
        }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
      }, [open])

      if (!open) return null

      return h('div', {
        className: 'dsws-backdrop',
        onClick: (event) => {
          if (event.target === event.currentTarget) setOpen(false)
        },
      },
        h('div', { className: 'dsws-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': t(ctx, 'studio.title', '工作台') },
          h('style', null, STYLE),
          h('div', { className: 'dsws-modalhead' },
            h('div', { className: 'dsws-modaltitle' }, t(ctx, 'studio.title', '工作台')),
            h('button', { type: 'button', className: 'dsws-btn', onClick: () => setOpen(false) }, '关闭'),
          ),
          h('div', { className: 'dsws-modalbody' }, h(StudioPanel, { ctx, compact: true, useSessions })),
        ),
      )
    }

    return {
      inject: ['slots', 'remote', 'remote.commands', 'locale'],
      apply(ctx) {
        // 设置页
        ctx.slots.inject('settings.section', () =>
          ctx.slots.register(
            {
              name: 'settings.section',
              id: 'dsh-studio',
              order: 30,
              label: () => t(ctx, 'studio.title', '工作台'),
            },
            (props) => h(StudioPanel, { ctx, ...props }),
          ),
        )

        // 侧边栏底部按钮
        ctx.slots.inject('sidebar.footer.action', () =>
          ctx.slots.register(
            {
              name: 'sidebar.footer.action',
              id: 'dsh-studio-launcher',
              order: 5,
              label: () => t(ctx, 'studio.title', '工作台'),
            },
            (props) => h(SidebarButton, { ctx, ...props }),
          ),
        )

        // 浮层
        ctx.slots.inject('shell.overlay', () =>
          ctx.slots.register(
            { name: 'shell.overlay', id: 'dsh-studio-overlay', order: 60 },
            (props) => h(Overlay, { ctx, ...props }),
          ),
        )
      },
    }
  },
})
