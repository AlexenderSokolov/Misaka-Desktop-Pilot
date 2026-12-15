import { ModelPresets } from './ModelPresets'
import { ChatGPTLogin } from './ChatGPTLogin'
import { DesktopUpdates } from './DesktopUpdates'
import { tr, useLocale } from './locale'
import { useEffect, useMemo, useState, type ComponentProps, type ReactNode } from 'react'
import {
  BookOpen,
  Boxes,
  BrainCircuit,
  FolderOpen,
  HardDrive,
  KeyRound,
  Palette,
  Search,
  Settings2,
  ShieldCheck,
  SlidersHorizontal,
  Users,
  Wallet,
} from 'lucide-react'
import { api, cache, err, modelLabel, paths, url, useGet, type PreferenceValues, type Setup } from './api'
import { credentialInDraft } from './recovery'
import { Alert, Dialog, ModelPane, Settings } from './Panels'
import { deskPath, type DeskRun } from './desk/service'
import { CompatibleService, GenerationFields } from './GenerationControls'
import { HistoryImport } from './HistoryImport'
import './settings.css'

type Props = ComponentProps<typeof Settings> & {
  modelPresets?: boolean
  chatgptLogin?: boolean
  firstSection?: Section
  workspaceId: string
  projectName: string
  capable: boolean
  onMarketplace: () => void
  onAppearance: () => void
  onTutorial: () => void
}
type Section = (typeof categories)[number][0]
type Scope = 'app' | 'project'
type Overrides = Partial<PreferenceValues>
const categories = [
  ['常规', Settings2, '启动 继续 恢复 通知 帮助 教程 语言 关闭'],
  [
    '模型与服务',
    KeyRound,
    '服务商 模型 密钥 账户 地址 登录 API Step-5 配置 切换 验证 连接 上下文窗口 最大输出 推理强度 兼容服务',
  ],
  ['研究偏好', SlidersHorizontal, '精简 深度 研究 复核 独立 初读'],
  ['用量与预算', Wallet, '费用 成本 限额 上限 调用 提醒 余额 token'],
  ['成员与协作', Users, '总管 角色 Sister 添加 专长 模型 摘要 独立初读 复核'],
  ['材料与隐私', ShieldCheck, '本机 资料 授权 外发 批注 OCR 私注 指定本机模型'],
  ['阅读与写作', BookOpen, '阅读器 字体 排版 字号 草稿 自动保存 Word'],
  ['插件与连接', Boxes, '市场 方法 安装 Zotero 插件'],
  ['上下文与记忆', BrainCircuit, '上下文 术语 召回 历史 记忆'],
  ['数据与维护', HardDrive, '目录 版本 诊断 修复 备份 恢复 升级 迁移 会话 导入 历史'],
  ['外观与快捷键', Palette, '主题 外观 颜色 键盘 发送 快捷键'],
] as const

export function workspaceSetup(w: string, capable: boolean) {
  return capable ? paths.setup + (w ? '?workspaceId=' + url(w) : '?scope=desktop') : paths.setup
}

export function useWorkspacePreferences(value?: PreferenceValues) {
  useEffect(() => {
    if (!value?.notify) return
    const original = document.title
    const last = new Map<string, string>()
    const clear = () => {
      if (document.title.endsWith(' · ' + original)) document.title = original
    }
    // Never include private titles, questions or filenames in a background window.
    const off = cache.getQueryCache().subscribe((event) => {
      if (event.type !== 'updated' || event.action.type !== 'success') return
      const path = event.query.queryKey[0]
      if (typeof path !== 'string' || !path.endsWith('/desk')) return
      const state = event.query.state.data as { runs?: DeskRun[] } | undefined
      for (const run of state?.runs ?? []) {
        if (run.practice) continue
        const key = path + '/' + run.id
        const alert =
          run.status === 'interrupted'
            ? '研究中断'
            : run.status === 'limited'
              ? '有稿件待核'
              : run.status === 'done'
                ? '研究已完成'
                : run.status === 'running' && run.limit - run.used <= value.warnRemaining
                  ? '研究额度将用尽'
                  : ''
        if (!document.hasFocus() && alert && last.has(key) && last.get(key) !== alert)
          document.title = alert + ' · ' + original
        last.set(key, alert)
      }
    })
    window.addEventListener('focus', clear)
    return () => {
      off()
      window.removeEventListener('focus', clear)
      clear()
    }
  }, [value?.notify, value?.warnRemaining])
  useEffect(() => {
    const root = document.documentElement.dataset
    root.readingSize = value?.readingSize ?? 'regular'
    root.readingFont = value?.readingFont ?? 'serif'
    root.textWidth = value?.textWidth ?? 'regular'
    root.sendKey = value?.sendKey ?? 'enter'
    return () => {
      delete root.readingSize
      delete root.readingFont
      delete root.textWidth
      delete root.sendKey
    }
  }, [value])
}

