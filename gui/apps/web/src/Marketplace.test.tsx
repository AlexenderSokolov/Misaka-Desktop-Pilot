// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { api, cache } from './api'
import { Marketplace, MethodPicker } from './Marketplace'

const method = {
  id: 'sources',
  title: '史料互证',
  category: '历史研究',
  inputs: '方志',
  result: '比较同源问题',
  example: '两地水位是否一致？',
  instruction: '注意日期',
  revision: '追踪转引链',
  latest: '1.1',
  hashes: { '1.1': 'sha256:123' },
}
const local = { version: '1.1', enabled: true, digest: 'sha256:123', role: '' }
const catalog = { revision: 0, history: [], catalog: [method], installed: {} }
const wrap = (children: React.ReactNode) => (
  <QueryClientProvider client={cache}>{children}</QueryClientProvider>
)
function mock(entries: unknown = catalog) {
  vi.spyOn(api, 'get').mockImplementation(
    async <T,>(path: string) =>
      (path === '/setup'
        ? { sisters: ['甲', '乙'] }
        : path.endsWith('/origins')
          ? { records: [] }
          : path.endsWith('/tools')
            ? { tools: {}, connections: {}, bindings: {}, history: [], private: false }
            : path.endsWith('/desk')
              ? {
                  runs: [
                    {
                      id: 'r',
                      status: 'done',
                      question: '私问',
                      versions: [{}],
                      stages: [{ kind: 'final' }],
                    },
                  ],
                }
              : entries) as T,
  )
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true
  }
  HTMLDialogElement.prototype.close = function () {
    this.open = false
  }
}
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  cache.clear()
})
it('keeps install, assignment and task selection separate', async () => {
  mock()
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValue({ ...catalog, revision: 1, installed: { sources: local } })
  render(wrap(<Marketplace w="project" close={() => {}} onImport={() => {}} />))
  fireEvent.click(await screen.findByText('史料互证'))
  fireEvent.click(screen.getByText(/安装到当前项目/))
  await screen.findByText('已安装 · 史料互证 1.1')
  expect(post).toHaveBeenCalledWith('/workspaces/project/market', {
    revision: 0,
    id: 'sources',
    action: 'install',
  })
  fireEvent.click(screen.getByText('停用'))
  expect(screen.getByText('确认停用')).toBeTruthy()
  expect(post).toHaveBeenCalledTimes(1)
})
it('binds the selected version to an eligible member and flags an old choice', async () => {
  mock({ ...catalog, installed: { sources: { ...local, role: '甲' } } })
  const pick = vi.fn()
  const { rerender } = render(
    wrap(<MethodPicker w="p" members={['甲', '乙']} value={null} onChange={pick} />),
  )
  fireEvent.change(await screen.findByLabelText('本次研究方法'), { target: { value: 'sources' } })
  expect(pick).toHaveBeenCalledWith({
    id: 'sources',
    title: '史料互证',
    version: '1.1',
    digest: 'sha256:123',
    role: '甲',
  })
  rerender(wrap(<MethodPicker w="p" members={['乙']} value={pick.mock.calls[0][0]} onChange={pick} />))
  expect(screen.getByText(/方法版本、授权或成员已变化/)).toBeTruthy()
})
it('reads the local library only on user request, then imports selected PDFs without annotations by default', async () => {
  mock()
  const book = { key: 'BOOK0001', version: 2, title: '地方史研究' }
  const post = vi.spyOn(api, 'post').mockImplementation(
    async <T,>(_: string, arg?: unknown) =>
      (
        ({
          connect: { session: 'one', collections: [] },
          list: { entries: [book] },
          files: {
            item: book,
            attachments: [{ key: 'BOOKFILE', name: '史料.pdf', version: 1, managed: true }],
          },
          import: { id: 'file01', annotations: 0, skipped: 0, reused: false },
        }) as Record<string, unknown>
      )[(arg as { action: string }).action] as T,
  )
  const imported = vi.fn()
  render(wrap(<Marketplace w="project" close={() => {}} onImport={imported} />))
  fireEvent.click(await screen.findByText('资料连接'))
  expect(post).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('连接 Zotero'))
  fireEvent.click(await screen.findByText('地方史研究'))
  fireEvent.click(await screen.findByRole('checkbox', { name: /史料\.pdf/ }))
  fireEvent.click(screen.getByText(/导入所选 1 份 PDF/))
  await waitFor(() => expect(imported).toHaveBeenCalledWith(['file01']))
  expect(post).toHaveBeenLastCalledWith(
    '/workspaces/project/market/zotero',
    expect.objectContaining({ action: 'import', item: 'BOOK0001', attachment: 'BOOKFILE', annotations: {} }),
  )
})

