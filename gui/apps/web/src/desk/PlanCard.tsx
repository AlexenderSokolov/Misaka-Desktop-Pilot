import { tr } from '../locale'
import { GenerationFields, generationIssue, profileText } from '../GenerationControls'
import type { Generation } from '../api'
import { useCopy, useCopies } from './Copies'
import { acceptable, Materials, size } from './Materials'
import { MethodPicker, type MethodChoice } from '../Marketplace'
import { grants, type Grant, type DeskRun } from './service'
import { useState, useEffect } from 'react'
import { ArrowRight, BookOpenCheck, LockKeyhole, Plus, Users } from 'lucide-react'
import {
  api,
  modelLabel,
  paths,
  refresh,
  stepIssue,
  stepProvider,
  type Material,
  type Notify,
  type Setup,
} from '../api'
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

export type PlanSeed = { mode?: 'standard' | 'deep'; members?: string[]; method?: MethodChoice }
type Props = {
  derive?: DeskRun
  languageControl?: boolean
  seed?: PlanSeed
  workspace?: string
  draftKey?: string
  documents?: Material[]
  additional?: Grant[]
  blocked?: string[]
  supportsMarket?: boolean
  allowControl?: boolean
  multi?: boolean
  editing?: DeskRun
  changeAdditional?: (v: Grant[]) => void
  settingsPath?: string
  doc: Material
  practice: boolean
  initial: string
  notes: PrivateNote[]
  setup: Setup
  actions: DeskActions
  notice: Notify
  settings: () => void
  openRun: (id: string) => void
  read: (page: number, source?: string) => void
}