function Usage({ wid }: { wid: string }) {
  const { data, error } = useGet<{ runs: DeskRun[] }>(deskPath(wid), !!wid)
  const runs = (data?.runs ?? []).filter((run) => !run.practice)
  const receipts = runs.flatMap((run) => run.receipts ?? []).filter((r) => r.status !== 'unsent')
  const confirmed = receipts.filter((r) => r.tokens != null)
  const total = confirmed.reduce((sum, r) => sum + (r.tokens ?? 0), 0)
  return (
    <div className="prefs-info">
      <strong>本项目 · 可见的研究记录</strong>
      {error ? (
        <Alert text={err(error)} />
      ) : data ? (
        <>
          <p>
            {runs.length} 项研究 · {receipts.length} 次调用记录
          </p>
          <p>
            {confirmed.length ? '已报告 ' + total.toLocaleString() + ' tokens' : '暂无已报告用量'} ·{' '}
            {receipts.length - confirmed.length} 次用量未知
          </p>
          <p>不含本机演示、普通对话及旧工作流。费用以服务方账单为准。</p>
        </>
      ) : (
        <p>正在核对用量…</p>
      )}
    </div>
  )
}

function DataTools({ setup, reload }: { setup: Setup; reload: () => Promise<void> }) {
  const [result, show] = useState('')
  const desktop = window.misakaDesktop
  const diagnostic = JSON.stringify(
    {
      connection: 'paired',
      apiMajor: 1,
      availableProviders: setup.providers.length,
      modelReady: setup.configured,
      desktop: !!desktop,
      globalRevision: setup.preferenceScopes?.app.revision,
      projectRevision: setup.preferenceScopes?.project.revision,
    },
    null,
    2,
  )
  return (
    <>
      <p className="explain">
        {tr('当前连接')}
        {desktop ? '桌面端内置服务' : '本机服务'}，接口
        v1。独立启动的浏览器版与桌面安装版可使用不同的数据目录。
      </p>
      {desktop?.maintenance && (
        <div className="prefs-actions">
          <button
            className="secondary"
            onClick={() => void desktop.maintenance?.('directory').catch(() => show('无法打开数据目录。'))}
          >
            <FolderOpen />
            {tr('本机数据目录')}
          </button>
          <button
            className="secondary"
            onClick={() =>
              void desktop.maintenance?.('backup').catch(() => show('暂时无法备份，请先保存工作。'))
            }
          >
            {tr('创建备份')}
          </button>
          <button
            className="secondary"
            onClick={() =>
              void desktop.maintenance?.('restore').catch(() => show('暂时无法恢复，请检查备份。'))
            }
          >
            {tr('恢复备份')}
          </button>
        </div>
      )}
      <p className="hint">
        桌面备份包含内置项目、本机偏好和私注。外部项目目录中的原件需另外备份。系统凭据与本机账户关联。
      </p>
      <h4>{tr('本机诊断')}</h4>
      <pre>{diagnostic}</pre>
      <div className="prefs-actions">
        <button
          className="secondary"
          onClick={() =>
            void reload().then(
              () => show('本机服务已响应。'),
              () => show('无法连接服务，请重开工作台。'),
            )
          }
        >
          {tr('核对服务')}
        </button>
        <button
          className="text-btn"
          onClick={() =>
            void navigator.clipboard.writeText(diagnostic).then(
              () => show('已复制上方诊断信息。'),
              () => show('请手动选择上方诊断信息。'),
            )
          }
        >
          {tr('复制诊断')}
        </button>
      </div>
      <p role="status" className="hint">
        {result}
      </p>
    </>
  )
}

