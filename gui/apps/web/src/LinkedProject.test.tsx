// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { api } from './api'
import { LinkedProject } from './LinkedProject'
import { chooseLanguage } from './locale'

const snapshot = {
  revision: 3,
  sampleId: 'sample',
  materials: [{ id: 'sample', name: '示例', pages: 6 }],
  runs: [
    {
      id: 'run',
      question: '已批准的研究',
      model: '演示',
      status: 'stopped',
      limit: 0,
      remaining: 0,
      materials: [],
    },
  ],
  link: null,
}
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true
  }
  HTMLDialogElement.prototype.close = function () {
    this.open = false
  }
  chooseLanguage('zh-CN')
  vi.spyOn(api, 'get').mockResolvedValue(snapshot)
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  delete window.misakaDesktop
  chooseLanguage('system')
})
it('uses a directory grant and requires an explicitly selected study before pairing', async () => {
  window.misakaDesktop = {
    chooseDirectory: vi.fn().mockResolvedValue('ticket'),
  } as unknown as Window['misakaDesktop']
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValueOnce({
      grant: 'check',
      folder: 'CLI',
      version: '1',
      fingerprint: 'abc',
      history: { format: 'unavailable', active: null, records: [] },
    })
    .mockResolvedValueOnce({
      ...snapshot,
      link: { id: 'linked', directory: 'CLI', runIds: ['run'], history: false },
    })
    .mockResolvedValueOnce({ code: 'demo' })
    .mockResolvedValueOnce(snapshot)
  render(<LinkedProject workspaceId="project" close={() => {}} />)
  const select = screen.getByText('选择已有 CLI 项目') as HTMLButtonElement
  await waitFor(() => expect(select.disabled).toBe(false))
  fireEvent.click(select)
  const confirm = (await screen.findByText('按所选范围连接')) as HTMLButtonElement
  expect(confirm.disabled).toBe(true)
  fireEvent.click(screen.getByRole('checkbox'))
  fireEvent.click(confirm)
  const issue = await screen.findByText('生成接续码')
  expect(post.mock.calls[1][1]).toMatchObject({ grant: 'check', history: false, runIds: ['run'], version: 3 })
  expect(post).toHaveBeenCalledTimes(2)
  fireEvent.click(issue)
  await screen.findByText('demo')
  fireEvent.click(screen.getByText('断开连接，保留记录'))
  await waitFor(() => expect(screen.queryByText('demo')).toBeNull())
  expect(post.mock.calls.at(-1)?.[1]).toEqual({ action: 'disconnect', linkId: 'linked' })
})
it('does not list linked data from the companion browser', () => {
  chooseLanguage('ja')
  render(<LinkedProject workspaceId="project" close={() => {}} />)
  expect(screen.getByText('デスクトップでプロジェクトを開いてください。')).toBeTruthy()
  expect(api.get).not.toHaveBeenCalled()
})

it('shows where to configure a model for CLI questions while keeping history available', async () => {
  window.misakaDesktop = { chooseDirectory: vi.fn() } as unknown as Window['misakaDesktop']
  const { rerender } = render(<LinkedProject workspaceId="project" modelReady={false} close={vi.fn()} />)
  expect(screen.getByText(/接入并验证模型/)).toBeTruthy()
  expect(await screen.findByText('选择已有 CLI 项目')).toBeTruthy()
  rerender(<LinkedProject workspaceId="project" modelReady close={vi.fn()} />)
  expect(screen.queryByText(/接入并验证模型/)).toBeNull()
})
