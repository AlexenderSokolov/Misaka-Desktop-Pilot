import { useState } from 'react'
import { BookOpen, Check, Download, FilePenLine, Plus, Save } from 'lucide-react'
import { RichText } from '../RichText'
import { anchorOf, CheckForm, EvidenceList, IssueList } from './Evidence'
import { Proposals } from './Proposals'
import { relations, type Draft, type DeskRun } from './service'
import type { RunProps } from './RunPage'

function VersionChanges({ before, after }: { before: string; after: string }) {
  const left = before.split('\n'),
    right = after.split('\n')
  let start = 0,
    tail = 0
  while (start < left.length && left[start] === right[start]) start++
  while (tail < Math.min(left.length, right.length) - start && left.at(-1 - tail) === right.at(-1 - tail))
    tail++
  return (
    <details>
      <summary>与上一版对照</summary>
      <h4>原文</h4>
      <p className="desk-quote">{left.slice(start, left.length - tail).join('\n') || '（空）'}</p>
      <h4>修改后</h4>
      <p className="desk-quote">{right.slice(start, right.length - tail).join('\n') || '（空）'}</p>
    </details>
  )
}

type Editing = { input: Draft; previous: DeskRun['draft'] }
function signature(draft?: Draft | null) {
  if (!draft) return ''
  return JSON.stringify([
    draft.version,
    draft.body,
    draft.review ?? '',
    draft.checks ?? [],
    draft.issueChecks ?? [],
  ])
}

