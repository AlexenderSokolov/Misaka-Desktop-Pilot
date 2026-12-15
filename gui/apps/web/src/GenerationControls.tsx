import { tr, locale } from './locale'
import { useState } from 'react'
import { api, err, type Setup, type Generation, type ModelCapability, type ContextUsage } from './api'
import { Dialog } from './Panels'
import './generation.css'

const names: Record<string, string> = {
  auto: '自动',
  off: '关闭',
  minimal: '最小',
  low: '低',
  medium: '中',
  high: '高',
  xhigh: '极高',
  max: '最高',
}
export function profileText(config: Generation) {
  return (
    '窗口 ' +
    (config.contextWindow?.toLocaleString() ?? '自动') +
    ' · 输出 ' +
    (config.maxOutput?.toLocaleString() ?? '自动') +
    ' · 推理 ' +
    names[config.reasoning || 'auto']
  )
}

export function generationIssue(caps: ModelCapability | undefined, config: Generation) {
  if (!caps) return '未取得模型能力，请刷新设置。'
  if (caps.supportsMaxOutputTokens === false && config.maxOutput != null)
    return locale() === 'ja'
      ? 'このプランでは出力上限を指定できません。'
      : locale() === 'en'
        ? 'This plan does not accept a strict output limit.'
        : '该订阅不支持严格输出上限，请先清空原值。'
  if (config.reasoning && config.reasoning !== 'auto' && !caps.levels.includes(config.reasoning))
    return '该模型不支持已选的推理强度，请重新选择。'
  const window = config.contextWindow ?? caps.contextWindow
  if (window > caps.contextWindow || window < 1024 || !Number.isInteger(window))
    return '请在 1,024 和模型声明的上限之间选择窗口。'
  if (
    config.maxOutput != null &&
    (!Number.isInteger(config.maxOutput) ||
      config.maxOutput < 1 ||
      config.maxOutput > caps.maxOutput ||
      config.maxOutput >= window)
  )
    return '最大输出应低于窗口并符合模型上限。'
  return ''
}

type Props = {
  caps?: ModelCapability
  inherited?: Generation
  value?: Generation
  onChange: (v: Generation) => void
  label?: string
}

export function GenerationFields({ caps, inherited, value = {}, onChange, label = '' }: Props) {
  const spec = { ...inherited, ...value }
  const reserveOnly = caps?.supportsMaxOutputTokens === false
  const outputLabel = reserveOnly
    ? locale() === 'ja'
      ? '出力の予約'
      : locale() === 'en'
        ? 'Output reserve'
        : '输出预留'
    : tr('最大输出')
  const issue = generationIssue(caps, spec)
  return (
    <div className="model-limits">
      <div className="model-grid">
        <label>
          {tr('上下文窗口')}
          <input
            type="text"
            inputMode="numeric"
            aria-label={label + '上下文窗口'}
            placeholder={'自动 · ' + (caps?.contextWindow.toLocaleString() ?? '未知')}
            value={spec.contextWindow ?? ''}
            onChange={(e) => {
              if (/^\d*$/.test(e.target.value))
                onChange({ ...value, contextWindow: e.target.value ? +e.target.value : null })
            }}
          />
        </label>
        <label>
          {outputLabel}
          <input
            type="text"
            inputMode="numeric"
            aria-label={label + outputLabel}
            disabled={reserveOnly && spec.maxOutput == null}
            placeholder={
              reserveOnly ? '自动预留' : '自动 · 上限 ' + (caps?.maxOutput.toLocaleString() ?? '未知')
            }
            value={spec.maxOutput ?? ''}
            onChange={(e) => {
              if (/^\d*$/.test(e.target.value))
                onChange({ ...value, maxOutput: e.target.value ? +e.target.value : null })
            }}
          />
        </label>
        <label>
          {tr('推理强度')}
          <select
            aria-label={label + '推理强度'}
            value={spec.reasoning ?? 'auto'}
            onChange={(e) => onChange({ ...value, reasoning: e.target.value })}
          >
            <option value="auto">{tr('自动')}</option>
            {spec.reasoning && spec.reasoning !== 'auto' && !caps?.levels.includes(spec.reasoning) && (
              <option value={spec.reasoning} disabled>
                {names[spec.reasoning]} · 不支持
              </option>
            )}
            {caps?.levels.map((level) => (
              <option key={level} value={level}>
                {names[level]}
              </option>
            ))}
          </select>
        </label>
      </div>
      {caps && (
        <div className="window-presets" role="group" aria-label={label + '窗口预设'}>
          <button
            type="button"
            aria-pressed={spec.contextWindow == null}
            onClick={() => onChange({ ...value, contextWindow: null })}
          >
            {tr('自动窗口')}
          </button>
          {[8, 16, 32, 64, 128, 256]
            .filter((size) => size * 1024 <= caps.contextWindow)
            .map((size) => (
              <button
                type="button"
                aria-pressed={spec.contextWindow === size * 1024}
                key={size}
                onClick={() => onChange({ ...value, contextWindow: size * 1024 })}
              >
                {size}K
              </button>
            ))}
        </div>
      )}
      {caps && (
        <p className="hint">
          {reserveOnly
            ? locale() === 'ja'
              ? '出力は予約のみです。上限は保証されません。'
              : locale() === 'en'
                ? 'Output space is reserved locally. No enforced output limit.'
                : 'ChatGPT 订阅只预留上下文空间，服务端不支持强制限制输出。需清空已有上限才能发送。'
            : tr('模型上限')}
          　{tr('窗口')} {caps.contextWindow.toLocaleString()} · {outputLabel}{' '}
          {caps.maxOutput.toLocaleString()}{' '}
          token。留空自动分配。窗口含输入、工具与预留输出，实际送入可能更少。
        </p>
      )}
      {caps && caps.levels.length === 1 && caps.levels[0] === 'off' && (
        <p className="hint">该模型未声明可调推理档位。</p>
      )}
      {issue && <p role="alert">{issue}</p>}
      {Object.keys(value).length > 0 && (
        <button type="button" className="text-btn" onClick={() => onChange({})}>
          {tr('恢复继承值')}
        </button>
      )}
    </div>
  )
}

