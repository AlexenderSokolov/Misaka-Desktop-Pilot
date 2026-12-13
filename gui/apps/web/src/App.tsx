import { useEffect, useRef, useState, useMemo } from 'react'
import {
  ArrowRight,
  ArrowLeft,
  NotebookPen,
  UserRound,
  History,
  FolderPlus,
  Palette,
  Ellipsis,
  MessageSquareText,
  Settings as Cog,
  Settings2,
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  Clipboard,
  Compass,
  Download,
  FileText,
  FolderOpen,
  Globe,
  HelpCircle,
  Inbox,
  LibraryBig,
  LoaderCircle,
  MessageCircle,
  Pause,
  Plus,
  Search,
  SlidersHorizontal,
  SquarePen,
  Workflow,
  X,
  Play,
  FilePlus2,
  CloudOff,
  Archive,
  ArchiveRestore,
  GitBranch,
  ListFilter,
  SlidersVertical,
  Trash2,
} from 'lucide-react'
import {
  api,
  splitReference,
  err,
  paths,
  refresh,
  url,
  id,
  saveBlob,
  can,
  ServiceError,
  useGet,
  useSession,
  useQuestions,
  stepIssue,
  stepProvider,
  cache,
  type Workspace,
  type Material,
  type Notify,
  type Mode,
  type Session,
  type Message,
  type Setup,
  type TextAnchor,
  type Hello,
  type WorkspaceData,
  type SourceData,
  type SessionsData,
  type StudiesData,
  type Receipt,
} from './api'
import { ProjectFolder, examplesIcons } from './NavigationIcons'
import { MisakaLogo } from './community/MisakaLogo'
import { AppBar, LayoutSwitch, Tool, Menu } from './Chrome'
import { Appearance } from './Appearance'
import { examples } from './examples'
import { Composer, NextMessage } from './Composer'
import { BranchDialog, ConversationInfo, Methods, ProjectSearch, useArchive } from './Workbench'
import { RichText } from './RichText'
import { Dialog, Reader, Settings, ProjectDialog, Library, AskCard, Alert } from './Panels'
import { StudyPage } from './Study'
import { ResearchDesk, type DeskLaunch } from './desk/ResearchDesk'
import { statuses, useDeskState } from './desk/service'
import { ResearchStatusBadge } from './community/ResearchStatusBadge'

type Modal =
  | 'settings'
  | 'appearance'
  | 'project'
  | 'library'
  | 'search'
  | 'studies'
  | 'pair'
  | 'inbox'
  | 'confirm'
  | 'tips'
  | 'demo'
  | 'projects'
  | 'methods'
  | 'context'
  | 'branch'
  | null
