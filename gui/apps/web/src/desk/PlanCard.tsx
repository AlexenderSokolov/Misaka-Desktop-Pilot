import { useState } from 'react'
import { ArrowRight, BookOpenCheck, LockKeyhole, Plus, Users } from 'lucide-react'
import { api, paths, refresh, stepIssue, stepProvider, type Material, type Notify, type Setup } from '../api'
import {
  covers,
  deskError,
  excerpt,
  pageList,
  type DeskActions,
  type PrivateNote,
  type Plan,
  type Selection,
  type PageRange,
} from './service'

const exampleQuestion = '凭这份材料能否说全县九成灾户领到了粮？'
const exampleReaders = ['初读员', '复核员']

type Props = {
  doc: Material
  practice: boolean
  initial: string
  notes: PrivateNote[]
  setup: Setup
  actions: DeskActions
  notice: Notify
  settings: () => void
  openRun: (id: string) => void
  read: (page: number) => void
}

export function PlanCard({
  doc,
  practice,
  initial,
  notes,
  setup,
  actions,
  notice,
  settings,
  openRun,
  read,
}: Props) {
  const [question, setQuestion] = useState(initial || (practice ? exampleQuestion : ''))
  const [ranges, setRanges] = useState<PageRange[]>([{ first: 1, last: doc.pages }])
  const first = ranges[0].first,
    last = ranges.at(-1)!.last
  const [limit, setLimit] = useState('')
  const [mode, setMode] = useState<Plan['mode']>('standard')
  const [members, setMembers] = useState<string[]>([])
  const [adding, setAdding] = useState(false)
  const [whole, setWhole] = useState(practice)
  const [preference, setPreference] = useState<boolean>()
  const [both, setBoth] = useState(false)
  const [heterogeneous, setHeterogeneous] = useState(false)
  const [topic, setTopic] = useState(practice ? '本县赈灾与救助' : '')
  const [chosen, setChosen] = useState<Selection[]>([])
  const readers = practice ? exampleReaders : setup.sisters
  const model = practice ? '演示' : setup.coordinatorModel
  const memberModel = (m: string) => (practice ? '演示' : setup.sisterModels?.[m])
  const recipients = ['总管', ...members].map((name, index) => {
    const ref = index === 0 ? model : (memberModel(name) ?? '')
    const id = ref.split('/', 1)[0]
    const provider = setup.providers.find((p) => p.id === id)
    const issue = id === stepProvider ? stepIssue(provider, ref.slice(id.length + 1)) : ''
    return { name, ref, address: provider?.baseUrl, issue }
  })
  const setupIssue = recipients.find((r) => r.issue)?.issue
  const count = ranges.reduce((n, r) => n + r.last - r.first + 1, 0)
  const validPages =
    count <= 500 &&
    ranges.every(
      ({ first, last }, i) =>
        Number.isInteger(first) &&
        Number.isInteger(last) &&
        first > (ranges[i - 1]?.last ?? 0) &&
        last >= first &&
        last <= doc.pages,
    )
  const full = validPages && count === doc.pages
  const truncated = validPages && count > 4
  const deep = mode === 'deep'
  const independent = members.length > 0 && (preference ?? (deep && whole && full && truncated))
  const pairAvailable = independent && members.length >= (deep ? 3 : 2)
  const twoReaders = pairAvailable && both
  const differentModels = twoReaders && !practice && heterogeneous
  const sameModel = twoReaders && memberModel(members[0]) === memberModel(members[1])
  const available = notes.filter((n) => validPages && covers(ranges, n))
  const selectedNote = (s: Selection) =>
    available.find((n) => s.noteId === n.id && n.version === s.noteVersion)
  const exact = (s: Selection) =>
    !!s.value.trim() && s.value.length <= 4000 && !!selectedNote(s)?.[s.part].includes(s.value)
  const ready = practice || (setup.configured && !!model && !setupIssue)
  const missing = members.some((m) => !readers.includes(m) || !memberModel(m))
  const coldCount = twoReaders ? 2 : Number(independent)
  const minimum = members.length + (deep ? 3 : 1) + coldCount
  const validLimit = practice || (Number.isInteger(+limit) && +limit >= minimum && +limit <= 5000)
  function incomplete() {
    if (!question.trim()) return '请填写研究问题。'
    if (!practice && question.trim().length < 2) return '请补充研究问题。'
    if (question.length > 4000) return '请将研究问题缩短到 4000 字以内。'
    if (!validPages) return '请核对授权页段。'
    if (!chosen.every(exact)) return '请核对勾选的共读片段。'
    if (!ready) return '请先连接模型。'
    if (missing) return '请重新选择协作者。'
    if (deep && members.length < 2) return '深度研究至少需要两名协作者。'
    if (independent && !topic.trim()) return '请为独立初读填写中性主题。'
    if (differentModels && sameModel) return '请为两位初读者选择不同模型。'
    if (!validLimit) return '请填写 ' + minimum + '–5000 次的调用上限。'
  }
  const problem = incomplete()
  function changeRanges(next: PageRange[]) {
    setRanges(next)
    // A change of authority cancels the grant even if the page is later added back.
    setChosen((old) => old.filter((s) => notes.some((n) => n.id === s.noteId && covers(next, n))))
  }
  function changeRange(i: number, fields: Partial<PageRange>) {
    changeRanges(ranges.map((r, j) => (j === i ? { ...r, ...fields } : r)))
  }
  function pickMode(next: Plan['mode']) {
    if (next === mode) return
    setMode(next)
    setMembers(next === 'deep' ? readers.slice(0, 2) : [])
  }
  async function createReader() {
    setAdding(true)
    try {
      await api.post('/setup/sister', {
        specialty: readers.length ? '证据评估与独立复核' : '材料核对与出处整理',
      })
      await refresh(paths.setup)
      notice('已添加协作者，请勾选本次参与的成员。')
    } catch (e) {
      notice(deskError(e), true)
    } finally {
      setAdding(false)
    }
  }
  async function plan() {
    if (problem) return
    const result = await actions.send({
      action: 'plan',
      planVersion: 1,
      sourceId: doc.id,
      first,
      last,
      ranges,
      mode,
      question,
      practice,
      model,
      members,
      memberModels: Object.fromEntries(members.map((m) => [m, memberModel(m)!])),
      limit: practice ? 0 : +limit,
      independent,
      twoReaders,
      differentModels,
      topic: independent ? topic : '',
      chosen,
    })
    if (result?.runs[0]) openRun(result.runs[0].id)
  }
  return (
    <fieldset className="desk-plan" disabled={actions.busy || adding}>
      <div className="desk-line desk-intro">
        <h2>拟定研究计划</h2>
        <span className="desk-caption">先选材料和分工，再核对计划并批准。</span>
      </div>
      <label className="desk-field">
        研究问题
        <textarea
          rows={2}
          maxLength={4000}
          placeholder="你想用这份材料核对什么？"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
        />
      </label>
      {question.length > 4000 && <p className="desk-caution">请将研究问题缩短到 4000 字以内。</p>}
      {practice && <p className="desk-caption">离线演示按县志样题返回固定结果。更改题目不会调用模型。</p>}
      <section className="desk-rule">
        <div className="desk-line">
          <h3>允许查阅范围</h3>
          <div className="grow" />
          <button
            className="text-btn"
            disabled={doc.pages > 500}
            onClick={() => changeRanges([{ first: 1, last: doc.pages }])}
          >
            全本 · {doc.pages} 页
          </button>
        </div>
        <p className="desk-caption">按文件页序填写。先缩小结束页，再添加不连续页段。间隔页不交给研究组。</p>
        {ranges.map((r, i) => (
          <div className="desk-line desk-range" key={i}>
            {ranges.length > 1 && <span className="desk-caption">第 {i + 1} 段</span>}
            <label>
              起始页
              <input
                type="number"
                min={1}
                max={doc.pages}
                aria-label={i ? '第 ' + (i + 1) + ' 段起始页' : '起始页'}
                value={r.first || ''}
                onChange={(e) => changeRange(i, { first: Number(e.target.value) })}
              />
            </label>
            <label>
              结束页
              <input
                type="number"
                min={1}
                max={doc.pages}
                aria-label={i ? '第 ' + (i + 1) + ' 段结束页' : '结束页'}
                value={r.last || ''}
                onChange={(e) => changeRange(i, { last: Number(e.target.value) })}
              />
            </label>
            {ranges.length > 1 && (
              <button
                className="text-btn"
                aria-label={'移除第 ' + (i + 1) + ' 段'}
                onClick={() => changeRanges(ranges.filter((_, j) => j !== i))}
              >
                移除
              </button>
            )}
          </div>
        ))}
        <div className="desk-line">
          <button
            className="text-btn"
            disabled={!validPages || last >= doc.pages || count >= 500 || ranges.length >= 32}
            onClick={() =>
              changeRanges([...ranges, { first: last + 1, last: Math.min(doc.pages, last + 500 - count) }])
            }
          >
            <Plus />
            添加页段
          </button>
          <div className={validPages ? 'desk-caption' : 'desk-caution'} aria-live="polite">
            {validPages ? (
              <>
                共 {count} 页 · 首次选入　<strong>{excerpt(ranges)}</strong>
              </>
            ) : count > 500 ? (
              '单次研究最多查阅 500 页。'
            ) : (
              '请按页序填写，页段不可重叠或超出材料。'
            )}
          </div>
        </div>
        {doc.needsOcr && <p className="desk-caution">有些页可能没有文字层。请先核对可读范围。</p>}
        {truncated && full && (
          <label className="desk-check">
            <input type="checkbox" checked={whole} onChange={(e) => setWhole(e.target.checked)} />
            需要对整份材料作出判断
          </label>
        )}
      </section>

      <section className="desk-rule">
        <div className="desk-line">
          <h3>
            <LockKeyhole />
            相关共读
          </h3>
          <span className="desk-caption">仅你可见 · 已选 {chosen.length} 项</span>
        </div>
        <p className="desk-caption">
          默认不附私注。只交给总管和普通成员你勾选的文字和出处。独立初读者看不到这些线索。
        </p>
        {available.length === 0 && (
          <p className="desk-caption">
            {notes.length
              ? '所选范围内没有私注。可直接在上方写中性问题，不附其他页的出处。'
              : '还没有相关私注，可以直接生成计划。'}
          </p>
        )}
        {available.map((n) => (
          <div key={n.id} className="desk-pick">
            <button className="text-btn" onClick={() => read(n.page)}>
              <BookOpenCheck />第 {n.page} 页 · 私注第 {n.version} 版
              {n.sourceVersion && <small title={n.sourceVersion}>来源版 {n.sourceVersion.slice(0, 8)}</small>}
            </button>
            {(['question', 'text'] as const).map((part) => {
              if (!n[part]) return null
              const item = chosen.find((s) => s.noteId === n.id && s.part === part)
              const name = part === 'question' ? '问题' : '批注'
              const page = ' · 第 ' + n.page + ' 页'
              return (
                <div key={part}>
                  <label className="desk-check">
                    <input
                      type="checkbox"
                      aria-label={'提交' + name + page}
                      checked={!!item}
                      disabled={!item && chosen.length >= 12}
                      onChange={() =>
                        setChosen(
                          item
                            ? chosen.filter((s) => s !== item)
                            : [...chosen, { noteId: n.id, noteVersion: n.version, part, value: n[part] }],
                        )
                      }
                    />
                    <span>
                      <b>{name}</b>　{n[part]}
                    </span>
                  </label>
                  {item && (
                    <>
                      <textarea
                        aria-label={'提交的' + name + '片段' + page}
                        rows={2}
                        value={item.value}
                        aria-invalid={!exact(item)}
                        onChange={(e) =>
                          setChosen(chosen.map((s) => (s === item ? { ...s, value: e.target.value } : s)))
                        }
                      />
                      <p className={exact(item) ? 'desk-caption' : 'desk-caution'}>
                        {exact(item)
                          ? '可以删去前后文字，只提交其中一段。'
                          : item.noteVersion !== n.version
                            ? '私注已有新版，请取消勾选并重新核对。'
                            : '请保留原文中连续的 1–4000 字，不能改写或留空。'}
                      </p>
                    </>
                  )}
                </div>
              )
            })}
          </div>
        ))}
        {chosen.length === 12 && <p className="desk-caption">每次最多提交 12 项。</p>}
        {chosen.some((s) => !selectedNote(s)) && (
          <button className="secondary" onClick={() => setChosen([])}>
            私注来源已变更，清空选择
          </button>
        )}
      </section>

      <section className="desk-rule">
        <div className="desk-line">
          <h3>
            <Users />
            研究方式
          </h3>
          <div className="desk-toggle" role="group" aria-label="研究方式">
            <button aria-pressed={!deep} onClick={() => pickMode('standard')}>
              精简
            </button>
            <button aria-pressed={deep} onClick={() => pickMode('deep')}>
              深度
            </button>
          </div>
        </div>
        <p className="desk-caption">
          {deep
            ? '深度研究至少需要两名协作者。'
            : !members.length
              ? '仅总管参与，适合核对一个明确的问题。'
              : '由总管整理所选成员的初读结果。'}
          {truncated && '分工取证先读首批 4 页和交接出处。若要判断整体，可安排独立初读。'}
        </p>
        <details open={deep}>
          <summary>协作者与独立初读 · 已选 {members.length} 人</summary>
          {readers.map((m) => (
            <label key={m} className="desk-check">
              <input
                type="checkbox"
                checked={members.includes(m)}
                disabled={members.length === 3 && !members.includes(m)}
                onChange={(e) =>
                  setMembers(e.target.checked ? [...members, m] : members.filter((v) => v !== m))
                }
              />
              {m} · {memberModel(m) || '模型未确认'}
            </label>
          ))}
          {members.length === 3 && <p className="desk-caption">每次最多选择 3 名协作者。</p>}
          {!readers.length && <p className="desk-caption">没有可用的协作者，精简研究仍可由总管独自完成。</p>}
          {!practice && ready && readers.length < 3 && (
            <button className="text-btn" onClick={createReader}>
              <Plus />
              添加协作者
            </button>
          )}
          {missing && <p className="desk-caution">成员或模型已经变化，请重新选择。</p>}
          <label className="desk-check">
            <input
              type="checkbox"
              aria-label="独立初读"
              checked={independent}
              disabled={!members.length}
              onChange={(e) => setPreference(e.target.checked)}
            />
            独立初读{members.length ? ' · ' + members[0] : ' · 先选择一名协作者'}
          </label>
          {independent && (
            <>
              {pairAvailable && (
                <label className="desk-check">
                  <input type="checkbox" checked={twoReaders} onChange={(e) => setBoth(e.target.checked)} />
                  也让 {members[1]} 单独初读，两份记录先封存再对照
                </label>
              )}
              {twoReaders && !practice && (
                <label className="desk-check">
                  <input
                    type="checkbox"
                    checked={differentModels}
                    onChange={(e) => setHeterogeneous(e.target.checked)}
                  />
                  要求两位初读者使用不同模型
                </label>
              )}
              {sameModel && !practice && (
                <p className={differentModels ? 'desk-caution' : 'desk-caption'}>
                  两位初读者使用相同模型。
                  {differentModels ? '请先更换成员或模型。' : '输入分开，误判可能相关。'}
                </p>
              )}
              <label className="desk-field">
                中性主题
                <input
                  value={topic}
                  maxLength={1000}
                  onChange={(e) => setTopic(e.target.value)}
                  placeholder="不含预设判断或私注"
                />
              </label>
              <p className="desk-caption">
                {practice
                  ? '演示只展示分工，不会实际请求模型选页。'
                  : '成员先看中性主题与授权目录，各自最多选 32 页再初读。原题、私注和他人初稿暂不提供。'}
                {!full && '只能在授权页内判断。'}
                {!practice && memberModel(members[0]) === model && '同一模型，分开初读，误判可能相关。'}
              </p>
            </>
          )}
        </details>
      </section>
      <section className="desk-rule">
        <h3>接收人及用量</h3>
        {recipients.map(({ name, ref, address, issue }, i) => (
          <div key={name}>
            <p>
              {name} · {ref || '未连接模型'}
              {i > 0 &&
                (i <= coldCount
                  ? ' · 独立初读'
                  : deep && i === members.length
                    ? ' · 批判复核'
                    : ' · 分工取证')}
            </p>
            {!practice && ref && (
              <p className="desk-caption">{address ? '服务地址　' + address : '服务地址未提供'}</p>
            )}
            {issue && <p className="desk-caution">{issue}</p>}
          </div>
        ))}
        {validPages && (
          <p className="desk-caption">
            {doc.name} · 允许查阅 {pageList(ranges)} · 首次选入 {excerpt(ranges)}
            。总管可收到所有授权页的文字或选段。交稿后可查正文、出处和未决问题。
          </p>
        )}
        {chosen.filter(exact).map((s) => (
          <p className="desk-quote" key={s.noteId + s.part}>
            交给总管{members.length > (twoReaders ? 2 : Number(independent)) && '及普通成员'} · 第{' '}
            {selectedNote(s)!.page} 页 · 私注第 {selectedNote(s)!.version} 版 ·{' '}
            {s.part === 'text' ? '批注' : '问题'}　{s.value}
          </p>
        ))}
        {practice ? (
          <p className="desk-caption">固定演示 · 0 次模型调用</p>
        ) : ready ? (
          <>
            <label className="desk-field">
              本次调用上限
              <input
                type="number"
                min={minimum}
                max={5000}
                step={1}
                value={limit}
                placeholder={minimum + '–5000 次，必填'}
                onChange={(e) => setLimit(e.target.value)}
              />
            </label>
            <p className={limit && !validLimit ? 'desk-caution' : 'desk-caption'}>
              本次至少需要 {minimum} 次调用。{coldCount > 0 && '其中 ' + coldCount + ' 次用于独立选页。'}
              批准后，所列模型可接收授权内容，所有成员共用上限。实际费用取决于服务商。
            </p>
            <button className="text-btn" onClick={() => setLimit(String(minimum))}>
              填写最低上限 · {minimum} 次
            </button>
          </>
        ) : (
          <button className="secondary" onClick={settings}>
            连接模型
          </button>
        )}
      </section>
      <div className="desk-line desk-actions">
        <span className="desk-caption" role="status">
          {problem ?? '在本机生成计划，不调用模型。'}
        </span>
        <button className="primary" disabled={!!problem} onClick={plan}>
          生成计划
          <ArrowRight />
        </button>
      </div>
    </fieldset>
  )
}
