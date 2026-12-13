import { useState } from 'react'
import { LoaderCircle, Play, Square } from 'lucide-react'
import { Inquiries, Progress, Records, progress } from './Records'
import { Manuscript } from './Manuscript'
import { Alert } from '../Panels'
import {
  allowed,
  deskError,
  excerpt,
  pageList,
  statuses,
  type DeskActions,
  type DeskRun,
  type PrivateNote,
} from './service'
import type { Notify, TextAnchor } from '../api'

export type RunProps = {
  run: DeskRun
  initialVersion?: number
  name: string
  actions: DeskActions
  notice: Notify
  read: (page: number, anchor?: TextAnchor) => void
  reread: (note: PrivateNote) => void
}

function Brief({ run, name }: Pick<RunProps, 'run' | 'name'>) {
  return (
    <div className="desk-brief">
      <dl>
        <dt>研究编号</dt>
        <dd>
          {run.nativeRunId || run.id}
          {run.planVersion && <small className="desk-caption"> · 计划第 {run.planVersion} 版</small>}
        </dd>
        <dt>材料</dt>
        <dd>
          {name}
          {run.sourceVersion && (
            <small className="desk-caption" title={run.sourceVersion}>
              {' '}
              · 来源版 {run.sourceVersion.slice(0, 8)}
            </small>
          )}
        </dd>
        <dt>允许查阅</dt>
        <dd>
          {pageList(allowed(run))} · 共 {allowed(run).reduce((n, r) => n + r.last - r.first + 1, 0)} 页
        </dd>
        <dt>首次选入</dt>
        <dd>{excerpt(allowed(run))}。总管可查阅全部授权页的文字或选段。</dd>
        <dt>总管</dt>
        <dd>
          {run.model}
          {!run.practice && !run.members.length && ' · 单人处理'}
        </dd>
        {run.members.length > 0 && (
          <>
            <dt>协作者</dt>
            <dd>
              {run.members.map((m) => (
                <p key={m}>
                  {m} · {run.memberModels[m]}
                  {run.independent &&
                    (m === run.members[0] || (run.twoReaders && m === run.members[1])) &&
                    ' · 独立初读'}
                </p>
              ))}
            </dd>
          </>
        )}
        {run.independent && (
          <>
            <dt>中性主题</dt>
            <dd>
              {run.topic}
              <p className="desk-caption">
                {run.practice
                  ? '固定演示，不实际选页。'
                  : run.stages?.some((s) => s.kind === 'select')
                    ? '成员先看授权目录，再自行选页。初读不提供研究问题、共读线索或他人初稿。'
                    : '仅按所给材料初读。'}
                {run.twoReaders &&
                  (run.differentModels ? '已要求两人使用不同模型。' : '两位成员各自完成后再对照。')}
                {run.twoReaders &&
                  run.memberModels[run.members[0]] === run.memberModels[run.members[1]] &&
                  '两位初读者使用同一模型。'}
                {!run.practice &&
                  run.memberModels[run.members[0]] === run.model &&
                  '同一模型，分开初读，误判可能相关。'}
              </p>
            </dd>
          </>
        )}
        <dt>共读交接</dt>
        <dd>
          {run.chosen.length > 0 && (
            <p>
              发给总管{run.members.length > (run.twoReaders ? 2 : Number(run.independent)) && '及普通成员'}
            </p>
          )}
          {run.chosen.length === 0
            ? '未附私注'
            : run.chosen.map((s) => (
                <p key={s.noteId + s.part}>
                  第 {s.page} 页 · 私注第 {s.noteVersion} 版 · {s.part === 'text' ? '批注' : '问题'}　
                  {s.value}
                </p>
              ))}
        </dd>
        {!!run.stages?.length && (
          <>
            <dt>计划步骤</dt>
            <dd>{run.stages.map((item) => item.by + ' · ' + item.label).join(' → ')}</dd>
          </>
        )}
        {run.limits && run.mode === 'deep' && (
          <>
            <dt>研究规模</dt>
            <dd>
              最大深度 {run.limits.max_depth} · 最多 {run.limits.max_nodes} 个节点
            </dd>
          </>
        )}
        <dt>调用额度</dt>
        <dd>
          {run.practice
            ? '本机固定演示 · 0 次模型调用'
            : '上限 ' +
              run.limit +
              ' 次，已用 ' +
              run.used +
              ' 次，还可用 ' +
              Math.max(0, run.limit - run.used) +
              ' 次。费用按服务商计价。'}
        </dd>
      </dl>
    </div>
  )
}

