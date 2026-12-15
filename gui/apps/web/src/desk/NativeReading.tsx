import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Network, BookOpen } from 'lucide-react'
import { api, cache, err, id, url, useGet, type Material } from '../api'
import { useLocale } from '../locale'
import { pageList, type Grant } from './service'
import { acceptable, size } from './Materials'
import { useCopy } from './Copies'
import './native-reading.css'

const methods = {
  overview: ['快速了解', 'Overview', '概観'],
  reconstruct: ['梳理论证', 'Reconstruct the argument', '論証をたどる'],
  presuppose: ['追问前提', 'Examine assumptions', '前提を問う'],
  transform: ['换角度', 'Change perspective', '視点を変える'],
  compare: ['对照', 'Compare', '比較'],
  translate: ['理论转译', 'Translate between theories', '理論間の翻訳'],
  reread: ['重读', 'Reread', '再読'],
  generate: ['继续提问', 'Develop questions', '問いを広げる'],
} as const
type Method = keyof typeof methods
type Point = {
  id: string
  parents: string[]
  lens?: string
  question: string
  summary: string
  questions: string[]
  concepts: { term: string; note: string }[]
  sections: {
    action: Method
    mode: string
    model: string
    at: string
    text: string
    pending: number
    quotes: { material: number; page: number; quote: string }[]
  }[]
}
type Graph = {
  id: string
  revision: number
  question: string
  current: string
  nodes: Point[]
  busy: boolean
  used: number
  limit: number
  materials: Grant[]
  blocked: boolean
  operations: {
    method: Method
    requestId: string
    status: string
    model: string
    at: string
    detail?: string
    receipts: { status: string; tokens?: number; node: string }[]
  }[]
}
type Preview = {
  model: string
  approval: string
  prior: string[]
  calls: number
  config: { endpoint: string; contextWindow: number; reasoning: string }
}
export type ReadingOptions = {
  action?: string
  question?: string
  sourceIds?: string[]
  model: string
  plan: (q: string, materials: Grant[]) => void
}
type Props = {
  w: string
  doc: Material
  documents: Material[]
  page: number
  blocked: string[]
  read: (sid: string, n: number) => void
  options: ReadingOptions
}
const readingStatus: Record<string, string[]> = {
  running: ['研读中', 'Reading', '精読中'],
  completed: ['完成', 'Completed', '完了'],
  interrupted: ['已中断', 'Interrupted', '中断'],
  partial: ['部分完成', 'Partial', '一部完了'],
  stopped: ['已停止', 'Stopped', '停止済み'],
  unknown: ['用量未知', 'Unknown usage', '使用量不明'],
  confirmed: ['已回执', 'Confirmed', '確認済み'],
  unsent: ['未发出', 'Not sent', '未送信'],
  incomplete: ['回复不完整', 'Incomplete', '返信未完了'],
  reserved: ['已预留', 'Reserved', '予約済み'],
}
function useWords() {
  const lang = useLocale()
  const at = lang === 'en' ? 1 : lang === 'ja' ? 2 : 0
  return {
    t: (cn: string, en: string, ja: string) => [cn, en, ja][at],
    status: (s: string) => readingStatus[s]?.[at] ?? s,
    date: (iso: string) => new Date(iso).toLocaleString(lang, { dateStyle: 'short', timeStyle: 'short' }),
    label: (m: Method) => methods[m]?.[at] ?? m,
  }
}

