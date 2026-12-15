import { useEffect, useState } from 'react'
import { api, err, modelLabel, type Setup } from './api'
import { useLocale } from './locale'
import { Alert } from './Panels'

type Slot = { model: string; enabled: boolean; original?: number }
type Preset = { name: string; aggregator: string; advisors: Slot[]; enabled: boolean }
type Saved = { revision: string; default: string; presets: Preset[] }
type Props = { setup: Setup; workspaceId: string; apply: (roles: Record<string, string>) => void }
const path = '/setup/model-presets'

export function ModelPresets({ setup, workspaceId, apply }: Props) {
  const language = useLocale()
  const t = (zh: string, en: string, ja: string) => (language === 'ja' ? ja : language === 'en' ? en : zh)
  const [saved, setSaved] = useState<Saved>()
  const [item, set] = useState<Preset>()
  const [adding, add] = useState(false)
  const [dirty, change] = useState(false)
  const [message, notify] = useState('')
  const [error, fail] = useState('')
  const [busy, wait] = useState(false)
  const [members, assign] = useState<string[]>([])
  const choices = setup.providers
    .filter((p) => p.id.toLowerCase() !== 'moa')
    .flatMap((p) => p.models.map((m) => p.id + '/' + m))
  const enabled = item?.advisors.filter((a) => a.enabled) || []
  const ready =
    !!workspaceId &&
    !!item?.enabled &&
    enabled.length === members.length &&
    members.every((m) => setup.sisters.includes(m)) &&
    new Set(members).size === members.length
  const pick = (preset: Preset) => {
    set(preset)
    add(false)
    change(false)
    notify('')
    fail('')
    assign(preset.advisors.filter((a) => a.enabled).map((_, i) => setup.sisters[i] || ''))
  }
  function accept(data: Saved, name?: string) {
    setSaved(data)
    const selected = data.presets.find((p) => p.name === (name || data.default)) || data.presets[0]
    if (selected) pick(selected)
  }
  useEffect(() => {
    const controller = new AbortController()
    api
      .get<Saved>(path, controller.signal)
      .then((s) => {
        if (!controller.signal.aborted) accept(s)
      })
      .catch((e) => {
        if (!controller.signal.aborted) fail(err(e))
      })
    return () => controller.abort()
  }, [workspaceId])
  async function submit(action: 'edit' | 'create' | 'prepare' | 'default' | 'refresh') {
    if (busy) return
    wait(true)
    fail('')
    notify('')
    try {
      if (action === 'refresh') {
        accept(await api.get<Saved>(path))
        return
      }
      if (!saved || !item) return
      const req = { action, revision: saved.revision, name: item.name.trim() }
      if (action === 'prepare') {
        const result = await api.post<{ roles: Record<string, string> }>(path, {
          ...req,
          workspaceId,
          members,
        })
        apply(result.roles)
        notify(
          t(
            '已填入成员模型草稿。核对后保存项目设置。',
            'Added to the role draft. Review and save project settings.',
            '担当モデルの下書きに反映しました。確認後にプロジェクト設定を保存してください。',
          ),
        )
      } else {
        const data = await api.post<Saved>(
          path,
          action === 'default' ? req : { ...req, aggregator: item.aggregator, advisors: item.advisors },
        )
        accept(data, req.name)
        notify(t('本机组合已保存。', 'Preset saved locally.', '端末に保存しました。'))
      }
    } catch (e) {
      fail(err(e))
    } finally {
      wait(false)
    }
  }
  function edit(next: Preset) {
    set(next)
    change(true)
    notify('')
    fail('')
  }
  function modelSelect(label: string, value: string, onChange: (ref: string) => void) {
    return (
      <label>
        {label}
        <select value={value} aria-label={label} onChange={(e) => onChange(e.target.value)}>
          <option value="">{t('选择模型', 'Choose model', 'モデルを選択')}</option>
          {value && !choices.includes(value) && (
            <option value={value} disabled>
              {modelLabel(setup, value)} · {t('不可用', 'Unavailable', '利用不可')}
            </option>
          )}
          {choices.map((ref) => (
            <option key={ref} value={ref}>
              {modelLabel(setup, ref)}
            </option>
          ))}
        </select>
      </label>
    )
  }
  return (
    <details className="tool-box">
      <summary>{t('多模型组合（MoA）', 'Model presets (MoA)', '複数モデルの組み合わせ（MoA）')}</summary>
      <p className="hint">
        {t(
          '组合保存在本机账户。设为默认只影响 MoA 选择，不改默认对话模型。应用到项目时只填入模型分工草稿，不发请求。',
          'Presets belong to this device. The MoA default does not change the chat model. Applying fills a role draft without sending requests.',
          '端末に保存します。MoA の既定値は対話モデルを変更しません。プロジェクトには担当モデルの下書きだけを反映し、送信しません。',
        )}
      </p>
      <fieldset className="tool-box" disabled={busy}>
        {item && saved && (
          <>
            <div className="desk-line">
              <select
                aria-label={t('切换组合', 'Choose preset', '組み合わせの選択')}
                value={adding ? '' : item.name}
                disabled={dirty}
                onChange={(e) => {
                  const found = saved.presets.find((p) => p.name === e.target.value)
                  if (found) pick(found)
                }}
              >
                {adding && <option value="">{t('新建组合', 'New preset', '新規作成')}</option>}
                {saved.presets.map((p) => (
                  <option value={p.name} key={p.name}>
                    {p.name === saved.default ? '★ ' : ''}
                    {p.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="secondary"
                disabled={dirty}
                onClick={() => {
                  add(true)
                  edit({ name: '', aggregator: '', enabled: true, advisors: [{ enabled: true, model: '' }] })
                }}
              >
                {t('新建组合', 'New preset', '新規作成')}
              </button>
              <button
                type="button"
                className="secondary"
                disabled={dirty || !item.enabled || item.name === saved.default}
                onClick={() => void submit('default')}
              >
                {t('设为 MoA 默认', 'Set as MoA default', 'MoA の既定に設定')}
              </button>
            </div>
            {adding && (
              <label>
                {t('组合名', 'Preset name', '組み合わせ名')}
                <input
                  maxLength={100}
                  value={item.name}
                  onChange={(e) => edit({ ...item, name: e.target.value })}
                />
              </label>
            )}
            {modelSelect(
              t('汇总模型 → 总管', 'Aggregator → Coordinator', '集約モデル → 総括'),
              item.aggregator,
              (aggregator) => edit({ ...item, aggregator }),
            )}
            {item.advisors.map((a, i) => {
              const label = t('顾问', 'Advisor', '助言者') + ' ' + (i + 1)
              function update(delta: Partial<Slot>) {
                if (item)
                  edit({
                    ...item,
                    advisors: item.advisors.map((row, j) => (j === i ? { ...row, ...delta } : row)),
                  })
              }
              return (
                <div className="desk-line" key={i}>
                  {modelSelect(label, a.model, (model) => update({ model }))}
                  <label className="tool-tick">
                    <input
                      type="checkbox"
                      checked={a.enabled}
                      onChange={(e) => update({ enabled: e.target.checked })}
                    />
                    {t('启用', 'Enabled', '有効')}
                  </label>
                  <button
                    type="button"
                    className="text-btn"
                    disabled={item.advisors.length === 1}
                    onClick={() => edit({ ...item, advisors: item.advisors.filter((_, j) => j !== i) })}
                  >
                    {t('移除顾问', 'Remove advisor', '助言者を外す')}
                  </button>
                </div>
              )
            })}
            <div className="desk-line">
              <button
                type="button"
                className="secondary"
                disabled={item.advisors.length >= 99}
                onClick={() => edit({ ...item, advisors: [...item.advisors, { enabled: true, model: '' }] })}
              >
                {t('添加顾问', 'Add advisor', '助言者を追加')}
              </button>
              <button
                type="button"
                className="primary"
                disabled={
                  !dirty || !item.aggregator || !item.name.trim() || item.advisors.some((a) => !a.model)
                }
                onClick={() => void submit(adding ? 'create' : 'edit')}
              >
                {t('保存本机组合', 'Save preset', '組み合わせを保存')}
              </button>
            </div>
            {!dirty && workspaceId && (
              <>
                {enabled.map((a, i) => (
                  <label key={i}>
                    {modelLabel(setup, a.model)} →{' '}
                    <select
                      aria-label={t('指派顾问', 'Assign advisor', '助言担当') + ' ' + (i + 1)}
                      value={members[i] || ''}
                      onChange={(e) => assign(members.map((m, j) => (i === j ? e.target.value : m)))}
                    >
                      <option value="">{t('选择协作者', 'Choose member', '担当を選択')}</option>
                      {setup.sisters.map((name) => (
                        <option key={name} value={name}>
                          {name}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
                {!ready && (
                  <p className="hint">
                    {t(
                      '请为每个启用的顾问选择不同的协作者。',
                      'Choose a different member for each active advisor.',
                      '有効な助言者には別々の担当を選択してください。',
                    )}
                  </p>
                )}
                <button
                  type="button"
                  className="secondary"
                  disabled={!ready}
                  onClick={() => void submit('prepare')}
                >
                  {t('填入项目分工草稿', 'Fill project role draft', '担当の下書きに反映')}
                </button>
              </>
            )}
          </>
        )}
        <button type="button" className="text-btn" onClick={() => void submit('refresh')}>
          {dirty
            ? t('放弃组合修改并重读', 'Discard preset edits and reload', '変更を破棄して再読み込み')
            : t('重读组合', 'Reload presets', '再読み込み')}
        </button>
      </fieldset>
      {error && <Alert text={error} />}
      {message && <p role="status">{message}</p>}
    </details>
  )
}
