// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { api, cache, type Setup } from './api'
import { TeamBoard } from './TeamBoard'
vi.mock('./locale', () => ({ useLocale: () => 'zh-CN' }))
vi.mock('./Panels', () => ({
  Dialog: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}))
afterEach(() => {
  cleanup()
  cache.clear()
  vi.restoreAllMocks()
})
const setup = {
  configured: true,
  sisters: ['甲', '乙'],
  sisterModels: { 甲: 'a/one', 乙: 'b/two' },
} as unknown as Setup
function open(initial: 'sister' | 'task') {
  const data = { tasks: [], turns: [], busy: false }
  vi.spyOn(api, 'get').mockImplementation(async () => data)
  const post = vi.spyOn(api, 'post').mockImplementation(async (_path: string, value: unknown) => {
    const body = value as { action: string }
    return body.action === 'preview'
      ? {
          member: '乙',
          model: 'b/two',
          config: { endpoint: 'https://example.test' },
          prompt: '请核对',
          approval: 'permit',
        }
      : data
  })
  render(
    <QueryClientProvider client={cache}>
      <TeamBoard w="p" initial={initial} member="乙" question="请核对" setup={setup} close={() => {}} />
    </QueryClientProvider>,
  )
  return post
}
it('requires a new preview after a member change and restores only that member’s draft', async () => {
  const post = open('sister')
  fireEvent.click(await screen.findByText('预览投递'))
  await screen.findByText('确认投递一次')
  expect(post).toHaveBeenCalledTimes(1)
  fireEvent.change(screen.getByLabelText('选择成员'), { target: { value: '甲' } })
  expect(screen.queryByText('确认投递一次')).toBeNull()
  expect((screen.getByLabelText('单独留言') as HTMLTextAreaElement).value).toBe('')
  fireEvent.change(screen.getByLabelText('选择成员'), { target: { value: '乙' } })
  fireEvent.click(screen.getByText('预览投递'))
  fireEvent.click(await screen.findByText('确认投递一次'))
  await waitFor(() => expect(post).toHaveBeenCalledTimes(3))
  expect(post.mock.calls[2][1]).toMatchObject({
    action: 'execute',
    text: '请核对',
    member: '乙',
    carry: false,
    approval: 'permit',
    requestId: (post.mock.calls[1][1] as { requestId: string }).requestId,
  })
})
it('creates an assignment without starting a model turn', async () => {
  const post = open('task')
  fireEvent.change(await screen.findByLabelText('任务标题'), { target: { value: '复核口径' } })
  fireEvent.click(screen.getByText('保存任务卡'))
  await waitFor(() => expect(post).toHaveBeenCalledTimes(1))
  expect(post.mock.calls[0][1]).toMatchObject({
    action: 'create',
    title: '复核口径',
    member: '乙',
    body: '请核对',
    needs: [],
  })
})
