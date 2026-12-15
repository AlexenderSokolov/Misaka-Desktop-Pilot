// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { api, cache, type Material } from '../api'
import { NativeReading } from './NativeReading'

vi.mock('../locale', () => ({ useLocale: () => 'zh-CN' }))
afterEach(() => {
  cleanup()
  cache.clear()
  vi.restoreAllMocks()
})
const docs = ['甲', '乙', '丙'].map(
  (id) => ({ id, name: id + '县志.pdf', kind: 'pdf', size: 100, pages: 8 }) as Material,
)
const grants = [{ sourceId: '甲', name: '甲县志.pdf', number: 1, ranges: [{ first: 4, last: 4 }] }]
const root = {
  id: 'R1',
  revision: 0,
  question: '原题',
  current: 'N0',
  busy: false,
  limit: 12,
  used: 0,
  blocked: false,
  materials: grants,
  operations: [],
  nodes: [
    { id: 'N0', parents: [], question: '原题', summary: '', questions: [], concepts: [], sections: [] },
  ],
}
function mount(action = 'overview') {
  const read = vi.fn()
  const plan = vi.fn()
  render(
    <QueryClientProvider client={cache}>
      <NativeReading
        w="p"
        doc={docs[0]}
        documents={docs}
        page={4}
        blocked={['丙']}
        read={read}
        options={{ action, question: '原题', model: 'test/reader', plan }}
      />
    </QueryClientProvider>,
  )
  return { read, plan }
}
it('does not execute on open or preview, and invalidates the preview on a changed method', async () => {
  vi.spyOn(api, 'get').mockImplementation(async (path: string) =>
    path.includes('sourceId') ? { readings: [] } : root,
  )
  const post = vi.spyOn(api, 'post').mockImplementation(async (_path: string, body: unknown) => {
    if ((body as { action: string }).action === 'preview')
      return {
        calls: 1,
        prior: [],
        approval: 'token',
        model: 'test/reader',
        config: { endpoint: 'http://localhost', contextWindow: 4096 },
      }
    return root
  })
  mount()
  fireEvent.click(screen.getByText('建立领读'))
  await screen.findByText('预览本次领读')
  expect(post).toHaveBeenCalledTimes(1)
  expect(post.mock.calls[0][1]).toMatchObject({
    action: 'open',
    question: '原题',
    materials: [{ sourceId: '甲', ranges: [{ first: 4, last: 4 }] }],
  })
  fireEvent.click(screen.getByText('预览本次领读'))
  await screen.findByText('批准本次领读')
  expect(post).toHaveBeenCalledTimes(2)
  fireEvent.change(screen.getByLabelText('原生阅读动作'), { target: { value: 'reconstruct' } })
  expect(screen.queryByText('批准本次领读')).toBeNull()
  fireEvent.click(screen.getByText('预览本次领读'))
  fireEvent.click(await screen.findByText('批准本次领读'))
  await waitFor(() => expect(post).toHaveBeenCalledTimes(4))
  expect(post.mock.calls[3][1]).toMatchObject({
    action: 'execute',
    requestId: (post.mock.calls[2][1] as { requestId: string }).requestId,
    operation: { method: 'reconstruct' },
    approval: 'token',
  })
})
it('reopens a graph from its source, follows a checked quotation and hands off just the selected question and grants', async () => {
  const graph = {
    ...root,
    revision: 1,
    used: 1,
    nodes: [
      {
        ...root.nodes[0],
        summary: '摘要',
        questions: ['入册标准是什么？'],
        sections: [
          {
            action: 'overview',
            mode: 'continue',
            at: '2026-01-01',
            model: 'test/reader',
            text: '研读正文',
            quotes: [{ material: 1, page: 4, quote: '十有其九' }],
            pending: 1,
          },
        ],
      },
    ],
  }
  vi.spyOn(api, 'get').mockImplementation(async (path: string) =>
    path.includes('sourceId') ? { readings: [graph] } : graph,
  )
  const post = vi.spyOn(api, 'post')
  const { read, plan } = mount()
  await screen.findByRole('option', { name: /原题/ })
  fireEvent.change(await screen.findByLabelText('领读记录'), { target: { value: 'R1' } })
  fireEvent.click(await screen.findByText(/十有其九/))
  expect(read).toHaveBeenCalledWith('甲', 4)
  fireEvent.click(screen.getByText('入册标准是什么？'))
  fireEvent.click(screen.getByText('带入正式研究'))
  expect(plan).toHaveBeenCalledWith('入册标准是什么？', grants)
  expect(post).not.toHaveBeenCalled()
})
