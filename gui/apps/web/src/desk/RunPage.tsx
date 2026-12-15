import { tr } from '../locale'
import { Assignments } from './Assignments'
import { ResearchTool, toolName } from '../ToolBindings'
import { profileText } from '../GenerationControls'
import { useState } from 'react'
import { LoaderCircle, Play, Square } from 'lucide-react'
import { Inquiries, Progress, Records, progress } from './Records'
import { Manuscript } from './Manuscript'
import { Alert } from '../Panels'
import {
  grants,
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
  read: (page: number, anchor?: TextAnchor, source?: string) => void
  editPlan?: () => void
  deepen?: () => void
  sourcePack?: boolean
  expandable?: boolean
  warnRemaining?: number
  onExport?: () => void
  reread: (note: PrivateNote) => void
}

function Brief({ run, name }: Pick<RunProps, 'run' | 'name'>) {
  return (
    <div className="desk-brief">
      <dl>
        <dt>{tr('研究编号')}</dt>
        <dd>
          {run.nativeRunId || run.id}
          {run.planVersion && <small className="desk-caption"> · 计划第 {run.planVersion} 版</small>}
        </dd>
        {run.method && (
          <>
            <dt>{tr('研究方法')}</dt>
            <dd>
              {run.method.title ?? run.method.id} · {run.method.version} · {run.method.role}
            </dd>
          </>
        )}
        {grants(run).length > 1 ? (
          <>
            <dt>{tr('材料与授权')}</dt>
            <dd>
              {grants(run).map((g, i) => (
                <p key={g.sourceId}>
                  {tr('材料')} {i + 1} · {g.name} · {pageList(g.ranges)} · 来源版{' '}
                  {g.sourceVersion?.slice(0, 8)}
                </p>
              ))}
              普通取证先取每份前四个授权页，实际输入见调用记录。
            </dd>
          </>
        ) : (
          <>
            <dt>{tr('材料')}</dt>
            <dd>
              {name}
              {run.sourceVersion && (
                <small className="desk-caption" title={run.sourceVersion}>
                  {' '}
                  · 来源版 {run.sourceVersion.slice(0, 8)}
                </small>
              )}
            </dd>
            <dt>{tr('允许查阅')}</dt>
            <dd>
              {pageList(allowed(run))} · 共 {allowed(run).reduce((n, r) => n + r.last - r.first + 1, 0)}{' '}
              {tr('页')}
            </dd>
            <dt>{tr('首次选入')}</dt>
            <dd>{excerpt(allowed(run))}。总管可查阅全部授权页的文字或选段。</dd>
          </>
        )}
        <dt>{tr('总管')}</dt>
        <dd>
          {run.model}
          {!run.practice && !run.members.length && ' · 单人处理'}
        </dd>
        {run.members.length > 0 && (
          <>
            <dt>{tr('协作者')}</dt>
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
            <dt>{tr('中性主题')}</dt>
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
        <dt>{tr('共读交接')}</dt>
        <dd>
          {run.chosen.length > 0 && (
            <p>
              {tr('发给总管')}
              {run.members.length > (run.twoReaders ? 2 : Number(run.independent)) && '及普通成员'}
            </p>
          )}
          {run.chosen.length === 0
            ? '未附私注'
            : run.chosen.map((s) => (
                <p key={s.noteId + s.part}>
                  {grants(run).length > 1 &&
                    '材料 ' + (grants(run).findIndex((g) => g.sourceId === s.sourceId) + 1) + ' · '}
                  第 {s.page} 页 · 私注第 {s.noteVersion} 版 · {s.part === 'text' ? '批注' : '问题'}　
                  {s.value}
                </p>
              ))}
        </dd>
        {!!run.stages?.length && (
          <>
            <dt>{tr('计划步骤')}</dt>
            <dd>{run.stages.map((item) => item.by + ' · ' + item.label).join(' → ')}</dd>
          </>
        )}
        {run.limits && run.mode === 'deep' && (
          <>
            <dt>{tr('研究规模')}</dt>
            <dd>
              {tr('最大深度')} {run.limits.max_depth} · 最多 {run.limits.max_nodes} 个节点
            </dd>
          </>
        )}
        {run.generationResolved && (
          <>
            <dt>本版模型参数</dt>
            <dd>
              {Object.entries(run.generationResolved).map(([who, config]) => (
                <p key={who}>
                  {who} · {profileText(config)} · {config.endpoint}
                </p>
              ))}
            </dd>
          </>
        )}
        <dt>{tr('调用额度')}</dt>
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
        <span>
          {run.mode === 'standard' ? '精简' : '深度'}
          {tr('研究')}
        </span>
        <div className="grow" />
        <span className="desk-caption">
          {run.practice
            ? '固定演示 · 0 次模型调用'
            : run.used + ' / ' + run.limit + ' 次调用 · 剩余 ' + Math.max(0, run.limit - run.used) + ' 次'}
        </span>
      </div>
      <h2>{run.question}</h2>
      {run.outputLanguage && (
        <p className="desk-caption">
          {tr('研究输出语言')} · {run.outputLanguage}
        </p>
      )}
      {run.derivedFrom && (
        <p className="desk-caption">
          {tr('来源研究')} · {run.derivedFrom}
        </p>
      )}
      {!run.practice && props.deepen && ['done', 'limited'].includes(run.status) && (
        <button className="secondary" onClick={props.deepen}>
          {tr('派生深度研究')}
        </button>
      )}
      {run.replacedBy && <p className="desk-caution">已另存修改后的计划，此版不再执行。</p>}
      {running && !run.practice && run.limit - run.used <= (props.warnRemaining ?? 1) && (
        <p role="status" className="desk-caution">
          接近本次调用上限，剩余 {run.limit - run.used} 次。系统不会自动追加额度。
        </p>
      )}
      {run.phase && run.phase !== statuses[run.status] && <p className="desk-caption">{run.phase}</p>}
      <Alert text={deskError(run.error)} />
      {!run.versions.length && !!run.pending.length && (
        <div className="desk-caution">
          <strong>{tr('仍待核对')}</strong>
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
          <summary>{tr('计划与授权范围')}</summary>
          <Brief name={name} run={run} />
        </details>
      )}
      {!revoked && run.toolBindings && (
        <p className="desk-caption">
          允许提出的工具请求　{run.toolBindings.requires.map(toolName).join('、')}。每次执行前确认。
        </p>
      )}
      {!revoked && run.toolRequest && run.workspaceId && <ResearchTool w={run.workspaceId} run={run} />}
      {!revoked &&
        run.toolHistory?.map((op) => (
          <p key={op.id} className="desk-caption">
            {op.role} · {toolName(op.tool)} ·{' '}
            {op.state === 'done'
              ? '操作已完成'
              : op.state === 'abandoned'
                ? '结果未知，已结束等待'
                : '已拒绝'}
          </p>
        ))}
      {!revoked && !planned && <Progress run={run} />}
      {props.expandable && !revoked && !run.practice && (
        <Assignments key={run.id} run={run} actions={actions} />
      )}
      {!run.practice &&
        !revoked &&
        run.allowSupplement != null &&
        run.stages?.some((s) => s.kind === 'evidence') && (
          <div className="desk-line desk-caption">
            {run.allowSupplement
              ? '定向补证上限为一次，须为余下步骤留足额度。'
              : '已关闭可选补证，其他工作照常进行。'}
            {run.allowSupplement && (running || paused) && !run.stages.some((s) => s.readPages) && (
              <button
                className="text-btn"
                disabled={actions.busy}
                onClick={() => actions.send({ action: 'declineSupplement', runId: run.id })}
              >
                拒绝追加补证
              </button>
            )}
          </div>
        )}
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
                {tr('取消')}
              </button>
              <button className="secondary" onClick={() => act('revoke')}>
                {tr('确认撤回')}
              </button>
            </>
          ) : (
            <>
              <button className="text-btn" onClick={() => setRevoking(true)}>
                {tr('撤回授权')}
              </button>
              <div className="grow" />
              {planned && props.editPlan && (
                <button className="secondary" onClick={props.editPlan}>
                  {tr('修改计划')}
                </button>
              )}
              {planned && (
                <button className="primary" onClick={() => act('approve')}>
                  <Play />
                  {tr('批准并开始')}
                </button>
              )}
              {running && (
                <button className="secondary" onClick={() => act('stop')}>
                  <Square />
                  {tr('停止研究')}
                </button>
              )}
              {paused &&
                !run.toolRequest &&
                !run.extension &&
                !waiting &&
                (available ? (
                  confirmRetry && uncertain ? (
                    <>
                      <button className="secondary" onClick={() => setConfirmRetry(false)}>
                        {tr('暂不继续')}
                      </button>
                      <button className="primary" onClick={() => act('resume')}>
                        {tr('确认继续')}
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
              {paused && !run.extension && !run.toolRequest && !waiting && run.canClose && (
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
          <h3>{tr('问题去向')}</h3>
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
