import { tr } from '../locale'
import { useState } from 'react'
import { BookOpen, Plus } from 'lucide-react'
import type { TextAnchor } from '../api'
import {
  grants,
  includesPage,
  pageList,
  relations,
  type Check,
  type DeskRun,
  type Edition,
  type Evidence,
  type Issue,
  type IssueCheck,
} from './service'

type Read = (page: number, anchor?: TextAnchor, source?: string) => void
export function anchorOf(source: Evidence): TextAnchor | undefined {
  const { start, end, quote } = source
  if (start == null || end == null || start < 0 || end - start !== Array.from(quote).length || !quote) return
  return { start, end, quote }
}

function paragraphLabel(edition: Edition, id?: string) {
  const index = edition.paragraphs?.findIndex((p) => p.id === id) ?? -1
  return index >= 0 ? '第 ' + (index + 1) + ' 段' : ''
}

export function EvidenceList({
  edition,
  sources,
  read,
}: {
  edition: Edition
  sources: Evidence[]
  read: Read
}) {
  const [filter, setFilter] = useState('')
  const paragraphs = edition.paragraphs ?? []
  const visible = filter ? sources.filter((s) => s.paragraphId === filter) : sources
  const selected = paragraphs.find((p) => p.id === filter)
  return (
    <section className="desk-rule">
      <div className="desk-line">
        <h3>{tr('本轮依据')}</h3>
        {paragraphs.length > 0 && (
          <select aria-label={tr('按段落查依据')} value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="">全部段落 · {sources.length} 条依据</option>
            {paragraphs.map((p, i) => (
              <option key={p.id} value={p.id}>
                第 {i + 1} 段{p.pending?.length ? ' · 待核' : ''}　{p.text.slice(0, 28)}
              </option>
            ))}
          </select>
        )}
      </div>
      <p className="desk-caption">页码指向原文。请核对上下文、同页反例和适用范围。</p>
      {!!edition.links?.length && (
        <details>
          <summary>共读线索在稿件中的位置</summary>
          {edition.links.map((link, i) => (
            <div key={i} className="desk-line desk-record-pages">
              <span>
                第 {link.page} 页 · 私注第 {link.noteVersion} 版 ·{' '}
                {link.part === 'question' ? '问题' : '批注'}
              </span>
              {link.paragraphIds.length ? (
                link.paragraphIds.map((id) => (
                  <button key={id} className="text-btn" onClick={() => setFilter(id)}>
                    {paragraphLabel(edition, id)}
                  </button>
                ))
              ) : (
                <span className="desk-caption">{tr('未关联到正文')}</span>
              )}
            </div>
          ))}
        </details>
      )}
      {selected && (
        <div className="desk-quote">
          <p>{selected.text}</p>
          {selected.pending?.map((item, i) => (
            <p className="desk-caution" key={i}>
              {item}
            </p>
          ))}
          <button className="text-btn" onClick={() => setFilter('')}>
            {tr('显示全部段落')}
          </button>
        </div>
      )}
      {visible.map((s, i) => {
        const anchor = anchorOf(s)
        const paragraph = paragraphLabel(edition, s.paragraphId)
        return (
          <article className="desk-source-row" key={i}>
            <div className="desk-line">
              <button className="text-btn" onClick={() => read(s.page, anchor, s.sourceId)}>
                <BookOpen />第 {s.page} 页 · {s.label}
              </button>
              <div className="desk-line">
                {!!paragraph && (
                  <button className="text-btn" onClick={() => setFilter(s.paragraphId!)}>
                    {paragraph}
                  </button>
                )}
                {s.relation && <b data-relation={s.relation}>{relations[s.relation]}</b>}
              </div>
            </div>
            <p className="desk-quote">
              {anchor ? (
                <>
                  {s.before}
                  <mark>{s.quote}</mark>
                  {s.after}
                </>
              ) : (
                s.quote
              )}
            </p>
            {s.reason && <p>{s.reason}</p>}
            <small title={'来源版 ' + s.version + (s.layer ? ' · 文字层 ' + s.layer : '')}>
              {s.verified === true
                ? (s.checkedBy ?? '') + '已核对'
                : s.verified === false
                  ? '仍需核对'
                  : '待作者判断'}{' '}
              · {anchor ? '第 ' + (anchor.start + 1) + '–' + anchor.end + ' 字' : '页级定位'}
              {s.printedPage ? ' · 印刷页码 ' + s.printedPage : ''} · 来源版 {s.version.slice(0, 8)}
              {s.layer ? ' · 文字层 ' + s.layer.slice(0, 8) : ''}
            </small>
          </article>
        )
      })}
      {!visible.length && (
        <p className="desk-caption">{filter ? '这段正文暂无可定位的来源。' : '本稿暂无可定位的来源。'}</p>
      )}
    </section>
  )
}