export function PlanCard({
  derive,
  languageControl,
  seed,
  workspace = '',
  draftKey = 'new',
  documents = [],
  additional = [],
  blocked = [],
  allowControl = false,
  multi = false,
  supportsMarket = false,
  editing,
  changeAdditional,
  settingsPath,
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
  const key = 'plan:' + draftKey + ':'
  const prefs = setup.preferences
  const copies = useCopies()
  const [adding, setAdding] = useState(false)
  const defaults =
    editing?.mode ?? (practice ? 'standard' : derive ? 'deep' : (seed?.mode ?? prefs?.mode ?? 'standard'))
  const [fields, change] = useCopy(key + 'fields', {
    outputLanguage:
      editing?.outputLanguage ?? derive?.outputLanguage ?? ('zh-CN' as NonNullable<Plan['outputLanguage']>),
    question: initial || (practice ? exampleQuestion : ''),
    method: (editing?.method ?? (!practice ? seed?.method : null) ?? null) as MethodChoice | null,
    limit: String(editing?.limit ?? prefs?.limit ?? ''),
    mode: defaults as Plan['mode'],
    members:
      editing?.members ??
      (!practice ? seed?.members : undefined) ??
      (defaults === 'deep' ? setup.sisters.slice(0, 2) : []),
    allowSupplement: editing?.allowSupplement ?? true,
    generationSettings: editing?.generationSettings ?? ({} as Generation),
    rolesGeneration: editing?.rolesGeneration ?? ({} as Record<string, Generation>),
    whole: practice,
    preference: editing?.independent,
    both: editing?.twoReaders ?? false,
    heterogeneous: editing?.differentModels ?? false,
    topic: editing?.topic ?? (practice ? '本县赈灾与救助' : ''),
    chosen:
      editing?.chosen.map(({ noteId, noteVersion, part, value }) => ({ noteId, noteVersion, part, value })) ??
      ([] as Selection[]),
  })
  const { question, method, limit, mode, members, whole, preference, both, heterogeneous, topic, chosen } =
    fields
  function update<K extends keyof typeof fields>(key: K) {
    type Value = (typeof fields)[K]
    return (value: Value | ((old: Value) => Value)) =>
      change((old) => ({ ...old, [key]: typeof value === 'function' ? value(old[key]) : value }))
  }
  const setQuestion = update('question'),
    setMethod = update('method'),
    setLimit = update('limit'),
    setMode = update('mode'),
    setMembers = update('members'),
    setWhole = update('whole'),
    setPreference = update('preference'),
    setBoth = update('both'),
    setHeterogeneous = update('heterogeneous'),
    setTopic = update('topic'),
    setChosen = update('chosen')
  const [ranges, setRanges] = useCopy<PageRange[]>(
    key + doc.id,
    derive && derive.sourceId === doc.id
      ? grants(derive)[0].ranges
      : editing && editing.sourceId === doc.id
        ? grants(editing)[0].ranges
        : [{ first: 1, last: doc.pages }],
  )
  const first = ranges[0].first,
    last = ranges.at(-1)!.last
  useEffect(() => {
    if (!copies.rows[key + 'fields']) copies.put(key + 'fields', fields)
  }, [key])
  const readers = practice ? exampleReaders : setup.sisters
  const model = practice ? '演示' : setup.coordinatorModel
  const other = practice ? [] : additional
  const materials = [{ sourceId: doc.id, ranges }, ...other]
  const count = materials.reduce((n, g) => n + size(g.ranges), 0)
  const granted = (n: PrivateNote, primary = ranges) => {
    const grant = n.sourceId === doc.id ? primary : other.find((g) => g.sourceId === n.sourceId)?.ranges
    return (
      !!grant &&
      covers(grant, n) &&
      !n.required?.some((need) => {
        const chosenRanges =
          need.sourceId === doc.id ? primary : other.find((g) => g.sourceId === need.sourceId)?.ranges
        return (
          !chosenRanges || !covers(chosenRanges, { ...n, page: need.ranges[0].first, ranges: need.ranges })
        )
      })
    )
  }
  const validPages =
    count <= 500 &&
    other.every((g) =>
      acceptable(
        g,
        documents.find((d) => d.id === g.sourceId),
      ),
    ) &&
    ranges.every(
      ({ first, last }, i) =>
        Number.isInteger(first) &&
        Number.isInteger(last) &&
        first > (ranges[i - 1]?.last ?? 0) &&
        last >= first &&
        last <= doc.pages,
    )
  const full =
    validPages &&
    size(ranges) === doc.pages &&
    other.every((g) => size(g.ranges) === documents.find((d) => d.id === g.sourceId)?.pages)
  const truncated = validPages && materials.some((g) => size(g.ranges) > 4)
  const deep = mode === 'deep'
  const independent =
    members.length > 0 &&
    (preference ?? (prefs?.recommendIndependent !== false && deep && whole && full && truncated))
  const pairAvailable = independent && members.length >= (deep ? 3 : 2)
  const twoReaders = pairAvailable && both
  const differentModels = twoReaders && !practice && heterogeneous
  const stageOf = (m: string) => {
    const index = members.indexOf(m)
    if (index < 0) return ''
    if (index < (twoReaders ? 2 : Number(independent))) return 'cold'
    return deep && index === members.length - 1 ? 'review' : ''
  }
  const memberModel = (m: string) =>
    practice ? '演示' : prefs?.stageModels?.[stageOf(m)] || setup.sisterModels?.[m]
  const custom = !practice && setup.modelCapabilities
  const roleKey = (s: string) => (s === '总管' ? 'last_order' : s)
  const roleSettings = Object.fromEntries(
    ['总管', ...members].flatMap((name) => {
      const key = roleKey(name)
      const options = fields.rolesGeneration?.[key]
      return options && Object.keys(options).length ? [[key, options]] : []
    }),
  )
  const recipients = ['总管', ...members].map((name, index) => {
    const ref = index === 0 ? model : (memberModel(name) ?? '')
    const id = ref.split('/', 1)[0]
    const provider = setup.providers.find((p) => p.id === id)
    const issue = id === stepProvider ? stepIssue(provider, ref.slice(id.length + 1)) : ''
    const key = roleKey(name)
    const caps = setup.modelCapabilities?.[ref]
    const source = {
      ...prefs?.generationSettings,
      ...prefs?.rolesGeneration?.[key],
      ...prefs?.stageGeneration?.[stageOf(name)],
      ...fields.generationSettings,
    }
    const settings = { ...source, ...roleSettings[key] }
    const conflict =
      !practice && prefs?.allowedLocalModel && ref !== prefs.allowedLocalModel
        ? '本项目只允许指定的本机模型，请调整接收者。'
        : custom && ref
          ? generationIssue(caps, settings)
          : ''
    return {
      name,
      ref,
      address: caps?.endpoint || provider?.baseUrl,
      issue: issue || conflict,
      source,
      settings,
    }
  })
  const setupIssue = recipients.find((r) => r.issue)?.issue
  const sameModel = twoReaders && memberModel(members[0]) === memberModel(members[1])
  const available = notes.filter((n) => validPages && granted(n))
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
    if (!practice && (prefs?.localOnly || materials.some((g) => blocked.includes(g.sourceId))))
      return '项目或材料仅限本机阅读。请核对隐私设置或移出受限材料。'
    if (!practice && prefs?.limit && +limit > prefs.limit)
      return '当前上限为 ' + prefs.limit + ' 次。请调低本次额度。'
    if (other.length && !multi) return '当前服务仅支持一份材料，请确认后再继续。'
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
    setChosen((old) => old.filter((s) => notes.some((n) => n.id === s.noteId && granted(n, next))))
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
      await refresh(paths.setup, ...(settingsPath ? [settingsPath] : []))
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
      ...(languageControl && !practice ? { outputLanguage: fields.outputLanguage ?? 'zh-CN' } : {}),
      ...(derive || editing?.derivedFrom ? { derivedFrom: derive?.id ?? editing?.derivedFrom } : {}),
      ...(custom
        ? { generationSettings: fields.generationSettings || {}, rolesGeneration: roleSettings }
        : {}),
      ...(allowControl && !practice ? { allowSupplement: fields.allowSupplement } : {}),
      ...(other.length ? { materials } : {}),
      ...(supportsMarket && method && !practice ? { method } : {}),
      ...(editing ? { replacesRunId: editing.id } : {}),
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
        <h2>{editing ? '修改第 ' + (editing.planVersion ?? 1) + ' 版计划' : '拟定研究计划'}</h2>
        <span className="desk-caption">先选材料和分工，再核对计划并批准。</span>
      </div>
      <label className="desk-field">
        {tr('研究问题')}
        <textarea
          rows={Math.min(6, Math.max(2, question.split('\n').length))}
          maxLength={4000}
          aria-label={tr('研究问题')}
          placeholder="你想用这份材料核对什么？"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
        />
      </label>
      {derive && (
        <p className="desk-caption">
          从研究 {derive.id} 派生。请重新核对材料和预算，旧稿、私注和批准均不自动转交。
        </p>
      )}
      {languageControl && !practice && (
        <label className="desk-line">
          {tr('研究输出语言')}
          <select
            aria-label={tr('研究输出语言')}
            value={fields.outputLanguage ?? 'zh-CN'}
            onChange={(e) => update('outputLanguage')(e.target.value as NonNullable<Plan['outputLanguage']>)}
          >
            <option value="zh-CN">简体中文</option>
            <option value="ja">日本語</option>
            <option value="en">English</option>
          </select>
        </label>
      )}
      {question.length > 4000 && <p className="desk-caution">请将研究问题缩短到 4000 字以内。</p>}
      {practice && <p className="desk-caption">离线演示按县志样题返回固定结果。更改题目不会调用模型。</p>}
      <section className="desk-rule">
        <div className="desk-line">
          <h3>{other.length ? '材料 1 · ' + doc.name : '允许查阅范围'}</h3>
          <div className="grow" />
          <button
            className="text-btn"
            disabled={doc.pages > 500}
            onClick={() => changeRanges([{ first: 1, last: doc.pages }])}
          >
            全本 · {doc.pages} {tr('页')}
          </button>
        </div>
        <p className="desk-caption">按文件页序填写。先缩小结束页，再添加不连续页段。间隔页不交给研究组。</p>
        {ranges.map((r, i) => (
          <div className="desk-line desk-range" key={i}>
            {ranges.length > 1 && <span className="desk-caption">第 {i + 1} 段</span>}
            <label>
              {tr('起始页')}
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
              {tr('结束页')}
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
                {tr('移除')}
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
            {tr('添加页段')}
          </button>
          <div className={validPages ? 'desk-caption' : 'desk-caution'} aria-live="polite">
            {validPages ? (
              <>
                共 {count} 页 · {other.length ? '授权范围合计' : '首次选入　'}
                <strong>{!other.length && excerpt(ranges)}</strong>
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

      {multi && !practice && documents.length > 1 && changeAdditional && (
        <Materials
          docs={documents}
          primary={doc}
          other={other}
          blocked={blocked}
          read={read}
          change={(next) => {
            changeAdditional(next)
            setChosen((old) =>
              old.filter((s) =>
                notes.some(
                  (n) =>
                    n.id === s.noteId &&
                    (n.sourceId === doc.id ||
                      next.some((g) => g.sourceId === n.sourceId && covers(g.ranges, n))),
                ),
              ),
            )
          }}
        />
      )}
      <section className="desk-rule">
        <div className="desk-line">
          <h3>
            <LockKeyhole />
            相关共读
          </h3>
          <span className="desk-caption">仅你可见 · 已选 {chosen.length} 项</span>
        </div>
        <p className="desk-caption">
          默认不附私注。总管和普通成员会收到你勾选的文字和出处。独立初读者看不到这些线索。
        </p>
        {notes
          .filter((n) => n.required && n.required.length > 1 && !granted(n))
          .map((n) => (
            <p className="desk-caption" key={n.id}>
              重读笔记「第 {n.runVersion} 版」需要完整来源，当前不能勾选。
              {n.required?.map((g) => (g.name ?? '材料') + ' ' + pageList(g.ranges)).join('、')}
            </p>
          ))}
        {chosen.some((s) => !selectedNote(s)) && (
          <p className="desk-caution">
            已选私注的版本或授权范围发生变化。
            <button className="secondary" onClick={() => setChosen(chosen.filter((s) => selectedNote(s)))}>
              移出失效的选择
            </button>
          </p>
        )}
        {available.length === 0 && (
          <p className="desk-caption">
            {notes.length
              ? '所选范围内没有私注。可直接在上方写中性问题，不附其他页的出处。'
              : '还没有相关私注，可以直接生成计划。'}
          </p>
        )}
        {available.map((n) => (
          <div key={n.id} className="desk-pick">
            <button className="text-btn" onClick={() => read(n.page, n.sourceId)}>
              <BookOpenCheck />
              {other.length > 0 &&
                '材料 ' + (materials.findIndex((g) => g.sourceId === n.sourceId) + 1) + ' · '}
              第 {n.page} 页 · 私注第 {n.version} 版
              {n.sourceVersion && (
                <small title={n.sourceVersion}>
                  {tr('来源版')} {n.sourceVersion.slice(0, 8)}
                </small>
              )}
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
            {tr('研究方式')}
          </h3>
          <div className="desk-toggle" role="group" aria-label={tr('研究方式')}>
            <button aria-pressed={!deep} onClick={() => pickMode('standard')}>
              {tr('精简')}
            </button>
            <button aria-pressed={deep} onClick={() => pickMode('deep')}>
              {tr('深度')}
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
          {!readers.length && (
            <p className="desk-caption">{tr('没有可用的协作者，精简研究仍可由总管独自完成。')}</p>
          )}
          {!practice && ready && readers.length < 3 && (
            <button className="text-btn" onClick={createReader}>
              <Plus />
              {tr('添加协作者')}
            </button>
          )}
          {missing && <p className="desk-caution">成员或模型已经变化，请重新选择。</p>}
          <label className="desk-check">
            <input
              type="checkbox"
              aria-label={tr('独立初读')}
              checked={independent}
              disabled={!members.length}
              onChange={(e) => setPreference(e.target.checked)}
            />
            {tr('独立初读')}
            {members.length ? ' · ' + members[0] : ' · 先选择一名协作者'}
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
                {tr('中性主题')}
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
      {supportsMarket && !practice && (
        <MethodPicker w={workspace} members={members.slice(coldCount)} value={method} onChange={setMethod} />
      )}
      <section className="desk-rule">
        <h3>{tr('接收人及用量')}</h3>
        {custom && model && (
          <details className="model-limits">
            <summary>本次研究的上下文窗口和推理强度</summary>
            <GenerationFields
              caps={custom[model]}
              value={fields.generationSettings}
              inherited={prefs?.generationSettings}
              onChange={update('generationSettings')}
            />
            <p className="desk-caption">
              本次调整优先于项目与成员偏好。异模型有不同上限，可为下方成员单独调整。推理和正文可能共用输出额度。
            </p>
          </details>
        )}
        {recipients.map(({ name, ref, address, issue, source, settings: spec }, i) => (
          <div key={name}>
            <p>
              {name} · {modelLabel(setup, ref) || '未连接模型'}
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
            {custom && ref && (
              <details className="model-limits">
                <summary>
                  {name} · {profileText(spec)}
                  {custom[ref]?.researchDefault === 'low' &&
                    (!spec.reasoning || spec.reasoning === 'auto') &&
                    '（低）'}
                </summary>
                <GenerationFields
                  caps={custom[ref]}
                  label={name + ' '}
                  value={fields.rolesGeneration?.[roleKey(name)]}
                  inherited={source}
                  onChange={(setting) =>
                    update('rolesGeneration')((old) => ({ ...old, [roleKey(name)]: setting }))
                  }
                />
              </details>
            )}
            {issue && <p className="desk-caution">{issue}</p>}
          </div>
        ))}
        {validPages && (
          <p className="desk-caption">
            {materials
              .map(
                (g, i) =>
                  '材料 ' +
                  (i + 1) +
                  ' · ' +
                  (i === 0 ? doc.name : documents.find((d) => d.id === g.sourceId)?.name) +
                  ' · 允许查阅 ' +
                  pageList(g.ranges),
              )
              .join(' / ')}
            {!other.length && ' · 首次选入 ' + excerpt(ranges)}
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
              {tr('本次调用上限')}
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
            {allowControl &&
              members.length > coldCount + Number(deep) &&
              materials.some((g) => size(g.ranges) > 4) && (
                <label className="desk-check">
                  <input
                    type="checkbox"
                    checked={fields.allowSupplement}
                    onChange={(e) => update('allowSupplement')(e.target.checked)}
                  />
                  允许取证成员在预算内追加一次定向补证，保留交稿所需额度。
                </label>
              )}
            <button className="text-btn" onClick={() => setLimit(String(minimum))}>
              填写最低上限 · {minimum} 次
            </button>
          </>
        ) : (
          <button className="secondary" onClick={settings}>
            {tr('连接模型')}
          </button>
        )}
      </section>
      {editing && (
        <div className="desk-caution">
          保存后旧计划失效，新版本需重新批准。
          {[
            question !== editing.question && '研究问题',
            JSON.stringify(materials) !==
              JSON.stringify(grants(editing).map((g) => ({ sourceId: g.sourceId, ranges: g.ranges }))) &&
              '材料及页段',
            custom &&
              (JSON.stringify(fields.generationSettings) !== JSON.stringify(editing.generationSettings) ||
                JSON.stringify(roleSettings) !== JSON.stringify(editing.rolesGeneration)) &&
              '窗口或推理设置',
            editing.limit !== +limit && !practice && '调用上限',
            (editing.model !== model ||
              editing.mode !== mode ||
              editing.independent !== independent ||
              JSON.stringify(editing.members) !== JSON.stringify(members)) &&
              '模型或分工',
            JSON.stringify(editing.chosen.map((v) => v.value)) !==
              JSON.stringify(chosen.map((v) => v.value)) && '共读交接',
            (editing.method?.id !== method?.id || editing.method?.version !== method?.version) && '研究方法',
          ]
            .filter(Boolean)
            .join('、') || '请核对本次计划'}
          。
        </div>
      )}
      <div className="desk-line desk-actions">
        <span className="desk-caption" role="status">
          {problem ?? '在本机生成计划，不调用模型。'}
        </span>
        <button className="primary" disabled={!!problem} onClick={plan}>
          {tr('生成计划')}
          <ArrowRight />
        </button>
      </div>
    </fieldset>
  )
}
