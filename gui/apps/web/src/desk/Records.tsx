import { tr } from '../locale'
import { UsageLine } from '../GenerationControls'
import { useState } from 'react'
import { Check, Circle, LoaderCircle, MessageSquarePlus } from 'lucide-react'
import { useCopy } from './Copies'
import { grants, includesPage, pageList, type DeskActions, type DeskRun, type Receipt } from './service'

type Props = {
  run: DeskRun
  read: (page: number, anchor?: undefined, source?: string) => void
}
const receiptLabels = {
  reserved: '已预留',
  completed: '已完成',
  unknown: '结果待核对',
  unsent: '未发出，额度已释放',
  invalid: '未通过核对',
}
const inquiryLabels = { queued: '等待投递', sent: '已投递', answered: '已回应' }

// One member may re-enter the same kind of task for a targeted lookup.
// A lost response consumes budget, but cannot advance the card.
export function progress(run: DeskRun) {
  const stages = (run.stages ?? []).map((stage) => ({
    ...stage,
    status: undefined as Receipt['status'] | 'invalid' | undefined,
  }))
  const labels = new Map<string, string>()
  const invalid = new Set<string>()
  // A released sequence can be used again. Only the receipt id identifies
  // an attempt. Older snapshots have no sequence and retain their wire order.
  const receipts = [...new Map(run.receipts?.map((r) => [r.id, r])).values()]
  if (receipts.every((r) => r.sequence != null)) receipts.sort((a, b) => a.sequence! - b.sequence!)
  let finished = 0
  for (const receipt of receipts) {
    const stage = stages[receipt.stageIndex ?? finished]
    if (
      receipt.status === 'completed' &&
      (receipt.invalid ||
        (receipt.stageIndex == null &&
          ((receipt.kind === 'select' && !receipt.selectedPages?.length) ||
            (receipt === receipts.at(-1) && run.phase === '选页未通过'))))
    )
      invalid.add(receipt.id)
    if (!stage || receipt.kind !== stage.kind || receipt.by !== stage.by) continue
    labels.set(receipt.id, stage.label)
    if (receipt.toolRequest || stage.status === 'completed') continue
    stage.status = invalid.has(receipt.id) ? 'invalid' : receipt.status
    while (stages[finished]?.status === 'completed') finished++
  }
  return { stages, finished, labels, receipts, invalid }
}

export function Progress({ run }: { run: DeskRun }) {
  if (!run.stages?.length) return null
  const { stages, finished } = progress(run)
  const current = stages.find((s) => s.status !== 'completed')
  return (
    <section className="desk-progress" aria-label={tr('研究进度')}>
      <div className="desk-line">
        <span>{run.practice ? '演示进度' : '研究进度'}</span>
        <span className="desk-caption">
          {finished} / {stages.length} 步有完成回执
        </span>
      </div>
      <ol className="desk-stages">
        {stages.map((s, i) => (
          <li
            key={i}
            data-status={s.status}
            aria-current={s === current && run.status === 'running' ? 'step' : undefined}
          >
            {s.status === 'completed' ? (
              <Check />
            ) : s.status === 'reserved' ? (
              <LoaderCircle className="spin" />
            ) : (
              <Circle />
            )}
            <span>
              {s.label}
              <small>
                {s.by}
                {s.status && s.status !== 'completed' && ' · ' + receiptLabels[s.status]}
              </small>
            </span>
          </li>
        ))}
      </ol>
    </section>
  )
}

