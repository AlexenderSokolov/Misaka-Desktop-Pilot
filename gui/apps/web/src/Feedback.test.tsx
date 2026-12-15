// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { api, cache } from './api'
import { chooseLanguage } from './locale'
import { Feedback } from './Feedback'
vi.mock('./GitHubLogin', () => ({
  GitHubLogin: () => null,
  useGitHub: () => ({ data: { accounts: ['reviewer'] } }),
}))
beforeEach(() => {
  chooseLanguage('zh-CN')
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true
  }
  HTMLDialogElement.prototype.close = function () {
    this.open = false
  }
  vi.spyOn(api, 'get').mockResolvedValue({ repo: 'synthetic/local', items: [] })
})
afterEach(() => {
  cleanup()
  cache.clear()
  vi.restoreAllMocks()
  chooseLanguage('system')
})
it('locally drafts only the supplied feedback without posting or searching', async () => {
  const post = vi.spyOn(api, 'post')
  const initial = '建议让模型设置支持收藏。\n我的账户需要经常切换。'
  render(
    <QueryClientProvider client={cache}>
      <Feedback initial={initial} w="work" close={() => {}} />
    </QueryClientProvider>,
  )
  expect((screen.getByLabelText('标题') as HTMLTextAreaElement).value).toBe('建议让模型设置支持收藏')
  expect((screen.getByLabelText('反馈分类') as HTMLSelectElement).value).toBe('models')
  expect((screen.getByLabelText('反馈类型') as HTMLSelectElement).value).toBe('idea')
  expect((screen.getByLabelText('实际表现') as HTMLTextAreaElement).value).toBe(initial)
  expect(post).not.toHaveBeenCalled()
})
async function open() {
  render(
    <QueryClientProvider client={cache}>
      <Feedback w="work" close={() => {}} />
    </QueryClientProvider>,
  )
  fireEvent.change(screen.getByLabelText('标题'), { target: { value: '测试标题' } })
  fireEvent.change(screen.getByLabelText('实际表现'), { target: { value: '要保留的原文' } })
  fireEvent.click(screen.getByText('查重并预览公开内容'))
  const confirm = await screen.findByText('确认公开发布 Issue')
  await waitFor(() => expect((confirm as HTMLButtonElement).disabled).toBe(false))
  fireEvent.click(confirm)
}
const draft = {
  repo: 'synthetic/local',
  public: { title: '测试标题', body: '要保留的原文' },
  confirmation: 'check',
  matches: [],
}
it('preserves the editable feedback if GitHub refuses it', async () => {
  const post = vi.spyOn(api, 'post').mockResolvedValueOnce(draft).mockResolvedValueOnce({ state: 'rejected' })
  await open()
  expect(((await screen.findByLabelText('实际表现')) as HTMLTextAreaElement).value).toBe('要保留的原文')
  expect(screen.getByText(/GitHub 已拒绝/)).toBeTruthy()
  expect(post).toHaveBeenCalledTimes(2)
})
it('after a lost response checks only the receipt, never republishes, and preserves input', async () => {
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValueOnce(draft)
    .mockRejectedValueOnce(new TypeError('offline'))
    .mockResolvedValue({ state: 'unknown' })
  await open()
  const check = await screen.findByText('只查提交回执')
  await waitFor(() => expect((check as HTMLButtonElement).disabled).toBe(false))
  fireEvent.click(check)
  await waitFor(() => expect(post).toHaveBeenCalledTimes(4))
  expect(post.mock.calls.map((row) => (row[1] as { action: string }).action)).toEqual([
    'draft',
    'publish',
    'receipt',
    'receipt',
  ])
  expect(new Set(post.mock.calls.map((row) => (row[1] as { requestId: string }).requestId)).size).toEqual(1)
  await waitFor(() => expect((screen.getByText('返回修改') as HTMLButtonElement).disabled).toBe(false))
  fireEvent.click(screen.getByText('返回修改'))
  expect((screen.getByLabelText('标题') as HTMLTextAreaElement).value).toBe('测试标题')
  expect((screen.getByLabelText('实际表现') as HTMLTextAreaElement).value).toBe('要保留的原文')
})
