import { useEffect, useState } from 'react'
import { FolderOpen, Link2, RefreshCw } from 'lucide-react'
import { api, err, url, refresh, paths } from './api'
import { Dialog, Alert } from './Panels'
import { useLocale } from './locale'
import { deskPath } from './desk/service'
import './LinkedProject.css'

type History = {
  format: string
  schema: number | null
  active: number | null
  records: Array<{
    id: string
    status: string
    question?: string
    artifacts?: number
    findings?: number
    budget?: { recorded_tokens: number }
  }>
}
type Proposal = { sourceId: string; first: number; last: number; limit: number; name?: string }
type Preview = { grant: string; folder: string; version: string; fingerprint: string; history: History }
type ReportPreview = {
  runId: string
  artifactId: string
  originalDigest: string
  digest: string
  name: string
  body?: string
  sourceId?: string
}
type View = {
  revision: number
  sampleId: string | null
  materials: Array<{ id: string; name: string; pages: number }>
  runs: Array<{
    id: string
    question: string
    status: string
    remaining: number
    limit: number
    model: string
    materials: Array<{ name: string; ranges?: Array<{ first: number; last: number }> }>
  }>
  link: { id: string; directory: string; runIds: string[]; history: boolean; proposal?: Proposal } | null
  history?: History
  archive?: History
  unavailable?: boolean
}
type LinkProps = { workspaceId: string; close: () => void; modelReady?: boolean; onModels?: () => void }
export function LinkedProject(props: LinkProps) {
  return <LinkPanel key={props.workspaceId} {...props} />
}
function LinkPanel({ workspaceId, close, modelReady, onModels }: LinkProps) {
  const locale = useLocale()
  const tr = (zh: string, en: string, ja: string) => (locale === 'ja' ? ja : locale === 'en' ? en : zh)
  const path = '/workspaces/' + url(workspaceId) + '/project-link'
  const [data, update] = useState<View>()
  const [preview, previewed] = useState<Preview>()
  const [report, showReport] = useState<ReportPreview>()
  const [error, fail] = useState('')
  const [busy, wait] = useState(false)
  const [history, consent] = useState(false)
  const [selected, pick] = useState<string[]>([])
  const [source, setSource] = useState<Proposal>()
  const [code, ticket] = useState('')
  const link = data?.link
  const canPick = !!window.misakaDesktop?.chooseDirectory
  const sourceInfo = data?.materials.find((m) => m.id === source?.sourceId)
  const enabled = !!(
    preview &&
    (history || selected.length || source) &&
    (!source ||
      (source.first >= 1 &&
        source.last >= source.first &&
        source.last <= (sourceInfo?.pages || 0) &&
        source.last - source.first < 500 &&
        (source.limit > 0 || source.sourceId === data?.sampleId)))
  )
  const status: Record<string, string> = {
    planned: tr('待批准', 'Pending approval', '承認待ち'),
    running: tr('研究中', 'Running', '実行中'),
    limited: tr('受限稿', 'Limited', '制限付き'),
    done: tr('已交稿', 'Delivered', '提出済み'),
    stopped: tr('已暂停', 'Paused', '一時停止'),
    interrupted: tr('已中断', 'Interrupted', '中断'),
    active: tr('进行中', 'Active', '進行中'),
    waiting_input: tr('待回复', 'Awaiting reply', '返信待ち'),
  }
  function clear() {
    showReport(undefined)
    previewed(undefined)
    consent(false)
    pick([])
    setSource(undefined)
    ticket('')
  }
  useEffect(() => {
    if (!workspaceId || !canPick) return
    const ctrl = new AbortController()
    api
      .get<View>(path, ctrl.signal)
      .then((v) => {
        if (!ctrl.signal.aborted) update(v)
      })
      .catch((e) => {
        if (!ctrl.signal.aborted) fail(err(e))
      })
    return () => ctrl.abort()
  }, [path, workspaceId, canPick])
  useEffect(() => {
    if (!code) return
    const timeout = setTimeout(() => ticket(''), 120000)
    return () => clearTimeout(timeout)
  }, [code])
  async function perform(action: 'preview' | 'connect' | 'issue' | 'disconnect' | 'refresh' | 'archive') {
    wait(true)
    fail('')
    ticket('')
    try {
      if (action === 'preview') {
        clear()
        const directory = await window.misakaDesktop?.chooseDirectory()
        if (directory) previewed(await api.post<Preview>(path, { action, directory }))
      } else if (action === 'issue') {
        ticket((await api.post<{ code: string }>(path, { action, linkId: link?.id })).code)
      } else {
        const body =
          action === 'connect'
            ? {
                action,
                grant: preview?.grant,
                fingerprint: preview?.fingerprint,
                version: data?.revision,
                history,
                runIds: selected,
                proposal: source,
              }
            : { action, linkId: link?.id }
        const result = action === 'refresh' ? await api.get<View>(path) : await api.post<View>(path, body)
        update(result)
        clear()
        await refresh(deskPath(workspaceId))
      }
    } catch (e) {
      fail(err(e))
      if (action === 'connect') clear()
    } finally {
      wait(false)
    }
  }
  const summary = (h: History) => (
    <p className="hint">
      {tr('研究格式', 'Research schema', '研究形式')} {h.schema ?? '—'} ·{' '}
      {tr('运行或等待', 'Active or waiting', '実行中・待機中')} {h.active ?? '—'} ·{' '}
      {h.format === 'current'
        ? tr('可只读查看', 'Read only', '読み取り専用')
        : h.format === 'legacy'
          ? tr(
              '旧格式，可保存只读副本',
              'Legacy · save a read-only copy',
              '旧形式・読み取り専用のコピーを保存',
            )
          : tr(
              '默认 CLI 账户暂无可核对的记录',
              'No matching records in the default CLI account',
              '標準 CLI アカウントに記録なし',
            )}
    </p>
  )
  async function transfer(runId: string, action: 'preview' | 'import') {
    wait(true)
    fail('')
    const confirm = action === 'import' && report?.runId === runId
    try {
      const snapshot = await api.post<ReportPreview>(path + '/report', {
        action,
        linkId: link?.id,
        runId,
        ...(confirm ? { digest: report?.digest, originalDigest: report?.originalDigest } : {}),
      })
      showReport(snapshot)
      if (confirm) {
        await refresh(paths.sources(workspaceId), deskPath(workspaceId))
        update(await api.get<View>(path))
      }
    } catch (e) {
      showReport(undefined)
      fail(err(e))
    } finally {
      wait(false)
    }
  }
  const rows = (h: History, connected = false) =>
    h.records.map((r) => (
      <div className="linked-study" key={r.id}>
        <strong>{r.question}</strong>
        <code>{r.id}</code>
        <small>
          {status[r.status] ?? r.status} · {r.findings ?? '—'} {tr('条发现', 'findings', '件の知見')} ·{' '}
          {r.artifacts ?? '—'} {tr('份产物', 'outputs', '件の成果')} · {r.budget?.recorded_tokens ?? '—'}{' '}
          token
        </small>
        {connected && r.status === 'done' && (
          <button type="button" className="secondary" onClick={() => void transfer(r.id, 'preview')}>
            {tr('核对原终稿', 'Inspect final report', '最終稿を確認')}
          </button>
        )}
        {connected && report?.runId === r.id && (
          <>
            <strong>{report.name}</strong>
            <small>SHA-256 · {report.originalDigest}</small>
            {report.body && <pre className="linked-preview">{report.body}</pre>}
            {report.sourceId ? (
              <p role="status">
                {tr(
                  '已加入当前材料库，仅限本机阅读。可打开共读并另行决定是否授权新研究。',
                  'Saved as a local-only document. Open it in Reading and choose any new research permissions separately.',
                  'ローカル資料として保存しました。共読で開き、新たな研究の権限を別途指定できます。',
                )}
              </p>
            ) : (
              <button type="button" className="primary" onClick={() => void transfer(r.id, 'import')}>
                {tr(
                  '导入所示脱敏副本，仅本机阅读',
                  'Import this redacted copy for local reading only',
                  '表示中のコピーをローカル閲覧用に取り込む',
                )}
              </button>
            )}
          </>
        )}
      </div>
    ))
  return (
    <Dialog title={tr('连接 CLI 项目', 'Connect CLI project', 'CLI プロジェクトに接続')} close={close} wide>
      <fieldset disabled={busy} className="linked-project">
        <p>
          {tr(
            '默认独立。只连接你选择的研究，不读取 CLI 凭据、对话、私注、脚本或外部工具。',
            'Projects stay separate unless selected. CLI credentials, chats, private notes, scripts and tools stay private.',
            '選択した研究だけを接続します。認証情報、対話、個人メモ、スクリプト、外部ツールは引き継ぎません。',
          )}
        </p>
        {error && <Alert text={error} />}
        {!canPick || !workspaceId ? (
          <p>
            {tr(
              '请先在桌面应用中打开一个项目。',
              'Open a project in the desktop app first.',
              'デスクトップでプロジェクトを開いてください。',
            )}
          </p>
        ) : (
          <>
            {modelReady === false && (
              <div role="status">
                <p>
                  {tr(
                    '可连接项目和查看记录。要从 CLI 提交正式研究，请先在工作台接入并验证模型。',
                    'You can connect and view records now. To submit a new study from the CLI, first connect and verify a model here.',
                    'プロジェクトの接続と記録の閲覧は可能です。CLI から新しい調査を依頼するには、先にモデルを接続し、確認してください。',
                  )}
                </p>
                {onModels && (
                  <button className="secondary" onClick={onModels}>
                    {tr('模型与服务', 'Models and services', 'モデルとサービス')}
                  </button>
                )}
              </div>
            )}
            <div className="linked-actions">
              {!link && (
                <button className="secondary" disabled={!data} onClick={() => void perform('preview')}>
                  <FolderOpen size={16} />
                  {tr('选择已有 CLI 项目', 'Choose an existing CLI project', '既存の CLI プロジェクトを選択')}
                </button>
              )}
              <button className="secondary" onClick={() => void perform('refresh')}>
                <RefreshCw size={14} />
                {tr('刷新状态', 'Refresh', '更新')}
              </button>
              {link && (
                <button className="secondary" onClick={() => void perform('disconnect')}>
                  {tr('断开连接，保留记录', 'Disconnect and keep records', '記録を残して切断')}
                </button>
              )}
            </div>
            {preview && (
              <>
                <strong>{preview.folder}</strong>
                <small>Misaka {preview.version}</small>
                {summary(preview.history)}
                {!!preview.history.records.length && (
                  <label className="tool-tick">
                    <input type="checkbox" checked={history} onChange={(e) => consent(e.target.checked)} />
                    {tr(
                      '查看该目录最近 100 项旧研究的题目、状态、证据数量和用量，只读。',
                      'View the latest 100 CLI titles, status, evidence counts and usage in this directory. Read only.',
                      'このフォルダの直近 100 件の題名、状態、証拠数、使用量を読み取り専用で表示。',
                    )}
                  </label>
                )}
                <h3>
                  {tr(
                    '允许 CLI 查看、暂停和接续以下工作台研究',
                    'Allow CLI to view, pause and resume these studies',
                    '表示・一時停止・再開を許可する研究',
                  )}
                </h3>
                <p className="hint">
                  {tr(
                    '共享题目、材料名与页段、模型、调用回执和证据位置。接续沿用已批准的材料与额度。',
                    'Shares question, sources and pages, model, receipts and citation locations. Existing approvals and limits apply.',
                    '課題、資料名とページ、モデル、実行記録、引用位置を共有します。承認済みの範囲と上限を保持します。',
                  )}
                </p>
              </>
            )}
            {(preview || link) &&
              data?.runs
                .filter((r) => !link || link.runIds.includes(r.id))
                .map((r) => (
                  <label className="linked-study" key={r.id}>
                    <strong>
                      {preview && (
                        <input
                          type="checkbox"
                          checked={selected.includes(r.id)}
                          onChange={(e) =>
                            pick(e.target.checked ? [...selected, r.id] : selected.filter((x) => x !== r.id))
                          }
                        />
                      )}{' '}
                      {r.question}
                    </strong>
                    <code>{r.id}</code>
                    <small>
                      {status[r.status] ?? r.status} · {r.model} · {tr('余量', 'Remaining', '残り')}{' '}
                      {r.remaining}/{r.limit}
                    </small>
                    <small>
                      {r.materials
                        .map((m) => m.name + ' ' + m.ranges?.map((p) => p.first + '–' + p.last).join(', '))
                        .join(' · ')}
                    </small>
                  </label>
                ))}
            {preview && (
              <>
                <label>
                  {tr(
                    '允许从 CLI 提交新问题，在工作台审批后开始',
                    'Allow new questions from CLI, subject to desktop approval',
                    'CLI から新しい課題を送信し、デスクトップで承認して開始',
                  )}
                  <select
                    value={source?.sourceId || ''}
                    onChange={(e) => {
                      const sourceId = e.target.value
                      setSource(
                        sourceId
                          ? { sourceId, first: 1, last: 1, limit: sourceId === data?.sampleId ? 0 : 1 }
                          : undefined,
                      )
                    }}
                  >
                    <option value="">{tr('不开放新计划', 'No new plans', '新しい計画を許可しない')}</option>
                    {data?.materials.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name} · {m.pages}
                      </option>
                    ))}
                  </select>
                </label>
                {source && (
                  <div className="linked-actions">
                    {(['first', 'last', 'limit'] as const).map((k) => (
                      <label key={k}>
                        {k === 'first'
                          ? tr('起始页', 'First page', '開始ページ')
                          : k === 'last'
                            ? tr('结束页', 'Last page', '終了ページ')
                            : tr('调用上限', 'Call limit', '呼び出し上限')}
                        <input
                          type="number"
                          value={source[k]}
                          min={k === 'limit' && source.sourceId === data?.sampleId ? 0 : 1}
                          max={k === 'limit' ? 5000 : sourceInfo?.pages}
                          onChange={(e) => setSource({ ...source, [k]: +e.target.value })}
                        />
                      </label>
                    ))}
                  </div>
                )}
                {source?.limit === 0 && (
                  <p className="hint">
                    {tr(
                      '仅示例演示，零模型调用。',
                      'Demo only. No model calls.',
                      'デモのみ。モデル呼び出しなし。',
                    )}
                  </p>
                )}
                <button className="primary" disabled={!enabled} onClick={() => void perform('connect')}>
                  <Link2 size={16} />
                  {tr('按所选范围连接', 'Connect selected scope', '選択範囲のみ接続')}
                </button>
              </>
            )}
            {link && (
              <>
                <strong>{link.directory}</strong>
                {data?.unavailable ? (
                  <Alert
                    text={tr(
                      '原目录或数据已变动，请重新连接。',
                      'Original folder or data changed. Reconnect.',
                      '元のフォルダまたはデータが変更されました。再接続してください。',
                    )}
                  />
                ) : (
                  <>
                    {link.proposal && (
                      <div className="linked-study">
                        {link.proposal.name} · {link.proposal.first}–{link.proposal.last} ·{' '}
                        {tr('新计划调用上限', 'Call limit for new plans', '新規計画の上限')}{' '}
                        {link.proposal.limit}
                      </div>
                    )}
                    {!!(link.runIds.length || link.proposal) && (
                      <>
                        <p>
                          {tr(
                            '仅需终端接续时，在所选目录运行命令，按提示输入一次性接续码。有效期 2 分钟。',
                            'Only for CLI handoff, run the command in the selected folder and enter a one-time code within two minutes.',
                            'CLI 連携時のみ、選択したフォルダで実行し、2 分以内に接続コードを入力してください。',
                          )}
                        </p>
                        <code>misaka research --desk</code>
                        <code>misaka research --desk --resume RUN_ID</code>
                        {link.proposal && <code>misaka research --desk "QUESTION"</code>}
                        <button className="secondary" onClick={() => void perform('issue')}>
                          {tr('生成接续码', 'Generate handoff code', '接続コードを生成')}
                        </button>
                        {code && (
                          <code className="link-ticket" translate="no">
                            {code}
                          </code>
                        )}
                      </>
                    )}
                    {link.history && data?.history && (
                      <>
                        {summary(data.history)}
                        {rows(data.history, true)}
                        <button className="secondary" onClick={() => void perform('archive')}>
                          {tr('保存一份只读快照', 'Save a read-only snapshot', '読み取り専用のコピーを保存')}
                        </button>
                      </>
                    )}
                  </>
                )}
              </>
            )}
            {data?.archive && (
              <details>
                <summary>{tr('已保存的 CLI 记录', 'Saved CLI records', '保存済みの CLI 記録')}</summary>
                {rows(data.archive)}
              </details>
            )}
          </>
        )}
      </fieldset>
    </Dialog>
  )
}