export function CheckForm({
  run,
  edition,
  sources,
  read,
  save,
  cancel,
  initial,
}: {
  initial?: Evidence
  run: DeskRun
  edition: Edition
  sources: Evidence[]
  read: Read
  save: (value: Check) => void
  cancel: () => void
}) {
  const paragraphs = edition.paragraphs!
  const [id, choose] = useState(initial?.paragraphId ?? paragraphs[0].id)
  const [sid, selectSource] = useState(initial?.sourceId ?? run.sourceId)
  const grant = grants(run).find((g) => g.sourceId === sid)
  const ranges = grant?.ranges ?? []
  const [page, setPage] = useState(initial ? String(initial.page) : '')
  const [quote, setQuote] = useState(initial?.quote ?? '')
  const [offset, startAt] = useState(initial?.start != null ? String(initial.start + 1) : '')
  const [reason, explain] = useState('')
  const [relation, classify] = useState<Check['relation']>('pending')
  const validPage = includesPage(ranges, Number(page))
  const validStart = !offset || (Number.isInteger(+offset) && +offset > 0)
  const ready = validPage && validStart && quote.trim() && quote.length <= 8000 && reason.trim()
  const references = sources.filter((s) => s.paragraphId === id)
  function useSource(s: Evidence) {
    selectSource(s.sourceId ?? run.sourceId)
    setPage(String(s.page))
    setQuote(s.quote)
    startAt(s.start != null ? String(s.start + 1) : '')
  }
  return (
    <div className="desk-subform">
      <label className="desk-field">
        {tr('底稿段落')}
        <select aria-label={tr('底稿段落')} value={id} onChange={(e) => choose(e.target.value)}>
          {paragraphs.map((p, i) => (
            <option value={p.id} key={p.id}>
              第 {i + 1} 段 · {p.text.slice(0, 42)}
            </option>
          ))}
        </select>
      </label>
      <p className="desk-quote">{paragraphs.find((p) => p.id === id)?.text}</p>
      <p className="desk-caption">
        按底稿段落核对。新增段落请先存为新版。原句相同但位置不同，可填写首字序号。
      </p>
      {!!references.length && (
        <div className="desk-record-pages">
          {references.map((s, i) => (
            <button key={i} className="text-btn" onClick={() => useSource(s)}>
              {run.materials?.length && run.materials.length > 1
                ? '材料 ' + (run.materials.findIndex((g) => g.sourceId === s.sourceId) + 1) + ' · '
                : ''}
              填入第 {s.page} 页引文{references.length > 1 ? ' ' + (i + 1) : ''}
            </button>
          ))}
        </div>
      )}
      <div className="desk-line desk-target">
        <label>
          {grants(run).length > 1 && (
            <select
              aria-label={tr('原文材料')}
              value={sid}
              onChange={(e) => {
                selectSource(e.target.value)
                setQuote('')
                setPage('')
                startAt('')
              }}
            >
              {grants(run).map((g, i) => (
                <option key={g.sourceId} value={g.sourceId}>
                  {i + 1} · {g.name}
                </option>
              ))}
            </select>
          )}
          {tr('原文页码')}
          <input
            type="number"
            min={ranges[0]?.first}
            max={ranges.at(-1)?.last}
            value={page}
            onChange={(e) => {
              setPage(e.target.value)
              startAt('')
            }}
          />
        </label>
        <label>
          {tr('首字序号')}
          <input
            type="number"
            placeholder={tr('选填')}
            min={1}
            value={offset}
            onChange={(e) => startAt(e.target.value)}
          />
        </label>
        {validPage && (
          <button className="text-btn" onClick={() => read(+page, undefined, sid)}>
            查原文
          </button>
        )}
      </div>
      {page && !validPage && <p className="desk-caution">请选择{pageList(ranges)}。</p>}
      <label className="desk-field">
        {tr('核对原句')}
        <textarea
          rows={2}
          value={quote}
          maxLength={8000}
          onChange={(e) => {
            setQuote(e.target.value)
            startAt('')
          }}
          placeholder="粘贴本页连续原文。正文中需标明对应页码，如 [1:3]。"
        />
      </label>
      <label className="desk-field">
        {tr('与本段的关系')}
        <select
          aria-label={tr('与本段的关系')}
          value={relation}
          onChange={(e) => classify(e.target.value as Check['relation'])}
        >
          {Object.entries(relations).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label className="desk-field">
        {tr('核对理由')}
        <textarea
          rows={2}
          value={reason}
          maxLength={4000}
          onChange={(e) => explain(e.target.value)}
          placeholder="这句话能说明什么？还缺哪些依据？"
        />
      </label>
      <div className="desk-line">
        <button className="text-btn" onClick={cancel}>
          {tr('取消核对')}
        </button>
        <button
          className="secondary"
          disabled={!ready}
          onClick={() =>
            save({
              paragraphId: id,
              ...(grants(run).length > 1 ? { sourceId: sid } : {}),
              page: +page,
              quote,
              relation,
              reason: reason.trim(),
              ...(offset ? { start: +offset - 1 } : {}),
            })
          }
        >
          <Plus />
          {tr('记入本次修改')}
        </button>
      </div>
    </div>
  )
}

export function IssueList({
  items,
  checks,
  change,
  read,
}: {
  items: Issue[]
  checks?: IssueCheck[]
  change?: (items: IssueCheck[]) => void
  read: Read
}) {
  const [filter, setFilter] = useState('')
  const [gaps, setGaps] = useState(false)
  if (!items.length) return null
  const pending = items.filter((item) => item.decision === '待核').length
  const canFilter = pending > 0 && pending < items.length
  const grouped = new Map<string, number[]>()
  const topic = (item: Issue) =>
    (item.impact?.trim() || item.question).toLocaleLowerCase().replace(/[\s，。？！、,?!]/gu, '')
  items.forEach((item, i) => {
    const key = topic(item)
    grouped.set(key, [...(grouped.get(key) ?? []), i])
  })
  const groups = [...grouped.entries()].filter(([key, rows]) => key && rows.length > 1)
  return (
    <section className="desk-rule">
      <h3>{tr('问题去向')}</h3>
      {canFilter && (
        <label className="desk-check">
          <input
            type="checkbox"
            checked={gaps}
            onChange={(e) => {
              setGaps(e.target.checked)
              setFilter('')
            }}
          />
          {tr('只看待核的')} {pending} 项
        </label>
      )}
      {groups.length > 0 && (
        <label className="desk-field">
          {tr('按争议查看')}
          <select
            value={filter}
            onChange={(e) => {
              setFilter(e.target.value)
              setGaps(false)
            }}
          >
            <option value="">
              {tr('全部')} {items.length} 条原始意见
            </option>
            {groups.map(([key, rows]) => (
              <option key={key} value={key}>
                {items[rows[0]].impact ?? items[rows[0]].question} · {rows.length} 条
              </option>
            ))}
          </select>
        </label>
      )}
      {items.map((item, i) => {
        if (canFilter && gaps && item.decision !== '待核') return null
        if (filter && groups.some(([k]) => k === filter) && filter !== topic(item)) return null
        const index = i + 1
        const check = checks?.find((c) => c.index === index)
        const update = (value?: IssueCheck) => {
          const other = checks?.filter((c) => c.index !== index) ?? []
          change?.(value ? [...other, value] : other)
        }
        return (
          <div className="desk-issue" key={i}>
            {item.by && item.page && (
              <button className="text-btn" onClick={() => read(item.page!, undefined, item.sourceId)}>
                {item.by} · 第 {item.page} {tr('页')}
              </button>
            )}
            <p>
              <b>
                {item.checkedBy && item.checkedBy + ' · '}
                {item.decision}
              </b>
              　{item.question}
            </p>
            {item.impact && (
              <p>
                {tr('影响的判断')}　{item.impact}
              </p>
            )}
            {item.check && (
              <p>
                {tr('建议核查')}　{item.check}
              </p>
            )}
            <p className="desk-caption">{item.reason}</p>
            {change && (
              <>
                <label className="desk-check">
                  <input
                    type="checkbox"
                    checked={!!check}
                    disabled={!check && (checks?.length ?? 0) >= 100}
                    onChange={(e) =>
                      update(e.target.checked ? { index, decision: '待核', reason: '' } : undefined)
                    }
                  />
                  {item.decision === '待核' ? '记录第 ' + index + ' 项的处理' : '重新判断第 ' + index + ' 项'}
                </label>
                {check && (
                  <>
                    <select
                      aria-label={'第 ' + index + ' 项处理决定'}
                      value={check.decision}
                      onChange={(e) =>
                        update({ ...check, decision: e.target.value as IssueCheck['decision'] })
                      }
                    >
                      {['待核', '修订', '保留', '暂不采纳'].map((decision) => (
                        <option key={decision}>{decision}</option>
                      ))}
                    </select>
                    <textarea
                      aria-label={'第 ' + index + ' 项理由'}
                      maxLength={4000}
                      rows={2}
                      value={check.reason}
                      onChange={(e) => update({ ...check, reason: e.target.value })}
                      placeholder="说明改动、驳回理由或还缺的依据，引用可写作 [1:5]"
                    />
                  </>
                )}
              </>
            )}
          </div>
        )
      })}
    </section>
  )
}
