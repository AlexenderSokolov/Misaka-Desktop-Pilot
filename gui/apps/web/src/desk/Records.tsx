import { useState } from 'react'
import { Check, Circle, LoaderCircle, MessageSquarePlus } from 'lucide-react'
import { allowed, includesPage, pageList, type DeskActions, type DeskRun, type Receipt } from './service'

type Props = {
  run: DeskRun
  read: (page: number) => void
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
    if (stage.status === 'completed') continue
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
    <section className="desk-progress" aria-label="研究进度">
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
  const [who, setWho] = useState('')
  const [page, setPage] = useState(String(run.first))
  const [question, setQuestion] = useState('')
  const ranges = allowed(run)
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
      {!!items.length && <h3>追问与回应</h3>}
      {items.map((item) => (
        <div className="desk-issue" key={item.id}>
          <div className="desk-line">
            <b>
              {item.by} · {inquiryLabels[item.status]}
            </b>
            <button className="text-btn" onClick={() => read(item.page)}>
              查看第 {item.page} 页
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
                收件成员
                <select aria-label="收件成员" value={by} onChange={(e) => setWho(e.target.value)}>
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
                追问页码
                <input
                  type="number"
                  min={run.first}
                  max={run.last}
                  value={page}
                  onChange={(e) => setPage(e.target.value)}
                  aria-invalid={!validPage}
                />
              </label>
              {validPage && (
                <button className="text-btn" onClick={() => read(Number(page))}>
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
        {title} · {numbers.length} 页
      </span>
      {(showAll ? numbers : numbers.slice(0, 10)).map((n) => (
        <button key={n} className="text-btn" onClick={() => read(n)}>
          第 {n} 页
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

export function Records({ run, read }: Props) {
  const label = (kind: string) => run.stages?.find((stage) => stage.kind === kind)?.label ?? '工作记录'
  const { labels, receipts, invalid } = progress(run)
  const billable = receipts.filter((r) => r.status !== 'unsent')
  const unsent = receipts.length - billable.length
  const counted = billable.filter((r) => r.tokens != null)
  const total = counted.reduce((sum, r) => sum + (r.tokens ?? 0), 0)
  return (
    <>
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
                  {!!r.firstPages?.length && (
                    <p className="desk-caption">首次选入第 {r.firstPages.join('、')} 页</p>
                  )}
                  <ReceiptPages title="目录" numbers={r.directoryPages} read={read} />
                  <ReceiptPages title="选取" numbers={r.selectedPages} read={read} />
                  <ReceiptPages title="原文" numbers={r.pages} read={read} />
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
                      任务 {r.sequence}　{r.taskId}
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