export function Inquiries({ run, actions, read }: Props & { actions: DeskActions }) {
  const [who, setWho] = useCopy('ask:' + run.id + ':to', '')
  const [page, setPage] = useCopy('ask:' + run.id + ':page', String(run.first))
  const [question, setQuestion] = useCopy('ask:' + run.id + ':question', '')
  const [sid, pick] = useCopy('ask:' + run.id + ':source', run.sourceId)
  const materials = grants(run)
  const ranges = materials.find((g) => g.sourceId === sid)?.ranges ?? []
  const items = run.inquiries ?? []
  const canAsk =
    !run.practice && run.planVersion && ['running', 'planned', 'stopped', 'interrupted'].includes(run.status)
  const recipients = canAsk
    ? [
        ...new Set(
          progress(run)
            .stages.filter(
              (s) =>
                !['cold', 'select'].includes(s.kind) && s.status !== 'completed' && s.status !== 'reserved',
            )
            .map((s) => s.by),
        ),
      ]
    : []
  const by = who || (recipients.includes('总管') ? '总管' : recipients[0])
  const validPage = includesPage(ranges, Number(page))
  const valid = validPage && !!question.trim() && recipients.includes(by)
  async function queue() {
    if (!valid) return
    const next = await actions.send({
      action: 'ask',
      ...(materials.length > 1 ? { sourceId: sid } : {}),
      runId: run.id,
      by,
      page: Number(page),
      question: question.trim(),
    })
    if (next) setQuestion('')
  }
  if (!items.length && !recipients.length && !question) return null
  return (
    <section className="desk-inquiries">
      {!!items.length && <h3>{tr('追问与回应')}</h3>}
      {items.map((item) => (
        <div className="desk-issue" key={item.id}>
          <div className="desk-line">
            <b>
              {item.by} · {inquiryLabels[item.status]}
            </b>
            <button className="text-btn" onClick={() => read(item.page, undefined, item.sourceId)}>
              查看第 {item.page} {tr('页')}
            </button>
          </div>
          <p>{item.question}</p>
          {item.answer && <p className="desk-quote">{item.answer}</p>}
        </div>
      ))}
      {(!!recipients.length || question) && items.length < 12 && (
        <details>
          <summary>指名追问</summary>
          <fieldset disabled={actions.busy}>
            <p className="desk-caption">
              追问随这位成员下一步工作送达，不增加调用。独立初读不接收追问。
              {run.status === 'planned' && '批准后才会发出。'}
            </p>
            <div className="desk-line desk-target">
              <label>
                {tr('收件成员')}
                <select aria-label={tr('收件成员')} value={by} onChange={(e) => setWho(e.target.value)}>
                  {!recipients.includes(by) && (
                    <option value={by} disabled>
                      {by} · 已开始
                    </option>
                  )}
                  {recipients.map((r) => (
                    <option value={r} key={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {materials.length > 1 && (
                  <select aria-label="追问材料" value={sid} onChange={(e) => pick(e.target.value)}>
                    {materials.map((g, i) => (
                      <option key={g.sourceId} value={g.sourceId}>
                        {i + 1} · {g.name}
                      </option>
                    ))}
                  </select>
                )}
                追问页码
                <input
                  type="number"
                  min={ranges[0]?.first}
                  max={ranges.at(-1)?.last}
                  value={page}
                  onChange={(e) => setPage(e.target.value)}
                  aria-invalid={!validPage}
                />
              </label>
              {validPage && (
                <button className="text-btn" onClick={() => read(Number(page), undefined, sid)}>
                  查看原页
                </button>
              )}
            </div>
            {!validPage && <p className="desk-caution">限本次授权的{pageList(ranges)}。</p>}
            {!recipients.includes(by) && (
              <p className="desk-caution">原定成员的工作已开始。请保留文字或改选其他成员。</p>
            )}
            <label className="desk-field">
              追问内容
              <textarea
                maxLength={1000}
                value={question}
                rows={2}
                placeholder="哪条反证会影响判断？请说明需要核查的地方。"
                onChange={(e) => setQuestion(e.target.value)}
              />
            </label>
            <div className="desk-line">
              <span className="desk-caption">请勿填写私注或未授权的材料。每项研究最多 12 条。</span>
              <button className="secondary" disabled={!valid} onClick={queue}>
                <MessageSquarePlus />
                加入追问
              </button>
            </div>
          </fieldset>
        </details>
      )}
    </section>
  )
}

function ReceiptPages({ numbers, title, read }: { numbers?: number[]; title: string; read: Props['read'] }) {
  const [showAll, expand] = useState(false)
  if (!numbers?.length) return null
  return (
    <div className="desk-record-pages">
      <span className="desk-caption">
        {title} · {numbers.length} {tr('页')}
      </span>
      {(showAll ? numbers : numbers.slice(0, 10)).map((n) => (
        <button key={n} className="text-btn" onClick={() => read(n)}>
          第 {n} {tr('页')}
        </button>
      ))}
      {numbers.length > 10 && (
        <button className="text-btn" onClick={() => expand(!showAll)}>
          {showAll ? '收起页码' : '展开其余 ' + (numbers.length - 10) + ' 页'}
        </button>
      )}
    </div>
  )
}

export function Coverage({ run, receipts }: { run: DeskRun; receipts: Receipt[] }) {
  const submitted = receipts.filter((r) => r.status === 'completed')
  const pages = new Set<string>()
  const works = grants(run)
  for (const r of submitted) {
    if (r.locations) for (const loc of r.locations) pages.add(loc.sourceId + ':' + loc.page)
    else if (works.length === 1) for (const n of r.pages) pages.add(run.sourceId + ':' + n)
  }
  const total = works.flatMap((g) => g.ranges).reduce((n, r) => n + r.last - r.first + 1, 0)
  const edition = run.versions.at(-1)
  const sources = edition?.sources ?? run.sources
  const cited = new Set(sources.map((s) => (s.sourceId ?? run.sourceId) + ':' + s.page))
  const uncertain = receipts.filter((r) => r.status === 'unknown' || r.status === 'reserved')
  return (
    <div className="coverage-line">
      <b>材料覆盖</b>　{tr('授权')} {total} 页 · 有回执的原文选段涉及 {pages.size} 页 · 稿件定位 {cited.size}{' '}
      {tr('页')}
      <div className="desk-caption">
        目录与正文分开统计，选段可能省略页内内容。
        {uncertain.length > 0 && '另有 ' + uncertain.length + ' 次请求待核，不计入确认页数。'}
        {edition && '第 ' + edition.number + ' 版 · ' + (edition.pending ?? run.pending).length + ' 项待核。'}
      </div>
    </div>
  )
}

export function Records({ run, read }: Props) {
  const label = (kind: string) => run.stages?.find((stage) => stage.kind === kind)?.label ?? '工作记录'
  const { labels, receipts, invalid } = progress(run)
  const billable = receipts.filter((r) => r.status !== 'unsent')
  const unsent = receipts.length - billable.length
  const counted = billable.filter((r) => r.tokens != null)
  const total = counted.reduce((sum, r) => sum + (r.tokens ?? 0), 0)
  return (
    <>
      {!run.practice && receipts.length > 0 && <Coverage run={run} receipts={receipts} />}
      {!!receipts.length && (
        <details>
          <summary>
            {run.practice ? '演示步骤' : '调用记录'} · {billable.length}
            {unsent > 0 && ' · 另有 ' + unsent + ' 次未发出'}
          </summary>
          {!run.practice && !!billable.length && (
            <p className="desk-caption">
              {counted.length ? '已报告 ' + total.toLocaleString() + ' tokens。' : ''}
              {counted.length < billable.length &&
                '还有 ' + (billable.length - counted.length) + ' 次用量未知。'}
              费用以服务商账单为准。
            </p>
          )}
          {receipts.map((r) => (
            <div className="desk-issue" key={r.id}>
              <p>
                <b>
                  {labels.get(r.id) ?? label(r.kind)} ·{' '}
                  {receiptLabels[invalid.has(r.id) ? 'invalid' : r.status]}
                </b>
                　{r.by} · {r.model}
              </p>
              {r.status !== 'unsent' && (
                <>
                  {r.responseModel &&
                    /^[A-Za-z0-9_./:@+-]{1,150}$/.test(r.responseModel) &&
                    !/(?:sk-|api[_-]?key|bearer)/i.test(r.responseModel) && (
                      <p className="desk-caption">服务方回报模型 · {r.responseModel}</p>
                    )}
                  {r.contextUsage && <UsageLine value={r.contextUsage} />}
                  {!!r.pageCoverage?.length && (
                    <details className="model-usage">
                      <summary>
                        原文选段 · {r.pageCoverage.filter((p) => p.ranges?.length > 1).length} 页有省略
                      </summary>
                      <p>
                        原文约{' '}
                        {r.pageCoverage
                          .reduce((sum, p) => sum + p.ranges.reduce((n, [a, b]) => n + b - a, 0), 0)
                          .toLocaleString()}{' '}
                        字符
                        {r.inputChars != null &&
                          ' · 含问题、方法与任务说明共 ' + r.inputChars.toLocaleString() + ' 字符'}
                      </p>
                      {r.pageCoverage.map((p) => (
                        <p key={p.sourceNumber + ':' + p.page}>
                          {tr('材料')} {p.sourceNumber} · 第 {p.page} {tr('页')}　
                          {p.ranges.map(([a, b]) => a + 1 + '–' + b).join('、')} 字 / 全页 {p.length} 字
                        </p>
                      ))}
                    </details>
                  )}
                  {r.method && (
                    <p>
                      {tr('已加载')} {r.method.title ?? r.method.id} · {r.method.version} · {r.method.role}
                    </p>
                  )}
                  {grants(run).length > 1 ? (
                    grants(run).map((g, i) => (
                      <div key={g.sourceId}>
                        {(
                          [
                            ['目录', r.directoryLocations],
                            ['选取', r.selectedLocations],
                            ['原文', r.locations],
                          ] as const
                        ).map(([title, locations]) => (
                          <ReceiptPages
                            key={title}
                            title={'材料 ' + (i + 1) + ' · ' + title}
                            numbers={locations?.filter((x) => x.sourceId === g.sourceId).map((x) => x.page)}
                            read={(n) => read(n, undefined, g.sourceId)}
                          />
                        ))}
                      </div>
                    ))
                  ) : (
                    <>
                      {!!r.firstPages?.length && (
                        <p className="desk-caption">
                          首次选入第 {r.firstPages.join('、')} {tr('页')}
                        </p>
                      )}
                      <ReceiptPages title={tr('目录')} numbers={r.directoryPages} read={read} />
                      <ReceiptPages title={tr('选取')} numbers={r.selectedPages} read={read} />
                      <ReceiptPages title={tr('原文')} numbers={r.pages} read={read} />
                    </>
                  )}
                </>
              )}
              {!run.practice && (
                <>
                  {r.status !== 'unsent' && (
                    <p className="desk-caption">
                      {r.inputChars != null && '输入 ' + r.inputChars + ' 字符 · '}
                      {r.tokens != null ? '服务商报告 ' + r.tokens + ' tokens' : 'Token 用量未知'}
                      {r.truncated && ' · 输出被截断'}
                    </p>
                  )}
                  {r.requestId && <small className="desk-caption">请求编号　{r.requestId}</small>}
                  {r.taskId && (
                    <p className="desk-caption">
                      {tr('任务')} {r.sequence}　{r.taskId}
                      {r.nodeId && ' · 节点 ' + r.nodeId}
                    </p>
                  )}
                </>
              )}
            </div>
          ))}
        </details>
      )}
      {!!run.findings.length && (
        <details>
          <summary>成员记录 · {run.findings.length}</summary>
          {run.findings.map((item, i) => (
            <div className="desk-issue" key={i}>
              <b>
                {item.by} · {label(item.kind)}
              </b>
              <p>{item.text}</p>
            </div>
          ))}
        </details>
      )}
    </>
  )
}