export function RunPage(props: RunProps) {
  const { run, actions, name } = props
  const [revoking, setRevoking] = useState(false)
  const [confirmRetry, setConfirmRetry] = useState(false)
  const { stages, finished, receipts } = progress(run)
  const waiting = receipts.some((r) => r.status === 'reserved')
  const uncertain = !run.practice && receipts.some((r) => r.status === 'unknown')
  const planned = run.status === 'planned',
    running = run.status === 'running',
    revoked = run.status === 'revoked'
  const paused = run.status === 'stopped' || run.status === 'interrupted'
  const remaining = Math.max(1, stages.length - finished)
  const available = run.practice || run.limit - run.used >= remaining
  const act = (action: 'approve' | 'revoke' | 'stop' | 'resume' | 'close') =>
    actions.send(
      action === 'approve' && run.planVersion
        ? { action, runId: run.id, planVersion: run.planVersion }
        : { action, runId: run.id },
    )
  return (
    <article className="desk-run">
      <div className="desk-line">
        <span className="desk-status" role="status">
          {running && <LoaderCircle className="spin" />}
          {statuses[run.status]}
        </span>
        <span>{run.mode === 'standard' ? '精简' : '深度'}研究</span>
        <div className="grow" />
        <span className="desk-caption">
          {run.practice
            ? '固定演示 · 0 次模型调用'
            : run.used + ' / ' + run.limit + ' 次调用 · 剩余 ' + Math.max(0, run.limit - run.used) + ' 次'}
        </span>
      </div>
      <h2>{run.question}</h2>
      {run.phase && run.phase !== statuses[run.status] && <p className="desk-caption">{run.phase}</p>}
      <Alert text={deskError(run.error)} />
      {!run.versions.length && !!run.pending.length && (
        <div className="desk-caution">
          <strong>仍待核对</strong>
          {run.pending.map((item, i) => (
            <p key={i}>{item}</p>
          ))}
        </div>
      )}
      {revoked ? (
        <>
          <p className="desk-caption">本次授权已经撤回。手改稿与曾采用的版本只供本机查阅，引用须重新核实。</p>
          {run.archivedDraft && (
            <details>
              <summary>作者草稿 · 基于第 {run.archivedDraft.version} 版</summary>
              <p className="desk-quote">{run.archivedDraft.body}</p>
              {run.archivedDraft.review && <p>{run.archivedDraft.review}</p>}
            </details>
          )}
          {run.archived?.map((v) => (
            <details key={v.number}>
              <summary>
                第 {v.number} 版 · {v.by}
                {v.number === run.adopted && ' · 曾采用'}
              </summary>
              <p style={{ whiteSpace: 'pre-wrap' }}>{v.body}</p>
            </details>
          ))}
        </>
      ) : planned ? (
        <Brief name={name} run={run} />
      ) : (
        <details>
          <summary>计划与授权范围</summary>
          <Brief name={name} run={run} />
        </details>
      )}
      {!revoked && !planned && <Progress run={run} />}
      {paused && waiting && (
        <p className="desk-caution" role="status">
          有请求仍在处理中，请刷新核对后再继续。
        </p>
      )}
      {paused && uncertain && (
        <p className="desk-caution" role="alert">
          上次请求未收到完整回执，可能已计费。继续可能重新发送并占用剩余额度。
        </p>
      )}
      {!revoked && (
        <fieldset className="desk-line desk-actions" disabled={actions.busy}>
          {revoking ? (
            <>
              <span className="desk-caution">
                撤回将停止研究，清除交接记录、依据和未采用的模型稿。手改稿和已采用稿只留本机查阅。
                使用本次重读记录的后续研究会一并撤权。已发出的内容无法收回。
              </span>
              <button className="secondary" onClick={() => setRevoking(false)}>
                取消
              </button>
              <button className="secondary" onClick={() => act('revoke')}>
                确认撤回
              </button>
            </>
          ) : (
            <>
              <button className="text-btn" onClick={() => setRevoking(true)}>
                撤回授权
              </button>
              <div className="grow" />
              {planned && (
                <button className="primary" onClick={() => act('approve')}>
                  <Play />
                  批准并开始
                </button>
              )}
              {running && (
                <button className="secondary" onClick={() => act('stop')}>
                  <Square />
                  停止研究
                </button>
              )}
              {paused &&
                !waiting &&
                (available ? (
                  confirmRetry && uncertain ? (
                    <>
                      <button className="secondary" onClick={() => setConfirmRetry(false)}>
                        暂不继续
                      </button>
                      <button className="primary" onClick={() => act('resume')}>
                        确认继续
                      </button>
                    </>
                  ) : (
                    <button
                      className="primary"
                      onClick={() => (uncertain ? setConfirmRetry(true) : act('resume'))}
                    >
                      <Play />
                      按原计划继续
                    </button>
                  )
                ) : (
                  <span className="desk-caption">
                    {run.used >= run.limit
                      ? '调用额度已用尽。'
                      : '剩余额度不足以完成其余 ' + remaining + ' 个步骤。'}
                  </span>
                ))}
              {paused && !waiting && run.canClose && (
                <button className="secondary" onClick={() => act('close')}>
                  结束研究并取回阶段稿
                </button>
              )}
            </>
          )}
        </fieldset>
      )}
      {!revoked && <Inquiries run={run} actions={actions} read={props.read} />}
      {!revoked && !run.versions.length && !!run.issues.length && (
        <section className="desk-rule">
          <h3>问题去向</h3>
          {run.issues.map((item, i) => (
            <div className="desk-issue" key={i}>
              <p>
                <b>{item.decision}</b>　{item.question}
              </p>
              <p className="desk-caption">{item.reason}</p>
            </div>
          ))}
        </section>
      )}
      {!revoked && <Records run={run} read={props.read} />}
      {!!run.versions.length && !revoked && <Manuscript {...props} />}
    </article>
  )
}