function AddMember({ reload }: { reload: () => Promise<void> }) {
  const [value, set] = useState('')
  const [busy, wait] = useState(false)
  const [status, message] = useState('')
  async function add() {
    wait(true)
    try {
      await api.post('/setup/sister', { specialty: value.trim() })
      await reload()
      set('')
      message('已创建常驻协作者，默认跟随当前模型。')
    } catch (e) {
      message(err(e))
    } finally {
      wait(false)
    }
  }
  return (
    <details>
      <summary>添加常驻协作者</summary>
      <label>
        {tr('研究专长')}
        <input
          maxLength={256}
          placeholder="如史料考证与年代校勘"
          value={value}
          onChange={(e) => set(e.target.value)}
        />
      </label>
      <button
        className="secondary"
        disabled={busy || !value.trim() || credentialInDraft(value)}
        onClick={() => void add()}
      >
        {tr('添加成员')}
      </button>
      <p role="status" className="hint">
        {status}
      </p>
    </details>
  )
}

export function SettingsCenter(props: Props) {
  return props.capable ? <Center {...props} /> : <Settings {...props} />
}

function Center({
  modelPresets,
  chatgptLogin,
  firstSection,
  setup,
  close,
  notice,
  onConnected,
  workspaceId: w,
  projectName,
  onMarketplace,
  onAppearance,
  onTutorial,
}: Props) {
  const path = workspaceSetup(w, true)
  const global = useGet<Setup>(paths.setup, true)
  const [newProvider, chooseProvider] = useState('')
  const language = useLocale()
  const [section, select] = useState<Section>(firstSection || '模型与服务')
  const [query, search] = useState('')
  const visible = categories.filter(([title, , words]) =>
    query
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .every((part) => (tr(title).toLowerCase() + ' ' + title + ' ' + words).toLowerCase().includes(part)),
  )
  const current = visible.find(([name]) => name === section)?.[0] ?? visible[0]?.[0]
  const [scope, choose] = useState<Scope>('app')
  const [draft, edit] = useState<{ values: Overrides; revision: number }>()
  const [busy, wait] = useState(false)
  const [problem, warn] = useState('')
  const scopes = setup.preferenceScopes
  const effective = setup.preferences
  const values = draft?.values ?? scopes?.[scope].values ?? {}
  const models = useMemo(
    () => setup.providers.filter((p) => p.hasCredential).flatMap((p) => p.models.map((m) => p.id + '/' + m)),
    [setup.providers],
  )
  const inherited = scope === 'project' ? scopes?.app.values : {}
  const canSwitch = () => !busy && (!draft || window.confirm('此范围的修改尚未保存，放弃这些修改？'))
  function change(fields: Overrides) {
    if (!scopes) return
    warn('')
    edit({ revision: draft?.revision ?? scopes[scope].revision, values: { ...values, ...fields } })
  }
  function reset(key: keyof PreferenceValues) {
    change({ [key]: undefined })
  }
  function source(key: keyof PreferenceValues) {
    return (
      <span className="prefs-origin">
        {values[key] !== undefined ? (
          <>
            {tr(scope === 'app' ? '应用设置' : '项目设置')}
            <button className="text-btn" onClick={() => reset(key)}>
              {tr('恢复继承')}
            </button>
          </>
        ) : inherited?.[key] !== undefined ? (
          '继承应用设置'
        ) : (
          '系统默认'
        )}
      </span>
    )
  }
  function field(key: keyof PreferenceValues, title: string, input: ReactNode, detail?: string) {
    return (
      <div className="prefs-field">
        <div className="prefs-label">
          <b>{tr(title)}</b>
          {source(key)}
        </div>
        {input}
        {detail && <p className="hint">{tr(detail)}</p>}
      </div>
    )
  }
  function toggle(
    key: 'openLast' | 'notify' | 'localOnly' | 'recommendIndependent',
    title: string,
    base: boolean,
    detail: string,
  ) {
    const locked = key === 'localOnly' && !!inherited?.localOnly
    return field(
      key,
      title,
      <label className="prefs-checkbox">
        <input
          aria-label={tr(title)}
          type="checkbox"
          checked={locked || (values[key] ?? inherited?.[key] ?? base)}
          disabled={locked}
          onChange={(e) => change({ [key]: e.target.checked })}
        />
        {tr(locked ? '由应用限制，项目不能放宽' : detail)}
      </label>,
    )
  }
  function choice<K extends 'mode' | 'readingSize' | 'readingFont' | 'textWidth' | 'sendKey'>(
    key: K,
    title: string,
    base: PreferenceValues[K],
    options: [PreferenceValues[K], string][],
  ) {
    return field(
      key,
      title,
      <select
        aria-label={tr(title)}
        value={values[key] ?? inherited?.[key] ?? base}
        onChange={(e) => change({ [key]: e.target.value })}
      >
        {options.map(([v, name]) => (
          <option key={v} value={v}>
            {tr(name)}
          </option>
        ))}
      </select>,
    )
  }
  function modelChoice(title: string, value: string, fallback: string, update: (value: string) => void) {
    return (
      <label>
        {tr(title)}
        <select aria-label={tr(title)} value={value} onChange={(e) => update(e.target.value)}>
          <option value="">跟随默认 · {fallback}</option>
          {value && !models.includes(value) && (
            <option value={value} disabled>
              {value} · 未连接
            </option>
          )}
          {models.map((m) => (
            <option key={m} value={m}>
              {modelLabel(setup, m)}
            </option>
          ))}
        </select>
      </label>
    )
  }
  async function reload() {
    await Promise.all([path, paths.setup].map((key) => cache.invalidateQueries({ queryKey: [key] })))
  }
  async function save() {
    if (!draft || busy) return
    if (credentialInDraft(draft.values.terms ?? '')) {
      warn('术语中可能包含密钥，请移除。')
      return
    }
    wait(true)
    try {
      const updated = await api.post<Setup>('/setup/preferences', {
        workspaceId: w || undefined,
        scope,
        ...draft,
      })
      if (!updated.preferenceScopes || updated.preferenceScopes[scope].revision !== draft.revision + 1)
        throw Error('设置已经变化，请重新检查。')
      cache.setQueryData([path], updated)
      edit(undefined)
      warn('')
      notice(scope === 'project' ? '已保存项目设置' : '已保存应用设置')
      await cache.invalidateQueries({
        predicate: (q) => typeof q.queryKey[0] === 'string' && q.queryKey[0].startsWith('/setup?'),
      })
    } catch (e) {
      warn(err(e))
    } finally {
      wait(false)
    }
  }
  function pane() {
    if (!scopes || !effective)
      return (
        <button className="secondary" onClick={() => void reload()}>
          {tr('重新加载设置')}
        </button>
      )
    switch (current) {
      case '模型与服务': {
        const ref = scope === 'app' ? setup.defaults : values.model || setup.defaults
        const caps = setup.modelCapabilities
        return (
          <>
            {chatgptLogin && scope === 'app' && <ChatGPTLogin workspaceId={w} onChange={reload} />}
            {scope === 'app' ? (
              <ModelPane
                registeredProvider={newProvider}
                secure
                setup={global.data ?? setup}
                notice={notice}
                onConnected={onConnected}
                close={() => {
                  if (!draft) close()
                }}
                onRefresh={reload}
              />
            ) : (
              <>
                <p className="explain">
                  {tr('当前生效')}　{modelLabel(setup, setup.provider + '/' + setup.model)}
                </p>
                {modelChoice('本项目默认模型', values.model || '', setup.defaults || '', (v) =>
                  change({ model: v || undefined }),
                )}
                {source('model')}
                <p className="hint">
                  只显示已接入的模型。设置应用密钥时请切回“应用”。已有计划更换模型后需重新批准。
                </p>
                <p className="explain">
                  {tr('研究总管')}　{modelLabel(setup, setup.coordinatorModel)}
                </p>
              </>
            )}
            {caps &&
              ref &&
              field(
                'generationSettings',
                '模型生成参数 · ' + modelLabel(setup, ref),
                <GenerationFields
                  caps={caps[ref]}
                  value={values.generationSettings}
                  inherited={inherited?.generationSettings}
                  onChange={(generationSettings) => change({ generationSettings })}
                />,
                '先保存默认模型，再调整对应参数。修改后已生成的研究计划须重新核对。',
              )}
            {caps && scope === 'app' && (
              <CompatibleService setup={global.data ?? setup} reload={reload} select={chooseProvider} />
            )}
          </>
        )
      }
      case '常规':
        return (
          <>
            {toggle('openLast', '继续上次工作', true, '启动后回到最近的工作位置。查看不会启动研究。')}
            {toggle('notify', '任务提醒', true, '窗口失去焦点时，在标题中提醒低额度、待核或中断的研究。')}
            <p className="hint">
              桌面端有任务时，关窗可选择留在后台、停止并退出或返回。可在右上角切换界面语言。
            </p>
            <button className="secondary" onClick={() => canSwitch() && onTutorial()}>
              {tr('打开互动教程')}
            </button>
          </>
        )
      case '研究偏好':
        return (
          <>
            {choice('mode', '新研究默认方式', 'standard', [
              ['standard', '精简 · 总管可独立完成'],
              ['deep', '深度 · 多人取证与复核'],
            ])}
            {toggle(
              'recommendIndependent',
              '独立初读建议',
              true,
              '深度研究面向全文且首批选材不完整时，使用已有席位推荐独立初读者。',
            )}
            <p className="hint">
              独立初读只看获准原文和中性主题。初读提交后再汇合。每次开工都可修改分工，旧研究按原计划执行。
            </p>
          </>
        )
      case '用量与预算':
        return (
          <>
            {field(
              'limit',
              '每次研究的调用上限',
              <input
                type="number"
                min={1}
                max={5000}
                aria-label="每次研究的调用上限"
                value={values.limit ?? inherited?.limit ?? ''}
                placeholder="首次开工时填写"
                onChange={(e) => change({ limit: e.target.value ? Number(e.target.value) : undefined })}
              />,
              '当前生效　' +
                (effective.limit ? effective.limit + ' 次' : '开工时指定有限上限') +
                '。应用、项目和本次计划取较低值。收尾与成员共用额度。',
            )}
            {field(
              'warnRemaining',
              '剩余额度提醒',
              <input
                aria-label={tr('剩余额度提醒')}
                type="number"
                min={0}
                max={5000}
                value={values.warnRemaining ?? inherited?.warnRemaining ?? 1}
                onChange={(e) => change({ warnRemaining: Number(e.target.value) })}
              />,
              '剩余调用次数达到这一数值时提示。',
            )}
            {w && <Usage wid={w} />}
          </>
        )
      case '成员与协作':
        return (
          <>
            <p className="hint">
              以下为研究分工模型。临时分工在每份研究计划中选择。独立初读与复核要求仍需逐次确认。
            </p>
            {modelPresets && window.misakaDesktop && (
              <ModelPresets
                setup={setup}
                workspaceId={scope === 'project' ? w : ''}
                apply={(roles) => change({ roles: { ...values.roles, ...roles } })}
              />
            )}
            {['last_order', ...setup.sisters].map((id) => (
              <div key={id}>
                {modelChoice(
                  id === 'last_order' ? '总管' : '协作者 ' + id,
                  values.roles?.[id] ?? '',
                  inherited?.roles?.[id] || setup.defaults || '',
                  (model) => {
                    const next = { ...values.roles }
                    if (model) next[id] = model
                    else delete next[id]
                    change({ roles: next })
                  },
                )}
                <p className="hint">
                  {tr('当前生效')}　{id === 'last_order' ? setup.coordinatorModel : setup.sisterModels?.[id]}
                </p>
                {setup.modelCapabilities && (
                  <details className="model-limits">
                    <summary>{id === 'last_order' ? '总管' : id} · 调整模型参数</summary>
                    <GenerationFields
                      label={id + ' '}
                      caps={
                        setup.modelCapabilities[
                          values.roles?.[id] ||
                            inherited?.roles?.[id] ||
                            (id === 'last_order' ? setup.coordinatorModel : setup.sisterModels?.[id]) ||
                            ''
                        ]
                      }
                      value={values.rolesGeneration?.[id]}
                      inherited={{
                        ...inherited?.generationSettings,
                        ...values.generationSettings,
                        ...inherited?.rolesGeneration?.[id],
                      }}
                      onChange={(setting) => {
                        const roles = { ...values.rolesGeneration }
                        if (Object.keys(setting).length) roles[id] = setting
                        else delete roles[id]
                        change({ rolesGeneration: roles })
                      }}
                    />
                  </details>
                )}
              </div>
            ))}
            {source('roles')}
            {setup.modelCapabilities &&
              (['cold', 'review', 'summary'] as const).map((stage) => {
                const label = { cold: '独立初读', review: '复核', summary: '对话压缩摘要' }[stage]
                const base = inherited?.stageModels?.[stage]
                const target =
                  values.stageModels?.[stage] ||
                  base ||
                  (scope === 'project' ? values.model : '') ||
                  setup.defaults ||
                  ''
                return (
                  <div key={stage} className="prefs-field">
                    {modelChoice(
                      label + '模型',
                      values.stageModels?.[stage] ?? '',
                      base || (stage === 'summary' ? '当前对话模型' : '对应成员'),
                      (model) => {
                        const list = { ...values.stageModels }
                        if (model) list[stage] = model
                        else delete list[stage]
                        change({ stageModels: list })
                      },
                    )}
                    <details className="model-limits">
                      <summary>{label} · 上下文与推理</summary>
                      <GenerationFields
                        label={label + ' '}
                        caps={setup.modelCapabilities?.[target]}
                        inherited={inherited?.stageGeneration?.[stage]}
                        value={values.stageGeneration?.[stage]}
                        onChange={(spec) => {
                          const list = { ...values.stageGeneration }
                          if (Object.keys(spec).length) list[stage] = spec
                          else delete list[stage]
                          change({ stageGeneration: list })
                        }}
                      />
                    </details>
                    {stage === 'summary' && (
                      <p className="hint">
                        对话触发上下文压缩时，摘要模型可收到历史消息和曾授权的材料。摘要单独设定窗口与推理强度。
                      </p>
                    )}
                  </div>
                )
              })}
            <AddMember reload={reload} />
          </>
        )
      case '材料与隐私':
        return (
          <>
            {toggle(
              'localOnly',
              '仅在本机阅读',
              false,
              '禁止此范围内新的模型对话和正式研究，仍可阅读、检索、写私注和练习。',
            )}
            {setup.modelCapabilities &&
              field(
                'allowedLocalModel',
                '允许指定本机模型处理',
                <select
                  aria-label="允许指定本机模型处理"
                  disabled={!!(values.localOnly || inherited?.localOnly || inherited?.allowedLocalModel)}
                  value={values.allowedLocalModel || inherited?.allowedLocalModel || ''}
                  onChange={(e) => change({ allowedLocalModel: e.target.value })}
                >
                  <option value="">不限定模型 · 仍须授权材料</option>
                  {models
                    .filter((ref) => setup.modelCapabilities?.[ref]?.isLocal)
                    .map((ref) => (
                      <option key={ref} value={ref}>
                        {setup.providers.find((p) => ref.startsWith(p.id + '/'))?.name} ·{' '}
                        {ref.slice(ref.indexOf('/') + 1)} · {setup.modelCapabilities?.[ref]?.endpoint}
                      </option>
                    ))}
                </select>,
                '先添加并接入使用 127.0.0.1 或 [::1] 的兼容服务。选定后仅允许该接收地址和模型，成员和摘要也受限制。标为仅本机阅读的材料始终不会发送。',
              )}
            <p className="explain">
              {tr('生效状态')}　
              {effective.localOnly
                ? '仅本机阅读'
                : effective.allowedLocalModel
                  ? '仅指定本机模型 · ' + modelLabel(setup, effective.allowedLocalModel)
                  : '模型调用前仍需按材料授权'}
            </p>
            <p className="hint">
              单份文献可在“原文与共读”中撤回授权。已发出的内容无法收回。未选批注与私人问题不随计划发送。扫描件请先在本机添加文字层。
            </p>
          </>
        )
      case '阅读与写作':
        return (
          <>
            {choice('readingSize', '原文字号', 'regular', [
              ['compact', '紧凑'],
              ['regular', '标准'],
              ['large', '大字'],
            ])}
            {choice('readingFont', '原文字体', 'serif', [
              ['serif', '宋体 / 衬线'],
              ['sans', '与界面一致'],
            ])}
            {choice('textWidth', '正文行宽', 'regular', [
              ['compact', '窄'],
              ['regular', '标准'],
              ['wide', '宽'],
            ])}
            <p className="hint">
              工作暂存、保存版本和采用稿件相互独立。Word 副本使用你选择的稿件版本，未核对的地方会保留提示。
            </p>
          </>
        )
      case '插件与连接':
        return (
          <>
            <p className="explain">浏览精选研究方法、管理版本，或从本机 Zotero 选择文献。</p>
            <button className="secondary" onClick={() => canSwitch() && onMarketplace()}>
              {tr('打开插件市场')}
            </button>
          </>
        )
      case '上下文与记忆':
        return (
          <>
            {field(
              'terms',
              '术语与约定',
              <textarea
                aria-label={tr('术语与约定')}
                value={values.terms ?? inherited?.terms ?? ''}
                maxLength={4000}
                onChange={(e) => change({ terms: e.target.value })}
                placeholder="例如本文里的“户”只指在册户。"
              />,
              '供本人查阅，不自动交给模型或独立初读者。请仅把本轮需要的内容复制到问题中。',
            )}
            <button
              className="secondary"
              onClick={() =>
                void navigator.clipboard.writeText(effective.terms).then(
                  () => notice('已复制生效的术语与约定'),
                  () => warn('无法复制，请手动选择文字。'),
                )
              }
              disabled={!effective.terms}
            >
              {tr('复制当前约定')}
            </button>
            <p className="hint">
              研究记录中可核对实际发送的页段与用量。回到旧研究、查看历史或重读原文不会自动共享新批注。
            </p>
          </>
        )
      case '数据与维护':
        return (
          <>
            {setup.supportsMigration && <HistoryImport key={w} workspace={w} />}
            <DesktopUpdates locale={language} />
            <DataTools setup={setup} reload={reload} />
          </>
        )
      case '外观与快捷键':
        return (
          <>
            <button className="secondary" onClick={() => canSwitch() && onAppearance()}>
              主题与界面字号
            </button>
            {choice('sendKey', '对话发送键', 'enter', [
              ['enter', 'Enter 发送'],
              ['modified', 'Ctrl / ⌘ + Enter 发送'],
            ])}
            <p className="hint">Shift + Enter 换行　·　Ctrl / ⌘ + K 搜索　·　Esc 关闭窗口</p>
          </>
        )
    }
  }
  return (
    <Dialog title={tr('设置')} close={() => canSwitch() && close()} wide>
      <div className="prefs-center">
        <aside>
          <label className="prefs-query">
            <Search />
            <input
              aria-label={tr('搜索设置')}
              type="search"
              value={query}
              onChange={(e) => search(e.target.value)}
              placeholder={tr('搜索设置')}
            />
          </label>
          <div className="prefs-nav">
            {visible.map(([title, Icon]) => (
              <button
                key={title}
                aria-current={title === current ? 'page' : undefined}
                onClick={() => select(title)}
              >
                <Icon />
                {tr(title)}
              </button>
            ))}
          </div>
        </aside>
        <div className="prefs-main">
          <header>
            <h3>{tr(current || '没有匹配的设置')}</h3>
            {w && (
              <div className="prefs-scope">
                {(['app', 'project'] as const).map((s) => (
                  <button
                    key={s}
                    aria-pressed={scope === s}
                    onClick={() => {
                      if (scope !== s && canSwitch()) {
                        choose(s)
                        edit(undefined)
                        warn('')
                      }
                    }}
                  >
                    {tr(s === 'app' ? '应用' : '项目')}
                  </button>
                ))}
              </div>
            )}
          </header>
          <div className="prefs-caption">
            {!w
              ? '应用默认值 · 创建或打开项目后，可单独调整项目设置'
              : scope === 'app'
                ? '应用默认值 · 生效于未覆盖的项目'
                : '项目 · ' + projectName}
          </div>
          <fieldset disabled={busy} className="prefs-pane">
            {pane()}
          </fieldset>
          {problem && <Alert text={problem} />}
          {draft && (
            <div className="prefs-footer">
              <button
                className="text-btn"
                disabled={busy}
                onClick={() => {
                  edit(undefined)
                  warn('')
                  void reload()
                }}
              >
                放弃修改并刷新
              </button>
              <button className="primary" disabled={busy} onClick={() => void save()}>
                {scope === 'app' ? '保存应用偏好' : '保存项目偏好'}
              </button>
            </div>
          )}
        </div>
      </div>
    </Dialog>
  )
}
