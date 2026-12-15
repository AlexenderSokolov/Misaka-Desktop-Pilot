import { useEffect, useMemo, useRef, useState } from 'react'
import { BookOpenText, CornerDownLeft } from 'lucide-react'
import { useLocale } from './locale'
import { api, err, paths, refresh, url, type Material } from './api'

export type Note = { path: string; text: string; file: File }
const normalize = (text: string) => text.replace(/\.md$/i, '').normalize('NFC')
function indexFor(notes: Note[]) {
  const full = new Map<string, Note>(),
    names = new Map<string, Note | null>()
  for (const note of notes) {
    const key = normalize(note.path)
    full.set(key, note)
    const last = key.split('/').at(-1)!
    names.set(last, names.has(last) ? null : note)
  }
  return { full, names }
}
export function linksFrom(notes: Note[], note: Note, index = indexFor(notes)) {
  const found = new Set<Note>()
  for (const match of note.text.matchAll(
    /\[\[([^\]#|\n]+)(?:[#|][^\]\n]*)?\]\]|\[[^\]\n]+\]\(([^)\n]+\.md)(?:#[^)]*)?\)/gi,
  )) {
    let target = match[1] || match[2]
    try {
      target = decodeURIComponent(target)
    } catch {
      continue
    }
    const dir = note.path.slice(0, note.path.lastIndexOf('/') + 1)
    const parts = (dir + target).split('/')
    const clean: string[] = []
    for (const part of parts) {
      if (part === '..') clean.pop()
      else if (part !== '.') clean.push(part)
    }
    const dest =
      index.full.get(normalize(clean.join('/'))) ??
      index.full.get(normalize(target)) ??
      index.names.get(normalize(target))
    if (dest && dest !== note) found.add(dest)
  }
  return found
}
export function Vault({ w, onImport }: { w: string; onImport: (ids: string[]) => void }) {
  const [notes, set] = useState<Note[]>([]),
    [note, pick] = useState<Note>()
  const [term, type] = useState(''),
    [busy, wait] = useState(false),
    [status, say] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const language = useLocale()
  const t = (zh: string, en: string, ja: string) => (language === 'ja' ? ja : language === 'en' ? en : zh)
  const query = term.trim().toLocaleLowerCase()
  const results = notes.filter(
    (n) => !query || n.path.toLocaleLowerCase().includes(query) || n.text.toLocaleLowerCase().includes(query),
  )
  const excerpt = useRef<HTMLPreElement>(null)
  useEffect(() => {
    excerpt.current?.querySelector('mark')?.scrollIntoView?.({ block: 'nearest' })
  }, [note, term])
  async function scan(files: File[]) {
    if (!files.length) return
    wait(true)
    say('')
    pick(undefined)
    set([])
    let size = 0,
      skipped = 0
    const rows: Note[] = []
    try {
      for (const file of files) {
        const path = file.webkitRelativePath.split('/').slice(1).join('/') || file.name
        if (!path.endsWith('.md') || path.split('/').some((p) => p.startsWith('.'))) continue
        if (file.size > 2097152 || size + file.size > 33554432 || rows.length >= 1500) {
          skipped++
          continue
        }
        size += file.size
        rows.push({ path, text: await file.text(), file })
      }
      set(rows)
      say(
        t('已读取', 'Indexed', '読み込み済み') +
          ' ' +
          rows.length +
          (skipped ? ' · ' + t('已跳过', 'Skipped', 'スキップ') + ' ' + skipped : ''),
      )
    } catch (e) {
      say(err(e))
    } finally {
      wait(false)
    }
  }
  async function add() {
    if (!note) return
    wait(true)
    try {
      const hash = await crypto.subtle.digest(
        'SHA-256',
        new TextEncoder().encode('vault:' + note.file.webkitRelativePath),
      )
      const key = Array.from(new Uint8Array(hash), (x) => x.toString(16).padStart(2, '0')).join('')
      const base = '/workspaces/' + url(w)
      const result = (await api.file(base + '/market/folder/' + key + '/materials', note.file)) as Material
      await refresh(paths.sources(w), base + '/market/origins', base + '/desk')
      await onImport([result.id])
      say(t('已导入', 'Imported', '読み込み完了') + ' · ' + note.path)
    } catch (e) {
      say(err(e))
    } finally {
      wait(false)
    }
  }
  const linked = useMemo(() => {
    const index = indexFor(notes)
    return note
      ? {
          incoming: notes.filter((n) => linksFrom(notes, n, index).has(note)),
          outgoing: [...linksFrom(notes, note, index)],
        }
      : { incoming: [], outgoing: [] }
  }, [note, notes])
  const at = note && query ? note.text.toLocaleLowerCase().indexOf(query) : -1
  const nav = (m: Note) => (
    <button className="text-btn" key={m.path} onClick={() => pick(m)}>
      <CornerDownLeft size={14} />
      {m.path}
    </button>
  )
  return (
    <section className="market-connection">
      <div className="market-heading">
        <BookOpenText />
        <h3>Obsidian · Vault</h3>
        <button className="secondary" disabled={busy} onClick={() => input.current?.click()}>
          {t('选择笔记库', 'Choose vault', '保管庫を選択')}
        </button>
      </div>
      <input
        type="file"
        multiple
        hidden
        aria-label="Obsidian Vault"
        ref={input}
        {...{ webkitdirectory: '' }}
        onChange={(e) => {
          void scan(Array.from(e.target.files || []))
          e.target.value = ''
        }}
      />
      <p className="hint">
        {t(
          '在本机按文件名和正文查找 Markdown，仅将选中的笔记导入项目。',
          'Search local Markdown and import only the note you select.',
          '端末の Markdown を検索し、選択したノートだけを追加します。',
        )}
      </p>
      {status && <p role="status">{status}</p>}
      {!!notes.length && (
        <>
          <div className="desk-line">
            <input
              type="search"
              aria-label="Obsidian Search"
              placeholder={t('笔记或原句', 'Title or passage', 'ノート名または本文')}
              value={term}
              onChange={(e) => type(e.target.value)}
            />
            <span>{results.length}</span>
            <button
              className="text-btn"
              onClick={() => {
                set([])
                pick(undefined)
                say('')
                type('')
              }}
            >
              {t('断开', 'Disconnect', '切断')}
            </button>
          </div>
          <div className="market-list">
            {results.slice(0, 80).map(nav)}
            {results.length > 80 && (
              <small>
                {t(
                  '仅列前 80 条，请缩小范围。',
                  'Showing first 80 results. Refine the search.',
                  '先頭の80件を表示。検索条件を絞ってください。',
                )}
              </small>
            )}
          </div>
        </>
      )}
      {note && (
        <>
          <div className="market-heading">
            <b>{note.path}</b>
            <button className="secondary" disabled={busy} onClick={add}>
              {t('导入本条笔记', 'Import note', 'このノートを追加')}
            </button>
          </div>
          <pre ref={excerpt} className="vault-note">
            {at < 0 ? (
              note.text
            ) : (
              <>
                {note.text.slice(0, at)}
                <mark>{note.text.slice(at, at + query.length)}</mark>
                {note.text.slice(at + query.length)}
              </>
            )}
          </pre>
          <div className="desk-line">
            {t('出链', 'Outgoing', 'リンク')}
            {linked.outgoing.map(nav)}
          </div>
          <div className="desk-line">
            {t('反向链接', 'Backlinks', 'バックリンク')}
            {linked.incoming.map(nav)}
          </div>
        </>
      )}
    </section>
  )
}
