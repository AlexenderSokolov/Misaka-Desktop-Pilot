import { tr } from './locale'
import { useState } from 'react'
import {
  BookOpen,
  BookmarkCheck,
  ChevronRight,
  CircleCheck,
  Download,
  Library,
  RefreshCw,
  RotateCcw,
  Search,
} from 'lucide-react'
import { api, cache, err, loadSetup, url, useGet } from './api'
import { Dialog } from './Panels'
import { Connections } from './MarketConnections'
import { SkillDiscovery, useRecommendations, type Discovery } from './SkillDiscovery'
import { ToolBindings } from './ToolBindings'
import './market.css'

export type MethodChoice = { id: string; version: string; role: string; title?: string; digest?: string }
type Method = {
  source?: 'github' | 'personal'
  location?: string
  repo?: string
  license?: string
  requires?: string[]
  id: string
  title: string
  category: string
  inputs: string
  result: string
  example: string
  instruction: string
  revision: string
  latest: string
  hashes: Record<string, string>
}
type Installed = { version: string; digest: string; enabled: boolean; role: string; previous?: string }
export type Catalog = {
  github?: Discovery
  revision: number
  catalog: Method[]
  installed: Record<string, Installed>
  history: (MethodChoice & { action: string; at: string })[]
}
const marketPath = (w: string) => '/workspaces/' + url(w) + '/market'
const available = (entry: Installed | undefined, roles: string[]) =>
  entry?.enabled && (!entry.role || roles.includes(entry.role))

export function MethodPicker({
  w,
  members,
  value,
  onChange,
}: {
  w: string
  members: string[]
  value?: MethodChoice | null
  onChange: (m: MethodChoice | null) => void
}) {
  const { data, error, refetch } = useGet<Catalog>(marketPath(w), !!w)
  const roles = ['总管', ...members]
  const options = data?.catalog.filter((m) => available(data.installed[m.id], roles)) ?? []
  const current = options.find((m) => m.id === value?.id)
  const item = current && data?.installed[current.id]
  const stale =
    value &&
    data &&
    (!item ||
      item.version !== value.version ||
      !roles.includes(value.role) ||
      (item.role && item.role !== value.role) ||
      (value.digest && item.digest !== value.digest))
  function choose(id: string, target?: string) {
    const method = options.find((m) => m.id === id)
    const entry = data?.installed[id]
    onChange(
      method && entry
        ? {
            id,
            title: method.title,
            role: entry.role || target || '总管',
            version: entry.version,
            digest: entry.digest,
          }
        : null,
    )
  }
  return (
    <section className="desk-rule">
      <div className="desk-line">
        <h3>{tr('研究方法')}</h3>
        <span className="desk-caption">可选 · 本次研究</span>
      </div>
      {error && (
        <p className="desk-caution">
          {err(error)}{' '}
          <button type="button" className="text-btn" onClick={() => void refetch()}>
            {tr('重新检查')}
          </button>
        </p>
      )}
      {data && !options.length && (
        <p className="desk-caption">在插件市场为这个项目安装或启用读法。也可以直接研究。</p>
      )}
      {(options.length > 0 || value) && (
        <div className="market-choice">
          <select
            aria-label={tr('本次研究方法')}
            value={stale ? 'pending' : (value?.id ?? '')}
            onChange={(e) => choose(e.target.value)}
          >
            <option value="">{tr('不附加方法')}</option>
            {stale && (
              <option value="pending" disabled>
                {tr('请重新选择')}
              </option>
            )}
            {options.map((m) => (
              <option key={m.id} value={m.id}>
                {m.title} · {data?.installed[m.id].version.slice(0, 10)}
              </option>
            ))}
          </select>
          {value && item && !stale && (
            <select
              aria-label="使用方法的成员"
              value={value.role}
              onChange={(e) => choose(value.id, e.target.value)}
            >
              {roles
                .filter((r) => !item.role || r === item.role)
                .map((r) => (
                  <option key={r}>{r}</option>
                ))}
            </select>
          )}
        </div>
      )}
      {stale && <p className="desk-caution">方法版本、授权或成员已变化，请重新选择方法或取消。</p>}
      {current && value && !stale && (
        <p className="desk-caption">
          {current.result}。仅附在{value.role}的正式步骤，不交给独立初读者。
          {current.requires?.length
            ? '包括 ' + current.requires.join('、') + '。工具往返可能增加请求，每次对外写入须另行确认。'
            : '不会额外发起模型请求。'}
        </p>
      )}
    </section>
  )
}

