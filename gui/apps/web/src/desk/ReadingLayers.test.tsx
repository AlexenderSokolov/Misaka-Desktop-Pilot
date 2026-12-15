// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { ReadActions } from './ReadActions'
import { highlight, selectionSpan } from './ReadingLayers'

afterEach(cleanup)
it('keeps repeated selections and Unicode positions stable across existing marks', () => {
  const text = '甲🌸乙 甲🌸乙'
  const paper = document.createElement('p')
  const initial = document.createElement('mark')
  initial.append('甲🌸乙')
  const second = document.createTextNode(' 甲🌸乙')
  paper.append(initial, second)
  const range = document.createRange()
  range.setStart(second, 1)
  range.setEnd(second, 5)
  const found = selectionSpan(range, paper, text, 3)
  expect(found).toEqual({ start: 4, end: 7, quote: '甲🌸乙', page: 3 })
  const { container } = render(
    <p>
      {highlight(
        text,
        [
          { page: 3, start: 0, end: 3, quote: '甲🌸乙' },
          { page: 3, start: 1, end: 4, quote: '不是此页原句' },
        ],
        found,
      )}
    </p>,
  )
  expect(container.textContent).toBe(text)
  expect(container.querySelectorAll('mark')).toHaveLength(2)
  expect(container.querySelector('mark[data-focus=true]')?.textContent).toBe('甲🌸乙')
})
it('offers the eight reading actions, scopes a comparison to the chosen edition and page', () => {
  const doc = { id: 'a', name: '县志.pdf', kind: 'pdf', size: 88, pages: 12 }
  const start = vi.fn()
  render(
    <ReadActions
      start={start}
      doc={doc}
      page={3}
      documents={[doc, { ...doc, id: 'b' }, { ...doc, id: 'private', name: '仅本机.pdf' }]}
      blocked={['private']}
      runs={[]}
      openRun={() => {}}
      configured
    />,
  )
  const selector = screen.getByLabelText('本页读法') as HTMLSelectElement
  expect(selector.options.length).toBe(8)
  for (let n = 0; n < selector.options.length; n++) {
    const name = selector.options[n].textContent
    fireEvent.change(selector, { target: { value: String(n) } })
    if (name === '对照') {
      expect(screen.getByText('用读法拟定研究计划').matches(':disabled')).toBe(true)
      expect(screen.queryByText(/仅本机.pdf/)).toBeNull()
      fireEvent.change(screen.getByLabelText('选择对照材料'), { target: { value: 'b' } })
      fireEvent.change(screen.getByLabelText('对照材料文件页'), { target: { value: '7' } })
    }
    fireEvent.click(screen.getByText('用读法拟定研究计划'))
    expect(start).toHaveBeenLastCalledWith(
      expect.stringContaining('【' + name + '】'),
      name === '对照' ? { id: 'b', page: 7 } : undefined,
    )
  }
  expect(start).toHaveBeenCalledTimes(8)
})
