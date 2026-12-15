import { useEffect, useState } from 'react'
import { api, err, paths, refresh, url } from './api'
import { GitHubLogin, useGitHub } from './GitHubLogin'
import { useLocale } from './locale'

function useWords() {
  const l = useLocale()
  return (zh: string, en: string, ja: string) => (l === 'en' ? en : l === 'ja' ? ja : zh)
}
type Start = { url: string; ticket: string }
export function McpAccounts({ w }: { w: string }) {
  const path = '/workspaces/' + url(w) + '/market/tools'
  const t = useWords()
  const { data } = useGitHub(w)
  const [busy, wait] = useState(false)
  const [label, name] = useState('')
  const [error, fail] = useState('')
  const [pending, set] = useState<Start>()
  const [notice, show] = useState('')
  async function start(account: string, github: boolean) {
    if (busy || pending) return
    wait(true)
    fail('')
    show('')
    try {
      if (github) {
        await api.post(path, { action: 'connectGitHub', account })
        await refresh(path)
        show(
          t(
            '连接成功，可在下方选择只读操作。',
            'Connected. Choose a read operation below.',
            '接続しました。下の一覧から読み取り操作を選んでください。',
          ),
        )
      } else {
        const stage = await api.post<Start>(path, { action: 'notionLogin', account })
        set(stage)
        await window.misakaDesktop?.openAuthorization?.(stage.url)
      }
    } catch (e) {
      fail(err(e))
    } finally {
      wait(false)
    }
  }
  useEffect(() => {
    if (!pending) return
    let live = true
    let timer: ReturnType<typeof setTimeout>
    const poll = async () => {
      try {
        const res = await api.post<{ waiting: boolean }>(path, {
          action: 'notionStatus',
          ticket: pending.ticket,
        })
        if (!live) return
        if (res.waiting) {
          timer = setTimeout(poll, 1600)
          return
        }
        set(undefined)
        name('')
        show(
          t(
            '已连接 Notion，请在下方选择操作。',
            'Notion connected. Choose an operation below.',
            'Notion に接続しました。操作を選択してください。',
          ),
        )
        await refresh(path)
      } catch (e) {
        if (live) {
          fail(err(e))
          set(undefined)
        }
      }
    }
    timer = setTimeout(poll, 1600)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [pending, path])
  return (
    <>
      <GitHubLogin w={w} />
      {data?.accounts.map((a) => (
        <button
          key={a}
          className="secondary"
          type="button"
          disabled={busy || !!pending}
          onClick={() => void start(a, true)}
        >
          {t('绑定只读 GitHub 资料', 'Connect read-only GitHub', 'GitHub の読み取り専用接続')} · @{a}
        </button>
      ))}
      <details>
        <summary>
          {t('连接 Notion 工作区', 'Connect a Notion workspace', 'Notion ワークスペースと接続')}
        </summary>
        <p className="hint">
          {t(
            '在浏览器选择工作区。同名重连后需重新绑定技能。可查找页面、读取正文和逐次确认新建页面。',
            'Choose a workspace in your browser. Reconnecting the same label resets skill bindings. Reads and new pages require confirmation.',
            'ブラウザーでワークスペースを選択します。同じ名前で再接続するとスキルの再登録が必要です。操作ごとに承認します。',
          )}
        </p>
        <label>
          {t('连接名称', 'Connection label', '接続名')}
          <input
            value={label}
            disabled={busy || !!pending}
            maxLength={80}
            onChange={(e) => name(e.target.value)}
          />
        </label>
        {!pending ? (
          <button
            className="secondary"
            type="button"
            disabled={!label.trim() || busy}
            onClick={() => void start(label, false)}
          >
            {t('在浏览器授权 Notion', 'Authorize Notion in browser', 'ブラウザーで Notion を認証')}
          </button>
        ) : (
          <>
            <p>{t('等待浏览器授权…', 'Waiting for approval…', '承認を待っています…')}</p>
            {window.misakaDesktop?.openAuthorization ? (
              <button
                className="text-btn"
                type="button"
                onClick={() =>
                  void window.misakaDesktop?.openAuthorization?.(pending.url).catch((e) => fail(err(e)))
                }
              >
                {t('重新打开', 'Reopen', '開き直す')}
              </button>
            ) : (
              <a href={pending.url} target="_blank" rel="noreferrer">
                {t('打开授权页', 'Open authorization page', '認証ページを開く')}
              </a>
            )}
            <button
              className="text-btn"
              type="button"
              onClick={() => {
                void api
                  .post(path, { action: 'notionCancel', ticket: pending.ticket })
                  .catch((e) => fail(err(e)))
                set(undefined)
              }}
            >
              {t('取消', 'Cancel', 'キャンセル')}
            </button>
          </>
        )}
      </details>
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
    </>
  )
}

type Args = Record<string, unknown>
type Value = Record<string, string>
const repo = ['owner', 'repo']
const formFields: Record<string, string[]> = {
  'notion-search': ['query'],
  'notion-fetch': ['id'],
  'notion-create-pages': ['page_id', 'title', 'content'],
  search_repositories: ['query'],
  search_issues: ['query'],
  search_code: ['query'],
  get_file_contents: [...repo, 'path', 'ref'],
  issue_read: [...repo, 'issue_number'],
  list_issues: repo,
  list_discussions: repo,
  get_discussion: [...repo, 'discussion_number'],
  get_discussion_comments: [...repo, 'discussion_number'],
  list_discussion_categories: repo,
}
export function simpleForm(provider: string | undefined, tool: string) {
  return (provider === 'notion' || provider === 'github') && !!formFields[tool.slice(4)]
}
export function McpForm({ tool, change }: { tool: string; change: (args: Args) => void }) {
  const t = useWords()
  const [fields, set] = useState<Value>({})
  const name = tool.slice(4)
  const labels: Value = {
    id: t('页面链接或 ID', 'Page link or ID', 'ページの URL または ID'),
    page_id: t('父页面 ID', 'Parent page ID', '親ページ ID'),
    title: t('新页面标题', 'New page title', '新しいページ名'),
    content: t('笔记正文', 'Note', '本文'),
    query: t('检索词', 'Search terms', '検索語'),
    owner: t('仓库所有者', 'Owner', '所有者'),
    repo: t('仓库名', 'Repository', 'リポジトリ'),
    path: t('文件路径', 'File path', 'ファイルのパス'),
    ref: t('分支或提交（可选）', 'Branch or commit (optional)', 'ブランチ・コミット（任意）'),
    issue_number: t('Issue 编号', 'Issue number', 'Issue 番号'),
    discussion_number: t('讨论编号', 'Discussion number', '議論番号'),
  }
  function update(key: string, v: string) {
    const next = { ...fields, [key]: v }
    set(next)
    if (name === 'notion-create-pages') {
      change({
        parent: { page_id: next.page_id ?? '' },
        pages: [{ properties: { title: next.title ?? '' }, content: next.content ?? '' }],
      })
      return
    }
    const obj: Args = { ...next }
    if (name === 'issue_read') obj.method = 'get'
    if (!obj.ref) delete obj.ref
    for (const k of ['issue_number', 'discussion_number']) if (obj[k]) obj[k] = Number(obj[k])
    change(obj)
  }
  return (
    <>
      {formFields[name].map((k) => (
        <label key={k}>
          {labels[k]}
          {k === 'content' ? (
            <textarea rows={5} value={fields[k] ?? ''} onChange={(e) => update(k, e.target.value)} />
          ) : (
            <input value={fields[k] ?? ''} onChange={(e) => update(k, e.target.value)} />
          )}
        </label>
      ))}
    </>
  )
}

export function SaveMcpSource({
  w,
  text,
  method,
  account,
  partial,
}: {
  w: string
  text: string
  method: string
  account: string
  partial: boolean
}) {
  const t = useWords()
  const [result, set] = useState('')
  const [busy, wait] = useState(false)
  const [error, warn] = useState('')
  async function save() {
    if (busy) return
    wait(true)
    warn('')
    try {
      const file = new File(
        [method + ' · ' + account + '\n\n' + text],
        method + '-' + new Date().toISOString().slice(0, 10) + '.txt',
        { type: 'text/plain' },
      )
      const material = await api.file(paths.sources(w), file)
      set(material.name)
      await refresh(paths.sources(w))
    } catch (e) {
      warn(err(e))
    } finally {
      wait(false)
    }
  }
  return (
    <>
      {partial ? (
        <p role="alert">
          {t(
            '仅收到部分结果，请缩小查询后再导入。',
            'Only a partial result is available. Narrow the query before importing.',
            '一部のみ取得しました。範囲を狭めてから取り込んでください。',
          )}
        </p>
      ) : result ? (
        <p role="status">
          {t('已导入', 'Imported', '取込済み')} · {result}
        </p>
      ) : (
        <button type="button" className="secondary" disabled={busy} onClick={() => void save()}>
          {t(
            '将本次结果作为本机材料导入',
            'Import this result as a local source',
            '結果をローカル資料に追加',
          )}
        </button>
      )}
      {error && <p role="alert">{error}</p>}
    </>
  )
}

type Scalar = { type: 'string' | 'integer' | 'number' | 'boolean'; enum?: string[] }
type Fields = { properties: Record<string, Scalar>; required?: string[] }
export function scalarSchema(raw: unknown): Fields | undefined {
  if (!raw || typeof raw !== 'object') return
  const schema = raw as Fields
  if (!schema.properties || typeof schema.properties !== 'object' || Array.isArray(schema.properties)) return
  const keys = Object.keys(schema.properties)
  if (!keys.length || keys.length > 24 || !keys.every((k) => /^[a-zA-Z][a-zA-Z0-9_.-]{0,63}$/.test(k))) return
  if (schema.required && (!Array.isArray(schema.required) || !schema.required.every((k) => keys.includes(k))))
    return
  for (const item of Object.values(schema.properties)) {
    if (!item || !['string', 'number', 'integer', 'boolean'].includes(item.type)) return
    if (
      item.enum &&
      (!Array.isArray(item.enum) || item.enum.length > 50 || item.enum.some((s) => typeof s !== 'string'))
    )
      return
  }
  return schema
}
export function ScalarMcpForm({ schema, change }: { schema: Fields; change: (args: Args) => void }) {
  const t = useWords()
  const [fields, set] = useState<Value>({})
  function update(k: string, value: string) {
    const next = { ...fields, [k]: value }
    set(next)
    const args: Args = {}
    for (const [key, v] of Object.entries(next)) {
      if (!v) continue
      const { type } = schema.properties[key]
      args[key] = type === 'boolean' ? v === 'true' : type === 'string' ? v : Number(v)
    }
    change(args)
  }
  return (
    <>
      {Object.entries(schema.properties).map(([key, field]) => {
        const props = {
          value: fields[key] ?? '',
          required: schema.required?.includes(key),
          onChange: (event: { target: { value: string } }) => update(key, event.target.value),
        }
        const title = ['query', 'q', 'keywords'].includes(key) ? t('检索词', 'Search terms', '検索語') : key
        return (
          <label key={key}>
            {title}
            {field.type === 'boolean' ? (
              <select aria-label={title} {...props}>
                <option value="">—</option>
                <option value="true">{t('是', 'Yes', 'はい')}</option>
                <option value="false">{t('否', 'No', 'いいえ')}</option>
              </select>
            ) : field.enum ? (
              <select aria-label={title} {...props}>
                <option value="">—</option>
                {field.enum.map((v) => (
                  <option key={v} value={v}>
                    {v}
                  </option>
                ))}
              </select>
            ) : (
              <input
                aria-label={title}
                type={field.type === 'string' ? 'text' : 'number'}
                step={field.type === 'integer' ? 1 : 'any'}
                {...props}
              />
            )}
          </label>
        )
      })}
    </>
  )
}
