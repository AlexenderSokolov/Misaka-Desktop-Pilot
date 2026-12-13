import { it, expect } from 'vitest'
import { assignment } from './Study'
it('missingAssigneeStaysUnknown', () => {
  expect(assignment(null)).toBe('未提供')
  expect(assignment('10032')).toBe('10032')
})
