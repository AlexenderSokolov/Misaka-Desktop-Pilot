import { tr } from './locale'
import { Vault } from './Vault'
import { ToolConnections } from './ToolBindings'
import { useEffect, useRef, useState } from 'react'
import { ChevronRight, Download, ExternalLink, FolderOpen, Library, RefreshCw, Search } from 'lucide-react'
import { api, err, paths, refresh, url, useGet, type Material } from './api'

type Entry = {
  key: string
  version: number
  title: string
  author: string
  date: string
  type: string
  publication: string
  doi: string
}
type Attachment = { key: string; version: number; name: string; managed: boolean }
type Session = { session: string; collections: { key: string; name: string }[] }
type Annotation = { key: string; version: number; page: number; quote: string; comment: string }
type RecordRow = { origin: string; digest: string; sourceId: string; name: string } & (
  | { kind: 'folder' }
  | { kind: 'zotero'; item: Entry; attachment: Attachment }
)
type Import = Material & { reused: boolean; annotations: number; skipped: number; localOnly?: boolean }
type Choice = { item: Entry; attachment: Attachment; annotations: Record<string, number> }
type Props = { w: string; initialConnection?: string; onImport: (ids: string[]) => void }
const entryUrl = (key: string) => 'zotero://select/library/items/' + key
const requestData = (item: Entry, pdf: Attachment) => ({
  item: item.key,
  itemVersion: item.version,
  attachment: pdf.key,
  version: pdf.version,
})
const localId = (file: File) => file.webkitRelativePath || file.name
const citation = (item: Entry) =>
  [item.author, item.publication, item.date, item.doi].filter(Boolean).join(' · ')
async function fingerprint(value: string | ArrayBuffer) {
  const bytes = await crypto.subtle.digest(
    'SHA-256',
    typeof value === 'string' ? new TextEncoder().encode(value) : value,
  )
  return [...new Uint8Array(bytes)].map((x) => x.toString(16).padStart(2, '0')).join('')
}