export function QuickControls({
  setup,
  value,
  onChange,
}: {
  setup: Setup
  value: Generation
  onChange: (v: Generation) => void
}) {
  const [shown, show] = useState(false)
  const [draft, edit] = useState<Generation>({})
  const caps = setup.modelCapabilities?.[setup.provider + '/' + setup.model]
  const base = setup.preferences?.generationSettings
  if (!caps) return null
  return (
    <>
      <button
        type="button"
        title={profileText({ ...base, ...value })}
        onClick={() => {
          edit(value)
          show(true)
        }}
      >
        {tr('本次参数')}
        {Object.keys(value).length > 0 ? ' · 已调整' : ''}
      </button>
      {shown && (
        <Dialog title={tr('本次模型参数')} close={() => show(false)}>
          <p>
            {setup.model} · {caps.endpoint}
          </p>
          <p className="hint">只用于这次对话发送及其后续请求，下一次输入恢复默认。</p>
          <GenerationFields caps={caps} value={draft} inherited={base} onChange={edit} />
          <div className="foot">
            <button className="secondary" onClick={() => show(false)}>
              {tr('取消')}
            </button>
            <button
              className="primary"
              disabled={!!generationIssue(caps, { ...base, ...draft })}
              onClick={() => {
                onChange(draft)
                show(false)
              }}
            >
              {tr('用于本次')}
            </button>
          </div>
        </Dialog>
      )}
    </>
  )
}

export function UsageLine({ value: r }: { value: ContextUsage }) {
  return (
    <details className="model-usage">
      <summary>
        {r.purpose === 'summary' ? '摘要 · ' : ''}
        {r.model ? r.model + ' · ' : ''}
        {tr('窗口')} {r.contextWindow?.toLocaleString() ?? '未知'} · 估算输入{' '}
        {r.estimatedInput?.toLocaleString() ?? '未知'} ·{' '}
        {r.wireOutput == null ? tr('输出预留') : tr('最大输出')} {r.maxOutput ?? '未知'}
      </summary>
      <p>
        {r.methods?.map((m) => (
          <span key={m.id}>
            {tr('研究方法')} · {m.id} · {m.version} · {m.digest.slice(0, 10)}
            <br />
          </span>
        ))}
        {r.breakdown && (
          <>
            估算构成　系统 {r.breakdown.system} · 工具 {r.breakdown.tools} · 前文 {r.breakdown.history} ·
            本轮消息 {r.breakdown.latest} token
            <br />
          </>
        )}
        {tr('所选推理')} {names[r.requested] ?? '自动'} · 适配器 {names[r.reasoning] ?? '自动'} · 请求字段{' '}
        {r.wireReasoning ?? '未明确'} · 请求输出上限 {r.wireOutput ?? '未报告'}
      </p>
      <p>
        服务方回执　输入 {r.reportedInput ?? '未知'} · 缓存读取 {r.reportedCacheRead ?? '未知'} · 输出{' '}
        {r.reportedOutput ?? '未知'}（其中推理 {r.reportedReasoning ?? '未知'}）
      </p>
    </details>
  )
}

