// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { api, cache } from './api'
import { ToolConnections, ToolBindings } from './ToolBindings'

vi.mock('./locale', () => ({ useLocale: () => 'zh-CN' }))
afterEach(() => {
  cleanup()
  cache.clear()
  vi.restoreAllMocks()
})

function mock() {
  const connection = (account: string) => ({
    name: 'Notion',
    account,
    url: 'https://mcp.notion.com/mcp',
    provider: 'notion',
    grant: account,
    loggedIn: true,
    needsLogin: true,
    tools: {
      'notion-search': { access: 'read', schema: { required: ['query'] } },
      'notion-create-pages': { access: 'create', schema: { required: ['pages', 'parent'] } },
    },
  })
  const data = {
    multiMcp: true,
    tools: {},
    connections: { a: connection('甲'), b: connection('乙') },
    bindings: {},
    history: [],
    private: false,
  }
  vi.spyOn(api, 'get').mockImplementation(async (path) =>
    path.includes('/github') ? { accounts: [], registered: true } : data,
  )
  return vi.spyOn(api, 'post').mockImplementation(async (_path: string, body: unknown) => {
    const action = body as { action: string; tool: string; args: unknown }
    if (action.action === 'preview')
      return {
        id: 'r1',
        tool: action.tool,
        digest: 'stamp',
        state: 'pending',
        account: '乙',
        destination: 'https://mcp.notion.com/mcp',
        args: action.args,
      }
    return { revision: 1 }
  })
}

it('requires an explicit account for identical names, then previews a single Notion page', async () => {
  const post = mock()
  render(
    <QueryClientProvider client={cache}>
      <ToolConnections w="w" />
    </QueryClientProvider>,
  )
  fireEvent.click(await screen.findByText(/工具绑定与写入/))
  fireEvent.change(screen.getByLabelText('单独使用工具'), { target: { value: 'mcp.notion-create-pages' } })
  expect(screen.queryByText('预览操作')).toBeNull()
  fireEvent.change(screen.getByLabelText('本次使用的连接'), { target: { value: '乙' } })
  fireEvent.change(screen.getByLabelText('父页面 ID'), { target: { value: 'abc' } })
  fireEvent.change(screen.getByLabelText('新页面标题'), { target: { value: '新笔记' } })
  fireEvent.change(screen.getByLabelText('笔记正文'), { target: { value: '首段' } })
  fireEvent.click(screen.getByText('预览操作'))
  await screen.findByText('确认调用此工具')
  expect(post).toHaveBeenCalledTimes(1)
  expect(post.mock.calls[0][1]).toMatchObject({
    action: 'preview',
    connection: '乙',
    tool: 'mcp.notion-create-pages',
    args: { parent: { page_id: 'abc' }, pages: [{ properties: { title: '新笔记' }, content: '首段' }] },
  })
  fireEvent.change(screen.getByLabelText('本次使用的连接'), { target: { value: '甲' } })
  expect(screen.queryByText('确认调用此工具')).toBeNull()
})
it('binds a specific remote account to a single reviewed skill version', async () => {
  const post = mock()
  render(
    <QueryClientProvider client={cache}>
      <ToolBindings w="w" skillId="m" digest="sha" requires={['mcp.notion-search']} />
    </QueryClientProvider>,
  )
  fireEvent.change(await screen.findByLabelText('选择连接 · mcp.notion-search'), { target: { value: '乙' } })
  fireEvent.click(screen.getByRole('checkbox'))
  fireEvent.click(screen.getByText('确认绑定所选工具'))
  await waitFor(() => expect(post).toHaveBeenCalledTimes(1))
  expect(post.mock.calls[0][1]).toMatchObject({
    action: 'bind',
    skillId: 'm',
    digest: 'sha',
    grants: { 'mcp.notion-search': '乙' },
  })
})

it('opens the selected account from an @ mention without calling its tools', async () => {
  const post = mock()
  render(
    <QueryClientProvider client={cache}>
      <ToolConnections w="w" initialConnection="b" />
    </QueryClientProvider>,
  )
  const chooser = (await screen.findByLabelText('本次使用的连接')) as HTMLSelectElement
  expect(chooser.value).toBe('乙')
  expect((screen.getByLabelText('单独使用工具') as HTMLSelectElement).value).toBe('mcp.notion-search')
  expect(chooser.closest('details')?.open).toBe(true)
  expect(post).not.toHaveBeenCalled()
})

it('offers a typed form for scalar MCP operations, preserving zero and false in the preview', async () => {
  const data = {
    multiMcp: true,
    tools: {},
    connections: {
      library: {
        name: 'MCP',
        url: 'https://example.test',
        grant: 'only',
        tools: {
          find: {
            access: 'read',
            schema: {
              type: 'object',
              properties: {
                query: { type: 'string' },
                offset: { type: 'integer' },
                titles: { type: 'boolean' },
              },
              required: ['query'],
            },
          },
          complex: { access: 'read', schema: { type: 'object', properties: { args: { type: 'array' } } } },
        },
      },
    },
    bindings: {},
    history: [],
    private: false,
  }
  vi.spyOn(api, 'get').mockImplementation(async (path) =>
    path.includes('/github') ? { accounts: [], registered: true } : data,
  )
  const post = vi
    .spyOn(api, 'post')
    .mockImplementation(async () => ({ id: 'op', state: 'pending', tool: 'mcp.find', args: {} }))
  render(
    <QueryClientProvider client={cache}>
      <ToolConnections w="p" initialConnection="library" />
    </QueryClientProvider>,
  )
  fireEvent.change(await screen.findByLabelText('检索词'), { target: { value: '年表' } })
  fireEvent.change(screen.getByLabelText('offset'), { target: { value: '0' } })
  fireEvent.change(screen.getByLabelText('titles'), { target: { value: 'false' } })
  fireEvent.click(screen.getByText('预览操作'))
  await waitFor(() => expect(post).toHaveBeenCalledTimes(1))
  expect(post.mock.calls[0][1]).toMatchObject({
    connection: 'only',
    tool: 'mcp.find',
    args: { query: '年表', offset: 0, titles: false },
  })
  fireEvent.change(screen.getByLabelText('单独使用工具'), { target: { value: 'mcp.complex' } })
  expect(screen.getByLabelText('参数 JSON')).toBeTruthy()
})