const entry = {
  id: 'gh-a',
  repo: 'smirik/psy-qm-skills',
  category: '社会科学',
  title: '质性研究编码本',
  location: 'https://github.com/smirik/psy-qm-skills',
  result: '质性编码',
}
const feed = { online: true, settings: { enabled: true, hidden: [], interests: [] }, entries: [entry] }
it('does not include typed keywords on refresh or send a remote search until submission', async () => {
  mock({ ...catalog, github: feed })
  const post = vi.spyOn(api, 'post').mockResolvedValue(feed)
  render(wrap(<Marketplace w="project" close={() => {}} onImport={() => {}} />))
  fireEvent.click(await screen.findByText('GitHub 技能'))
  expect(post).toHaveBeenCalledWith('/workspaces/project/market/discover', {})
  fireEvent.change(screen.getByLabelText('搜索 GitHub 技能'), { target: { value: '访谈' } })
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith('/workspaces/project/market/search', { query: '访谈', online: false }),
  )
  expect(post.mock.calls.every(([, arg]) => !(arg as { online?: boolean }).online)).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: '搜索 GitHub' }))
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith('/workspaces/project/market/search', { query: '访谈', online: true }),
  )
})
it('reviews an offline cached version before installation, and keeps it disabled', async () => {
  const cached = { ...entry, cached: 'abc012' }
  mock({ ...catalog, github: { ...feed, online: false, entries: [cached] } })
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValueOnce({
      ...entry,
      version: cached.cached,
      digest: 'hash',
      source: 'github',
      requires: [],
      findings: [],
      blocked: [],
      files: ['SKILL.md'],
      texts: { 'SKILL.md': 'Use verified quotations' },
    })
    .mockResolvedValueOnce({
      ...catalog,
      catalog: [{ ...entry, source: 'github' }],
      revision: 1,
      installed: { [entry.id]: { enabled: false, version: cached.cached, digest: 'hash' } },
    })
  render(wrap(<Marketplace w="project" close={() => {}} onImport={() => {}} />))
  fireEvent.click(await screen.findByText(/本机预览 abc012/))
  await screen.findByText('Use verified quotations')
  const install = screen.getByText('确认安装到本项目')
  expect(install.matches(':disabled')).toBe(true)
  fireEvent.click(screen.getByLabelText(/我已核对来源/))
  fireEvent.click(install)
  expect(post).toHaveBeenLastCalledWith(
    '/workspaces/project/market/install',
    expect.objectContaining({ id: 'gh-a', version: 'abc012', digest: 'hash', reviewed: true, revision: 0 }),
  )
  expect(await screen.findByText('启用')).toBeTruthy()
  expect(post).toHaveBeenCalledTimes(2)
})
it('copies only generic workflow steps into a private method', async () => {
  mock({ ...catalog, github: { ...feed, online: false } })
  const post = vi.spyOn(api, 'post').mockRejectedValue(new Error('测试停止在预览'))
  render(wrap(<Marketplace w="project" close={() => {}} onImport={() => {}} />))
  fireEvent.click(await screen.findByText('私人方法'))
  await screen.findByText('私问')
  fireEvent.change(screen.getByLabelText(/参考项目内的研究/), { target: { value: 'r' } })
  fireEvent.change(screen.getByLabelText('方法名称'), { target: { value: '访谈核读' } })
  fireEvent.click(screen.getByText('预览私人方法'))
  expect(post).toHaveBeenCalledWith('/workspaces/project/market/preview', {
    source: 'personal',
    title: '访谈核读',
    instruction: '1. 核对引文，区分可证实的判断与尚未解决的问题。',
    tools: [],
  })
  await screen.findByText('测试停止在预览')
})
