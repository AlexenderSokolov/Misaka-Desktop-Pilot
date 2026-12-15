import { tr } from '../locale'
import { useCopy } from './Copies'
import type { DeskActions, DeskRun, Edition, Proposal } from './service'

type Props = {
  run: DeskRun
  actions: DeskActions
  edition: Edition
  select: (version: number) => void
}
const proposalStatuses = { open: '未处理', accepted: '已采用', dismissed: '保留原文' }

export function Proposals({ run, actions, edition, select }: Props) {
  const [target, choose] = useCopy('proposal:' + run.id + ':target', '')
  const [body, write] = useCopy('proposal:' + run.id + ':body', '')
  const [base, setBase] = useCopy('proposal:' + run.id + ':base', edition.number)
  const original = run.versions.find((v) => v.number === base)?.paragraphs?.find((p) => p.id === target)
  const latest = run.versions.at(-1)!
  const ready = original && body.trim() && !/\n\s*\n/.test(body) && body.trim() !== original.text.trim()
  const proposals = run.proposals ?? []
  if (!edition.paragraphs?.length && !proposals.length) return null
  async function propose() {
    if (!ready) return
    const next = await actions.send({
      action: 'propose',
      runId: run.id,
      version: base,
      paragraphId: target,
      by: '作者',
      body: body.trim(),
    })
    if (next) {
      choose('')
      write('')
    }
  }
  async function decide(item: Proposal, action: 'accept' | 'dismiss') {
    const next = await actions.send({ action, runId: run.id, version: latest.number, proposalId: item.id })
    if (next && action === 'accept') {
      const accepted = next.runs.find((r) => r.id === run.id)?.versions.at(-1)
      if (accepted) select(accepted.number)
    }
  }
  return (
    <section className="desk-rule">
      <h3>{tr('段落建议')}</h3>
      {!!edition.paragraphs?.length && (
        <details>
          <summary>为第 {edition.number} 版留一条建议</summary>
          <fieldset className="desk-subform" disabled={actions.busy}>
            <p className="desk-caption">建议单独保存，采用后生成新版本。底稿更新后只能对照。</p>
            <select
              aria-label={tr('建议段落')}
              value={target}
              disabled={!!target}
              onChange={(e) => {
                const id = e.target.value
                setBase(edition.number)
                choose(id)
                write(edition.paragraphs?.find((p) => p.id === id)?.text ?? '')
              }}
            >
              <option value="">{tr('选择一个段落')}</option>
              {edition.paragraphs.map((p, i) => (
                <option key={p.id} value={p.id}>
                  第 {i + 1} 段 · {p.text.slice(0, 40)}
                </option>
              ))}
            </select>
            {!!target && (
              <>
                <p className="desk-quote">
                  第 {base} 版　{original?.text}
                </p>
                <label className="desk-field">
                  {tr('建议改为')}
                  <textarea
                    value={body}
                    maxLength={120000}
                    rows={3}
                    onChange={(e) => write(e.target.value)}
                  />
                </label>
                {/\n\s*\n/.test(body) && <p className="desk-caution">建议仅可替换一段，请去掉空行。</p>}
                <div className="desk-line">
                  <button className="text-btn" onClick={() => choose('')}>
                    {tr('取消建议')}
                  </button>
                  <button className="secondary" disabled={!ready} onClick={propose}>
                    {tr('保存段落建议')}
                  </button>
                </div>
              </>
            )}
          </fieldset>
        </details>
      )}
      {proposals.map((item) => {
        const before = run.versions
          .find((v) => v.number === item.version)
          ?.paragraphs?.find((p) => p.id === item.paragraphId)
        const stale = item.version !== latest.number || !before
        const active = item.status === 'open'
        return (
          <article key={item.id} className="desk-issue">
            <div className="desk-line">
              <b>
                {item.by} · 第 {item.version} 版 · {proposalStatuses[item.status]}
              </b>
              <button className="text-btn" onClick={() => select(item.version)}>
                {tr('查看底稿')}
              </button>
            </div>
            {before && <p className="desk-quote">{before.text}</p>}
            <p>{item.body}</p>
            {active &&
              (stale ? (
                <p className="desk-caution">底稿已更新，旧建议仅供对照。</p>
              ) : edition.number !== latest.number ? (
                <button className="text-btn" onClick={() => select(latest.number)}>
                  切换到最新版本处理
                </button>
              ) : (
                <fieldset className="desk-line" disabled={actions.busy}>
                  <button className="secondary" onClick={() => decide(item, 'dismiss')}>
                    {tr('保留原段')}
                  </button>
                  {run.draft ? (
                    <span className="desk-caption">请先处理已存草稿。</span>
                  ) : (
                    <button className="secondary" onClick={() => decide(item, 'accept')}>
                      {tr('采用这段建议')}
                    </button>
                  )}
                </fieldset>
              ))}
          </article>
        )
      })}
    </section>
  )
}