type View = { kind: 'home' | 'session' | 'study' | 'example' | 'desk'; id: string }
const home: View = { kind: 'home', id: '' }
const blankSetup: Setup = {
  configured: false,
  provider: '',
  model: '',
  providers: [],
  sisters: [],
  coordinatorModel: '',
}
const empty: Workspace = { id: '', name: '我的书房', createdAt: '' }
const qstring = (s: string) => s.replace(/\s+/g, ' ').trim()
const sample = (k: number, n: number) => 'example-' + k + '-' + n
import {
  markdownNote,
  resolveReceipt,
  pendingStudy,
  credentialInDraft,
  getState as recordDraft,
  writeState as setDraft,
  persistPending,
} from './recovery'
const localRead = (key: string) => recordDraft('misaka:' + key)
const localWrite = (key: string, s: string) => setDraft('misaka:' + key, s)
const receiptFor = (rid: string) => api.get<Receipt>('/receipts/' + url(rid))
function samples(i: number): Message[] {
  const ex = examples[i]
  return [
    { role: 'user', text: ex.prompt },
    { role: 'assistant', text: ex.answer, sourceIds: ex.docs.map((_, k) => sample(i, k)) },
  ]
}
export function App({ hello, demo, exit }: { hello: Hello; demo: boolean; exit: () => void }) {
  const [narrow, setNarrow] = useState(() => window.innerWidth < 820)
  useEffect(() => {
    const media = window.matchMedia('(max-width:819px)')
    const update = () => {
      setNarrow(media.matches)
      setNav(false)
    }
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [])
  const [fold, collapse] = useState(() => localRead('sidebar') === 'closed'),
    [nav, setNav] = useState(false)
  const [choice, choose] = useState(() => (demo ? '' : localRead('workspace')))
  const [modal, setModal] = useState<Modal>(null)
  const [branch, setBranch] = useState<Message>()
  const [consent, authorize] = useState('')
  const show = (item: Modal) => {
    if (item) setNav(false)
    if (item !== 'branch') setBranch(undefined)
    if (item !== 'confirm') authorize('')
    setModal(item)
  }
  const [focused, focus] = useState<View>(() => {
    if (demo) return home
    try {
      const v = JSON.parse(localRead('view'))
      return v &&
        (['session', 'study'].includes(v.kind) ||
          (v.kind === 'desk' && hello.capabilities.includes('desk') && v.id === localRead('workspace')))
        ? v
        : home
    } catch {
      return home
    }
  })
  const [peek, look] = useState<{ source: string; page: number; back: boolean; anchor?: TextAnchor }>()
  const [deskLaunch, setDeskLaunch] = useState<DeskLaunch>({})
  const [toast, say] = useState<{ text: string; bad: boolean }>()
  const [busy, loading] = useState(false),
    [uploading, upload] = useState(false),
    [live, online] = useState(true)
  const [picked, pick] = useState<string[]>([]),
    [mode, setMode] = useState<Mode>()
  const [pairing, pair] = useState(''),
    [over, drag] = useState(false)
  const [resume, setResume] = useState<string>('')
  const drawer = useRef<HTMLInputElement>(null),
    timer = useRef<number>(0),
    lock = useRef(false),
    scroll = useRef<HTMLDivElement>(null)
  const notice: Notify = (text, bad = false) => {
    clearTimeout(timer.current)
    say({ text, bad })
    timer.current = window.setTimeout(() => say(undefined), bad ? 6500 : 3200)
  }
  const close = () => show(null)
  const current = focused.kind,
    sampleIndex = Number(focused.id)
  const caps = (feature: string) => !demo && hello.capabilities.includes(feature)
  const status = useGet<Setup>(paths.setup, caps('setup')),
    setup = status.data || blankSetup
  const workspaces = useGet<WorkspaceData>(paths.projects, caps('workspaces'))
  const projects = workspaces.data?.workspaces || []
  const project = projects.find((p) => p.id === choice) || projects[0] || empty
  const w = project.id
  const sources = useGet<SourceData>(paths.sources(w), !!w)
  const docs = useMemo(() => {
    const raw = sources.data?.materials || []
    return raw.map((d, i) =>
      raw.filter((o) => o.name === d.name).length < 2
        ? d
        : { ...d, name: d.name + ' (' + raw.slice(0, i + 1).filter((o) => o.name === d.name).length + ')' },
    )
  }, [sources.data])
  const selection = picked.map((id) => docs.find((d) => d.id === id)).filter(Boolean) as Material[]
  const list = useGet<SessionsData>(paths.sessions(w), !!w && caps('sessions'))
  const sessions = list.data?.sessions || []
  const archive = useArchive(w)
  const recentChats = sessions.filter((s) => !archive.ids.has(s.id))
  const studiesQ = useGet<StudiesData>(paths.studies(w), !!w && caps('research'))
  const studies = studiesQ.data?.runs || []
  const supportsDesk = caps('desk') && caps('workspaces') && caps('reading')
  const desk = useDeskState(w, supportsDesk)
  const deskRuns = desk.data?.runs || []
  const plans = deskRuns.filter((run) => run.status === 'planned')
  const asks = useQuestions(w, caps('sessions')).data?.interactions || []
  const approvals = studies.filter(pendingStudy)
  const pending = asks.length + approvals.length + plans.length
  const onSession = current === 'session'
  const sessionQ = useSession(focused.id, onSession && !!w && caps('sessions'))
  const active = sessionQ.data?.workspaceId === w ? sessionQ.data : undefined
  const posting = !!active && ['working', 'paused'].includes(active.state)
  const [checking, checkTurn] = useState('')
  const awaitingReceipt = onSession && (!!recordDraft('pending:' + focused.id) || checking === focused.id)
  const selectedMode = mode ?? (setup.configured ? 'input' : 'extract')
  const provider = setup.providers.find((p) => p.id === setup.provider)
  const setupIssue = setup.provider === stepProvider ? stepIssue(provider, setup.model) : ''
  const draftKey = 'draft:' + (w || 'new') + ':' + current + ':' + focused.id
  const choiceKey = draftKey.replace('draft:', 'choice:')
  const changing = useRef('')
  const [unresolved, pendingResearch] = useState('')
  const [restored, restore] = useState('')
  useEffect(() => {
    const fail = () => notice('草稿包含受限内容或无法保存，离开前请另存。', true)
    window.addEventListener('state-error', fail)
    return () => window.removeEventListener('state-error', fail)
  }, [])
  useEffect(() => {
    if (
      (!w && workspaces.isFetching) ||
      current === 'example' ||
      current === 'desk' ||
      changing.current === choiceKey
    )
      return
    changing.current = choiceKey
    let saved: { mode?: Mode; sourceIds: string[] } = { sourceIds: [] }
    try {
      saved = JSON.parse(recordDraft(choiceKey) || 'null') || saved
    } catch {}
    pick(Array.isArray(saved.sourceIds) ? saved.sourceIds : [])
    setMode(saved.mode)
    restore(choiceKey)
  }, [choiceKey, workspaces.isFetching])
  useEffect(() => {
    if (restored === choiceKey && current !== 'example' && current !== 'desk')
      setDraft(choiceKey, JSON.stringify({ mode, sourceIds: picked }))
  }, [restored, mode, picked, choiceKey])
  const [text, change] = useState(() => recordDraft(draftKey))
  const setText = (s: string) => {
    change(s)
    setDraft(draftKey, s)
  }
  useEffect(() => {
    change(recordDraft(draftKey))
  }, [draftKey])
  const target = JSON.stringify([
    w,
    active?.id,
    active?.revision,
    setup.provider,
    setup.model,
    provider?.baseUrl,
    picked,
    selection.map((d) => d.name),
    selectedMode,
  ])
  const blocked = selection.some((d) => desk.data?.localOnly?.includes(d.id))
  const handoffChanged = consent !== target || !setup.configured || !!setupIssue || blocked
  const inExample = current === 'example'
  const title = inExample
    ? examples[sampleIndex]?.title
    : active?.title || studies.find((s) => s.id === focused.id)?.question || ''
  const msg = inExample ? samples(sampleIndex) : active?.messages || []
  const [multi, setMulti] = useState(false)
  const [outline, setOutline] = useState<HTMLDivElement | null>(null)
  const latestSource = useMemo(() => {
    const recent = active?.messages
      .slice()
      .reverse()
      .find((m) => m.role === 'assistant' && m.sourceIds?.length)
    if (!recent?.sourceIds?.length) return
    return (
      splitReference(recent.text, recent.sourceIds).find((p) => typeof p !== 'string') || {
        source: recent.sourceIds[0],
        page: 1,
      }
    )
  }, [active?.messages])
  const [history, remember] = useState<{ back: View[]; forward: View[] }>({ back: [], forward: [] })
  const setView = (v: View, direction: 'visit' | 'back' | 'forward' | 'reset' = 'visit') => {
    if (direction === 'reset') remember({ back: [], forward: [] })
    else if (v.id !== focused.id || v.kind !== current)
      remember((h) => {
        const back = [...h.back.slice(-49), focused]
        if (direction === 'back') return { back: h.back.slice(0, -1), forward: [...h.forward, focused] }
        return { back, forward: direction === 'forward' ? h.forward.slice(0, -1) : [] }
      })
    setMulti(false)
    if (!demo)
      localWrite(
        'view',
        v.kind === 'session' || v.kind === 'study' || v.kind === 'desk' ? JSON.stringify(v) : '',
      )
    focus(v)
    look(undefined)
    setNav(false)
    close()
    setResume('')
  }
  const openExample = (i: number) => setView({ kind: 'example', id: String(i) })
  const openSession = (id: string) => setView({ kind: 'session', id })
  const openRun = (id: string) => setView({ kind: 'study', id })
  const newSession = () => {
    if (current === 'home') pick([])
    setView(home)
    requestAnimationFrame(() => document.querySelector('textarea')?.focus())
  }
  function switchProject(p: Workspace) {
    if (busy || uploading) return
    choose(p.id)
    localWrite('workspace', p.id)
    setView(home, 'reset')
  }
  const settings = () => show(!caps('setup') ? 'demo' : 'settings')
  const addFiles = () => (!caps('reading') ? show('demo') : drawer.current?.click())
  function read(source: string, page: number, anchor?: TextAnchor) {
    look({ source, page, anchor, back: modal === 'library' })
    close()
  }
  function toggle(d: Material) {
    if (picked.includes(d.id)) pick(picked.filter((i) => i !== d.id))
    else if (picked.length >= 12) notice('每次最多选择 12 份材料', true)
    else pick([...picked, d.id])
  }
  async function ensureWorkspace() {
    if (w) return w
    const p = await api.post<Workspace>(paths.projects, { name: empty.name })
    setDraft(draftKey.replace('draft:new:', 'draft:' + p.id + ':'), text)
    setDraft(draftKey, '')
    setDraft(
      choiceKey.replace('choice:new:', 'choice:' + p.id + ':'),
      JSON.stringify({ mode, sourceIds: picked }),
    )
    setDraft(choiceKey, '')
    choose(p.id)
    localWrite('workspace', p.id)
    await refresh(paths.projects)
    return p.id
  }
  async function openDesk(launch: DeskLaunch = {}) {
    if (!supportsDesk) {
      notice('请升级配套服务，设置本次调用上限后再新建研究。仍可查阅历史和本地原文。', true)
      return
    }
    if (lock.current || uploading) return
    lock.current = true
    loading(true)
    try {
      const existing = w || (await workspaces.refetch({ throwOnError: true })).data?.workspaces[0]?.id
      const wid = existing || (await ensureWorkspace())
      choose(wid)
      localWrite('workspace', wid)
      setDeskLaunch(launch)
      setView({ kind: 'desk', id: wid })
    } catch (e) {
      notice(err(e), true)
    } finally {
      lock.current = false
      loading(false)
    }
  }
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !modal) setNav(false)
      if (modal || !(e.metaKey || e.ctrlKey)) return
      if (e.key.toLowerCase() === 'k') {
        e.preventDefault()
        show('search')
      }
      if (e.key.toLowerCase() === 'o') {
        e.preventDefault()
        show('library')
      }
      if (e.shiftKey && e.key.toLowerCase() === 'n') {
        e.preventDefault()
        newSession()
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [modal, current, demo, w, focused.id])
  useEffect(() => {
    if (!w || demo) {
      online(true)
      return
    }
    const ac = new AbortController()
    let scheduled = 0,
      retry = 0,
      seq = 0
    const update = () => {
      window.clearTimeout(scheduled)
      scheduled = 0
      void refresh(
        paths.sessions(w),
        paths.questions(w),
        paths.sources(w),
        paths.studies(w),
        paths.session(focused.id),
        paths.study(focused.id),
      )
    }
    if (!caps('events')) {
      online(true)
      const poll = window.setInterval(update, 5000)
      return () => window.clearInterval(poll)
    }
    const connect = () =>
      api
        .watch(
          w,
          (e) => {
            if (e.serverInstanceId !== hello.serverInstanceId || (seq && e.sequence !== seq + 1)) {
              update()
            } else if (!scheduled) scheduled = window.setTimeout(update, 130)
            seq = e.sequence
          },
          () => {
            online(true)
            update()
          },
          ac.signal,
        )
        .catch((e) => {
          if (e instanceof ServiceError && e.status === 401) void refresh(paths.projects, paths.setup)
        })
        .finally(() => {
          if (!ac.signal.aborted) {
            online(false)
            retry = window.setTimeout(connect, 2500)
          }
        })
    void connect()
    return () => {
      ac.abort()
      clearTimeout(scheduled)
      clearTimeout(retry)
    }
  }, [w, focused.id])
  useEffect(() => {
    if (!posting || !active) return
    const t = window.setInterval(() => {
      void refresh(paths.session(active.id), paths.questions(w))
    }, 1400)
    return () => clearInterval(t)
  }, [posting, active?.id, w])
  useEffect(() => {
    if (!peek) scroll.current?.scrollTo({ top: 0 })
  }, [focused.id, current])
  useEffect(() => {
    const el = scroll.current
    if (el && active && !peek && (el.scrollHeight - el.scrollTop - el.clientHeight < 240 || msg.length <= 2))
      el.scrollTo({ top: el.scrollHeight })
  }, [active?.preview, msg.length])
  async function uploadFiles(files: File[]) {
    if (!files.length || uploading) return
    if (!caps('reading')) {
      show('demo')
      return
    }
    if (files.length + picked.length > 12) {
      notice('已选材料与新文件合计最多 12 份', true)
      return
    }
    upload(true)
    const results: Material[] = [],
      failures: string[] = []
    try {
      const workspace = await ensureWorkspace()
      for (const f of files) {
        if (f.size > 32 * 1024 * 1024 || !f.name.match(/\.(pdf|md|txt)$/i)) {
          failures.push(f.name + ' 仅支持 32 MB 以内的 PDF、MD、TXT')
          continue
        }
        try {
          const material = await api.file(paths.sources(workspace), f)
          results.push(material)
        } catch (e) {
          failures.push(f.name + ' · ' + err(e))
        }
      }
      await refresh(paths.sources(workspace))
      pick((old) => [...new Set([...old, ...results.map((d) => d.id)])].slice(0, 12))
      if (failures.length) notice(failures.join(' · '), true)
      else
        notice(
          '已导入 ' +
            results.length +
            ' 份材料' +
            (results.some((d) => d.needsOcr) ? '，扫描件需要文字识别' : ''),
        )
    } catch (e) {
      notice(err(e), true)
    } finally {
      upload(false)
    }
  }
  async function command(s: Session, action: string, body = '', sourceIds: string[] = []) {
    if (!can(hello, 'sessions', s.allowedActions, action))
      throw new Error('当前状态不支持这项操作，请刷新后重试。')
    const rid = id(),
      key = 'pending:' + s.id,
      turn = action === 'input' || action === 'extract'
    if (turn) await persistPending(key, rid)
    let receipt: Receipt
    try {
      receipt = await resolveReceipt(
        rid,
        () =>
          api.post<Receipt>(paths.session(s.id) + '/commands', {
            action,
            requestId: rid,
            ownerInstanceId: s.ownerInstanceId,
            revision: s.revision,
            text: body,
            sourceIds,
            ...(action === 'input' ? { expectedModel: setup.model, expectedProvider: setup.provider } : {}),
          }),
        receiptFor,
      )
    } catch (e) {
      if (turn) setDraft(key, '')
      void refresh(paths.setup)
      throw e
    }
    if (receipt.status === 'unknown') {
      throw new Error('提交结果待核对，系统不会自动重发。')
    }
    if (receipt.status === 'rejected') {
      if (turn) setDraft(key, '')
      void refresh(paths.setup)
      throw new Error(receipt.error || '请求未执行，请检查当前设置。')
    }
    await refresh(paths.session(s.id), paths.sessions(s.workspaceId))
  }
  useEffect(() => {
    const rid = onSession ? recordDraft('pending:' + focused.id) : ''
    if (!rid || !active || busy) return
    checkTurn(focused.id)
    let canceled = false,
      t = 0
    const check = () =>
      receiptFor(rid)
        .then(async (r) => {
          if (canceled) return
          if (r.status === 'accepted') {
            t = window.setTimeout(check, 1350)
            return
          }
          if (r.status === 'unknown') {
            setResume(rid)
            return
          }
          setDraft('pending:' + focused.id, '')
          checkTurn('')
          setResume('')
          if (r.status === 'completed') {
            setDraft(draftKey, '')
            change('')
          } else {
            change(recordDraft(draftKey))
            notice(r.error || '上次请求未完成，已恢复草稿。', true)
            void refresh(paths.setup)
          }
          await refresh(paths.session(focused.id))
        })
        .catch(() => {
          if (!canceled) setResume(rid)
        })
    void check()
    return () => {
      canceled = true
      checkTurn('')
      clearTimeout(t)
    }
  }, [focused.id, busy, active?.state, !!active])
  useEffect(() => {
    if (!w) return
    let stale = false
    const key = 'research:' + w,
      rid = recordDraft(key)
    pendingResearch(rid)
    if (rid)
      receiptFor(rid)
        .then((r) => {
          if (stale || r.status === 'unknown' || r.status === 'accepted') return
          setDraft(key, '')
          pendingResearch('')
          if (r.runId && r.status === 'completed') {
            void refresh(paths.studies(w))
            openRun(r.runId)
          } else notice('研究启动失败，请核对设置。', true)
        })
        .catch(() => {})
    return () => {
      stale = true
    }
  }, [w])
  async function send(confirmed = false) {
    if (
      !text.trim() ||
      lock.current ||
      uploading ||
      awaitingReceipt ||
      posting ||
      (confirmed && handoffChanged)
    )
      return
    if (demo) {
      show('demo')
      return
    }
    if (credentialInDraft(text)) {
      notice('草稿里可能有密钥。请移除后再继续。', true)
      return
    }
    if (selectedMode === 'research') {
      await openDesk({ question: text, sourceId: selection[0]?.id })
      return
    }
    if (!caps('sessions')) {
      notice('当前服务没有开放这项功能。', true)
      return
    }
    if (selectedMode === 'extract' && !selection.length) {
      show('library')
      return
    }
    if (selectedMode !== 'extract' && (!setup.configured || setupIssue)) {
      settings()
      return
    }
    if (selectedMode === 'input' && blocked) {
      notice('所选材料中有仅限本机阅读的文件。请取消选择，或改用本地检索。', true)
      return
    }
    if (selection.length !== picked.length) {
      notice('所选材料已变化，请到材料库重新选择。', true)
      pick(selection.map((s) => s.id))
      return
    }
    if (selectedMode === 'input' && !confirmed) {
      authorize(target)
      show('confirm')
      return
    }
    close()
    loading(true)
    lock.current = true
    const draft = text
    let s = active
    try {
      const wid = await ensureWorkspace()
      if (!s)
        s = await api.post<Session>('/sessions', { workspaceId: wid, title: qstring(draft).slice(0, 45) })
      if (!active) {
        cache.setQueryData([paths.session(s.id)], s)
        setDraft('draft:' + wid + ':session:' + s.id, draft)
        setDraft(
          'choice:' + wid + ':session:' + s.id,
          JSON.stringify({ mode: selectedMode, sourceIds: picked }),
        )
        setDraft(draftKey, '')
        setDraft('draft:' + wid + ':home:', '')
        setDraft(choiceKey, '')
        const v: View = { kind: 'session', id: s.id }
        setView(v)
      }
      // Completion is reconciled against the originating session's receipt.
      // Navigation can change which draft is on screen before this resolves.
      await command(s, selectedMode, draft, picked)
    } catch (e) {
      notice(err(e), true)
      if (s) await refresh(paths.session(s.id), paths.sessions(s.workspaceId))
    } finally {
      lock.current = false
      loading(false)
    }
  }
  function exportNote() {
    const md = markdownNote(
      title,
      msg,
      (s) =>
        inExample
          ? examples[sampleIndex].docs[+s.split('-').at(-1)!]?.name
          : docs.find((d) => d.id === s)?.name || '未命名材料',
      inExample,
    )
    saveBlob(
      new Blob([md], { type: 'text/markdown;charset=utf-8' }),
      (inExample ? title : 'Misaka-笔记-' + new Date().toISOString().slice(0, 10)) + '.md',
    )
  }
  function copy(text: string) {
    void navigator.clipboard
      .writeText(text)
      .then(() => notice('已复制'))
      .catch(() => notice('无法访问剪贴板，请选中文字复制。', true))
  }
  function changeArchive(id: string) {
    const saved = archive.toggle(id)
    if (!saved) notice('本机归档已满，请先恢复部分对话。', true)
    else notice(archive.ids.has(id) ? '已恢复到最近对话' : '已在本机归档，可从搜索中恢复。')
  }
  function focusComposer() {
    requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>('.composer textarea')?.focus())
  }
  function appendPrompt(prompt: string) {
    const next = text ? text + '\n\n' + prompt : prompt
    close()
    if (next.length > 32000) {
      notice('追加后将超过 32000 字符，请先缩短草稿。', true)
      return
    }
    setText(next)
    if (selectedMode === 'extract' && supportsDesk) setMode('research')
    focusComposer()
  }
  async function createBranch(value: string, ids: string[]) {
    if (!active || !branch || !w || lock.current) return
    lock.current = true
    loading(true)
    try {
      const next = await api.post<Session>('/sessions', {
        workspaceId: w,
        title: ('分支 · ' + active.title).slice(0, 100),
      })
      if (next.workspaceId !== w || !next.id || next.id === active.id || next.messages.length)
        throw new Error('未能核对新对话，原稿仍保留。')
      cache.setQueryData([paths.session(next.id)], next)
      setDraft('draft:' + w + ':session:' + next.id, value)
      setDraft(
        'choice:' + w + ':session:' + next.id,
        JSON.stringify({
          mode: branch.mode === 'extract' || !setup.configured ? 'extract' : 'input',
          sourceIds: ids,
        }),
      )
      openSession(next.id)
      void refresh(paths.sessions(w))
      focusComposer()
      notice('已另开对话，草稿尚未发送。')
    } catch (e) {
      void refresh(paths.sessions(w))
      throw e
    } finally {
      lock.current = false
      loading(false)
    }
  }
  async function browser() {
    if (demo) {
      show('demo')
      return
    }
    try {
      const r = await api.post<{ code: string }>('/pair-code')
      pair(r.code)
      show('pair')
      await window.misakaDesktop?.openBrowser()
    } catch (e) {
      notice(err(e), true)
    }
  }
  const stopReply =
    active?.allowedActions.includes('abort') && !active.stopping
      ? () => void command(active, 'abort').catch((e) => notice(err(e), true))
      : undefined
  const composer = (
    <>
      {active && (
        <NextMessage
          key={draftKey}
          slot={'queue:' + w + ':session:' + active.id}
          working={posting}
          stop={stopReply}
          canMove={!text && !awaitingReceipt && !busy && !resume}
          move={(next) => {
            setText(next)
            focusComposer()
          }}
        />
      )}
      {!posting && (
        <>
          <Composer
            text={text}
            setText={setText}
            mode={selectedMode}
            setMode={setMode}
            docs={selection}
            onRemove={(id) => pick(picked.filter((x) => x !== id))}
            onSend={() => void send()}
            onUpload={addFiles}
            onFilePaste={(files) => void uploadFiles(files)}
            onLibrary={() => show('library')}
            onSettings={settings}
            model={setup.configured ? setup.model : ''}
            busy={busy || uploading}
            readOnly={!!resume || awaitingReceipt || !!(onSession && !active)}
            compact={onSession}
            disabled={!!resume || awaitingReceipt || !!(onSession && !active) || !live}
          />
          {!demo && (
            <div className="writing-tools">
              <button disabled={busy || awaitingReceipt || !!resume} onClick={() => show('methods')}>
                <ListFilter />
                方法与工具
              </button>
              {active && (
                <button onClick={() => show('context')}>
                  <SlidersVertical />
                  上下文与费用
                </button>
              )}
              <div className="grow" />
              {text && !awaitingReceipt && !busy && (
                <button
                  onClick={() => {
                    setText('')
                    focusComposer()
                  }}
                  title="清空草稿"
                  aria-label="清空草稿"
                >
                  <Trash2 />
                  <span>清空草稿</span>
                </button>
              )}
            </div>
          )}
        </>
      )}
    </>
  )
  const sidebar = () => {
    if (narrow) {
      setNav(!nav)
      return
    }
    collapse(!fold)
    localWrite('sidebar', fold ? 'open' : 'closed')
  }
  const openSearch = () => {
    show('search')
  }
  const appearance = () => show('appearance')
  function branchAction(message: Message, index: number) {
    return (
      active && (
        <button
          className="message-branch"
          aria-label={'从第 ' + (index + 1) + ' 条消息另开对话'}
          onClick={() => {
            setBranch(message)
            show('branch')
          }}
        >
          <GitBranch />
          另开对话
        </button>
      )
    )
  }
  const layout = inExample || current === 'study' || (onSession && !!(peek || latestSource))
  const comparing = onSession ? !!peek : multi
  function selectLayout(on: boolean) {
    if (!onSession) {
      setMulti(on)
      return
    }
    if (!on) look(undefined)
    else if (!peek && latestSource) read(latestSource.source, latestSource.page)
  }
  const goProject = () => show(!caps('workspaces') ? 'demo' : 'project')
  return (
    <div
      className={'app' + (fold ? ' folded' : '') + (nav ? ' nav-open' : '') + (peek ? ' viewing' : '')}
      onDragOver={(e) => {
        e.preventDefault()
        if (e.dataTransfer.types.includes('Files')) drag(true)
      }}
      onDragLeave={(e) => {
        if (!e.relatedTarget) drag(false)
      }}
      onDrop={(e) => {
        e.preventDefault()
        drag(false)
        void uploadFiles(Array.from(e.dataTransfer.files))
      }}
    >
      <input
        type="file"
        aria-label="导入文件"
        hidden
        multiple
        accept=".pdf,.txt,.md"
        ref={drawer}
        onChange={(e) => {
          void uploadFiles(Array.from(e.target.files || []))
          e.target.value = ''
        }}
      />
      <AppBar
        folded={narrow ? !nav : fold}
        toggle={sidebar}
        back={history.back.length ? () => setView(history.back.at(-1)!, 'back') : undefined}
        forward={history.forward.length ? () => setView(history.forward.at(-1)!, 'forward') : undefined}
      >
        <Menu label="文件">
          <button onClick={newSession}>
            <SquarePen />
            新对话
          </button>
          <button onClick={goProject}>
            <FolderPlus />
            新建项目
          </button>
          <button onClick={addFiles}>
            <FilePlus2 />
            导入材料
          </button>
          <button onClick={() => show('library')}>
            <LibraryBig />
            材料库
          </button>
          {msg.length > 0 && (
            <button onClick={exportNote}>
              <Download />
              导出笔记
            </button>
          )}
        </Menu>
        <Menu label="研究">
          {supportsDesk && (
            <button onClick={() => openDesk()}>
              <BookOpen />
              共读与研究
            </button>
          )}
          <button onClick={() => show('studies')}>
            <History />
            研究历史
          </button>
          <button onClick={() => show('inbox')}>
            <Inbox />
            待处理 {pending || ''}
          </button>
          <button onClick={() => openExample(0)}>
            <BookOpen />
            探索示例
          </button>
        </Menu>
        <Menu label="视图">
          <button onClick={appearance}>
            <Palette />
            外观与主题
          </button>
          <button onClick={sidebar}>
            <SlidersHorizontal />
            切换侧栏
          </button>
          {layout && (
            <button onClick={() => selectLayout(!comparing)}>
              <Workflow />
              {comparing ? '专注' : '多窗'}
            </button>
          )}
          {!demo && (
            <button onClick={browser}>
              <Globe />
              在浏览器中打开
            </button>
          )}
        </Menu>
        <Menu label="设置">
          <button onClick={settings}>
            <Cog />
            模型设置
          </button>
          <button onClick={appearance}>
            <Palette />
            外观与主题
          </button>
          <button onClick={() => show('tips')}>
            <HelpCircle />
            使用指南
          </button>
        </Menu>
      </AppBar>
      {nav && <button className="shade" aria-label="收起导航" onClick={() => setNav(false)} />}
      <nav className="side" aria-label="项目与对话">
        <div className="side-head">
          <button className="new" onClick={newSession}>
            <SquarePen />
            新对话
          </button>
          <div className="grow" />
          <Tool icon={Search} label="搜索 (Ctrl K)" action={openSearch} />
          <Tool icon={LibraryBig} label="材料库" action={() => show('library')} />
        </div>
        <div className="navscroll" key={w}>
          <div className="label">
            项目
            <div className="grow" />
            <button onClick={goProject}>
              <FolderPlus />
              新建项目
            </button>
          </div>
          {(projects.length ? projects : [empty]).map((p) => (
            <button
              key={p.id}
              className="navrow project"
              onClick={() => switchProject(p)}
              aria-current={w === p.id}
            >
              {p.id === w ? <ChevronDown /> : <ChevronRight />}
              <ProjectFolder />
              <span>{p.name}</span>
            </button>
          ))}
          {supportsDesk && current !== 'home' && current !== 'desk' && (
            <button className="navrow" onClick={() => openDesk()}>
              <BookOpen />
              共读与研究
            </button>
          )}
          <div className="label">
            最近
            <div className="grow" />
            <Tool label="新建对话" icon={Plus} action={newSession} />
            <Tool label="全部对话" icon={Ellipsis} action={openSearch} />
          </div>
          {recentChats.slice(0, 18).map((s) => (
            <button
              className="navrow"
              key={s.id}
              aria-current={s.id === focused.id}
              title={s.title}
              onClick={() => openSession(s.id)}
            >
              <MessageCircle />
              <span>{s.title}</span>
            </button>
          ))}
          {!recentChats.length && (
            <p className="empty-nav">{sessions.length ? '最近的对话已归档' : '还没有会话'}</p>
          )}
          {!!pending && (
            <button className="navrow pending" onClick={() => show('inbox')}>
              <Inbox />
              待处理 <small>{pending}</small>
            </button>
          )}
          {current === 'study' && <div ref={setOutline} />}
          {(deskRuns.length > 0 || studies.length > 0) && current !== 'study' && (
            <>
              <div className="label">最近研究</div>
              {deskRuns.slice(0, 4).map((run) => (
                <button
                  key={run.id}
                  className="navrow"
                  title={run.question}
                  onClick={() => openDesk({ runId: run.id })}
                >
                  <NotebookPen />
                  <span>{run.question}</span>
                  <small>{statuses[run.status]}</small>
                </button>
              ))}
              {studies.slice(0, 4).map((run) => (
                <button key={run.id} className="navrow" title={run.question} onClick={() => openRun(run.id)}>
                  <Workflow />
                  <span>{run.question}</span>
                  <ResearchStatusBadge status={run.status} />
                </button>
              ))}
            </>
          )}
          <details
            className="samples"
            open={
              inExample || (!recentChats.length && !studies.length && !deskRuns.length && current === 'home')
            }
          >
            <summary>
              <ChevronRight />
              探索示例
            </summary>
            {examples.map((ex, i) => {
              const ExampleIcon = examplesIcons[i] || BookOpen
              return (
                <button
                  className="navrow"
                  key={i}
                  aria-current={inExample && sampleIndex === i}
                  onClick={() => openExample(i)}
                >
                  <ExampleIcon />
                  <span>{ex.title}</span>
                </button>
              )
            })}
          </details>
        </div>
        <div className="navfoot">
          <button onClick={demo ? appearance : settings}>
            <Cog />
            设置
          </button>
          <div className="grow" />
          <button onClick={() => show('studies')}>
            <History />
            研究历史
          </button>
          <Tool icon={HelpCircle} label="使用指南" action={() => show('tips')} />
        </div>
      </nav>
      <div className="bodyarea">
        <header className="top">
          {current === 'desk' ? (
            <button className="page-title" onClick={() => setView(home)}>
              <ArrowLeft />
              <span>返回工作台</span>
            </button>
          ) : (
            <button className="page-title" onClick={openSearch} title="搜索对话">
              <MessageSquareText />
              <span>{title || '新对话'}</span>
            </button>
          )}
          <div className="grow" />
          {layout && <LayoutSwitch multi={comparing} set={selectLayout} />}
          {msg.length > 0 && <Tool icon={Download} label="导出笔记" action={exportNote} />}
          <Tool icon={Palette} label="外观与主题" action={appearance} />
          <Tool icon={Settings2} label="模型设置" action={settings} />
          <span className="divider" />
          <Menu label="更多" icon={Ellipsis} align="right">
            {active && (
              <>
                <button onClick={() => show('context')}>
                  <SlidersVertical />
                  上下文与费用
                </button>
                <button onClick={() => changeArchive(active.id)}>
                  {archive.ids.has(active.id) ? <ArchiveRestore /> : <Archive />}
                  {archive.ids.has(active.id) ? '恢复此对话' : '归档此对话'}
                </button>
              </>
            )}
            <button onClick={openSearch}>
              <Search />
              搜索与归档
            </button>
            <button onClick={() => show('projects')}>
              <FolderOpen />
              切换项目
            </button>
            <button onClick={() => show('library')}>
              <LibraryBig />
              材料库
            </button>
            <button onClick={() => show('inbox')}>
              <Inbox />
              待处理 {pending || ''}
            </button>
            {!demo && (
              <button onClick={browser}>
                <Globe />
                在浏览器中打开
              </button>
            )}
            <button onClick={() => show('tips')}>
              <HelpCircle />
              使用指南
            </button>
            <small>{demo ? '离线预览' : live ? '本机服务已连接' : '正在重连'}</small>
          </Menu>
        </header>
        <div className="view">
          <main>
            {unresolved && (
              <div className="warning">
                上次研究启动状态待核对。
                <button className="secondary" onClick={() => show('studies')}>
                  查看研究任务
                </button>
                <button
                  className="secondary"
                  onClick={() => {
                    setDraft('research:' + w, '')
                    pendingResearch('')
                  }}
                >
                  已核对
                </button>
              </div>
            )}
            {!live && (
              <div className="warning">
                <CloudOff size={15} />
                正在重连，请先核对上一条消息。
              </div>
            )}
            {(workspaces.error || status.error) && <Alert text={err(workspaces.error || status.error)} />}
            {current === 'home' ? (
              <div className={'home scroll' + (supportsDesk ? ' research-home' : '')}>
                <div className="welcome-card">
                  <MisakaLogo size={60} className="welcome-logo" />
                  <h1>
                    欢迎使用 <span>Misaka-Agent</span>
                  </h1>
                  <div className="prompt">
                    <button className="project-picker" onClick={() => show('projects')}>
                      <ProjectFolder />
                      <span>{project.name}</span>
                      <ChevronDown />
                    </button>
                    {composer}
                  </div>
                  {supportsDesk && (
                    <section className="desk-entry" aria-label="研究工作台入口">
                      <button
                        className="desk-launch"
                        disabled={busy || uploading}
                        aria-label="共读与研究"
                        onClick={() => openDesk(selection.length ? { sourceId: selection[0].id } : {})}
                      >
                        <BookOpen />
                        <span>
                          共读与研究
                          <small>
                            {selection.length
                              ? '从「' + selection[0].name + '」开始阅读'
                              : deskRuns.length
                                ? '回到项目，查阅批注、进度和稿件'
                                : '打开原文，做批注、拟计划，核对引文并改稿'}
                          </small>
                        </span>
                        <ChevronRight />
                      </button>
                      {!setup.configured && caps('setup') && (
                        <button className="text-btn setup-entry" onClick={settings}>
                          <Settings2 />
                          接入模型
                        </button>
                      )}
                    </section>
                  )}
                  <button className="small-sample" onClick={() => openExample(0)}>
                    <BookOpen />
                    示例 · {examples[0].title}
                    <ChevronRight />
                  </button>
                </div>
              </div>
            ) : current === 'desk' ? (
              !supportsDesk || (w !== focused.id && !workspaces.isFetching) ? (
                <Alert text="当前项目不可用，请返回工作台选择项目。" />
              ) : desk.error && !desk.data ? (
                <div className="row">
                  <Alert text={err(desk.error)} />
                  <button className="secondary" onClick={() => desk.refetch()}>
                    重新连接
                  </button>
                </div>
              ) : !desk.data || sources.isLoading || !w || w !== focused.id ? (
                <LoaderCircle className="spin" />
              ) : (
                <>
                  {(desk.error || sources.error) && <Alert text={err(desk.error || sources.error)} />}
                  <ResearchDesk
                    key={w + ':' + (deskLaunch.runId || '')}
                    w={w}
                    desk={desk.data}
                    docs={docs}
                    setup={setup}
                    read={read}
                    notice={notice}
                    launch={deskLaunch}
                    upload={addFiles}
                    settings={settings}
                  />
                </>
              )
            ) : current === 'study' ? (
              <StudyPage
                outline={outline}
                leaveSidebar={() => setNav(false)}
                multi={multi}
                key={focused.id}
                runId={focused.id}
                w={w}
                read={read}
                notice={notice}
              />
            ) : (
              <>
                <div
                  className={multi ? 'tile-grid scroll' : 'scroll thread'}
                  role={multi ? 'region' : undefined}
                  aria-label={multi ? '多窗对照' : undefined}
                  ref={scroll}
                >
                  <article className={multi ? 'tile analysis prose' : 'prose'}>
                    {inExample && (
                      <div className="section-kicker">
                        <Compass size={16} />
                        示例研究 · 虚构材料
                      </div>
                    )}
                    {onSession && sessionQ.error && <Alert text={err(sessionQ.error)} />}
                    {msg.map((m, i) =>
                      m.role === 'user' ? (
                        <div key={i} id={'chat-message-' + i} tabIndex={-1} className="question">
                          <span>
                            <small className="sender">
                              <UserRound />你
                            </small>
                            {m.text}
                          </span>
                          {m.sourceIds?.map((d) => (
                            <button className="file-chip" key={d} onClick={() => read(d, 1)}>
                              <FileText size={14} />
                              {docs.find((x) => x.id === d)?.name || '材料'}
                            </button>
                          ))}
                          {branchAction(m, i)}
                        </div>
                      ) : (
                        <div className="answer" id={'chat-message-' + i} tabIndex={-1} key={i}>
                          <div className="signature">
                            <MisakaLogo size={22} />
                            Misaka Agent {m.mode === 'extract' && <small>本地检索 · 原文摘录</small>}
                          </div>
                          <RichText text={m.text} sources={m.sourceIds} onRead={read} />
                          <button
                            className="icon copy"
                            title="复制内容"
                            aria-label="复制内容"
                            onClick={() => copy(m.text)}
                          >
                            <Clipboard />
                          </button>
                          {branchAction(m, i)}
                        </div>
                      ),
                    )}
                    {posting && (
                      <div className="answer">
                        <div className="signature">
                          <MisakaLogo size={22} />
                          Misaka Agent
                          <small>
                            {active?.stopping
                              ? '正在停止'
                              : active?.state === 'paused'
                                ? '已请求暂停'
                                : asks.some((a) => a.sessionId === active?.id)
                                  ? '等你回答'
                                  : active?.preview
                                    ? '正在回答…'
                                    : '正在处理…'}
                          </small>
                          {active &&
                            ['pause', 'resume']
                              .filter((a) => active.allowedActions.includes(a))
                              .map((a) => (
                                <button
                                  className="secondary"
                                  key={a}
                                  onClick={() => void command(active, a).catch((e) => notice(err(e), true))}
                                >
                                  {a === 'pause' ? <Pause /> : <Play />}
                                  {a === 'pause' ? '暂停' : '继续'}
                                </button>
                              ))}
                        </div>
                        <RichText text={active?.preview || ''} sources={picked} onRead={read} />
                      </div>
                    )}
                    {active?.error && <Alert text={active.error} />}
                    {asks
                      .filter((a) => a.sessionId === focused.id)
                      .map((a) => (
                        <AskCard
                          key={a.id}
                          item={a}
                          done={() => void refresh(paths.questions(w), paths.session(focused.id))}
                          notice={notice}
                        />
                      ))}
                    {resume && (
                      <div className="ask">
                        上次请求的结果待核对。
                        <button
                          className="secondary"
                          onClick={() => {
                            setDraft('pending:' + focused.id, '')
                            checkTurn('')
                            setResume('')
                          }}
                        >
                          我已核对
                        </button>
                      </div>
                    )}
                  </article>
                  {multi &&
                    inExample &&
                    examples[sampleIndex].docs.map((d, i) => (
                      <article className="tile excerpt" key={d.name}>
                        <div className="tile-head">
                          <FileText />
                          {d.name}
                          <div className="grow" />
                          <span>第 {d.page} 页</span>
                        </div>
                        <blockquote>{d.text}</blockquote>
                        <button className="text-btn" onClick={() => read(sample(sampleIndex, i), d.page)}>
                          查看原文
                          <ArrowRight />
                        </button>
                      </article>
                    ))}
                </div>
                {inExample ? (
                  <div className="example-actions">
                    <button className="secondary" onClick={newSession}>
                      返回工作台
                    </button>
                    <button
                      className="primary"
                      onClick={() => openExample((sampleIndex + 1) % examples.length)}
                    >
                      下一个示例
                      <ArrowRight />
                    </button>
                  </div>
                ) : (
                  <div className="composer-bottom">{composer}</div>
                )}
              </>
            )}
          </main>
          {peek && (
            <Reader
              key={peek.source + ':' + peek.page + ':' + (peek.anchor?.start ?? '')}
              id={peek.source}
              start={peek.page}
              anchor={peek.anchor}
              w={w}
              doc={docs.find((d) => d.id === peek.source)}
              close={() => {
                if (peek.back) show('library')
                look(undefined)
              }}
            />
          )}
        </div>
      </div>
      {modal === 'appearance' && <Appearance close={close} />}
      {modal === 'settings' && (
        <Settings
          setup={setup}
          close={close}
          notice={notice}
          onConnected={() => {
            if (mode === undefined && current !== 'desk') setMode('input')
          }}
        />
      )}
      {modal === 'project' && (
        <ProjectDialog
          close={close}
          created={async (p) => {
            await refresh(paths.projects)
            switchProject(p)
            notice('已打开 ' + p.name)
          }}
        />
      )}
      {modal === 'library' && (
        <Library
          docs={docs}
          selected={picked}
          toggle={toggle}
          open={read}
          upload={addFiles}
          close={close}
          loading={uploading}
        />
      )}
      {modal === 'projects' && (
        <Dialog title="切换项目" close={close}>
          <div className="doclist">
            {(projects.length ? projects : [empty]).map((p) => (
              <button key={p.id} className="result" onClick={() => switchProject(p)}>
                <ProjectFolder />
                {p.name}
                {p.id === w && <Check />}
              </button>
            ))}
          </div>
          <div className="foot">
            <button className="primary" onClick={goProject}>
              <Plus />
              新建项目
            </button>
          </div>
        </Dialog>
      )}
      {modal === 'confirm' && (
        <Dialog title="确认发送给模型" close={close}>
          <p className="explain">
            接收模型　
            <b>
              {setup.provider}/{setup.model}
            </b>
          </p>
          {provider?.baseUrl && (
            <p className="explain">
              接收网关　<bdi>{provider.baseUrl}</bdi>
            </p>
          )}
          <p className="explain">
            将发送本次问题{active?.messages.some((m) => m.mode !== 'extract') ? '、相关对话历史' : ''}
            {selection.length ? '和下列材料的相关摘录' : ''}。请确认内容适合交给该服务，调用可能产生费用。
          </p>
          {selection.length > 0 && (
            <ul className="explain">
              {selection.map((d) => (
                <li key={d.id}>{d.name}</li>
              ))}
            </ul>
          )}
          {handoffChanged && <Alert text="模型、会话或材料范围已经变化。请取消后重新核对。" />}
          <div className="foot">
            <button className="secondary" onClick={close}>
              取消
            </button>
            <button
              className="primary"
              disabled={handoffChanged || busy || !live}
              onClick={() => void send(true)}
            >
              确认发送
            </button>
          </div>
        </Dialog>
      )}
      {modal === 'pair' && (
        <Dialog title="连接本机浏览器" close={close}>
          <p className="explain">
            在这台电脑上打开 <b>{location.origin}</b>，输入下方的一次性配对码。请勿分享给他人。
          </p>
          <div className="pair">{pairing}</div>
          <div className="foot">
            <button className="secondary" onClick={() => copy(pairing)}>
              复制配对码
            </button>
            <button className="primary" onClick={close}>
              完成
            </button>
          </div>
        </Dialog>
      )}
      {modal === 'search' && (
        <ProjectSearch
          w={w}
          sessions={sessions}
          active={active}
          archive={archive.ids}
          changeArchive={changeArchive}
          openSession={openSession}
          openHome={() => setView(home)}
          studies={studies}
          deskRuns={deskRuns}
          docs={docs}
          openDesk={(id) => void openDesk({ runId: id })}
          openStudy={openRun}
          openExample={openExample}
          read={read}
          close={close}
          openMessage={(i) => {
            close()
            requestAnimationFrame(() => {
              const el = document.getElementById('chat-message-' + i)
              el?.focus({ preventScroll: true })
              el?.scrollIntoView?.({ block: 'center' })
            })
          }}
        />
      )}
      {modal === 'methods' && (
        <Methods
          close={close}
          append={appendPrompt}
          recent={msg}
          mode={selectedMode}
          canPlan={supportsDesk}
        />
      )}
      {modal === 'branch' && branch && (
        <BranchDialog message={branch} docs={docs} close={close} create={createBranch} busy={busy} />
      )}
      {modal === 'context' && active && (
        <ConversationInfo
          close={close}
          session={active}
          selection={selection}
          setup={setup}
          project={project.name}
          mode={selectedMode}
        />
      )}
      {modal === 'inbox' && (
        <Dialog title="待处理" close={close}>
          {!pending && (
            <p className="explain">暂时没有需要你确认的问题或计划。研究暂停并等待你处理时，会在这里提醒。</p>
          )}
          {asks.map((a) => (
            <button className="result" key={a.id} onClick={() => openSession(a.sessionId)}>
              <MessageCircle />
              {a.questions[0]?.question}
            </button>
          ))}
          {plans.map((a) => (
            <button className="result" key={a.id} onClick={() => openDesk({ runId: a.id })}>
              <NotebookPen />
              {a.question}
            </button>
          ))}
          {approvals.map((a) => (
            <button className="result" key={a.id} onClick={() => openRun(a.id)}>
              <Workflow />
              {a.question}
            </button>
          ))}
        </Dialog>
      )}
      {modal === 'studies' && (
        <Dialog title="研究任务" close={close}>
          {!deskRuns.length && !studies.length && supportsDesk && (
            <p className="explain">
              选择材料，写下问题，Misaka 将先拟定研究计划。你可以逐步审阅、修改计划，最后导出研究报告。
            </p>
          )}
          {studiesQ.error && <Alert text={err(studiesQ.error)} />}
          {!demo && !supportsDesk && (
            <p className="explain">请升级配套服务，设置本次调用上限后再新建研究。目前可查看历史任务。</p>
          )}
          <div className="doclist">
            {deskRuns.map((s) => (
              <button className="result" key={s.id} onClick={() => openDesk({ runId: s.id })}>
                <NotebookPen />
                <span>{s.question}</span>
                <small>
                  {s.practice ? '演示' : s.mode === 'standard' ? '精简' : '深度'} · {statuses[s.status]}
                </small>
              </button>
            ))}
            {studies.map((s) => (
              <button className="result" key={s.id} onClick={() => openRun(s.id)}>
                <Workflow />
                <span>旧版研究 · {s.question}</span>
                <ResearchStatusBadge status={s.status} />
              </button>
            ))}
          </div>
          {(demo || supportsDesk) && (
            <div className="foot">
              <button className="primary" onClick={() => (demo ? show('demo') : openDesk({ question: '' }))}>
                <Plus />
                新建研究
              </button>
            </div>
          )}
        </Dialog>
      )}
      {modal === 'tips' && (
        <Dialog title="使用指南" close={close}>
          <div className="tips">
            <h3>1　打开原文</h3>
            <p>打开「共读与研究」试读六页示例，或把 PDF、Markdown、TXT 拖进项目。本地检索和批注无需模型。</p>
            <h3>2　提出问题</h3>
            <p>
              「方法与工具」提供可修改的提问。对话发送前可核对接收方。新建研究时，先选材料、页码与要交给研究组的内容，再确认计划和调用上限。
            </p>
            <h3>3　核对与改稿</h3>
            <p>
              点引文返回原页。研究稿修改后可选版本、导出 Word。普通对话可用右上角的导出按钮保存 Markdown
              笔记。
            </p>
            <h3>4　继续上次的工作</h3>
            <p>
              按 Ctrl / ⌘ + K 找回草稿与归档对话。Shift + Enter
              换行。回答中写的下一条只留在本机，取回后可改写。停止回答只影响本条对话。
            </p>
          </div>
          <p className="hint">
            Misaka Desktop 0.3.0 内测　·　Agent {hello.agentVersion}　·　{demo ? '离线示例' : '本机连接'}
          </p>
          <div className="foot">
            <button className="primary" onClick={() => openExample(0)}>
              体验史料比对
              <ArrowRight />
            </button>
          </div>
        </Dialog>
      )}
      {modal === 'demo' && (
        <Dialog title="离线示例" close={close}>
          <p className="explain">
            这个预览可以查阅三份示例、核对出处并导出笔记。要导入自己的文件或使用模型，请打开桌面应用。
          </p>
          <div className="foot">
            {location.protocol !== 'file:' && (
              <button className="secondary" onClick={exit}>
                连接本机服务
              </button>
            )}
            <button className="primary" onClick={() => openExample(0)}>
              查看示例
            </button>
          </div>
        </Dialog>
      )}
      {over && <div className="drag">松开以导入材料</div>}
      {(toast || uploading) && (
        <div role="status" className={'toast' + (toast?.bad ? ' bad' : '')}>
          {uploading ? (
            <>
              <LoaderCircle className="spin" />
              正在读取材料…
            </>
          ) : (
            toast?.text
          )}
          <button aria-label="关闭提示" onClick={() => say(undefined)}>
            <X size={15} />
          </button>
        </div>
      )}
    </div>
  )
}