function MapView({
  graph,
  current,
  choose,
}: {
  graph: Graph
  current: Point
  choose: (node: string) => void
}) {
  const { t, label, status, date } = useWords()
  const [map, show] = useState(true)
  const columns: number[] = []
  const cells = new Map<string, { col: number; row: number }>()
  for (const node of graph.nodes) {
    const col = node.parents.reduce((n, id) => Math.max(n, (cells.get(id)?.col ?? 0) + 1), 0)
    const row = columns[col] || 0
    columns[col] = row + 1
    cells.set(node.id, { col, row })
  }
  return (
    <>
      <div className="desk-line">
        <button className="text-btn" aria-pressed={map} onClick={() => show(true)}>
          {t('阅读图', 'Reading map', '読書マップ')}
        </button>
        <button className="text-btn" aria-pressed={!map} onClick={() => show(false)}>
          {t('历史', 'Timeline', '履歴')}
        </button>
      </div>
      <div className="reading-map">
        {map ? (
          <div
            style={{
              position: 'relative',
              width: columns.length * 152 - 20,
              height: Math.max(...columns) * 70,
            }}
          >
            <svg width="100%" height="100%" aria-hidden="true">
              {graph.nodes.map((node) =>
                node.parents.map((parent) => {
                  const a = cells.get(parent)!,
                    b = cells.get(node.id)!
                  return (
                    <line
                      key={parent + '-' + node.id}
                      x1={a.col * 152 + 128}
                      x2={b.col * 152 + 2}
                      y1={a.row * 70 + 34}
                      y2={b.row * 70 + 34}
                      stroke="currentColor"
                      strokeWidth={1.5}
                    />
                  )
                }),
              )}
            </svg>
            {graph.nodes.map((node) => {
              const { col, row } = cells.get(node.id)!
              return (
                <button
                  type="button"
                  key={node.id}
                  className="reading-node"
                  style={{ left: col * 152 + 2, top: row * 70 + 5 }}
                  aria-pressed={current === node}
                  onClick={() => choose(node.id)}
                >
                  <b>
                    {node.id}　
                    {node.lens ||
                      (node.sections.length
                        ? label(node.sections.at(-1)!.action)
                        : t('起点', 'Question', '出発点'))}
                  </b>
                  <span>{node.summary || node.question}</span>
                </button>
              )
            })}
          </div>
        ) : (
          graph.operations.map((op) => (
            <article key={op.requestId}>
              <small>
                {date(op.at)} · {label(op.method)} · {op.model}
              </small>
              {op.receipts.map((r) => (
                <button
                  key={r.node}
                  disabled={!cells.has(r.node)}
                  className="text-btn"
                  onClick={() => choose(r.node)}
                >
                  {r.node} · {status(r.status)} · {r.tokens ?? '?'} tokens
                </button>
              ))}
            </article>
          ))
        )}
      </div>
    </>
  )
}

export function NativeReading(props: Props) {
  const { w, doc, options } = props
  const { t } = useWords()
  const [expanded, toggle] = useState(!!options.action)
  const path = '/workspaces/' + url(w) + '/reading-graph'
  const list = path + '?sourceId=' + url(doc.id)
  const choices = useGet<{ readings: { id: string; question: string; revision: number }[] }>(list, expanded)
  const [rid, select] = useState('')
  const item = path + '?readingId=' + url(rid)
  const [waiting, wait] = useState(false)
  const [error, fail] = useState('')
  const result = useQuery<Graph>({
    queryKey: [item],
    queryFn: ({ signal }) => api.get<Graph>(item, signal),
    enabled: !!rid && expanded,
    refetchInterval: (q) => (q.state.data?.busy ? 900 : false),
  })
  async function submit(command: object) {
    if (waiting) return
    wait(true)
    fail('')
    try {
      const graph = await api.post<Graph>(path, command)
      const key = path + '?readingId=' + url(graph.id)
      await cache.cancelQueries({ queryKey: [key] })
      cache.setQueryData([key], graph)
      select(graph.id)
      void choices.refetch()
    } catch (e) {
      fail(err(e))
      if (rid) void result.refetch()
    } finally {
      wait(false)
    }
  }
  return (
    <details className="native-reading" open={expanded} onToggle={(e) => toggle(e.currentTarget.open)}>
      <summary>
        <Network size={15} /> {t('领读与分支', 'Guided reading and branches', '精読と分岐')}
      </summary>
      {expanded && (
        <>
          <div className="desk-line">
            <select
              disabled={waiting}
              aria-label={t('领读记录', 'Reading history', '精読履歴')}
              value={rid}
              onChange={(e) => {
                select(e.target.value)
                fail('')
              }}
            >
              <option value="">{t('新建领读', 'New reading', '新しく読む')}</option>
              {choices.data?.readings.map((g) => (
                <option value={g.id} key={g.id}>
                  {g.question.slice(0, 70)} · {g.id.slice(0, 6)}
                </option>
              ))}
            </select>
            {rid && (
              <button className="text-btn" onClick={() => void result.refetch()}>
                {t('刷新', 'Refresh', '再読込')}
              </button>
            )}
          </div>
          {error && <p role="alert">{error}</p>}
          {choices.error && <p role="alert">{err(choices.error)}</p>}
          {!rid ? (
            <NewGraph {...props} waiting={waiting} submit={submit} />
          ) : result.error ? (
            <p role="alert">{err(result.error)}</p>
          ) : (
            result.data && (
              <Study key={rid} {...props} path={path} graph={result.data} waiting={waiting} submit={submit} />
            )
          )}
        </>
      )}
    </details>
  )
}
type Submit = { waiting: boolean; submit: (cmd: object) => Promise<void> }