export function Manuscript({ run, initialVersion, actions, notice, read, reread }: RunProps) {
  const [selected, select] = useState<number | undefined>(initialVersion)
  const [editing, edit] = useState<Editing>()
  const [checking, check] = useState(false)
  const [confirm, ask] = useState<'cancel' | 'discard'>()
  const [discarding, setDiscarding] = useState<DeskRun['draft']>()
  const latest = run.versions.at(-1)!
  const current = run.versions.find((v) => v.number === selected) ?? latest
  const previous = run.versions[run.versions.indexOf(current) - 1]
  const { number: version, body } = current
  const sources = current.sources ?? (version === latest.number ? run.sources : [])
  const pending = current.pending ?? (version === latest.number ? run.pending : [])
  const issues = current.issues ?? (version === latest.number ? run.issues : [])
  const canAdopt =
    (run.status === 'done' || run.status === 'limited') &&
    !pending.length &&
    !!sources.length &&
    (!run.planVersion || !!current.paragraphs?.length)
  const adopted = run.adopted === version
  const input = editing?.input
  const conflict =
    editing &&
    (input?.version !== latest.number ||
      editing.previous?.id !== run.draft?.id ||
      signature(editing.previous) !== signature(run.draft))
  const canSave =
    !actions.busy &&
    !conflict &&
    !checking &&
    !!input?.body.trim() &&
    !input.issueChecks?.some((c) => !c.reason.trim())
  const changed =
    input &&
    (input.body !== latest.body || input.review?.trim() || input.issueChecks?.length || input.checks?.length)
  const dirty = editing && (editing.previous ? signature(editing.previous) !== signature(input) : !!changed)
  function update(fields: Partial<Draft>) {
    if (editing) edit({ ...editing, input: { ...editing.input, ...fields } })
    ask(undefined)
  }
  function finish() {
    edit(undefined)
    check(false)
    ask(undefined)
  }
  function begin(draft?: Draft) {
    select(draft?.version ?? version)
    edit({ input: draft ?? { version: latest.number, body }, previous: run.draft })
    ask(undefined)
  }
  async function save(action: 'draft' | 'revise') {
    if (!input || !canSave) return
    const result = await actions.send({
      action,
      runId: run.id,
      version: input.version,
      body: input.body,
      ...(editing?.previous?.id ? { draftId: editing.previous.id } : {}),
      ...(input.review?.trim() ? { review: input.review.trim() } : {}),
      ...(input.checks?.length ? { checks: input.checks } : {}),
      ...(input.issueChecks?.length ? { issueChecks: input.issueChecks } : {}),
    })
    const next = result?.runs.find((r) => r.id === run.id)
    if (!next) return
    if (action === 'draft') {
      if (next.draft) edit({ input: next.draft, previous: next.draft })
      notice('草稿已存入本机项目。已采用的版本保持不变。')
      ask(undefined)
    } else {
      select(next.versions.at(-1)?.number)
      finish()
    }
  }
  async function returnToNote() {
    const result = await actions.send({ action: 'reread', runId: run.id, version })
    const note =
      result?.notes.find((n) => n.runId === run.id && n.runVersion === version) ??
      result?.notes.find((n) => n.runId === run.id && n.runVersion == null)
    if (note) reread(note)
  }
  function locate(_: string, page: number) {
    const matches = sources.filter((s) => s.page === page)
    if (!matches.length) {
      notice('此页未列入本次依据，请先核对引用。', true)
      return
    }
    const anchor = anchorOf(matches[0])
    if (
      anchor &&
      matches.every((s) => s.start === anchor.start && s.end === anchor.end && s.quote === anchor.quote)
    )
      read(page, anchor)
    else {
      read(page)
      if (matches.length > 1) notice('这页有多条依据，可在“本轮依据”中逐句定位。')
    }
  }
  return (
    <section className="desk-manuscript desk-rule" aria-label="正文与依据">
      <div className="desk-line">
        <h3>正文与依据</h3>
        <div className="grow" />
        {run.adopted != null && <span className="desk-caption">已采用第 {run.adopted} 版</span>}
        <select
          aria-label="稿件版本"
          value={version}
          disabled={!!input || actions.busy}
          onChange={(e) => {
            select(+e.target.value)
            ask(undefined)
          }}
        >
          {run.versions.map((v) => (
            <option key={v.number} value={v.number}>
              第 {v.number} 版 · {v.by}
            </option>
          ))}
        </select>
      </div>
      {!!pending.length && (
        <div className="desk-caution desk-warning">
          <strong>{adopted ? '已采用的版本需要复核' : '本版待核对'}</strong>
          {pending.map((item, i) => (
            <p key={i}>{item}</p>
          ))}
        </div>
      )}
      {current.review && <p className="desk-caption">本版作者核对说明　{current.review}</p>}
      {input ? (
        <fieldset disabled={actions.busy} className="desk-editor">
          <div className="desk-line">
            <b>底稿 · 第 {version} 版</b>
            <span className="desk-caption">
              {dirty
                ? '尚未保存，离开前请保存草稿。'
                : editing?.previous
                  ? '本机草稿已保存'
                  : '保留原稿，修改后另存新版。'}
            </span>
          </div>
          {version !== input.version && (
            <p className="desk-caution">
              正在以旧稿为起点。保存后将追加在第 {input.version} 版之后，请确认保留新版改动。
            </p>
          )}
          <textarea
            aria-label="稿件正文"
            rows={12}
            value={input.body}
            maxLength={120000}
            autoFocus
            onChange={(e) => update({ body: e.target.value })}
          />
          <p className="desk-caption">
            空行分段。页码写成 [1:3]，表示本材料第 3 页。改动判断后需重新核对依据。
          </p>
          <IssueList
            items={issues}
            read={read}
            checks={input.issueChecks}
            change={version === input.version ? (issueChecks) => update({ issueChecks }) : undefined}
          />
          {(!current.paragraphs || !!input.review) && (
            <label className="desk-field">
              作者核对说明
              <textarea
                rows={2}
                maxLength={4000}
                value={input.review ?? ''}
                placeholder="填写核查经过。仅一项待核问题时将作为修订理由。"
                onChange={(e) => update({ review: e.target.value })}
              />
            </label>
          )}
          {version === input.version && !!current.paragraphs?.length && (
            <div className="desk-rule">
              <h3>原句核对</h3>
              <p className="desk-caption">可一次添加多条支持或反驳同一段的原句。保存新版本时逐条核对位置。</p>
              {input.checks?.map((c, i) => (
                <div key={i} className="desk-line desk-issue">
                  <div>
                    <b>
                      第 {current.paragraphs!.findIndex((p) => p.id === c.paragraphId) + 1} 段 · 第 {c.page}{' '}
                      页 · {relations[c.relation]}
                    </b>
                    <p>{c.quote}</p>
                    <p className="desk-caption">{c.reason}</p>
                  </div>
                  <button
                    className="text-btn"
                    onClick={() => update({ checks: input.checks?.filter((_, j) => j !== i) })}
                  >
                    移除此条
                  </button>
                </div>
              ))}
              {checking ? (
                <CheckForm
                  run={run}
                  edition={current}
                  sources={sources}
                  read={read}
                  cancel={() => check(false)}
                  save={(value) => {
                    update({ checks: [...(input.checks ?? []), value] })
                    check(false)
                  }}
                />
              ) : (
                <button
                  className="text-btn"
                  disabled={(input.checks?.length ?? 0) >= 500}
                  onClick={() => check(true)}
                >
                  <Plus />
                  添加原句核对
                </button>
              )}
            </div>
          )}
          {conflict && (
            <div role="alert" className="desk-warning">
              <p className="desk-caution">已有新稿或其他窗口改动了草稿。你的修改保留在上方，请复制后对照。</p>
              <details>
                <summary>对照最新内容</summary>
                <p className="desk-quote">{run.draft?.body ?? latest.body}</p>
              </details>
            </div>
          )}
          {confirm === 'cancel' ? (
            <div className="desk-line desk-actions">
              <span className="desk-caution">放弃此次未保存的修改？</span>
              <button className="secondary" onClick={() => ask(undefined)}>
                继续编辑
              </button>
              <button className="secondary" onClick={finish}>
                放弃修改
              </button>
            </div>
          ) : (
            <div className="desk-line desk-actions">
              <button className="secondary" onClick={() => (dirty || checking ? ask('cancel') : finish())}>
                {dirty ? '取消编辑' : '退出编辑'}
              </button>
              <div className="grow" />
              <button className="secondary" disabled={!canSave || !dirty} onClick={() => save('draft')}>
                <Save />
                保存草稿
              </button>
              <button className="primary" disabled={!canSave || !changed} onClick={() => save('revise')}>
                保存新版本
              </button>
            </div>
          )}
        </fieldset>
      ) : (
        <>
          {run.draft && (
            <fieldset className="desk-subform" disabled={actions.busy}>
              <div className="desk-line">
                <b>有一份本机草稿 · 基于第 {run.draft.version} 版</b>
                <button className="text-btn" onClick={() => begin(run.draft!)}>
                  继续编辑草稿
                </button>
              </div>
              <details>
                <summary>预览草稿</summary>
                <p className="desk-quote">{run.draft.body}</p>
              </details>
              {confirm === 'discard' &&
              discarding?.id === run.draft.id &&
              signature(discarding) === signature(run.draft) ? (
                <div className="desk-line">
                  <span className="desk-caution">删除后无法恢复这份草稿。</span>
                  <button className="text-btn" onClick={() => ask(undefined)}>
                    保留草稿
                  </button>
                  <button
                    className="secondary"
                    onClick={async () => {
                      if (
                        await actions.send({
                          action: 'discardDraft',
                          runId: run.id,
                          version: latest.number,
                          ...(discarding?.id ? { draftId: discarding.id } : {}),
                        })
                      )
                        ask(undefined)
                    }}
                  >
                    确认删除草稿
                  </button>
                </div>
              ) : (
                <button
                  className="text-btn"
                  onClick={() => {
                    setDiscarding(run.draft)
                    ask('discard')
                  }}
                >
                  删除草稿
                </button>
              )}
            </fieldset>
          )}
          <RichText text={body} sources={[run.sourceId]} onRead={locate} />
          {previous && <VersionChanges before={previous.body} after={body} />}
          <fieldset className="desk-line" disabled={actions.busy}>
            {!run.draft && (
              <button className="secondary" onClick={() => begin()}>
                <FilePenLine />
                {version === latest.number ? '编辑正文' : '以此版为底稿'}
              </button>
            )}
            {!!sources.length && (
              <button className="secondary" onClick={returnToNote}>
                <BookOpen />
                带回重读
              </button>
            )}
            <div className="grow" />
            <button className="secondary" onClick={() => actions.exportWord(run.id, version)}>
              <Download />
              导出 Word
            </button>
            {canAdopt && !adopted && (
              <button
                className="primary"
                onClick={() => actions.send({ action: 'adopt', runId: run.id, version })}
              >
                <Check />
                采用此版
              </button>
            )}
          </fieldset>
          <p className="desk-caption">
            重读和 Word 副本均使用第 {version} 版，不含草稿。{!canAdopt && '本稿仍待核对，暂不能采用。'}
          </p>
          <IssueList items={issues} read={read} />
        </>
      )}
      <EvidenceList key={version} edition={current} sources={sources} read={read} />
      {!input && <Proposals edition={current} run={run} actions={actions} select={select} />}
    </section>
  )
}
