import { useEffect, useRef, useState } from 'react'
import { BookOpen, FilePlus2, FileText, NotebookPen, RefreshCw } from 'lucide-react'
import { paths, refresh, type Material, type Notify, type Setup, type TextAnchor } from '../api'
import { PlanCard } from './PlanCard'
import { Reading } from './Reading'
import { RunPage } from './RunPage'
import { allowed, deskPath, pageList, statuses, useDeskActions, type DeskState } from './service'

export type DeskLaunch = { question?: string; sourceId?: string; runId?: string }
type Props = {
  w: string
  launch: DeskLaunch
  setup: Setup
  docs: Material[]
  desk: DeskState
  notice: Notify
  read: (source: string, page: number, anchor?: TextAnchor) => void
  upload: () => void
  settings: () => void
}

type Tab = 'read' | 'plan' | 'run'
type Position = { tab: Tab; sourceId: string; page: number; runId: string }
function restore(w: string) {
  try {
    const value = JSON.parse(sessionStorage.getItem('desk:' + w) || 'null') as Position | null
    if (value && ['read', 'plan', 'run'].includes(value.tab)) return value
  } catch {}
}

export function ResearchDesk({ w, launch, setup, docs, desk, notice, read, upload, settings }: Props) {
  const actions = useDeskActions(w, desk.revision, notice)
  const [last] = useState(() =>
    launch.question === undefined && !launch.runId && !launch.sourceId ? restore(w) : undefined,
  )
  const [tab, setTab] = useState<Tab>(() =>
    launch.question !== undefined
      ? 'plan'
      : launch.sourceId
        ? 'read'
        : (last?.tab ?? (desk.runs.length ? 'run' : 'read')),
  )
  const [runId, setRunId] = useState(launch.runId ?? last?.runId)
  const run = desk.runs.find((r) => r.id === runId) ?? desk.runs[0]
  const [source, select] = useState(
    launch.sourceId ?? last?.sourceId ?? run?.sourceId ?? desk.notes[0]?.sourceId,
  )
  const doc = docs.find((d) => d.id === source) ?? docs[0]
  const [position, go] = useState(last?.page ?? 1)
  const page = doc && position >= 1 && position <= doc.pages ? position : 1
  const [startNote, setStartNote] = useState<string>()
  const [focusNote, focus] = useState<string>()
  const [runVersion, pickVersion] = useState<number>()
  const [real, setReal] = useState(false)
  const [policy, changePolicy] = useState<string>()
  const [initial, setInitial] = useState(launch.question ?? '')
  const scroll = useRef<HTMLDivElement>(null)
  const sample = !!doc && desk.sampleId === doc.id
  const localOnly = !!doc && desk.localOnly?.includes(doc.id)
  const affected = desk.runs.filter((r) => r.sourceId === doc?.id && !r.practice && r.status !== 'revoked')
  const delivered = affected.filter((r) => r.status === 'done' || r.status === 'limited').length
  const notes = desk.notes.filter((n) => n.sourceId === doc?.id)
  const eligible = notes.flatMap((n) => {
    if (!n.runId) return [n]
    const origin = desk.runs.find((r) => r.id === n.runId && r.status !== 'revoked')
    return origin ? [{ ...n, ranges: allowed(origin) }] : []
  })
  const active = tab === 'run' && !run ? 'read' : tab
  useEffect(() => {
    if (scroll.current) scroll.current.scrollTop = 0
    try {
      // Only navigation is remembered here. Private text stays in the local service.
      const next = { tab: active, sourceId: doc?.id, page, runId: run?.id }
      sessionStorage.setItem('desk:' + w, JSON.stringify(next))
    } catch {}
  }, [w, active, doc?.id, page, run?.id])
  function choose(sourceId: string, p = 1) {
    changePolicy(undefined)
    select(sourceId)
    setReal(false)
    setStartNote(undefined)
    focus(undefined)
    setInitial('')
    go(p)
  }
  function start(noteId?: string) {
    setStartNote(noteId)
    setTab('plan')
  }
  function openRun(id: string, version?: number) {
    const target = desk.runs.find((r) => r.id === id)
    if (target && target.sourceId !== doc?.id) choose(target.sourceId, target.first)
    setRunId(id)
    pickVersion(version)
    setInitial('')
    setTab('run')
  }
  async function example() {
    const id = desk.sampleId || (await actions.send({ action: 'sample' }))?.sampleId
    if (id) {
      choose(id)
      setTab('read')
    }
  }
  return (
    <section className="desk" aria-label="共读与研究">
      <div className="desk-tabs" role="group" aria-label="研究工作台">
        <button aria-pressed={active === 'read'} onClick={() => setTab('read')}>
          <BookOpen />
          原文与共读
        </button>
        <button aria-pressed={active === 'plan'} onClick={() => start()}>
          <NotebookPen />
          新建研究
        </button>
        {run && (
          <button aria-pressed={active === 'run'} onClick={() => setTab('run')}>
            <FileText />
            当前研究
          </button>
        )}
        <div className="grow" />
        <button
          aria-label="刷新工作台"
          title="刷新工作台"
          className="icon"
          disabled={actions.busy}
          onClick={() => refresh(deskPath(w), paths.sources(w), paths.setup)}
        >
          <RefreshCw />
        </button>
      </div>
      <div className="scroll desk-scroll" ref={scroll}>
        <div className={'desk-wrap' + (active === 'read' ? ' reading' : '')}>
          {active === 'run' && run ? (
            <>
              {desk.runs.length > 1 && (
                <select aria-label="切换研究" value={run.id} onChange={(e) => openRun(e.target.value)}>
                  {desk.runs.map((r, i) => (
                    <option key={r.id} value={r.id}>
                      {desk.runs.length - i} · {statuses[r.status]} · {r.question} · {pageList(allowed(r))}
                    </option>
                  ))}
                </select>
              )}
              <RunPage
                key={run.id}
                run={run}
                initialVersion={runVersion}
                name={docs.find((d) => d.id === run.sourceId)?.name ?? '材料暂不可用'}
                actions={actions}
                notice={notice}
                read={(p, anchor) => read(run.sourceId, p, anchor)}
                reread={(note) => {
                  choose(note.sourceId, note.page)
                  focus(note.id)
                  setTab('read')
                  notice('已带回共读，原私注保持不变。')
                }}
              />
            </>
          ) : !doc ? (
            <div className="desk-welcome">
              <BookOpen />
              <h2>从一页原文开始</h2>
              <p>《安平县赈务摘录》里，“十有其九”说的是哪些人？</p>
              <p className="desk-caption">
                用六页虚构县志体验批注、核对与改稿。固定演示在本机运行，无需连接模型。
              </p>
              <div className="desk-line">
                <button className="primary" disabled={actions.busy} onClick={example}>
                  打开六页示例
                </button>
                <button className="secondary" onClick={upload}>
                  <FilePlus2 />
                  导入材料
                </button>
              </div>
              <p className="desk-caption">支持有文字层的 PDF、Markdown 和纯文本</p>
            </div>
          ) : (
            <>
              <div className="desk-line desk-library">
                <select aria-label="当前材料" value={doc.id} onChange={(e) => choose(e.target.value)}>
                  {docs.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name} · {d.pages} 页
                      {docs.some((other) => other.name === d.name && other.id !== d.id) &&
                        ' · 编号 ' + d.id.slice(-7)}
                    </option>
                  ))}
                </select>
                {!sample && (
                  <button className="secondary" disabled={actions.busy} onClick={example}>
                    打开六页示例
                  </button>
                )}
                <button className="secondary" onClick={upload}>
                  <FilePlus2 />
                  导入材料
                </button>
                <button className="text-btn" disabled={actions.busy} onClick={() => changePolicy(doc.id)}>
                  {localOnly ? '仅本机阅读 · 更改' : '设为仅本机阅读'}
                </button>
              </div>
              {policy === doc.id && (
                <div className="desk-caution">
                  {localOnly ? (
                    <p>解除后可重新选择这份材料交给模型。已撤回的研究和已清除的内容无法恢复。</p>
                  ) : (
                    <>
                      <p>此材料将不能再加入模型对话和研究。原有对话和已发出的内容无法收回。</p>
                      {affected.length > 0 && (
                        <>
                          <p>
                            将撤回使用此材料的全部 {affected.length} 项模型研究，其中已交付 {delivered} 项。
                            正在进行的研究会停止。
                          </p>
                          <p>
                            交接记录、追问与答复、研究依据和未采用的模型稿将被清除，解除限制后也无法恢复。
                          </p>
                          <p>手改稿、已采用稿和作者草稿仅保留本机副本。演示研究不受影响。</p>
                        </>
                      )}
                    </>
                  )}
                  <div className="desk-line">
                    <button className="secondary" onClick={() => changePolicy(undefined)}>
                      取消
                    </button>
                    <button
                      className="primary"
                      disabled={actions.busy}
                      onClick={async () => {
                        if (
                          await actions.send({ action: 'privacy', sourceId: doc.id, localOnly: !localOnly })
                        ) {
                          setReal(false)
                          changePolicy(undefined)
                        }
                      }}
                    >
                      {localOnly ? '允许重新选择' : '确认仅本机阅读'}
                    </button>
                  </div>
                </div>
              )}
              {sample && (
                <div className="desk-line desk-mode">
                  <span>
                    {real ? '六页虚构材料 · 将使用真实模型' : '六页虚构材料 · 固定演示 · 0 次模型调用'}
                  </span>
                  {active === 'plan' && setup.configured && !localOnly && (
                    <button className="text-btn" onClick={() => setReal(!real)}>
                      {real ? '改用固定演示' : '改用真实模型'}
                    </button>
                  )}
                </div>
              )}
              {sample && active === 'read' && !notes.length && (
                <div className="desk-onboard">
                  <div>
                    <h3>“十有其九”指哪些人？</h3>
                    <p className="desk-caption">
                      对照第 4 页与附注，在“我的问题”写下疑问。保存私注后，可以只把问题交给研究组。
                    </p>
                  </div>
                  <button className="secondary" onClick={() => go(page === 5 ? 4 : 5)}>
                    {page === 5 ? '对照第 4 页' : '试读第 5 页附注'}
                  </button>
                </div>
              )}
              <div hidden={active !== 'read'}>
                <Reading
                  key={doc.id}
                  doc={doc}
                  page={page}
                  go={go}
                  w={w}
                  notes={notes}
                  focusNote={focusNote}
                  runs={desk.runs}
                  actions={actions}
                  notice={notice}
                  plan={start}
                  openRun={openRun}
                  read={(p) => read(doc.id, p)}
                />
              </div>
              {active === 'plan' && localOnly && (!sample || real) ? (
                <p className="desk-caution">仅本机阅读。可继续查原文、写私注，不能发送到模型。</p>
              ) : (
                active === 'plan' && (
                  <PlanCard
                    key={doc.id + ':' + real}
                    doc={doc}
                    practice={sample && !real}
                    setup={setup}
                    initial={initial}
                    notes={
                      startNote
                        ? [...eligible].sort(
                            (a, b) => Number(b.id === startNote) - Number(a.id === startNote),
                          )
                        : eligible
                    }
                    actions={actions}
                    notice={notice}
                    openRun={openRun}
                    settings={settings}
                    read={(p) => read(doc.id, p)}
                  />
                )
              )}
            </>
          )}
        </div>
      </div>
    </section>
  )
}
