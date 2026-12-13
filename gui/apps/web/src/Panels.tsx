import { useState, useEffect, useRef, type ReactNode } from 'react'
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Check,
  FileText,
  Eye,
  EyeOff,
  Folder,
  LoaderCircle,
  Search,
  UploadCloud,
  X,
  BookOpen,
  PlugZap,
  ChevronDown,
} from 'lucide-react'
import {
  api,
  cache,
  err,
  paths,
  stepProvider,
  stepIssue,
  url,
  useGet,
  type Material,
  type Workspace,
  type Page,
  type Setup,
  type TextAnchor,
  type Notify,
  type Interaction,
} from './api'
import { sampleSource } from './examples'
export function Dialog({
  title,
  children,
  close,
  wide = false,
}: {
  title: string
  children: ReactNode
  close: () => void
  wide?: boolean
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = dialog.current!
    d.showModal()
    return () => d.close()
  }, [])
  return (
    <dialog
      className={wide ? 'wide' : ''}
      ref={dialog}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <section>
        <div className="dialog-title">
          <h2>{title}</h2>
          <button className="icon" aria-label="关闭" onClick={close}>
            <X />
          </button>
        </div>
        {children}
      </section>
    </dialog>
  )
}
export function Alert({ text }: { text: string }) {
  return text ? (
    <p role="alert" className="error">
      {text}
    </p>
  ) : null
}
export function Settings({
  setup: latest,
  close,
  notice,
  onConnected,
}: {
  setup: Setup
  close: () => void
  notice: Notify
  onConnected: () => void
}) {
  const [setup, setSetup] = useState(latest)
  useEffect(() => setSetup(latest), [latest])
  const [choice, choose] = useState<{ id: string; model: string }>()
  const [key, setKey] = useState(''),
    [show, visible] = useState(false),
    [busy, setBusy] = useState(false),
    [message, error] = useState(''),
    [verified, check] = useState(false)
  const active = setup.providers.find((p) => p.id === setup.provider)
  const step = setup.providers.find((p) => p.id === stepProvider)
  const initial =
    (setup.configured
      ? active
      : step?.envAvailable
        ? step
        : setup.providers.find((p) => p.id === 'deepseek')) ?? setup.providers[0]
  const provider = choice ? setup.providers.find((p) => p.id === choice.id) : initial
  const model = choice?.model ?? (setup.configured && active ? setup.model : (provider?.models[0] ?? ''))
  const isStep = provider?.id === stepProvider
  const issue = isStep ? stepIssue(provider, model) : ''
  const ready =
    provider?.models.includes(model) && !issue && (isStep || provider.hasCredential || !!key.trim())

  function reset() {
    error('')
    check(false)
  }
  function selectProvider(id: string) {
    choose({ id, model: setup.providers.find((p) => p.id === id)?.models[0] ?? '' })
    setKey('')
    visible(false)
    reset()
  }
  function update(next: Setup) {
    if (!Array.isArray(next?.providers)) throw new Error('无法核对模型设置，请重新检查。')
    cache.setQueryData([paths.setup], next)
    setSetup(next)
  }
  async function submit(action: 'inspect' | 'verify' | 'save') {
    if (busy) return
    setBusy(true)
    reset()
    try {
      if (action === 'inspect') {
        update(await api.get<Setup>(paths.setup))
        return
      }
      if (!ready || !provider) return
      const body = { provider: provider.id, model, ...(!isStep && key.trim() ? { apiKey: key.trim() } : {}) }
      if (action === 'verify') {
        const result = await api.post<{ verified: boolean }>('/setup/model/verify', body)
        if (result.verified !== true) throw new Error('未收到验证成功的回执，请核对接入设置。')
        check(true)
        return
      }
      const result = await api.post<Setup>('/setup/apply', body)
      setKey('')
      update(result)
      if (
        !result.configured ||
        result.provider !== provider.id ||
        result.model !== model ||
        (isStep &&
          stepIssue(
            result.providers.find((p) => p.id === stepProvider),
            result.model,
          ))
      )
        throw new Error('所选模型未生效，请重新检查本机配置。')
      notice('已将默认模型设为 ' + result.model)
      onConnected()
      close()
    } catch (e) {
      error(err(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog title="模型设置" close={close}>
      <div className="service-current">
        <div className="row">
          <span>当前默认</span>
          <strong>{setup.configured ? setup.provider + '/' + setup.model : '未接入模型'}</strong>
          <button className="text-btn" type="button" disabled={busy} onClick={() => void submit('inspect')}>
            重新检查
          </button>
        </div>
        {!setup.configured && <p className="explain">可先在本机阅读、检索和批注。</p>}
        {setup.configured && active?.baseUrl && active.id !== provider?.id && (
          <p className="explain">当前网关　{active.baseUrl}</p>
        )}
        {setup.configured && (setup.coordinatorModel || setup.sisters.length > 0) && (
          <details>
            <summary>研究组的模型</summary>
            <p>总管　{setup.coordinatorModel || '未报告'}</p>
            {setup.sisters.map((sid) => (
              <p key={sid}>
                {sid}　{setup.sisterModels?.[sid] || '未报告'}
              </p>
            ))}
          </details>
        )}
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void submit('save')
        }}
      >
        <fieldset disabled={busy}>
          <div className="service-select">
            <label>
              模型服务
              <select
                aria-label="模型服务"
                value={provider?.id ?? ''}
                onChange={(e) => selectProvider(e.target.value)}
              >
                {setup.providers.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              模型
              <select
                aria-label="模型"
                value={model}
                onChange={(e) => {
                  if (provider) choose({ id: provider.id, model: e.target.value })
                  reset()
                }}
              >
                {provider?.models.map((m) => (
                  <option key={m}>{m}</option>
                ))}
              </select>
            </label>
          </div>
          {!provider && <Alert text="未找到可用的服务，请重新检查本机配置。" />}
          {!isStep && step && !setup.configured && (
            <p className="hint">
              Step-5 可从本机读取 STEP_5_API。{' '}
              <button className="text-btn" type="button" onClick={() => selectProvider(stepProvider)}>
                查看 Step-5 设置
              </button>
            </p>
          )}
          {provider?.baseUrl && (
            <p className="explain">
              接收网关　<bdi>{provider.baseUrl}</bdi>
            </p>
          )}
          {isStep ? (
            issue ? (
              <Alert text={issue} />
            ) : (
              <p className="positive">
                <Check size={16} /> 已检测到 STEP_5_API，无需粘贴密钥。
              </p>
            )
          ) : (
            provider && (
              <label>
                API 密钥
                <div className="secret">
                  <input
                    type={show ? 'text' : 'password'}
                    placeholder={provider.hasCredential ? '留空以沿用本机凭据' : '粘贴你的 API 密钥'}
                    autoComplete="off"
                    spellCheck="false"
                    value={key}
                    onChange={(e) => {
                      setKey(e.target.value)
                      reset()
                    }}
                  />
                  <button
                    type="button"
                    className="icon"
                    onClick={() => visible(!show)}
                    aria-label={show ? '隐藏密钥' : '显示密钥'}
                  >
                    {show ? <EyeOff /> : <Eye />}
                  </button>
                </div>
              </label>
            )
          )}
          <p className="hint">
            保存会更改所有项目的默认模型，保留角色单独设置。重新检查和保存只在本机进行。
            验证连接会向所选服务发送一条测试消息，可能收费，不含项目材料。
          </p>
          {verified && (
            <p role="status" className="positive">
              <Check size={16} /> 已验证连接 · {model}
            </p>
          )}
          <Alert text={message} />
          <div className="foot">
            <button
              type="button"
              className="secondary"
              disabled={!ready}
              onClick={() => void submit('verify')}
            >
              <PlugZap />
              验证连接
            </button>
            <button className="primary" disabled={!ready}>
              {busy ? '处理中…' : '保存设置'}
            </button>
          </div>
        </fieldset>
      </form>
    </Dialog>
  )
}
export function ProjectDialog({ close, created }: { close: () => void; created: (w: Workspace) => void }) {
  const [name, setName] = useState(''),
    [error, setError] = useState(''),
    [busy, pending] = useState(false)
  const [preview, setPreview] = useState<{ path: string; name: string; writes: string[]; grant: string }>()
  async function choose() {
    pending(true)
    setError('')
    try {
      const directory = await window.misakaDesktop?.chooseDirectory()
      if (!directory) return
      const data = await api.post<NonNullable<typeof preview>>('/workspaces/preview', { directory })
      setName(data.name)
      setPreview(data)
    } catch (e) {
      setError(err(e))
    } finally {
      pending(false)
    }
  }
  return (
    <Dialog title={preview ? '确认项目目录' : '新建项目'} close={close}>
      <form
        onSubmit={async (e) => {
          e.preventDefault()
          pending(true)
          try {
            created(
              await api.post<Workspace>(paths.projects, {
                name: name.trim(),
                ...(preview ? { grant: preview.grant } : {}),
              }),
            )
          } catch (e) {
            setError(err(e) + (preview ? ' 请重新选择目录。' : ''))
            setPreview(undefined)
          } finally {
            pending(false)
          }
        }}
      >
        <label>
          项目名称
          <input
            required
            value={name}
            placeholder="例如：江南地方志研究"
            onChange={(e) => setName(e.target.value)}
            maxLength={70}
          />
        </label>
        {preview ? (
          <div className="explain">
            <p>{preview.path}</p>确认后将创建 {preview.writes.join('、') || '必要的项目索引'}
            。导入和研究时会在此目录保存材料副本、索引及研究记录。
          </div>
        ) : (
          <p className="hint">每个项目单独保存对话、材料和研究任务。默认使用 Misaka 的本机项目目录。</p>
        )}
        <Alert text={error} />
        <div className="foot">
          {window.misakaDesktop && !preview && (
            <button className="secondary" disabled={busy} type="button" onClick={choose}>
              <Folder />
              选择已有文件夹
            </button>
          )}
          <button className="primary" disabled={busy || !name.trim()}>
            {preview ? '确认打开' : '创建项目'}
          </button>
        </div>
      </form>
    </Dialog>
  )
}
export function Library({
  docs,
  selected,
  toggle,
  open,
  upload,
  close,
  loading,
}: {
  docs: Material[]
  selected: string[]
  toggle: (d: Material) => void
  open: (id: string, p: number) => void
  upload: () => void
  close: () => void
  loading: boolean
}) {
  const [q, set] = useState('')
  const visible = docs.filter((d) => d.name.toLocaleLowerCase().includes(q.trim().toLocaleLowerCase()))
  return (
    <Dialog title="项目材料" close={close} wide>
      <div className="row">
        <div className="search">
          <Search />
          <input
            type="search"
            placeholder="按文件名查找"
            aria-label="查找材料"
            value={q}
            onChange={(e) => set(e.target.value)}
          />
        </div>
        <button className="secondary" onClick={upload} disabled={loading}>
          <UploadCloud />
          导入材料
        </button>
      </div>
      {!docs.length ? (
        <button className="dropfield" onClick={upload} disabled={loading}>
          <UploadCloud />
          <strong>{loading ? '正在导入…' : '选择本机文件'}</strong>
          <small>支持 PDF、Markdown 和 TXT，每份不超过 32 MB</small>
        </button>
      ) : (
        <div className="doclist">
          {visible.map((d) => (
            <div className="doc" key={d.id}>
              <input
                aria-label={'选择 ' + d.name}
                type="checkbox"
                checked={selected.includes(d.id)}
                onChange={() => toggle(d)}
              />
              <FileText />
              <button className="doc-title" onClick={() => open(d.id, 1)}>
                <span>{d.name}</span>
                <small>
                  {d.pages} 页 · {Math.max(1, Math.round(d.size / 1024))} KB{' '}
                  {d.needsOcr ? ' · 需要文字识别' : ''}
                </small>
              </button>
              <button
                className="icon"
                title="查看原文"
                aria-label={'预览 ' + d.name}
                onClick={() => open(d.id, 1)}
              >
                <BookOpen />
              </button>
            </div>
          ))}
          {!visible.length && <p className="hint">没有找到匹配的文件</p>}
        </div>
      )}
      <div className="foot">
        <span className="hint">已选 {selected.length} / 12 份</span>
        <button onClick={close} className="primary">
          完成
        </button>
      </div>
    </Dialog>
  )
}
export function Reader({
  id,
  start,
  anchor,
  w,
  doc,
  close,
}: {
  id: string
  start: number
  anchor?: TextAnchor
  w: string
  doc?: Material
  close: () => void
}) {
  const example = id.startsWith('example-') ? sampleSource(id) : undefined
  const [page, go] = useState(start),
    [image, setImage] = useState(''),
    [fail, broken] = useState(false),
    [text, setText] = useState(!!anchor)
  const endpoint = '/sources/' + url(id) + '/pages/' + page
  const q = '?workspaceId=' + url(w)
  const info = useGet<Page>(endpoint + q, !example)
  const pdf = doc?.kind === 'pdf'
  const back = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const prev = document.activeElement as HTMLElement
    back.current?.focus()
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('dialog[open]')) {
        // Cancel the native dialog action before the library is mounted again.
        e.preventDefault()
        close()
      }
    }
    window.addEventListener('keydown', esc)
    return () => {
      window.removeEventListener('keydown', esc)
      prev?.focus({ preventScroll: true })
    }
  }, [id])
  useEffect(() => {
    if (!pdf || text) return
    let object = ''
    const ac = new AbortController()
    setImage('')
    broken(false)
    api
      .blob(endpoint + '/image' + q, ac.signal)
      .then((blob) => {
        if (!ac.signal.aborted) {
          object = URL.createObjectURL(blob)
          setImage(object)
        }
      })
      .catch(() => {
        if (!ac.signal.aborted) broken(true)
      })
    return () => {
      ac.abort()
      if (object) URL.revokeObjectURL(object)
    }
  }, [endpoint, q, text, pdf])
  const pages = example
    ? Math.max(example.page, ...Object.keys(example.extra || {}).map(Number))
    : info.data?.pages || doc?.pages || page
  const title = example?.name || doc?.name || info.data?.name || '材料原文'
  const body = example
    ? page === example.page
      ? example.text
      : (example.extra as Record<number, string> | undefined)?.[page] || '示例仅收录引用页。'
    : info.data?.text
  const atQuote = anchor && page === start && body !== undefined
  const chars = atQuote ? Array.from(body) : []
  const matches =
    atQuote &&
    Number.isSafeInteger(anchor.start) &&
    Number.isSafeInteger(anchor.end) &&
    anchor.start >= 0 &&
    anchor.end > anchor.start &&
    anchor.end <= chars.length &&
    chars.slice(anchor.start, anchor.end).join('') === anchor.quote
  const mark = useRef<HTMLElement>(null)
  useEffect(() => {
    if (matches) mark.current?.scrollIntoView?.({ block: 'center' })
  }, [matches, anchor, text, fail])
  return (
    <aside className="reader" aria-label="原文预览">
      <div className="reader-head">
        <button ref={back} className="icon" title="返回" aria-label="关闭原文" onClick={close}>
          <ArrowLeft />
        </button>
        <strong>{title}</strong>
        {pdf && (
          <button className="secondary" onClick={() => setText(!text)}>
            {text ? '原始页面' : '纯文本'}
          </button>
        )}
      </div>
      <div className="paper-wrap" key={page}>
        {info.isError ? (
          <Alert text={err(info.error)} />
        ) : pdf && !text && !fail ? (
          image ? (
            <img className="sheet" src={image} alt={title + ' 第 ' + page + ' 页'} />
          ) : (
            <LoaderCircle className="spin" />
          )
        ) : (
          <div className="paper">
            <small>{example ? '示例材料 · 虚构文本' : title}</small>
            <h3>{title.replace(/\.[^.]+$/, '')}</h3>
            {atQuote && !matches && <Alert text="这页的文字与引文位置不一致，请核对原文和材料版本。" />}
            <p>
              {matches ? (
                <>
                  {chars.slice(0, anchor.start).join('')}
                  <mark ref={mark}>{anchor.quote}</mark>
                  {chars.slice(anchor.end).join('')}
                </>
              ) : (
                body || (info.isFetching ? '正在加载…' : '暂无可提取的文字')
              )}
            </p>
            <div>{page}</div>
          </div>
        )}
      </div>
      <div className="page-nav">
        <button aria-label="上一页" disabled={page <= 1} className="icon" onClick={() => go(page - 1)}>
          <ChevronLeft />
        </button>
        <label>
          {pdf ? 'PDF ' : ''}第{' '}
          <input
            type="number"
            key={page}
            min={1}
            max={pages}
            defaultValue={page}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur()
            }}
            onBlur={(e) => {
              const v = Math.round(+e.target.value)
              if (v > 0 && v <= pages) go(v)
              else e.target.value = String(page)
            }}
          />{' '}
          / {pages} 页
        </label>
        <button aria-label="下一页" disabled={page >= pages} className="icon" onClick={() => go(page + 1)}>
          <ChevronRight />
        </button>
        {info.data?.printedPage && <small>印刷页码 {info.data.printedPage}</small>}
      </div>
    </aside>
  )
}
export function AskCard({ item, done, notice }: { item: Interaction; done: () => void; notice: Notify }) {
  const [answers, set] = useState<Record<string, string>>({}),
    [sending, busy] = useState(false)
  async function submit(cancel: boolean) {
    busy(true)
    try {
      await api.post('/interactions/' + url(item.id) + '/answer', {
        ownerInstanceId: item.ownerInstanceId,
        revision: item.revision,
        answers,
        cancel,
      })
      done()
    } catch (e) {
      notice(err(e), true)
      done()
    } finally {
      busy(false)
    }
  }
  return (
    <div className="ask">
      <h3>{item.kind === 'projectTrust' ? '项目授权' : '有问题等你回答'}</h3>
      {item.questions.map((q) => (
        <div key={q.question}>
          <label>{q.question}</label>
          {q.options?.map((o) => (
            <button
              className="choice"
              key={o.label}
              aria-pressed={answers[q.question]?.split('、').includes(o.label) || false}
              onClick={() => {
                const a = (answers[q.question] || '').split('、').filter(Boolean)
                set({
                  ...answers,
                  [q.question]: q.multiSelect
                    ? (a.includes(o.label) ? a.filter((t) => t !== o.label) : [...a, o.label]).join('、')
                    : o.label,
                })
              }}
            >
              {o.label} <small>{o.description}</small>
            </button>
          ))}
          <input
            value={answers[q.question] || ''}
            placeholder="填写回答"
            onChange={(e) => set({ ...answers, [q.question]: e.target.value })}
          />
        </div>
      ))}
      <div className="foot">
        <button className="secondary" disabled={sending} onClick={() => void submit(true)}>
          拒绝
        </button>
        <button
          className="primary"
          disabled={sending || item.questions.some((q) => !answers[q.question]?.trim())}
          onClick={() => void submit(false)}
        >
          提交回答
        </button>
      </div>
    </div>
  )
}
