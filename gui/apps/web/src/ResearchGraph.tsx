import { useRef, useState } from 'react'
import {
  api,
  err,
  id,
  paths,
  refresh,
  url,
  ServiceError,
  type Receipt,
  type Setup,
  type Study,
  type Material,
} from './api'
import { getState, persistPending, writeState } from './recovery'
import { Dialog } from './Panels'
import { useLocale } from './locale'

type Preview = {
  models: { model: string; sisterModels: Record<string, string> }
  excerpt: string
  digest: string
  maxCalls: number
}
export function ResearchGraph({
  w,
  setup,
  materials,
  question,
  close,
  open,
  team,
}: {
  w: string
  setup: Setup
  materials: Material[]
  question: string
  close: () => void
  open: (run: string) => void
  team: () => void
}) {
  const key = 'research:' + w
  const [text, edit] = useState(question)
  const [limits, set] = useState({
    maxDepth: 1,
    maxNodes: 3,
    parallel: 1,
    sisterParallel: 2,
    maxCalls: setup.preferences?.limit ?? 0,
  })
  const [preview, show] = useState<Preview>()
  const [busy, wait] = useState(false)
  const lock = useRef(false)
  const [problem, warn] = useState('')
  const [requestId, request] = useState(id)
  const lang = useLocale()
  const t = (cn: string, en: string, ja: string) => (lang === 'ja' ? ja : lang === 'en' ? en : cn)
  const labels = [
    ['maxNodes', t('最多节点', 'Node limit', '最大ノード数'), 30],
    ['maxDepth', t('最大深度', 'Max depth', '最大深度'), 5],
    ['parallel', t('并行分支', 'Parallel branches', '並列分岐数'), 4],
    ['sisterParallel', t('成员并发', 'Parallel members', '並列メンバー数'), 4],
    [
      'maxCalls',
      t('最多模型请求', 'Model call limit', '呼び出し上限'),
      Math.min(5000, setup.preferences?.limit ?? 5000),
    ],
  ] as const
  const valid =
    !!materials.length &&
    text.trim().length > 1 &&
    labels.every(([k, , max]) => Number.isInteger(limits[k]) && limits[k] >= 1 && limits[k] <= max)
  async function confirm() {
    if (busy || lock.current || !valid) return
    lock.current = true
    wait(true)
    warn('')
    const body = {
      question: text,
      workspaceId: w,
      sourceIds: materials.map((m) => m.id),
      requestId,
      ...limits,
    }
    try {
      if (!preview) {
        show(await api.post<Preview>('/research/runs/preview', body))
        return
      }
      if (getState(key)) throw Error('请先核对上一次研究的启动回执。')
      await persistPending(key, requestId)
      let rid: string | undefined
      try {
        rid = (
          await api.post<Study>('/research/runs', {
            ...body,
            expectedModels: preview.models,
            previewDigest: preview.digest,
          })
        ).id
      } catch (e) {
        if (e instanceof ServiceError && e.status < 500) {
          writeState(key, '')
          show(undefined)
          request(id())
          throw e
        }
        const receipt = await api.get<Receipt>('/receipts/' + url(requestId))
        if (receipt.status === 'completed') rid = receipt.runId
      }
      if (!rid) throw Error('启动结果未确认，请查看研究历史，不会重复发送。')
      writeState(key, '')
      await refresh(paths.studies(w))
      open(rid)
    } catch (e) {
      warn(err(e))
    } finally {
      lock.current = false
      wait(false)
    }
  }
  return (
    <Dialog
      title={t('多分支研究与并行复核', 'Research graph and parallel review', '分岐調査と並列レビュー')}
      close={close}
      wide
    >
      <div className="issue-form">
        <p>
          {t(
            '使用原生研究流程。仅交接下方摘录，不传私注。总管与已配置的协作者可以参与，分支计划另行审批。',
            'Only the excerpts below go to the native workflow. All listed roles may take part. Branch plans require approval.',
            '表示された抜粋のみを調査に渡します。表示された担当者が参加でき、分岐計画は別途承認します。',
          )}
        </p>
        <p>{materials.map((m) => m.name).join(' · ')}</p>
        <fieldset disabled={busy || !!preview}>
          <label>
            {t('研究问题', 'Question', '調査課題')}
            <textarea rows={3} value={text} maxLength={4000} onChange={(e) => edit(e.target.value)} />
          </label>
          <div className="graph-parameters">
            {labels.map(([k, name, max]) => (
              <label key={k}>
                {name}
                <input
                  type="number"
                  min={1}
                  max={max}
                  placeholder={'1 – ' + max}
                  value={limits[k] || ''}
                  onChange={(e) => set({ ...limits, [k]: +e.target.value })}
                />
              </label>
            ))}
          </div>
        </fieldset>
        {!setup.sisters.length && (
          <button className="secondary" onClick={team}>
            {t('添加协作者', 'Add a member', 'メンバーを追加')}
          </button>
        )}
        {preview && (
          <>
            <b>
              {preview.models.model} · {preview.maxCalls} {t('次调用上限', 'calls at most', '回まで')}
            </b>
            {Object.entries(preview.models.sisterModels).map(([role, m]) => (
              <span key={role}>
                {role} · {m}
              </span>
            ))}
            <pre className="vault-note">{preview.excerpt}</pre>
          </>
        )}
        {problem && <p role="alert">{problem}</p>}
        <div className="foot">
          {preview && (
            <button
              disabled={busy}
              className="secondary"
              onClick={() => {
                show(undefined)
                request(id())
              }}
            >
              {t('修改', 'Edit', '修正')}
            </button>
          )}
          <button className="primary" disabled={!valid || busy || !setup.sisters.length} onClick={confirm}>
            {preview
              ? t('确认发起研究', 'Start research', '調査開始を承認')
              : t('预览实际摘录', 'Preview excerpts', '抜粋を確認')}
          </button>
        </div>
      </div>
    </Dialog>
  )
}
