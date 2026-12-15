import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ClipboardList, MessageCircle, RefreshCw } from 'lucide-react'
import { Dialog } from './Panels'
import { api, cache, err, id, url, type Setup } from './api'
import { useLocale } from './locale'
import './team-board.css'

type Card = {
  id: string
  member: string
  title: string
  body: string
  needs: string[]
  status: string
  version: number
  feedback?: string
  dependency: string
}
type Turn = {
  id: string
  member: string
  model: string
  taskId?: string
  text: string
  reply?: string
  status: string
  started: number
  tokens?: number
}
type Snapshot = { tasks: Card[]; turns: Turn[]; busy: boolean }
type Request = { member: string; taskId?: string; requestId: string; carry: boolean; text: string }
type Preview = {
  member: string
  model: string
  config: { endpoint: string }
  text: string
  prompt: string
  approval: string
}
type Mode = 'task' | 'sister'
type Props = {
  w: string
  setup: Setup
  initial?: Mode
  member?: string
  question?: string
  close: () => void
}

const states: Record<string, string[]> = {
  ready: ['可指派', 'Ready', '待機中'],
  todo: ['等待前置任务', 'Waiting on dependencies', '依存待ち'],
  running: ['正在处理', 'Running', '処理中'],
  done: ['已通过', 'Approved', '承認済み'],
  completed: ['已回复', 'Replied', '返信済み'],
  review: ['等我审阅', 'Needs review', 'レビュー待ち'],
  stopped: ['已停止', 'Stopped', '停止済み'],
  unknown: ['结果未知，未自动重发', 'Unknown · not retried', '結果不明・再送なし'],
  unsent: ['未发出', 'Not sent', '未送信'],
  incomplete: ['回复不完整', 'Incomplete reply', '返信未完了'],
}
export function TeamBoard({ w, setup, initial = 'task', member, question = '', close }: Props) {
  const language = useLocale()
  const i = language === 'ja' ? 2 : language === 'en' ? 1 : 0
  const t = (cn: string, en: string, ja: string) => [cn, en, ja][i]
  const status = (s: string) => states[s]?.[i] ?? s
  const path = '/workspaces/' + url(w) + '/team'
  const { data, error, refetch } = useQuery<Snapshot>({
    queryKey: [path],
    queryFn: ({ signal }) => api.get<Snapshot>(path, signal),
    refetchInterval: (q) => (q.state.data?.busy ? 1000 : 10000),
  })
  const [tab, setTab] = useState<Mode>(initial)
  const [recipient, pick] = useState(member || setup.sisters[0] || '')
  const [drafts, write] = useState<Record<string, string>>({ [initial + ':' + recipient]: question })
  const [titles, label] = useState<Record<string, string>>({})
  const [needs, requireCards] = useState<string[]>([])
  const [carry, keep] = useState(false)
  const [review, comment] = useState<Record<string, string>>({})
  const [busy, wait] = useState(false)
  const [problem, fail] = useState('')
  const [plan, set] = useState<{ req: Request; preview: Preview }>()
  const key = tab + ':' + recipient
  const value = drafts[key] ?? ''
  const working = (name: string) => data?.turns.some((s) => s.member === name && s.status === 'running')
  const contacts = data?.turns.filter((s) => !s.taskId && s.member === recipient) ?? []
  const blocked = !setup.configured || setup.preferences?.localOnly
  const known = setup.sisters.includes(recipient)
  async function submit(body: object) {
    if (busy) return false
    wait(true)
    fail('')
    try {
      const result = await api.post<Snapshot>(path, body)
      await cache.cancelQueries({ queryKey: [path] })
      cache.setQueryData([path], result)
      return true
    } catch (e) {
      fail(err(e))
      void refetch()
      return false
    } finally {
      wait(false)
    }
  }
  async function preview(task?: Card) {
    if (busy) return
    const req = {
      member: task?.member ?? recipient,
      taskId: task?.id,
      text: task ? '' : value,
      carry: !task && carry,
      requestId: id(),
    }
    wait(true)
    fail('')
    set(undefined)
    try {
      set({ req, preview: await api.post<Preview>(path, { ...req, action: 'preview' }) })
    } catch (e) {
      fail(err(e))
    } finally {
      wait(false)
    }
  }
  async function send() {
    if (!plan) return
    const ok = await submit({ ...plan.req, action: 'execute', approval: plan.preview.approval })
    if (ok && !plan.req.taskId) write({ ...drafts, [key]: '' })
    set(undefined)
  }
  async function create() {
    const ok = await submit({
      action: 'create',
      requestId: id(),
      member: recipient,
      title: titles[recipient],
      body: value,
      needs,
    })
    if (ok) {
      label({ ...titles, [recipient]: '' })
      write({ ...drafts, [key]: '' })
      requireCards([])
    }
  }
  function record(turn: Turn) {
    return (
      <div key={turn.id} className="team-message">
        <small>
          {new Date(turn.started * 1000).toLocaleString(language)} · {turn.model.split('/').at(-1)} ·{' '}
          {status(turn.status)} · {turn.tokens ?? '?'} tokens
        </small>
        <p>{turn.text}</p>
        {turn.reply && <blockquote>{turn.reply}</blockquote>}
        {turn.status === 'running' && (
          <button
            className="secondary"
            disabled={busy}
            onClick={() => void submit({ action: 'stop', requestId: id(), target: turn.id })}
          >
            {t('停止本次投递', 'Stop this request', '今回の送信を停止')}
          </button>
        )}
      </div>
    )
  }
  const board = t('项目任务板', 'Project tasks', 'プロジェクトのタスク')
  const messages = t('单独联系', 'Direct messages', '個別メッセージ')
  return (
    <Dialog title={t('成员与任务', 'Team and tasks', 'メンバーとタスク')} close={close} wide>
      <div className="team-board">
        <div className="team-row">
          <button
            className="text-btn"
            aria-pressed={tab === 'task'}
            onClick={() => {
              setTab('task')
              set(undefined)
            }}
          >
            <ClipboardList size={16} />
            {board}
          </button>
          <button
            className="text-btn"
            aria-pressed={tab === 'sister'}
            onClick={() => {
              setTab('sister')
              set(undefined)
            }}
          >
            <MessageCircle size={16} />
            {messages}
          </button>
          <button
            className="icon"
            aria-label={t('刷新任务', 'Refresh tasks', '更新')}
            onClick={() => void refetch()}
          >
            <RefreshCw size={15} />
          </button>
        </div>
        {error && <p role="alert">{err(error)}</p>}
        {problem && <p role="alert">{problem}</p>}
        {!setup.sisters.length && (
          <p>
            {t(
              '在设置的成员与协作中添加成员后即可指派任务。',
              'Add members in Settings before assigning tasks.',
              '設定でメンバーを追加するとタスクを割り当てられます。',
            )}
          </p>
        )}
        {blocked && (
          <p className="hint">
            {t(
              '请检查模型与隐私设置。仍可查阅任务和已有回复。',
              'Check model and privacy settings. Existing tasks and messages remain available.',
              'モデル設定と権限を確認してください。既存の情報は閲覧できます。',
            )}
          </p>
        )}
        {data && (
          <div className="team-grid">
            <fieldset disabled={busy}>
              <label>
                {t('选择成员', 'Member', 'メンバー')}
                <select
                  aria-label={t('选择成员', 'Member', 'メンバー')}
                  value={recipient}
                  onChange={(e) => {
                    pick(e.target.value)
                    keep(false)
                    set(undefined)
                    requireCards([])
                  }}
                >
                  {!known && <option value={recipient}>—</option>}
                  {setup.sisters.map((name) => (
                    <option key={name} value={name}>
                      {name} · {setup.sisterModels?.[name]?.split('/').at(-1)}
                    </option>
                  ))}
                </select>
              </label>
              {tab === 'task' && (
                <label>
                  {t('任务标题', 'Task title', 'タスク名')}
                  <input
                    maxLength={180}
                    value={titles[recipient] || ''}
                    onChange={(e) => label({ ...titles, [recipient]: e.target.value })}
                  />
                </label>
              )}
              <label>
                {tab === 'task'
                  ? t('交给成员的要求', 'Assignment', '依頼内容')
                  : t('单独留言', 'Message', '個別メッセージ')}
                <textarea
                  rows={5}
                  maxLength={8000}
                  value={value}
                  onChange={(e) => {
                    write({ ...drafts, [key]: e.target.value })
                    set(undefined)
                  }}
                />
              </label>
              {tab === 'task' ? (
                <>
                  {data.tasks.length > 0 && (
                    <details>
                      <summary>
                        {t('前置任务', 'Dependencies', '先行タスク')} · {needs.length}
                      </summary>
                      {data.tasks.map((task) => (
                        <label className="team-choice" key={task.id}>
                          <input
                            type="checkbox"
                            checked={needs.includes(task.id)}
                            onChange={(e) =>
                              requireCards(
                                e.target.checked ? [...needs, task.id] : needs.filter((n) => n !== task.id),
                              )
                            }
                          />
                          {task.title} · {task.member}
                        </label>
                      ))}
                    </details>
                  )}
                  <p className="hint">
                    {t(
                      '保存和完成前置任务都不会自动调用模型。确认投递时只发送任务要求与本卡修订意见。',
                      'Saving and completing dependencies do not start work. Check what will be sent before dispatch.',
                      '保存や前提タスクの完了で自動実行されません。送信前に内容を確認してください。',
                    )}
                  </p>
                  <button
                    className="secondary"
                    disabled={!known || !titles[recipient]?.trim() || needs.length > 30}
                    onClick={() => void create()}
                  >
                    {t('保存任务卡', 'Save task', 'タスクを保存')}
                  </button>
                </>
              ) : (
                <>
                  {contacts.length > 0 && (
                    <label className="team-choice">
                      <input
                        checked={carry}
                        type="checkbox"
                        onChange={(e) => {
                          keep(e.target.checked)
                          set(undefined)
                        }}
                      />
                      {t(
                        '附带本成员最近 4 轮以内的同模型对话',
                        'Include up to four prior turns with this member and model',
                        '同じメンバーとモデルの直近最大4件を添付',
                      )}
                    </label>
                  )}
                  <p className="hint">
                    {t(
                      '不附带项目文献、私注、其他成员消息或终端历史。',
                      'No project files, annotations, other members’ messages or terminal history.',
                      '資料、個人メモ、他のメンバーの発言、端末履歴は添付しません。',
                    )}
                  </p>
                  <button
                    className="secondary"
                    disabled={!known || !value.trim() || blocked || working(recipient)}
                    onClick={() => void preview()}
                  >
                    {t('预览投递', 'Preview message', '送信内容を確認')}
                  </button>
                </>
              )}
              {plan && (
                <div className="team-preview">
                  <strong>
                    {plan.preview.member} · {plan.preview.model.split('/').at(-1)}
                  </strong>
                  <p>
                    {plan.preview.config.endpoint} · {t('最多 1 次调用', 'At most 1 request', '最大1回')}
                  </p>
                  <p>{plan.preview.text}</p>
                  <details>
                    <summary>{t('核对完整请求', 'View full request', '送信内容の詳細')}</summary>
                    <pre>{plan.preview.prompt}</pre>
                  </details>
                  <div className="team-row">
                    <button className="primary" disabled={blocked} onClick={() => void send()}>
                      {t('确认投递一次', 'Confirm one request', '1回送信')}
                    </button>
                    <button className="text-btn" onClick={() => set(undefined)}>
                      {t('取消', 'Cancel', 'キャンセル')}
                    </button>
                  </div>
                </div>
              )}
            </fieldset>
            <section aria-label={tab === 'task' ? board : messages}>
              {tab === 'task' ? (
                data.tasks.length ? (
                  data.tasks.map((task) => {
                    const items = data.turns.filter((s) => s.taskId === task.id)
                    return (
                      <article key={task.id}>
                        <div className="team-row">
                          <strong>{task.title}</strong>
                          <small>
                            {task.member} · {status(task.status)}
                          </small>
                        </div>
                        <p>{task.body}</p>
                        {task.needs.length > 0 && (
                          <small>
                            {t('依赖', 'Depends on', '依存先')} ·{' '}
                            {task.needs
                              .map((n) => data.tasks.find((x) => x.id === n)?.title ?? n)
                              .join(' / ')}
                          </small>
                        )}
                        {task.feedback && <p>{task.feedback}</p>}
                        {items.slice(0, 1).map(record)}
                        {items.length > 1 && (
                          <details>
                            <summary>{t('更早的回执', 'Earlier receipts', '過去の記録')}</summary>
                            {items.slice(1).map(record)}
                          </details>
                        )}
                        {['ready', 'stopped'].includes(task.status) && (
                          <button
                            className="secondary"
                            disabled={
                              busy || blocked || working(task.member) || !setup.sisters.includes(task.member)
                            }
                            onClick={() => void preview(task)}
                          >
                            {t('核对任务并指派', 'Review and assign', '確認して依頼')}
                          </button>
                        )}
                        {task.status === 'review' && (
                          <div>
                            <label>
                              {t('请成员修改的内容', 'Requested changes', '修正依頼')}
                              <textarea
                                rows={2}
                                maxLength={4000}
                                value={review[task.id] ?? ''}
                                onChange={(e) => comment({ ...review, [task.id]: e.target.value })}
                              />
                            </label>
                            <button
                              className="secondary"
                              disabled={busy}
                              onClick={() =>
                                void submit({
                                  action: 'review',
                                  requestId: id(),
                                  taskId: task.id,
                                  version: task.version,
                                  feedback: review[task.id] || '',
                                }).then((ok) => {
                                  if (ok) comment({ ...review, [task.id]: '' })
                                })
                              }
                            >
                              {review[task.id]?.trim()
                                ? t('退回并保留意见', 'Return with feedback', '修正を依頼')
                                : t('通过审阅', 'Approve', '承認する')}
                            </button>
                          </div>
                        )}
                      </article>
                    )
                  })
                ) : (
                  <p className="hint">{t('还没有项目任务。', 'No tasks yet.', 'タスクはありません。')}</p>
                )
              ) : (
                contacts.map(record)
              )}
            </section>
          </div>
        )}
      </div>
    </Dialog>
  )
}
