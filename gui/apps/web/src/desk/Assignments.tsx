import { tr } from '../locale'
import { useState } from 'react'
import { grants, type DeskActions, type DeskRun } from './service'
import { useCopy } from './Copies'
import { progress } from './Records'

export type Extension = {
  id: string
  by: string
  model: string
  sourceId: string
  number: number
  page: number
  question: string
  limit: number
  before: number
  version: number
  approved?: boolean
}

export function Assignments({ run, actions }: { run: DeskRun; actions: DeskActions }) {
  const { stages, receipts } = progress(run)
  const ext = run.extension
  const readers = [
    ...new Set(stages.filter((s) => s.kind === 'final' || s.kind === 'evidence').map((s) => s.by)),
  ]
  const documents = grants(run)
  const [by, assign] = useState('总管'),
    [sid, choose] = useState(run.sourceId),
    [page, locate] = useState(String(run.first))
  const [question, edit] = useCopy('branch:' + run.id, '')
  const blocked =
    run.status === 'running' && receipts.at(-1)?.kind === 'final' && receipts.at(-1)?.status === 'reserved'
  const canAsk =
    run.nativeRunId &&
    !run.toolRequest &&
    ['running', 'stopped', 'interrupted'].includes(run.status) &&
    !blocked
  const decide = (accept: boolean) => {
    if (ext)
      void actions.send({
        action: 'decideExtension',
        runId: run.id,
        proposalId: ext.id,
        planVersion: ext.version,
        accept,
      })
  }
  return (
    <section className="desk-rule">
      <details>
        <summary>任务板 · {stages.length} 项分工</summary>
        <ol className="assignment-list">
          {stages.map((s, i) => {
            const receipt = receipts.filter((r) => r.stageIndex === i).at(-1)
            const prior = stages[i - 1]
            const first = s.kind === 'cold' || s.kind === 'select'
            const matching = (item: { by: string; kind: string }) => item.by === s.by && item.kind === s.kind
            const finding = run.findings.filter(matching)[stages.slice(0, i).filter(matching).length]
            return (
              <li key={i}>
                <strong>
                  {s.label} · {s.by}
                </strong>
                <span>
                  {s.status === 'completed'
                    ? '已交付'
                    : s.status === 'reserved'
                      ? '进行中'
                      : s.status === 'invalid'
                        ? '待重新核对'
                        : run.status === 'stopped'
                          ? '暂停'
                          : prior && prior.status !== 'completed'
                            ? '等待前一步'
                            : '待执行'}
                </span>
                <small>
                  {first ? '独立取材，首稿封存' : prior ? '接续 ' + prior.label : '按计划开展'}
                  {s.extra ? ' · ' + s.extra.question : ''}
                  {receipt?.taskId ? ' · ' + receipt.taskId : ''}
                </small>
                {s.status === 'completed' && !first && finding?.text && <p>{finding.text}</p>}
              </li>
            )
          })}
        </ol>
      </details>
      {run.extensions?.map((item) => (
        <p key={item.id} className="desk-caption">
          {item.approved ? '已批准' : '未采用'} · 第 {item.version} 版补充要求 · {item.by} · {item.question}
        </p>
      ))}
      {ext ? (
        <div className="tool-confirm">
          <b>
            补充研究 · {ext.by} · {ext.model}
          </b>
          <p>{ext.question}</p>
          <p>
            {tr('材料')} {ext.number} 第 {ext.page} 页。沿用原授权，新增 1 步取证。总调用上限 {ext.before} →{' '}
            {ext.limit}。批准后计划更新为第 {ext.version + 1} 版。
          </p>
          {run.status === 'running' ? (
            <p>当前请求结束后暂停，等待你的决定。</p>
          ) : (
            <div className="tool-row">
              <button type="button" className="secondary" onClick={() => decide(false)}>
                {tr('沿用原计划')}
              </button>
              <button type="button" className="primary" onClick={() => decide(true)}>
                {tr('批准补充取证')}
              </button>
            </div>
          )}
        </div>
      ) : (
        canAsk && (
          <details>
            <summary>追加一项研究任务</summary>
            <fieldset className="tool-box" disabled={actions.busy}>
              <label>
                {tr('指派成员')}
                <select value={by} onChange={(e) => assign(e.target.value)}>
                  {readers.map((r) => (
                    <option key={r}>{r}</option>
                  ))}
                </select>
              </label>
              <label>
                {tr('核查材料')}
                <select
                  value={sid}
                  onChange={(e) => {
                    choose(e.target.value)
                    locate(String(documents.find((d) => d.sourceId === e.target.value)?.ranges[0].first ?? 1))
                  }}
                >
                  {documents.map((m, i) => (
                    <option key={m.sourceId} value={m.sourceId}>
                      {i + 1} · {m.name || m.sourceId}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {tr('授权文件页')}
                <input type="number" min={1} value={page} onChange={(e) => locate(e.target.value)} />
              </label>
              <label>
                {tr('补充取证要求')}
                <textarea value={question} maxLength={1000} onChange={(e) => edit(e.target.value)} />
              </label>
              <button
                type="button"
                className="secondary"
                disabled={!question.trim() || !page}
                onClick={() =>
                  void actions
                    .send({
                      action: 'proposeExtension',
                      runId: run.id,
                      planVersion: run.planVersion!,
                      by,
                      sourceId: sid,
                      page: Number(page),
                      question,
                    })
                    .then((next) => {
                      if (next) edit('')
                    })
                }
              >
                查看计划和用量变化
              </button>
            </fieldset>
          </details>
        )
      )}
    </section>
  )
}
