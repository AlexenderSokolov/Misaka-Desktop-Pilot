// @vitest-environment jsdom
import { expect, it } from 'vitest'
import { projectHistory } from './HistoryImport'

it('projects the selected transcript branch without private notes, credentials or system and tool blocks', () => {
  const json = [
    { type: 'session', id: 'fixture', cwd: 'private path' },
    { type: 'session_info', id: 'a', parentId: null, name: '县志校勘' },
    { type: 'message', id: 'b', parentId: 'a', message: { role: 'system', content: '内部说明' } },
    { type: 'message', id: 'old', parentId: 'b', message: { role: 'assistant', content: '岔路' } },
    { type: 'custom', id: 'c', parentId: 'b', customType: 'desktop.question', data: { text: '是否登记？' } },
    { type: 'message', id: 'd', parentId: 'c', message: { role: 'user', content: '隐含上下文' } },
    { type: 'message', id: 'e', parentId: 'd', message: { role: 'toolResult', content: '工具输出' } },
    {
      type: 'message',
      id: 'f',
      parentId: 'e',
      message: {
        role: 'assistant',
        content: [
          { type: 'thinking', thinking: '规划' },
          { type: 'text', text: '正文判断' },
          { type: 'text', text: 'api_key=dummy' },
        ],
      },
    },
  ]
    .map((t) => JSON.stringify(t))
    .join('\n')
  const result = projectHistory('abc.jsonl', json)
  expect(result.title).toBe('县志校勘')
  expect(result.messages.map((m) => m.text.trim())).toEqual(['是否登记？', '正文判断'])
  expect(JSON.stringify(result)).not.toMatch(/内部说明|岔路|隐含上下文|工具输出|规划|dummy|private/)
})
it('keeps only an adopted report, skips revoked sources and refuses incompatible files', () => {
  const r = {
    question: '县志',
    adopted: 1,
    status: 'limited',
    versions: [
      { number: 1, body: '作者稿' },
      { number: 2, body: '未采用' },
    ],
    _owner: 'owner',
    _sealed: ['独立初读'],
    chosen: ['私注'],
  }
  expect(projectHistory('run.json', JSON.stringify(r)).messages).toEqual([{ role: 'report', text: '作者稿' }])
  expect(() => projectHistory('run.json', JSON.stringify({ ...r, status: 'revoked' }))).toThrow()
  expect(() => projectHistory('auth.json', '{"key":"sensitive"}')).toThrow()
  expect(projectHistory('final.md', '# 稿件\n\n有限结论').title).toBe('稿件')
})