export function Connections({ w, onImport, initialConnection }: Props) {
  const base = '/workspaces/' + url(w) + '/market'
  const originPath = base + '/origins'
  const { data, error } = useGet<{ records: RecordRow[] }>(originPath, !!w)
  const records = data?.records ?? []
  const [busy, setBusy] = useState(false)
  const [message, say] = useState('')
  const [problem, warn] = useState('')
  const [link, setLink] = useState<Session>()
  const [items, show] = useState<Entry[]>([])
  const [detail, setDetail] = useState<{ item: Entry; attachments: Attachment[] }>()
  const [notes, preview] = useState<Record<string, Annotation[]>>({})
  const [queue, basket] = useState<Choice[]>([])
  const [collection, filter] = useState('')
  const [search, find] = useState('')
  const [start, offset] = useState(0)
  const [files, list] = useState<File[]>([])
  const [selected, pick] = useState<File[]>([])
  const [changes, mark] = useState<Record<string, string>>({})
  const input = useRef<HTMLInputElement>(null)
  const attached = useRef(true)
  const ticket = useRef('')
  useEffect(() => {
    attached.current = true
    return () => {
      attached.current = false
      if (ticket.current)
        void api.post(base + '/zotero', { action: 'disconnect', session: ticket.current }).catch(() => {})
    }
  }, [base])
  async function work(action: () => Promise<void>) {
    if (busy) return
    setBusy(true)
    say('')
    warn('')
    try {
      await action()
    } catch (e) {
      warn(err(e))
    } finally {
      setBusy(false)
    }
  }
  function zotero<T>(action: string, opts: object = {}) {
    return api.post<T>(base + '/zotero', { session: link?.session ?? '', action, ...opts })
  }
  async function browse(at: number = 0, session = link?.session, folder = collection, query = search) {
    const result = await zotero<{ entries: Entry[] }>('list', {
      collection: folder,
      search: query,
      start: at,
      session,
    })
    offset(at)
    show(result.entries)
    setDetail(undefined)
    preview({})
  }
  async function view(item: Entry) {
    const value = await zotero<{ item: Entry; attachments: Attachment[] }>('files', { item: item.key })
    setDetail(value)
    preview({})
  }
  function queueFile(item: Entry, attachment: Attachment) {
    const others = queue.filter((q) => q.attachment.key !== attachment.key)
    basket(others.length === queue.length ? [...others, { item, attachment, annotations: {} }] : others)
  }
  async function importAll(which: 'folder' | 'zotero') {
    const jobs: (() => Promise<Import>)[] =
      which === 'folder'
        ? selected.map((f) => async () => {
            const hash = await fingerprint(localId(f))
            return api.file(base + '/folder/' + hash + '/materials', f) as Promise<Import>
          })
        : queue.map(
            (q) => () =>
              zotero<Import>('import', { ...requestData(q.item, q.attachment), annotations: q.annotations }),
          )
    const done: Import[] = [],
      warnings: string[] = []
    for (const [i, job] of jobs.entries()) {
      if (!attached.current) break
      say('正在导入 ' + (i + 1) + ' / ' + jobs.length)
      try {
        const result = await job()
        done.push(result)
        if (which === 'folder') {
          const name = localId(selected[i])
          mark((prev) => ({ ...prev, [name]: result.reused ? '已沿用原版本' : '已导入项目' }))
        }
      } catch (e) {
        warnings.push((which === 'folder' ? selected[i].name : queue[i].attachment.name) + ' · ' + err(e))
      }
    }
    const skipped = done.reduce((n, x) => n + x.skipped, 0)
    const annotations = done.reduce((n, x) => n + x.annotations, 0)
    say(
      '已导入 ' +
        done.filter((d) => !d.reused).length +
        ' 份，沿用原版本 ' +
        done.filter((d) => d.reused).length +
        ' 份。' +
        (annotations ? '另存 ' + annotations + ' 条私人批注。' : '') +
        (done.some((d) => d.localOnly) ? '已沿用相应来源的仅本机阅读设置。' : ''),
    )
    if (skipped) warnings.push(skipped + ' 条划线无法唯一定位到原页，已跳过。')
    warn(warnings.join('　'))
    if (!warnings.length) which === 'folder' ? pick([]) : basket([])
    await refresh(originPath, paths.sources(w), '/workspaces/' + url(w) + '/desk')
    if (done.length && attached.current) await onImport(done.map((d) => d.id))
  }
  async function compare() {
    const entries: Record<string, string> = {}
    for (const file of selected) {
      const id = 'folder:' + (await fingerprint(localId(file)))
      const previous = records.find((r) => r.origin === id)
      entries[localId(file)] = !previous
        ? '未导入'
        : previous.digest === (await fingerprint(await file.arrayBuffer()))
          ? '与已导入内容相同'
          : '内容变化，导入后保留两个版本'
    }
    mark(entries)
  }
  const backLink = (item: Entry) => (
    <a href={entryUrl(item.key)} target="_blank" rel="noreferrer">
      返回 Zotero <ExternalLink size={13} />
    </a>
  )
  return (
    <fieldset disabled={busy}>
      <p className="hint">
        在本机为当前项目导入副本。原文和私注不会自动发送给模型。导入新版本保留旧版及其引文。
      </p>
      {error && <p role="alert">{err(error)}</p>}
      {message && (
        <p className="market-note" role="status">
          {message}
        </p>
      )}
      {problem && (
        <p className="market-note" role="alert">
          {problem}
        </p>
      )}
      <Vault w={w} onImport={onImport} />
      <ToolConnections w={w} initialConnection={initialConnection} parent={detail?.item.key} />
      <div className="market-connection">
        <div className="market-heading">
          <Library />
          <h3>Zotero · 本机只读</h3>
          {!link ? (
            <button
              className="primary"
              onClick={() =>
                void work(async () => {
                  const session = await zotero<Session>('connect')
                  if (!attached.current) {
                    await zotero('disconnect', { session: session.session })
                    return
                  }
                  ticket.current = session.session
                  setLink(session)
                  filter('')
                  find('')
                  await browse(0, session.session, '', '')
                })
              }
            >
              连接 Zotero
            </button>
          ) : (
            <button
              className="secondary"
              onClick={() =>
                void work(async () => {
                  await zotero('disconnect')
                  ticket.current = ''
                  setLink(undefined)
                  show([])
                  setDetail(undefined)
                  preview({})
                  basket([])
                  find('')
                  filter('')
                  say('已断开连接。已导入的副本仍在项目里，材料授权可在「原文与共读」中单独撤回。')
                })
              }
            >
              {tr('断开连接')}
            </button>
          )}
        </div>
        {!link ? (
          <p className="hint">
            打开本机 Zotero，在「设置 → 高级」中允许其他应用通过本地 API
            访问。只访问个人文献库，读取所选条目的题录和本机托管的 PDF。手动选择批注后才会导入。
          </p>
        ) : (
          <>
            {!detail ? (
              <>
                <div className="market-tools">
                  <div className="search">
                    <Search />
                    <input
                      type="search"
                      placeholder="查找题名或作者"
                      aria-label="查找 Zotero 文献"
                      value={search}
                      onChange={(e) => find(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                          e.preventDefault()
                          void work(() => browse())
                        }
                      }}
                    />
                  </div>
                  <select
                    aria-label="Zotero 分类"
                    value={collection}
                    onChange={(e) => {
                      const next = e.target.value
                      filter(next)
                      void work(() => browse(0, link.session, next))
                    }}
                  >
                    <option value="">{tr('个人文献库')}</option>
                    {link.collections.map((c) => (
                      <option key={c.key} value={c.key}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="market-buttons">
                  <button className="secondary" onClick={() => void work(() => browse())}>
                    <RefreshCw />
                    {tr('查找与刷新')}
                  </button>
                  {start > 0 && (
                    <button className="text-btn" onClick={() => void work(() => browse(start - 25))}>
                      {tr('上一页')}
                    </button>
                  )}
                  {items.length === 25 && (
                    <button className="text-btn" onClick={() => void work(() => browse(start + 25))}>
                      {tr('下一页')}
                    </button>
                  )}
                </div>
                <div className="market-list">
                  {items.map((item) => (
                    <button
                      className="market-zrow"
                      key={item.key}
                      onClick={() => void work(() => view(item))}
                    >
                      <span>
                        {item.title}
                        <small>{citation(item)}</small>
                      </span>
                      <ChevronRight />
                    </button>
                  ))}
                  {!busy && !items.length && <p>没有匹配的文献。</p>}
                </div>
              </>
            ) : (
              <>
                <button
                  className="text-btn"
                  onClick={() => {
                    setDetail(undefined)
                    preview({})
                  }}
                >
                  ‹ 返回文献库
                </button>
                <p>
                  <b>{detail.item.title}</b>
                </p>
                <small>{citation(detail.item)}</small>
                {backLink(detail.item)}
                {!detail.attachments.length && (
                  <p className="hint">未发现 PDF 附件。可从本地文件夹选择材料。</p>
                )}
                {detail.attachments.map((a) => {
                  const selected = queue.find((q) => q.attachment.key === a.key)
                  return (
                    <div className="market-sample" key={a.key}>
                      <label className="market-selector">
                        <input
                          type="checkbox"
                          disabled={!a.managed || (!selected && queue.length >= 12)}
                          checked={!!selected}
                          onChange={() => queueFile(detail.item, a)}
                        />
                        <span>
                          {a.name}
                          <small>
                            {a.managed ? 'PDF · 附件版本 ' + a.version : '链接文件，请在本地文件夹中选择'}
                          </small>
                        </span>
                      </label>
                      {selected &&
                        (!notes[a.key] ? (
                          <button
                            className="text-btn"
                            onClick={() =>
                              void work(async () => {
                                const result = await zotero<{ notes: Annotation[] }>('notes', {
                                  attachment: a.key,
                                })
                                preview({ ...notes, [a.key]: result.notes })
                              })
                            }
                          >
                            {tr('查看可选批注')}
                          </button>
                        ) : (
                          <>
                            <small>仅显示前 100 项中带原文和页码的划线。导入时再次核对位置。</small>
                            {!notes[a.key].length && <p>没有可导入的划线。</p>}
                            {notes[a.key].map((n) => (
                              <label key={n.key} className="market-selector">
                                <input
                                  type="checkbox"
                                  checked={n.key in selected.annotations}
                                  onChange={() => {
                                    const annotations = { ...selected.annotations }
                                    if (n.key in annotations) delete annotations[n.key]
                                    else annotations[n.key] = n.version
                                    basket(queue.map((q) => (q === selected ? { ...q, annotations } : q)))
                                  }}
                                />
                                <span>
                                  第 {n.page} 页 · {n.quote}
                                  <small>{n.comment}</small>
                                </span>
                              </label>
                            ))}
                          </>
                        ))}
                    </div>
                  )
                })}
              </>
            )}
            {queue.length > 0 && (
              <div className="market-buttons">
                <button className="primary" onClick={() => void work(() => importAll('zotero'))}>
                  <Download />
                  {tr('导入所选')} {queue.length} 份 PDF 与题录
                </button>
                <button className="text-btn" onClick={() => basket([])}>
                  {tr('取消选择')}
                </button>
                <small>
                  {queue
                    .map((q) => q.attachment.name + '（' + Object.keys(q.annotations).length + ' 条私注）')
                    .join('、')}
                </small>
              </div>
            )}
          </>
        )}
      </div>
      <div className="market-connection">
        <div className="market-heading">
          <FolderOpen />
          <h3>{tr('本地文件夹')}</h3>
          <button className="secondary" onClick={() => input.current?.click()}>
            {files.length ? '重选文件夹并刷新' : '选择文件夹'}
          </button>
        </div>
        <input
          hidden
          ref={input}
          type="file"
          multiple
          {...{ webkitdirectory: '' }}
          aria-label="选择本地文件夹"
          onChange={(e) => {
            const all = [...(e.currentTarget.files ?? [])]
            const docs = all.filter(
              (f) =>
                /\.(pdf|md|markdown|txt)$/i.test(f.name) &&
                f.size > 0 &&
                f.size <= 33554432 &&
                !localId(f)
                  .split('/')
                  .some((s) => s.startsWith('.')),
            )
            list(docs)
            pick([])
            mark({})
            e.currentTarget.value = ''
            warn('')
            say(
              '共 ' +
                docs.length +
                ' 份可选材料' +
                (all.length > docs.length
                  ? '，跳过 ' + (all.length - docs.length) + ' 份隐藏、超限或不支持的文件。'
                  : '。'),
            )
          }}
        />
        <p className="hint">
          支持 PDF、Markdown 和 TXT，每份不超过 32 MiB。一次最多选 12
          份，刷新时重新选择文件夹。不会在后台扫描。
        </p>
        {!!files.length && (
          <>
            <div className="market-list">
              {files.map((file) => (
                <label key={localId(file)} className="market-selector">
                  <input
                    type="checkbox"
                    disabled={!selected.includes(file) && selected.length >= 12}
                    checked={selected.includes(file)}
                    onChange={() =>
                      pick(selected.includes(file) ? selected.filter((x) => x !== file) : [...selected, file])
                    }
                  />
                  <span>
                    {localId(file)}
                    <small>{changes[localId(file)]}</small>
                  </span>
                </label>
              ))}
            </div>
            <div className="market-buttons">
              <button className="secondary" disabled={!selected.length} onClick={() => void work(compare)}>
                {tr('核对所选版本')}
              </button>
              <button
                className="primary"
                disabled={!selected.length}
                onClick={() => void work(() => importAll('folder'))}
              >
                {tr('导入所选')} {selected.length} 份材料
              </button>
            </div>
          </>
        )}
      </div>
      {!!records.length && (
        <details className="market-connection">
          <summary>已导入的来源及版本 · {records.length}</summary>
          <div className="market-list">
            {records.map((r) => (
              <article key={r.sourceId}>
                <b>{r.name}</b>
                <small>
                  {r.kind === 'folder' ? '本地文件夹' : 'Zotero'} · 来源版 {r.digest.slice(0, 10)} · 编号{' '}
                  {r.sourceId.slice(-7)}
                </small>
                {r.kind === 'zotero' && (
                  <>
                    <p>{r.item.title}</p>
                    <small>{citation(r.item)}</small>
                    <div className="market-buttons">
                      {backLink(r.item)}
                      {link && (
                        <button
                          className="text-btn"
                          onClick={() =>
                            void work(async () => {
                              const result = await zotero<{ changed: boolean }>('check', {
                                ...requestData(r.item, r.attachment),
                                digest: r.digest,
                              })
                              say(
                                result.changed
                                  ? '附件或题录有变化。可重新选取新版，原研究仍使用已导入版本。'
                                  : '附件与题录版本一致。',
                              )
                              if (result.changed) await view(r.item)
                            })
                          }
                        >
                          {tr('检查版本')}
                        </button>
                      )}
                    </div>
                  </>
                )}
              </article>
            ))}
          </div>
        </details>
      )}
    </fieldset>
  )
}