const actions: Record<string, string> = {
  install: '安装',
  update: '更新',
  rollback: '回退',
  enable: '启用',
  disable: '停用',
  restrict: '设置成员',
  remove: '移除',
}
type Props = {
  connectionsFirst?: boolean
  initialConnection?: string
  w: string
  close: () => void
  onImport: (ids: string[]) => void
}
export function Marketplace({ w, close, onImport, connectionsFirst, initialConnection }: Props) {
  return (
    <Dialog title={tr('插件市场')} wide close={close}>
      <MarketContent
        connectionsFirst={connectionsFirst}
        key={w}
        w={w}
        initialConnection={initialConnection}
        onImport={onImport}
      />
    </Dialog>
  )
}

function MarketContent({ w, onImport, connectionsFirst, initialConnection }: Omit<Props, 'close'>) {
  const path = marketPath(w)
  const { data, error, refetch } = useGet<Catalog>(path, !!w)
  const feed = useRecommendations(path, data?.github)
  const [tab, setTab] = useState(connectionsFirst ? '资料连接' : '发现')
  const [query, search] = useState('')
  const [subject, filter] = useState('')
  const [selected, select] = useState('')
  const [busy, lock] = useState(false)
  const [note, setNote] = useState('')
  const [problem, setProblem] = useState('')
  const [confirm, ask] = useState('')
  const setup = loadSetup()
  const active = data?.catalog.find((m) => m.id === selected)
  const item = data?.installed[selected]
  const InstalledIcon = item?.enabled ? CircleCheck : BookmarkCheck
  function open(id: string) {
    select(id)
    ask('')
    setNote('')
    setProblem('')
  }
  async function change(action: string, options: { version?: string; role?: string } = {}) {
    if (!active || !data || busy) return
    if (['remove', 'disable', 'update', 'rollback'].includes(action) && confirm !== action) {
      ask(action)
      setNote('')
      return
    }
    lock(true)
    setNote('')
    setProblem('')
    try {
      const result = await api.post<Catalog>(path, {
        revision: data.revision,
        id: selected,
        action,
        ...options,
      })
      cache.setQueryData([path], result)
      setNote(
        '已' +
          actions[action] +
          ' · ' +
          active.title +
          (result.installed[selected] ? ' ' + result.installed[selected].version.slice(0, 10) : ''),
      )
    } catch (e) {
      setProblem(err(e))
      await refetch()
    } finally {
      lock(false)
      ask('')
    }
  }
  const visible =
    data?.catalog.filter((m) => {
      const local = data.installed[m.id]
      if (tab === '已安装' && !local) return false
      if (tab === '更新与审核' && (!local || (local.version === m.latest && !local.previous && !m.source)))
        return false
      if (
        tab === '发现' &&
        !query &&
        !subject &&
        !['argument', 'symptomatic', 'sources', 'literature'].includes(m.id)
      )
        return false
      return (
        (!subject || subject === m.category) &&
        [m.title, m.inputs, m.result, m.example, m.category, m.repo]
          .join(' ')
          .toLowerCase()
          .includes(query.trim().toLowerCase())
      )
    }) ?? []
  const tabs = [
    '发现',
    '全部插件',
    ...(data?.github ? ['GitHub 技能', '私人方法'] : []),
    '已安装',
    '更新与审核',
    '资料连接',
  ]
  const community = data?.github && (
    <SkillDiscovery
      key={tab + selected}
      w={w}
      path={path}
      data={data}
      tab={tab}
      feed={feed}
      installed={selected}
      onSelect={(id) => {
        setTab('已安装')
        open(id)
      }}
    />
  )
  return (
    <div className="market">
      <nav aria-label={tr('插件市场分区')}>
        {tabs.map((t) => (
          <button
            key={t}
            disabled={busy}
            aria-pressed={tab === t}
            onClick={() => {
              setTab(t)
              open('')
              filter('')
              search('')
            }}
          >
            {tr(t)}
          </button>
        ))}
      </nav>
      {tab === '资料连接' ? (
        <Connections w={w} initialConnection={initialConnection} onImport={onImport} />
      ) : (
        <>
          {error && (
            <p role="alert">
              {err(error)}{' '}
              <button className="text-btn" onClick={() => void refetch()}>
                {tr('重试')}
              </button>
            </p>
          )}
          {!data && !error && <p className="hint">正在读取本机目录…</p>}
          {data &&
            (active ? (
              <fieldset disabled={busy} className="market-detail">
                <button className="text-btn" onClick={() => open('')}>
                  ‹ 返回{tab}
                </button>
                <div className="market-heading">
                  <BookOpen />
                  <h3>{active.title}</h3>
                  {item && (
                    <span>
                      <InstalledIcon />
                      {item.version.slice(0, 10)} · {item.enabled ? '已启用' : '已停用'}
                    </span>
                  )}
                </div>
                <p>{active.result}</p>
                {active.source ? (
                  <div>
                    <p>
                      <b>{tr('来源')}</b>　{active.repo || '私人方法'} · {active.license}
                    </p>
                    {community}
                    {item && !!active.requires?.length && (
                      <ToolBindings
                        w={w}
                        skillId={active.id}
                        digest={item.digest}
                        requires={active.requires}
                      />
                    )}
                  </div>
                ) : (
                  <>
                    <div className="market-sample">
                      <small>{tr('示例问题')}</small>
                      <p>{active.example}</p>
                    </div>
                    <p>
                      <b>{tr('适用材料')}</b>　{active.inputs}
                    </p>
                    <p>
                      <b>{tr('来源和作者')}</b>　Misaka Desktop · 随应用提供的离线方法
                    </p>
                    <p>
                      <b>{tr('权限')}</b>
                      　只在指定成员本来就能看到的研究步骤中添加文字指导。不执行脚本、不额外联网或写入文件。不会新增调用，输入可能变长。
                    </p>
                    <p>
                      <b>{tr('实际指导')}</b>　{active.instruction}
                      {(!item || item.version === active.latest) && active.revision}
                    </p>
                    <p>
                      <b>{active.latest} 版新增</b>　{active.revision}
                    </p>
                    <p className="hint">
                      Skills Hub 内容校验　{item?.digest ?? active.hashes[active.latest]}
                    </p>
                  </>
                )}
                {item && (
                  <label>
                    本项目可用成员
                    <select
                      value={confirm === 'restrict' ? note : item.role}
                      onChange={(e) => {
                        ask('restrict')
                        setNote(e.target.value)
                      }}
                    >
                      <option value="">总管和正式成员</option>
                      {[...new Set(['总管', ...(setup.data?.sisters ?? []), item.role].filter(Boolean))].map(
                        (r) => (
                          <option key={r}>{r}</option>
                        ),
                      )}
                    </select>
                  </label>
                )}
                {confirm ? (
                  <div className="market-sample">
                    <p>
                      {confirm === 'restrict'
                        ? '改为「' + (note || '总管和正式成员') + '」。此前方法授权将失效。'
                        : confirm === 'update' || confirm === 'rollback'
                          ? '将切换到 ' +
                            (confirm === 'update' ? active.latest : item?.previous) +
                            ' 版。权限不变，已建立的研究继续使用原版。'
                          : '会使依赖此方法的计划和研究失去方法授权，已保存稿件依然可读。'}
                    </p>
                    <div className="market-buttons">
                      <button
                        className="secondary"
                        onClick={() => {
                          ask('')
                          setNote('')
                        }}
                      >
                        {tr('取消')}
                      </button>
                      <button
                        className="primary"
                        onClick={() => void change(confirm, confirm === 'restrict' ? { role: note } : {})}
                      >
                        {tr('确认')}
                        {actions[confirm]}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="market-buttons">
                    {!item ? (
                      <>
                        <button className="primary" onClick={() => void change('install')}>
                          <Download />
                          安装到当前项目 · {active.latest}
                        </button>
                        <button
                          className="secondary"
                          onClick={() => void change('install', { version: '1.0' })}
                        >
                          安装基础版 1.0
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          className="secondary"
                          onClick={() => void change(item.enabled ? 'disable' : 'enable')}
                        >
                          {item.enabled ? '停用' : '启用'}
                        </button>
                        {item.version !== active.latest && (
                          <button className="primary" onClick={() => void change('update')}>
                            <RefreshCw />
                            更新到 {active.latest}
                          </button>
                        )}
                        {item.previous && !active.source && (
                          <button className="secondary" onClick={() => void change('rollback')}>
                            <RotateCcw />
                            回退到 {item.previous}
                          </button>
                        )}
                        <button className="text-btn" onClick={() => void change('remove')}>
                          {tr('从项目移除')}
                        </button>
                      </>
                    )}
                  </div>
                )}
                {!!note && !confirm && <p role="status">{note}</p>}
                {problem && <p role="alert">{problem}</p>}
                {item?.enabled && (
                  <p className="hint">
                    到「新建研究 → 研究方法」选择本次要用的方法与成员。安装不会自动发送材料。
                  </p>
                )}
              </fieldset>
            ) : tab === 'GitHub 技能' || tab === '私人方法' ? (
              community
            ) : (
              <>
                <div className="market-tools">
                  <div className="search">
                    <Search />
                    <input
                      type="search"
                      aria-label={tr('搜索研究方法')}
                      placeholder="按问题、材料或方法搜索"
                      value={query}
                      onChange={(e) => search(e.target.value)}
                    />
                  </div>
                  <select
                    aria-label={tr('研究方法分类')}
                    value={subject}
                    onChange={(e) => filter(e.target.value)}
                  >
                    <option value="">{tr('全部分类')}</option>
                    {[...new Set(data.catalog.map((m) => m.category))].map((c) => (
                      <option key={c}>{c}</option>
                    ))}
                  </select>
                </div>
                {tab === '发现' && !query && !subject && (
                  <button className="market-feature" onClick={() => setTab('资料连接')}>
                    <Library />
                    <span>
                      <b>从 Zotero 或文件夹带入文献</b>
                      <small>选择题录、附件与批注，在本机导入项目。</small>
                    </span>
                    <ChevronRight />
                  </button>
                )}
                <p className="hint">
                  {tab === '发现' ? '精选读法 · ' : ''}
                  {tr('本机目录 · 按项目管理 · 研究时自行选用')}
                </p>
                <div className="market-grid">
                  {visible.map((m) => {
                    const current = data.installed[m.id]
                    return (
                      <button className="market-card" key={m.id} onClick={() => open(m.id)}>
                        <span>
                          <small>{m.category}</small>
                          <small>
                            {current
                              ? (current.enabled ? '已启用' : '已停用') + ' · ' + current.version.slice(0, 10)
                              : 'v' + m.latest}
                          </small>
                        </span>
                        <b>{m.title}</b>
                        <p>{m.result}</p>
                      </button>
                    )
                  })}
                </div>
                {tab === '发现' && !query && !subject && community}
                {!visible.length && (
                  <p className="hint">
                    {tab === '更新与审核'
                      ? '暂无匹配的更新或可回退版本。'
                      : tab === '已安装'
                        ? '未找到已安装的方法。'
                        : '没有匹配的研究方法。'}
                  </p>
                )}
                {tab === '更新与审核' && (
                  <div>
                    <h3>{tr('项目操作记录')}</h3>
                    {data.history.map((h, i) => (
                      <p key={i} className="hint">
                        {new Date(h.at).toLocaleString()}　{actions[h.action]} ·{' '}
                        {data.catalog.find((m) => m.id === h.id)?.title} {h.version.slice(0, 10)}　{h.role}
                      </p>
                    ))}
                    {!data.history.length && <p className="hint">尚无操作记录。</p>}
                  </div>
                )}
              </>
            ))}
        </>
      )}
    </div>
  )
}
