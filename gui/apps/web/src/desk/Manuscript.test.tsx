// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { chooseLanguage } from '../locale'
import { Manuscript } from './Manuscript'
import type { DeskActions, DeskRun } from './service'

const source = {
  label: 'Source A',
  page: 2,
  quote: 'Source quotation',
  version: 'source-v1',
  relation: 'support' as const,
}
const run: DeskRun = {
  id: 'run-1',
  question: 'Research question',
  mode: 'standard',
  sourceId: 'source-a',
  sourceVersion: 'source-v1',
  planVersion: 0,
  practice: false,
  limit: 10,
  members: [],
  memberModels: {},
  independent: false,
  topic: '',
  first: 1,
  last: 6,
  model: 'provider/model',
  chosen: [],
  used: 0,
  error: '',
  status: 'done',
  phase: '',
  findings: [],
  versions: [{ number: 1, by: 'Author', body: 'Manuscript body', sources: [source] }],
  adopted: null,
  issues: [],
  pending: [],
  sources: [source],
}

afterEach(() => {
  cleanup()
  localStorage.clear()
  sessionStorage.clear()
  chooseLanguage('zh-CN')
  vi.restoreAllMocks()
})

it('updates manuscript labels when the language changes', () => {
  chooseLanguage('zh-CN')
  const actions = { busy: false, send: vi.fn(), exportWord: vi.fn() } as unknown as DeskActions
  const view = (language: string) => {
    chooseLanguage(language)
    return (
      <Manuscript
        run={run}
        name="Source A"
        actions={actions}
        notice={vi.fn()}
        read={vi.fn()}
        reread={vi.fn()}
        sourcePack
      />
    )
  }
  const { rerender } = render(view('zh-CN'))
  expect(screen.getByLabelText('稿件版本')).toBeTruthy()
  rerender(view('en'))
  expect(screen.getByLabelText('Manuscript version')).toBeTruthy()
  rerender(view('ja'))
  expect(screen.getByLabelText('原稿の版')).toBeTruthy()
})

it.each([
  [
    'zh-CN',
    '稿件版本',
    '采用此版',
    '导出 Word',
    '导出来源包',
    '编辑正文',
    '稿件正文',
    '退出编辑',
    '保存草稿',
  ],
  [
    'en',
    'Manuscript version',
    'Adopt this version',
    'Export Word',
    'Export sources',
    'Edit text',
    'Manuscript',
    'Exit editing',
    'Save draft',
  ],
  [
    'ja',
    '原稿の版',
    'この版を採用',
    'Word に出力',
    '出典を出力',
    '本文を編集',
    '原稿本文',
    '編集を終了',
    '下書きを保存',
  ],
] as const)(
  'renders manuscript controls and preserves business payloads in %s',
  (language, version, adopt, exportWord, exportSources, edit, manuscript, exit, saveDraft) => {
    chooseLanguage(language)
    const send = vi.fn().mockResolvedValue(undefined)
    const exportWordMock = vi.fn().mockResolvedValue(true)
    const actions = { busy: false, send, exportWord: exportWordMock } as unknown as DeskActions
    render(
      <Manuscript
        run={run}
        name="Source A"
        actions={actions}
        notice={vi.fn()}
        read={vi.fn()}
        reread={vi.fn()}
        sourcePack
      />,
    )
    expect(screen.getByLabelText(version)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: exportWord }))
    expect(exportWordMock).toHaveBeenCalledWith('run-1', 1)
    expect(screen.getByRole('button', { name: exportSources })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: adopt }))
    expect(send).toHaveBeenCalledWith({ action: 'adopt', runId: 'run-1', version: 1 })
    fireEvent.click(screen.getByRole('button', { name: edit }))
    expect(screen.getByLabelText(manuscript)).toBeTruthy()
    expect(screen.getByRole('button', { name: exit })).toBeTruthy()
    expect(screen.getByRole('button', { name: saveDraft })).toBeTruthy()
  },
)
