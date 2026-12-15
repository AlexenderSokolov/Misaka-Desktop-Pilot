import { useState } from 'react'
import { api, err, id, refresh, paths, saveBlob, type Session, type Material, type TextAnchor } from './api'
import { Dialog } from './Panels'
import { localOutline } from './ConversationCard'
import { tr } from './locale'

type Node = { id: string; parent?: string; label: string; local: boolean }
type Reply = {
  status?: string
  sessionId?: string
  confirmation?: string
  entries?: Node[]
  hits?: { sourceId: string; name: string; page: number; start: number; end: number; quote: string }[]
  scanned?: number
  complete?: boolean
}
type Props = {
  action: string
  w: string
  session?: Session
  docs: Material[]
  text: string
  read: (sid: string, page: number, anchor: TextAnchor) => void
  close: () => void
  open: (id: string) => void
  carry: (text: string) => Promise<void>
  markdown: () => void
}
export function ActionCard({ action, w, session: s, docs, text, close, open, carry, read, markdown }: Props) {
  const verify = action === 'doc.verify',
    summary = action === 'session.compact' || action === 'session.carry',
    tree = action === 'session.tree' || action === 'session.fork'
  const [value, edit] = useState(() =>
    verify ? text.slice(0, 4096) : summary && s ? localOutline(s.messages) : '',
  )
  const [result, set] = useState<Reply>()
  const [busy, wait] = useState(false)
  const [problem, warn] = useState('')
  const [req, save] = useState<{
    requestId: string
    entryId?: string
    revision?: number
    confirmation?: string
  }>()
  const title = tr(
    verify
      ? '逐字核对引文'
      : tree
        ? '原生会话树'
        : summary
          ? '确认保留的摘要'
          : action === 'session.export'
            ? '导出对话'
            : '复制整段对话',
  )
  async function submit(entryId?: string, confirmed = false) {
    if (busy) return
    wait(true)
    warn('')
    try {
      if (action === 'session.carry') {
        await carry(value)
        return
      }
      const body = {
        action: entryId ? 'session.fork' : tree ? 'session.tree' : action,
        ...(verify
          ? { quote: value, sourceIds: docs.map((d) => d.id) }
          : { sessionId: s?.id, revision: s?.revision, ownerInstanceId: s?.ownerInstanceId }),
        workspaceId: w,
        requestId: id(),
        entryId,
        ...(summary ? { summary: value } : {}),
      }
      if (confirmed) {
        if (!req?.confirmation || s?.revision !== req.revision) throw Error('会话已变化，请重新预览。')
        let next: Reply
        try {
          next = await api.post<Reply>('/actions/execute', { ...body, ...req })
        } catch (e) {
          if (e instanceof TypeError) next = await api.get<Reply>('/receipts/' + req.requestId)
          else throw e
        }
        if (next.status !== 'completed' || !next.sessionId) throw Error('操作结果待核对，请先查阅会话记录。')
        await refresh(paths.sessions(w), paths.session(next.sessionId))
        close()
        open(next.sessionId)
      } else {
        const next = await api.post<Reply>('/actions/preview', body)
        set(next)
        if (next.confirmation)
          save({ requestId: body.requestId, entryId, revision: s?.revision, confirmation: next.confirmation })
      }
    } catch (e) {
      warn(err(e))
    } finally {
      wait(false)
    }
  }
  function exportCopy(format: string) {
    if (!s) return
    const items = s.messages.map(({ role, text, sourceIds, mode }, i) => ({
      id: String(i + 1),
      type: 'message',
      message: { role, content: text },
      sourceIds,
      mode,
    }))
    if (format === 'jsonl') {
      const lines = [JSON.stringify({ type: 'session', id: s.id }), ...items.map((i) => JSON.stringify(i))]
      saveBlob(new Blob([lines.join('\n') + '\n'], { type: 'application/x-ndjson' }), 'Misaka.jsonl')
    } else {
      const page = document.implementation.createHTMLDocument(s.title)
      for (const item of items) {
        const h = page.createElement('h3'),
          p = page.createElement('pre')
        h.textContent = item.message.role
        p.style.whiteSpace = 'pre-wrap'
        p.textContent = item.message.content
        page.body.append(h, p)
      }
      saveBlob(
        new Blob(['<!doctype html><meta charset="utf-8">', page.documentElement.outerHTML], {
          type: 'text/html',
        }),
        'Misaka.html',
      )
    }
  }
  return (
    <Dialog title={title} close={close}>
      {action === 'session.export' ? (
        <>
          <p className="explain">导出当前可见的对话，可能包含已选文献摘录。请核对内容后分享。</p>
          <div className="foot">
            <button className="secondary" onClick={markdown}>
              Markdown
            </button>
            {['html', 'jsonl'].map((f) => (
              <button key={f} className="primary" onClick={() => exportCopy(f)}>
                {f.toUpperCase()}
              </button>
            ))}
          </div>
        </>
      ) : (
        <>
          <p className="explain">
            {verify
              ? '仅在当前选中的材料中逐字查找，结果用于定位，证据关系由作者判断。'
              : summary
                ? '仅采用你在这里确认的摘要。保留原会话记录，当前操作不会发送模型请求。'
                : tree
                  ? '选取一轮已完成的回复，在新会话继续。'
                  : '复制当前分支及其历史，不会重新发送问题。'}
          </p>
          {(verify || summary) && (
            <textarea
              className="action-text"
              aria-label={title}
              maxLength={verify ? 4096 : 12000}
              rows={6}
              value={value}
              onChange={(e) => {
                edit(e.target.value)
                save(undefined)
                set(undefined)
              }}
            />
          )}
          {result?.entries && (
            <div className="doclist">
              {result.entries.length === 0 && <p>尚无可分支的回复。</p>}
              {result.entries.map((n, i) => (
                <button key={n.id} className="result" disabled={busy} onClick={() => void submit(n.id)}>
                  <span>
                    {i + 1} · {n.label}
                  </span>
                  <small>{n.parent ? '↳ ' + n.parent : '起点'}</small>
                </button>
              ))}
            </div>
          )}
          {result?.hits && (
            <div className="doclist">
              <p>
                检查了 {result.scanned} 页，命中 {result.hits.length} 页。
                {!result.complete && '已达到本次检索上限，尚未查完。'}
              </p>
              {result.hits.map((h) => (
                <button
                  key={h.sourceId + ':' + h.page}
                  className="result"
                  onClick={() => read(h.sourceId, h.page, { start: h.start, end: h.end, quote: h.quote })}
                >
                  {h.name} · 第 {h.page} {tr('页')}
                </button>
              ))}
            </div>
          )}
          {problem && <p role="alert">{problem}</p>}
          {req && <p className="hint">{tr('已核对会话版本 · 本机操作 · 0 次模型调用')}</p>}
          <div className="foot">
            <button className="secondary" onClick={close}>
              {tr('取消')}
            </button>
            <button
              className="primary"
              disabled={busy || ((summary || verify) && !value.trim())}
              onClick={() => void submit(req?.entryId, !!req)}
            >
              {req
                ? tr('确认执行')
                : verify
                  ? tr('本机查找')
                  : tree
                    ? tr('读取分支')
                    : action === 'session.carry'
                      ? tr('带摘要新开对话')
                      : tr('预览操作')}
            </button>
          </div>
        </>
      )}
    </Dialog>
  )
}
