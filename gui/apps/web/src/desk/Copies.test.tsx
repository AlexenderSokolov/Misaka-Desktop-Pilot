// @vitest-environment jsdom
import { afterEach, it, expect, vi } from 'vitest'
import { useState } from 'react'
import { cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react'
import { QueryClientProvider } from '@tanstack/react-query'
import { api, cache } from '../api'
import { PrivateCopies, useCopy } from './Copies'

function Editor() {
  const [draft, change] = useCopy('writing:abc', '')
  return <textarea aria-label="底稿" value={draft} onChange={(e) => change(e.target.value)} />
}
function App() {
  const [on, open] = useState(true)
  return (
    <QueryClientProvider client={cache}>
      <button onClick={() => open(!on)}>切换</button>
      {on && (
        <PrivateCopies w="workspace" enabled>
          <Editor />
        </PrivateCopies>
      )}
    </QueryClientProvider>
  )
}
afterEach(() => {
  cleanup()
  cache.clear()
  vi.restoreAllMocks()
})

it('shows differing manuscript lines and confirms both copies are durable', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({})
  vi.spyOn(api, 'post')
    .mockResolvedValueOnce({
      revision: 1,
      conflict: true,
      value: JSON.stringify('共同标题\n另一窗口内容\n相同附录'),
      retained: {
        'saved:writing:abc:1': { revision: 1, value: JSON.stringify('共同标题\n本窗口内容\n相同附录') },
        'saved:writing:abc:2': { revision: 1, value: JSON.stringify('共同标题\n另一窗口内容\n相同附录') },
      },
    })
    .mockResolvedValueOnce({ revision: 2, conflict: false, value: '"本窗口内容"' })
  render(<App />)
  fireEvent.change(await screen.findByLabelText('底稿'), {
    target: { value: '共同标题\n本窗口内容\n相同附录' },
  })
  await screen.findByText(/已分别保留两份稿件/)
  expect(screen.getByText('另一窗口内容')).toBeTruthy()
  expect(screen.getByText('本窗口内容')).toBeTruthy()
  fireEvent.click(screen.getByText('用我的修改替换暂存'))
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
})
it('preserves a conflicting working copy through navigation and only overwrites on explicit choice', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({})
  const save = vi
    .spyOn(api, 'post')
    .mockResolvedValueOnce({ revision: 2, value: '"外窗版本"', conflict: true })
    .mockResolvedValueOnce({ revision: 3, value: '"本窗修改"', conflict: false })
  render(<App />)
  fireEvent.change(await screen.findByLabelText('底稿'), { target: { value: '本窗修改' } })
  await screen.findByText(/另一窗口已更改/)
  fireEvent.click(screen.getByText('切换'))
  fireEvent.click(screen.getByText('切换'))
  expect(((await screen.findByLabelText('底稿')) as HTMLTextAreaElement).value).toBe('本窗修改')
  expect(save).toHaveBeenCalledTimes(1)
  fireEvent.click(await screen.findByText('用我的修改替换暂存'))
  await waitFor(() =>
    expect(save).toHaveBeenLastCalledWith('/workspaces/workspace/drafts', {
      slot: 'writing:abc',
      base: 2,
      value: '"本窗修改"',
    }),
  )
})
it('does not store suspect credentials and resumes on the next safe edit', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({})
  const save = vi.spyOn(api, 'post').mockResolvedValue({ revision: 1, value: '"读者修改"', conflict: false })
  render(<App />)
  fireEvent.change(await screen.findByLabelText('底稿'), { target: { value: 'apiKey=test-only' } })
  await screen.findByText(/可能含有密钥，移除/)
  expect(save).not.toHaveBeenCalled()
  fireEvent.change(screen.getByLabelText('底稿'), { target: { value: '读者修改' } })
  await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
})
