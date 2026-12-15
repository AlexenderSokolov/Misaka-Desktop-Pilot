// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { api } from './api'
import { chooseLanguage } from './locale'
import { ChatGPTLogin } from './ChatGPTLogin'
import { GenerationFields, generationIssue } from './GenerationControls'

const idle = { state: 'idle', accounts: [], confirmed: false, error: '' }
beforeEach(() => {
  chooseLanguage('en')
  window.misakaDesktop = {
    openAuthorization: vi.fn().mockResolvedValue(undefined),
  } as unknown as Window['misakaDesktop']
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  delete window.misakaDesktop
  chooseLanguage('system')
})
it('uses the native browser only after selection, displays account-specific models and signs out', async () => {
  const url = 'https://auth.openai.com/api/accounts/authorize?state=synthetic'
  const authorized = {
    ...idle,
    state: 'complete',
    accounts: [
      { provider: 'test', enabled: true, signedIn: true, models: [{ id: 'id', name: 'Study Model' }] },
    ],
  }
  vi.spyOn(api, 'get').mockResolvedValueOnce(idle).mockResolvedValue(authorized)
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValueOnce({ ...idle, state: 'waiting', url })
    .mockResolvedValueOnce({ ...idle, revoked: false })
  render(<ChatGPTLogin workspaceId="project" />)
  expect(window.misakaDesktop?.openAuthorization).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('Continue with ChatGPT'))
  await waitFor(() => expect(window.misakaDesktop?.openAuthorization).toHaveBeenCalledWith(url))
  expect(post.mock.calls[0][1]).toMatchObject({ workspaceId: 'project', action: 'start' })
  await screen.findByText('Study Model')
  expect(screen.queryByText(/state=synthetic/)).toBeNull()
  fireEvent.click(screen.getByText('Sign out'))
  await screen.findByText(/Signed out locally/)
})
it('displays reserve only and prevents an unsupported strict output cap', () => {
  const caps = {
    contextWindow: 8192,
    maxOutput: 2048,
    endpoint: '',
    fingerprint: 'dummy',
    levels: ['off'],
    researchDefault: 'auto',
    supportsMaxOutputTokens: false,
  }
  render(<GenerationFields caps={caps} onChange={vi.fn()} />)
  expect((screen.getByLabelText('Output reserve') as HTMLInputElement).disabled).toBe(true)
  expect(generationIssue(caps, { maxOutput: 600 })).toMatch(/strict output limit/)
  expect(generationIssue({ ...caps, supportsMaxOutputTokens: true }, { maxOutput: 600 })).toBe('')
})
