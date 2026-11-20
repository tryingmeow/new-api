/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { describe, expect, test } from 'vitest'

import {
  formatServerTime,
  getKeyQuotaVariant,
  getNextKeyQuotaReset,
} from '../key-quota'

const at = (iso: string) => Date.parse(iso) / 1000

describe('getNextKeyQuotaReset', () => {
  test('is later this month when the refresh has not passed', () => {
    expect(getNextKeyQuotaReset(15, 9, 0, at('2026-03-10T00:00:00Z'))).toBe(
      at('2026-03-15T09:00:00Z')
    )
  })

  test('moves to next month once the refresh has passed', () => {
    expect(getNextKeyQuotaReset(1, 0, 0, at('2026-12-01T00:00:00Z'))).toBe(
      at('2027-01-01T00:00:00Z')
    )
  })

  test('falls on the last day of a shorter month', () => {
    expect(getNextKeyQuotaReset(31, 0, 0, at('2026-02-10T00:00:00Z'))).toBe(
      at('2026-02-28T00:00:00Z')
    )
  })

  test('counts the day and hour in server time', () => {
    // 09:00 on the 1st at UTC+8 is 01:00 UTC.
    expect(
      getNextKeyQuotaReset(1, 9, 8 * 3600, at('2026-04-30T20:00:00Z'))
    ).toBe(at('2026-05-01T01:00:00Z'))
  })
})

test('getKeyQuotaVariant follows the warn and stop lines', () => {
  expect(getKeyQuotaVariant(50, 80, 90)).toBe('success')
  expect(getKeyQuotaVariant(80, 80, 90)).toBe('warning')
  expect(getKeyQuotaVariant(95, 80, 90)).toBe('danger')
  expect(getKeyQuotaVariant(null, 80, 90)).toBe('neutral')
})

test('formatServerTime shows the server clock, not the browser one', () => {
  // 00:00 on Dec 1 at UTC+8 is 16:00 UTC the day before.
  expect(formatServerTime(at('2026-11-30T16:00:00Z'), 8 * 3600)).toBe(
    '2026-12-01 00:00'
  )
  expect(formatServerTime(at('2026-12-01T00:00:00Z'), 0)).toBe(
    '2026-12-01 00:00'
  )
  expect(formatServerTime(0, 0)).toBe('-')
})
