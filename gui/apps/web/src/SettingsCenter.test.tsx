// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { api, cache, type Setup, stepIssue, stepGateway, stepProvider } from './api'
import { SettingsCenter, workspaceSetup, useWorkspacePreferences } from './SettingsCenter'
import { isSend } from './Composer'

const setup: Setup = {
  configured: false,
  provider: 'deepseek',
  model: 'flash',
  coordinatorModel: 'deepseek/flash',
  sisters: [],
  providers: [
    { id: 'deepseek', name: 'DeepSeek', models: ['flash'], hasCredential: false, credentialStorage: 'none' },
    {
      id: stepProvider,
      name: 'Step-5',
      models: ['step-5'],
      baseUrl: stepGateway,
      credentialEnv: 'STEP_5_API',
      envAvailable: false,
      credentialStorage: 'none',
      hasCredential: false,
    },
  ],
  preferences: {
    mode: 'standard',
    limit: 6,
    localOnly: false,
    model: '',
    terms: '',
    roles: {},
    readingFont: 'serif',
    recommendIndependent: true,
    readingSize: 'regular',
    textWidth: 'regular',
    sendKey: 'enter',
    warnRemaining: 1,
    notify: true,
    openLast: true,
  },
  preferenceScopes: { app: { revision: 1, values: { limit: 6 } }, project: { revision: 2, values: {} } },
}
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true
  }
  HTMLDialogElement.prototype.close = function () {
    this.open = false
  }
  vi.spyOn(api, 'get').mockResolvedValue(setup)
})
afterEach(() => {
  cleanup()
  cache.clear()
  vi.restoreAllMocks()
})
function open() {
  render(
    <QueryClientProvider client={cache}>
      <SettingsCenter
        setup={setup}
        capable
        workspaceId="a"
        projectName="测试"
        onMarketplace={vi.fn()}
        onAppearance={vi.fn()}
        onConnected={vi.fn()}
        onTutorial={vi.fn()}
        notice={vi.fn()}
        close={vi.fn()}
      />
    </QueryClientProvider>,
  )
}
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
it('saves the selected project restriction with its own revision, without a provider call', async () => {
  const post = vi.spyOn(api, 'post').mockResolvedValue({
    ...setup,
    preferenceScopes: { ...setup.preferenceScopes, project: { revision: 3, values: { localOnly: true } } },
  })
  open()
  fireEvent.change(screen.getByLabelText('搜索设置'), { target: { value: '本机' } })
  click('项目')
  fireEvent.click(screen.getByLabelText('仅在本机阅读'))
  click('保存项目偏好')
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith('/setup/preferences', {
      workspaceId: 'a',
      scope: 'project',
      revision: 2,
      values: { localOnly: true },
    }),
  )
  expect(post).toHaveBeenCalledTimes(1)
  expect(workspaceSetup('a', true)).toBe('/setup?workspaceId=a')
  expect(workspaceSetup('a', false)).toBe('/setup')
})
it('uses the protected setup contract for Step-5 without a system environment variable', async () => {
  const post = vi.spyOn(api, 'post').mockResolvedValue({ verified: true })
  open()
  fireEvent.change(screen.getByLabelText('模型服务'), { target: { value: stepProvider } })
  fireEvent.change(screen.getByPlaceholderText('粘贴你的 API 密钥'), {
    target: { value: 'dummy-local-test' },
  })
  click('验证连接')
  expect(await screen.findByText(/已验证连接/)).toBeTruthy()
  expect(post.mock.calls[0]).toEqual([
    '/setup/model/verify',
    { provider: stepProvider, model: 'step-5', apiKey: 'dummy-local-test', storage: 'system' },
  ])
  expect(post).toHaveBeenCalledTimes(1)
  expect(
    stepIssue({ ...setup.providers[1], hasCredential: true, credentialStorage: 'system' }, 'step-5'),
  ).toBe('')
  expect(stepIssue({ ...setup.providers[1], baseUrl: 'https://wrong.invalid' }, 'step-5', true)).toContain(
    '网关',
  )
})
it('applies the reading preferences and protects IME composition with modifier-based sending', () => {
  function Harness() {
    useWorkspacePreferences({ ...setup.preferences!, readingSize: 'large', sendKey: 'modified' })
    return null
  }
  render(<Harness />)
  expect(document.documentElement.dataset.readingSize).toBe('large')
  expect(isSend('Enter', false, false, 13)).toBe(false)
  expect(isSend('Enter', false, false, 13, true)).toBe(true)
  expect(isSend('Enter', true, false, 229, true)).toBe(false)
})

it('projects capability-specific choices and sends explicit settings without copying credentials', async () => {
  const caps = {
    contextWindow: 65536,
    maxOutput: 8192,
    levels: ['low', 'medium', 'high'],
    endpoint: 'https://example.test',
    fingerprint: 'a'.repeat(64),
    researchDefault: 'auto',
  }
  const snapshot = { ...setup, defaults: 'deepseek/flash', modelCapabilities: { 'deepseek/flash': caps } }
  const post = vi.spyOn(api, 'post').mockResolvedValue({
    ...snapshot,
    preferenceScopes: {
      ...snapshot.preferenceScopes,
      app: { revision: 2, values: { limit: 6 } },
    },
  })
  render(
    <QueryClientProvider client={cache}>
      <SettingsCenter
        setup={snapshot}
        capable
        workspaceId="a"
        projectName="本机测试"
        onMarketplace={vi.fn()}
        onAppearance={vi.fn()}
        onConnected={vi.fn()}
        onTutorial={vi.fn()}
        notice={vi.fn()}
        close={vi.fn()}
      />
    </QueryClientProvider>,
  )
  const level = screen.getByLabelText('推理强度') as HTMLSelectElement
  expect([...level.options].map((o) => o.value)).toEqual(['auto', 'low', 'medium', 'high'])
  fireEvent.change(level, { target: { value: 'high' } })
  fireEvent.change(screen.getByLabelText('上下文窗口'), { target: { value: '32768' } })
  fireEvent.change(screen.getByLabelText('最大输出'), { target: { value: '4000' } })
  fireEvent.click(screen.getByText('保存应用偏好'))
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      '/setup/preferences',
      expect.objectContaining({
        values: {
          limit: 6,
          generationSettings: { contextWindow: 32768, reasoning: 'high', maxOutput: 4000 },
        },
      }),
    ),
  )
})
