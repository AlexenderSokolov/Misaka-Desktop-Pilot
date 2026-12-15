import { tr } from '../locale'
import { useState } from 'react'
import { ListChecks } from 'lucide-react'
import { type Material } from '../api'
import { statuses, grants, type DeskRun } from './service'

const modes = [
  ['快速了解', '概括本页回应的核心问题、结论和适用范围，逐项注明出处。'],
  ['梳理论证', '以主张、前提、支持原句和推理缺口重建论证。'],
  ['追问前提', '指出本页没有明说的前提，说明哪些解释仍需额外证据。'],
  ['换角度', '从材料未充分记录的人群或立场出发，提出另一种可检验的解释。'],
  ['对照', '对照两份材料的口径和结论，列出共同点、冲突及各自页码。'],
  ['转译', '将原文转述为现代汉语，保留关键术语和限定，列出有争议的译法和理由。'],
  ['重读', '重新核对上下文和页下注，列出足以改变先前判断的反例。'],
  ['继续提问', '从仍然缺少证据的内容中提炼一个可查证的问题，指出应当补查的线索。'],
] as const
export type ReadPlan = (question: string, other?: { id: string; page: number }) => void
type Props = {
  start: ReadPlan
  doc: Material
  page: number
  documents: Material[]
  runs: DeskRun[]
  openRun: (id: string) => void
  blocked: string[]
  configured: boolean
}
export function ReadActions({ start, doc, page, documents, runs, openRun, blocked, configured }: Props) {
  const [choice, pick] = useState(0),
    [sid, select] = useState(''),
    [at, move] = useState(1)
  const [name, task] = modes[choice]
  const compare = choice === 4
  const available = documents.filter((other) => other.id !== doc.id && !blocked.includes(other.id))
  const peer = available.find((other) => other.id === sid)
  const eligible = !compare || (peer && Number.isInteger(at) && at > 0 && at <= peer.pages)
  // Only the legacy service used title-prefixed prompts as a record of a reading.
  const results = runs.filter(
    (run) =>
      !run.practice &&
      grants(run).some((source) => source.sourceId === doc.id) &&
      modes.some(([label]) => run.question.startsWith('【' + label + '】')),
  )
  return (
    <details className="read-actions">
      <summary>
        <ListChecks size={15} /> {tr('选择读法')}
        {results.length ? ' · ' + results.length + ' 次记录' : ''}
      </summary>
      <div className="desk-line">
        <select aria-label={tr('本页读法')} value={choice} onChange={(e) => pick(+e.target.value)}>
          {modes.map(([label], i) => (
            <option key={label} value={i}>
              {label}
            </option>
          ))}
        </select>
        <span className="desk-caption">
          材料 1 · 第 {page} {tr('页')}
        </span>
      </div>
      <p>{task}</p>
      {compare && (
        <div className="desk-line">
          <select
            aria-label={tr('选择对照材料')}
            value={sid}
            onChange={(e) => {
              select(e.target.value)
              move(1)
            }}
          >
            <option value="">选择另一份材料</option>
            {available.map((m, i) => (
              <option key={m.id} value={m.id}>
                {i + 1} · {m.name}（{m.pages} 页）
              </option>
            ))}
          </select>
          {peer && (
            <label>
              {tr('文件页')}
              <input
                aria-label="对照材料文件页"
                type="number"
                min={1}
                max={peer.pages}
                value={at || ''}
                onChange={(e) => move(+e.target.value)}
              />
            </label>
          )}
        </div>
      )}
      <p className="desk-caption">
        {blocked.includes(doc.id)
          ? '本材料仅本机阅读，可继续查阅记录。'
          : !configured
            ? '需要先接入模型。在原文中仍可写私注和划线。'
            : '新计划只带入上述页码，不含私人批注。核对计划并批准后才会调用模型。'}
      </p>
      <button
        className="secondary"
        disabled={!eligible || !configured || blocked.includes(doc.id)}
        onClick={() =>
          start('【' + name + '】' + task, compare && peer ? { id: peer.id, page: at } : undefined)
        }
      >
        用读法拟定研究计划
      </button>
      {results.map((r) => (
        <p key={r.id}>
          <button className="text-btn" onClick={() => openRun(r.id)}>
            {statuses[r.status]} · {r.question.slice(0, 26)} · {r.versions.length} 版
          </button>
        </p>
      ))}
    </details>
  )
}