function NewGraph({ doc, documents, options, blocked, page, waiting, submit }: Props & Submit) {
  const { t } = useWords()
  const [draft, edit] = useCopy('reading:' + doc.id, '')
  const [seed, seeded] = useState(options.question)
  const [limit, cap] = useState(12)
  const [other, pick] = useState(() => (options.sourceIds ?? []).filter((s) => s !== doc.id))
  const [spans, set] = useState<Record<string, string>>({})
  const [request] = useState(id)
  const question = seed ?? draft
  const materials = [doc.id, ...other].map((sourceId) => ({
    sourceId,
    ranges: (spans[sourceId] ?? String(sourceId === doc.id ? page : 1)).split(/[,，、]/).map((s) => {
      const m = /^\s*(\d+)(?:\s*[-–至]\s*(\d+))?\s*$/.exec(s)
      return { first: Number(m?.[1]), last: Number(m?.[2] || m?.[1]) }
    }),
  }))
  const valid =
    materials.every(
      (g) =>
        !blocked.includes(g.sourceId) &&
        acceptable(
          g,
          documents.find((d) => d.id === g.sourceId),
        ),
    ) && materials.reduce((n, g) => n + size(g.ranges), 0) <= 500
  return (
    <fieldset disabled={waiting}>
      <label className="desk-field">
        {t('领读问题', 'Reading question', '精読の問い')}
        <textarea
          maxLength={4000}
          rows={2}
          value={question}
          onChange={(e) => {
            seeded(undefined)
            edit(e.target.value)
          }}
        />
      </label>
      {materials.map((m, i) => (
        <div className="desk-line" key={m.sourceId}>
          <label className="reading-scope">
            {i + 1} · {documents.find((d) => d.id === m.sourceId)?.name ?? '?'}
            <input
              aria-label={t('领读文件页', 'Reading pages', '精読のページ') + ' ' + (i + 1)}
              value={spans[m.sourceId] ?? String(i === 0 ? page : 1)}
              onChange={(e) => set({ ...spans, [m.sourceId]: e.target.value })}
            />
          </label>
          {i > 0 && (
            <button className="text-btn" onClick={() => pick(other.filter((o) => o !== m.sourceId))}>
              {t('移除', 'Remove', '外す')}
            </button>
          )}
        </div>
      ))}
      <div className="desk-line">
        <select
          value=""
          disabled={materials.length >= 12}
          aria-label={t('添加领读材料', 'Add a source', '資料を追加')}
          onChange={(e) => pick([...other, e.target.value])}
        >
          <option value="">{t('＋ 加入对照材料', '＋ Add source', '＋ 資料を追加')}</option>
          {documents
            .filter((d) => d.id !== doc.id && !other.includes(d.id))
            .map((d) => (
              <option key={d.id} value={d.id} disabled={blocked.includes(d.id)}>
                {d.name} · {d.id.slice(0, 6)}
              </option>
            ))}
        </select>
        <label className="reading-scope">
          {t('调用上限', 'Call limit', '呼び出し上限')}
          <input
            type="number"
            min={1}
            max={5000}
            value={limit || ''}
            onChange={(e) => cap(+e.target.value)}
          />
        </label>
      </div>
      <p className="desk-caption">
        {t(
          '文件页可填 2-4,7。仅建立本机阅读图，逐次批准后才发送。',
          'Use pages such as 2-4,7. Creating a map stays local. Approve each reading separately.',
          'ページは 2-4,7 のように指定できます。マップはローカルに作成し、精読のたびに送信を確認します。',
        )}
      </p>
      {!valid && (
        <p role="alert">
          {t(
            '请核对材料权限、页码顺序和 500 页合计上限。',
            'Check permissions, page order and the 500-page limit.',
            '資料権限、ページ順と合計 500 ページの上限を確認してください。',
          )}
        </p>
      )}
      <button
        className="secondary"
        disabled={!question.trim() || !valid || !Number.isInteger(limit) || limit < 1 || limit > 5000}
        onClick={() => void submit({ action: 'open', requestId: request, question, materials, limit })}
      >
        {t('建立领读', 'Create reading', '精読を開始')}
      </button>
    </fieldset>
  )
}

