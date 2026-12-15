import { useState } from 'react'
import { api, err, type Workspace } from './api'
import { Dialog } from './Panels'
import { useLocale } from './locale'
export type Result = {
  workspace: string
  kind: string
  excerpt: string
  source?: string
  page?: number
  run?: string
  session?: string
  note?: string
  version?: number
}
type Results = { items: Result[]; limited: boolean; skipped: number; pages: number }
export function GlobalSearch({
  projects,
  close,
  go,
}: {
  projects: Workspace[]
  close: () => void
  go: (r: Result) => void
}) {
  const [term, type] = useState(''),
    [privateNotes, include] = useState(false),
    [fullText, full] = useState(true),
    [archives, all] = useState(false)
  const [hits, set] = useState<Results>(),
    [busy, wait] = useState(false),
    [error, warn] = useState('')
  const lang = useLocale()
  const t = (z: string, e: string, j: string) => (lang === 'ja' ? j : lang === 'en' ? e : z)
  return (
    <Dialog title={t('跨项目搜索', 'Search projects', 'プロジェクト横断検索')} close={close} wide>
      <form
        className="issue-form"
        onSubmit={async (e) => {
          e.preventDefault()
          if (busy || !term.trim()) return
          wait(true)
          warn('')
          set(undefined)
          try {
            set(await api.post<Results>('/search', { term, privateNotes, fullText, archives }))
          } catch (e) {
            warn(err(e))
          } finally {
            wait(false)
          }
        }}
      >
        <div className="desk-line">
          <input
            type="search"
            autoFocus
            disabled={busy}
            aria-label={t('关键词', 'Keywords', 'キーワード')}
            maxLength={128}
            value={term}
            onChange={(e) => type(e.target.value)}
          />
          <button className="primary" disabled={busy || !term.trim()}>
            {t('本机查找', 'Search locally', '端末で検索')}
          </button>
        </div>
        <div className="desk-line">
          <label>
            <input
              type="checkbox"
              checked={fullText}
              disabled={busy}
              onChange={(e) => full(e.target.checked)}
            />
            {t('材料全文', 'Source text', '資料全文')}
          </label>
          <label>
            <input
              type="checkbox"
              checked={privateNotes}
              disabled={busy}
              onChange={(e) => {
                set(undefined)
                include(e.target.checked)
              }}
            />
            {t('包含我的私注', 'My private notes', '個人メモを含む')}
          </label>
          <label>
            <input
              type="checkbox"
              checked={archives}
              disabled={busy}
              onChange={(e) => {
                set(undefined)
                all(e.target.checked)
              }}
            />
            {t('已归档项目', 'Archived projects', 'アーカイブ済み')}
          </label>
        </div>
      </form>
      {error && <p role="alert">{error}</p>}
      {hits && (
        <>
          <p>
            {hits.items.length} {t('条结果', 'results', '件')} · {hits.pages} {t('页', 'pages', 'ページ')}
            {hits.skipped > 0 && ' · ' + hits.skipped + t('个项目不完整', ' incomplete projects', '件未完了')}
            {hits.limited &&
              t(' · 达到检索上限，请缩小范围', ' · Search limit reached', ' · 検索上限に達しました')}
          </p>
          <div className="doclist">
            {hits.items.map((r, i) => (
              <button key={i} className="result" onClick={() => go(r)}>
                <small>
                  {projects.find((p) => p.id === r.workspace)?.name} · {r.kind}
                  {r.page ? ' · p.' + r.page : ''}
                  {r.version ? ' · v' + r.version : ''}
                </small>
                <span>{r.excerpt}</span>
              </button>
            ))}
          </div>
        </>
      )}
    </Dialog>
  )
}