export function CompatibleService({
  setup,
  reload,
  select,
}: {
  setup: Setup
  reload: () => Promise<void>
  select: (id: string) => void
}) {
  const [form, edit] = useState({
    name: '',
    baseUrl: '',
    model: '',
    contextWindow: 32768,
    maxOutput: 4096,
    supportsEffort: false,
    localWithoutKey: false,
  })
  const [busy, wait] = useState(false)
  const [status, show] = useState('')
  const local = /^http[s]?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?=[:/]|$)/i.test(form.baseUrl)
  async function change(provider?: string) {
    if (busy) return
    if (provider && !window.confirm('从可选服务中移除这项配置？依赖它的项目与计划需要重新选择模型。')) return
    wait(true)
    try {
      const result = await api.post<{ provider?: string }>(
        '/setup/compatible',
        provider ? { action: 'remove', provider } : { action: 'register', destination: form },
      )
      await reload()
      if (result.provider) select(result.provider)
      show(provider ? '已移除配置。' : '已添加配置。请核对接收地址，在模型与服务中验证后保存。')
    } catch (e) {
      show(err(e))
    } finally {
      wait(false)
    }
  }
  return (
    <details className="model-limits">
      <summary>添加或管理 OpenAI 兼容服务</summary>
      <p className="hint">
        在本机登记服务。更换地址或型号请另建配置，原密钥不会转移。仅限 HTTPS 或本机地址。
      </p>
      <label>
        {tr('服务名称')}
        <input value={form.name} onChange={(e) => edit({ ...form, name: e.target.value })} />
      </label>
      <label>
        {tr('接收地址')}
        <input
          placeholder="https://…/v1"
          value={form.baseUrl}
          onChange={(e) => edit({ ...form, baseUrl: e.target.value, localWithoutKey: false })}
        />
      </label>
      <label>
        {tr('模型标识')}
        <input value={form.model} onChange={(e) => edit({ ...form, model: e.target.value })} />
      </label>
      <div className="model-grid">
        <label>
          {tr('模型窗口上限')}
          <input
            type="number"
            min={1024}
            value={form.contextWindow}
            onChange={(e) => edit({ ...form, contextWindow: +e.target.value })}
          />
        </label>
        <label>
          {tr('输出上限')}
          <input
            type="number"
            min={1}
            value={form.maxOutput}
            onChange={(e) => edit({ ...form, maxOutput: +e.target.value })}
          />
        </label>
      </div>
      <label>
        <input
          type="checkbox"
          checked={form.supportsEffort}
          onChange={(e) => edit({ ...form, supportsEffort: e.target.checked })}
        />{' '}
        服务支持 reasoning_effort 的低、中、高三档
      </label>
      {local && (
        <label>
          <input
            type="checkbox"
            checked={form.localWithoutKey}
            onChange={(e) => edit({ ...form, localWithoutKey: e.target.checked })}
          />{' '}
          本机服务无需密钥
        </label>
      )}
      <button
        type="button"
        className="secondary"
        disabled={
          busy || !form.name.trim() || !form.baseUrl || !form.model || form.contextWindow <= form.maxOutput
        }
        onClick={() => void change()}
      >
        {tr('添加服务')}
      </button>
      {setup.providers
        .filter((p) => /^desktop-[0-9a-f]{24}$/.test(p.id))
        .map((p) => (
          <p key={p.id}>
            {p.name} · {p.models[0]} · {setup.modelCapabilities?.[p.id + '/' + p.models[0]]?.endpoint}
            <button type="button" className="text-btn" disabled={busy} onClick={() => void change(p.id)}>
              {tr('移除服务')}
            </button>
          </p>
        ))}
      {status && <p role="status">{status}</p>}
    </details>
  )
}