function Study({
  options,
  blocked,
  read,
  graph,
  submit,
  waiting,
  path,
}: Props & Submit & { graph: Graph; path: string }) {
  const { t, label, status, date } = useWords()
  const [selected, pick] = useState('')
  const [method, change] = useState<Method>(
    options.action && Object.hasOwn(methods, options.action) ? (options.action as Method) : 'overview',
  )
  const [using, link] = useState<string[]>([])
  const [question, edit] = useCopy('reading-next:' + graph.id, '')
  const [fork, split] = useState(false)
  const [lenses, reframe] = useState('')
  const [error, fail] = useState('')
  const [preparing, prepare] = useState(false)
  const [approval, confirm] = useState<{ preview: Preview; key: string; requestId: string }>()
  const point = graph.nodes.find((n) => n.id === (selected || graph.current)) ?? graph.nodes[0]
  const paired = method === 'reread' || method === 'compare'
  const others = graph.nodes.filter((n) => n !== point && n.sections.length)
  const views = lenses
    .split(/\r?\n/)
    .map((x) => x.trim())
    .filter(Boolean)
  const calls = fork ? views.length : 1
  const invalid =
    method === 'reread'
      ? !using.length || !point.sections.length
      : method === 'compare'
        ? using.length > 0
          ? !point.sections.length
          : graph.materials.length < 2
        : fork && (!calls || calls > 4 || new Set(views).size !== calls)
  const locked = graph.blocked || graph.materials.some((m) => blocked.includes(m.sourceId)) || !options.model
  const op = {
    readingId: graph.id,
    model: options.model,
    revision: graph.revision,
    operation: {
      method,
      nodeId: point.id,
      using: paired ? using : [],
      lenses: fork ? views : [],
      question: question.trim(),
    },
  }
  const key = JSON.stringify(op)
  const preview = key === approval?.key ? approval.preview : undefined
  const latest = graph.operations[0]
  function choose(node: string) {
    pick(node)
    link([])
    confirm(undefined)
  }
  async function previewStep() {
    prepare(true)
    fail('')
    try {
      const requestId = id()
      const preview = await api.post<Preview>(path, { ...op, action: 'preview', requestId })
      confirm({ key, preview, requestId })
    } catch (e) {
      fail(err(e))
    } finally {
      prepare(false)
    }
  }
  return (
    <>
      <strong>{graph.question}</strong>
      <p className="desk-caption">
        {t('已用', 'Used', '使用済み')} {graph.used} / {graph.limit} ·{' '}
        {graph.materials.map((g, i) => i + 1 + ' ' + g.name + ' · ' + pageList(g.ranges)).join(' / ')}
      </p>
      <MapView graph={graph} current={point} choose={choose} />
      {point.parents.length > 0 && (
        <div className="desk-line">
          {t('来源', 'From', '親ノード')}{' '}
          {point.parents.map((p) => (
            <button key={p} className="text-btn" onClick={() => choose(p)}>
              {p}
            </button>
          ))}
        </div>
      )}
      {point.sections.map((s, i) => (
        <details key={point.id + i} open={i === point.sections.length - 1}>
          <summary>
            {label(s.action)} · {s.model.split('/').at(-1)} · {date(s.at)}
          </summary>
          <p className="reading-body">{s.text}</p>
          {s.quotes.map((q, j) => (
            <button
              className="reading-quote"
              key={j}
              onClick={() => read(graph.materials[q.material - 1].sourceId, q.page)}
            >
              <BookOpen size={14} /> [{q.material}:{q.page}] {q.quote}
            </button>
          ))}
          <p className="desk-caption">
            {t(
              '只核对引文位置，推论由你判断。',
              'Exact matches verify the words, not the interpretation.',
              '照合は原文の位置のみです。解釈はご自身でご確認ください。',
            )}{' '}
            {s.pending > 0 && (
              <b>
                {t('待核', 'Pending', '要確認')} {s.pending}
              </b>
            )}
          </p>
        </details>
      ))}
      {point.concepts.map((c) => (
        <p key={c.term}>
          <b>{c.term}</b>　{c.note}
        </p>
      ))}
      {point.questions.map((q) => (
        <button className="text-btn" key={q} onClick={() => edit(q)}>
          {q}
        </button>
      ))}
      {latest && (
        <p role="status" className="desk-caption">
          {status(latest.status)} ·{' '}
          {latest.receipts
            .map((r) => r.node + ' ' + status(r.status) + ' ' + (r.tokens ?? '?') + ' tokens')
            .join(' / ')}{' '}
          {latest.detail}
        </p>
      )}
      {graph.busy ? (
        <button
          className="secondary"
          disabled={waiting}
          onClick={() =>
            void submit({ action: 'stop', requestId: id(), readingId: graph.id, target: latest.requestId })
          }
        >
          {t('停止本次领读', 'Stop reading', '精読を停止')}
        </button>
      ) : (
        <>
          <fieldset disabled={waiting || preparing || locked}>
            <div className="desk-line">
              <select
                aria-label={t('原生阅读动作', 'Reading method', '読書方法')}
                value={method}
                onChange={(e) => {
                  change(e.target.value as Method)
                  link([])
                  split(false)
                  confirm(undefined)
                }}
              >
                {(Object.keys(methods) as Method[]).map((m) => (
                  <option key={m} value={m}>
                    {label(m)}
                  </option>
                ))}
              </select>
              {!paired && (
                <label>
                  <input type="checkbox" checked={fork} onChange={(e) => split(e.target.checked)} />{' '}
                  {t('独立分支', 'Independent branches', '独立した分岐')}
                </label>
              )}
            </div>
            {fork && (
              <label className="desk-field">
                {t(
                  '每行一个视角，最多 4 个。各分支互不可见。',
                  'One lens per line, up to 4. Branches do not see each other.',
                  '1行に1視点、最大4件。各分岐は互いに独立しています。',
                )}
                <textarea rows={2} value={lenses} onChange={(e) => reframe(e.target.value)} />
              </label>
            )}
            {paired && (
              <div>
                <p>
                  {method === 'reread'
                    ? t(
                        '选中旧节点，再勾选带回的新理解。',
                        'Select an earlier node, then the later readings to bring back.',
                        '元のノードを選び、新しい解釈にチェックしてください。',
                      )
                    : t(
                        '勾选要比较的分支，或直接对照两份材料。',
                        'Select other branches or compare multiple sources.',
                        '比較する分岐を選ぶか複数の資料を比較します。',
                      )}
                </p>
                {others.map((n) => (
                  <label key={n.id} className="reading-choice">
                    <input
                      type="checkbox"
                      checked={using.includes(n.id)}
                      onChange={(e) =>
                        link(e.target.checked ? [...using, n.id] : using.filter((x) => x !== n.id))
                      }
                    />{' '}
                    {n.id} {n.lens || n.summary}
                  </label>
                ))}
              </div>
            )}
            <label className="desk-field">
              {t('本次追问或重读重点', 'Follow-up or focus', '追加の問い・再読の焦点')}
              <textarea
                rows={2}
                maxLength={4000}
                value={question}
                placeholder={point.question}
                onChange={(e) => edit(e.target.value)}
              />
            </label>
            {calls > graph.limit - graph.used && (
              <p role="alert">
                {t(
                  '剩余次数不足，请减少分支或新建领读。',
                  'Insufficient calls. Reduce branches or start a new reading.',
                  '残り回数が不足しています。分岐を減らすか新しく開始してください。',
                )}
              </p>
            )}
            {preview && approval ? (
              <div className="reading-confirm">
                <p>
                  {preview.model} · {preview.config.endpoint} · {preview.calls} {t('次调用', 'calls', '回')}
                </p>
                <p>
                  {t(
                    '只发送上述授权页、问题、读法和指定的节点记录，不含私注。',
                    'Only the approved pages, question, method and listed notes will be sent. Private annotations stay local.',
                    '指定ページ、問い、読書方法、選択した記録のみ送信します。個人メモは含みません。',
                  )}{' '}
                  {preview.prior.join(' / ')}
                </p>
                <button
                  className="primary"
                  onClick={() => {
                    confirm(undefined)
                    pick('')
                    link([])
                    void submit({
                      ...op,
                      action: 'execute',
                      requestId: approval.requestId,
                      approval: preview.approval,
                    })
                  }}
                >
                  {t('批准本次领读', 'Approve reading', '今回の精読を承認')}
                </button>
                <button className="text-btn" onClick={() => confirm(undefined)}>
                  {t('取消', 'Cancel', 'キャンセル')}
                </button>
              </div>
            ) : (
              <button
                className="secondary"
                disabled={!!invalid || calls > graph.limit - graph.used}
                onClick={() => void previewStep()}
              >
                {t('预览本次领读', 'Preview reading', '精読をプレビュー')}
              </button>
            )}
            <button
              className="text-btn"
              onClick={() => options.plan(question.trim() || point.question, graph.materials)}
            >
              {t('带入正式研究', 'Start a research plan', '研究計画へ')}
            </button>
          </fieldset>
          {locked && (
            <p>
              {t(
                '请检查材料权限与模型设置。',
                'Check source permissions and model settings.',
                '資料権限とモデル設定を確認してください。',
              )}
            </p>
          )}
          {error && <p role="alert">{error}</p>}
        </>
      )}
    </>
  )
}
