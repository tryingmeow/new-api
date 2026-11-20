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
import type { StatusBadgeProps } from '@/components/status-badge'

/** Refresh day options, 1-31. */
export const KEY_QUOTA_DAYS = Array.from({ length: 31 }, (_, i) => ({
  value: String(i + 1),
  label: String(i + 1),
}))

/** The badge variant for usage against its warn and stop lines. */
export function getKeyQuotaVariant(
  percent: number | null | undefined,
  warnPercent: number | null | undefined,
  stopPercent: number | null | undefined
): StatusBadgeProps['variant'] {
  if (percent == null || !warnPercent || !stopPercent) return 'neutral'
  if (percent >= stopPercent) return 'danger'
  if (percent >= warnPercent) return 'warning'
  return 'success'
}

/**
 * The next refresh after `now`, in unix seconds: `day` at `hour` in server
 * local time (`offset` seconds east of UTC), or the last day of a shorter
 * month.
 */
export function getNextKeyQuotaReset(
  day: number,
  hour: number,
  offset: number,
  now = Date.now() / 1000
): number {
  const wall = new Date((now + offset) * 1000)
  const resetIn = (month: number) => {
    const year = wall.getUTCFullYear()
    const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
    return Date.UTC(year, month, Math.min(day, lastDay), hour) / 1000 - offset
  }
  const thisMonth = resetIn(wall.getUTCMonth())
  return thisMonth > now ? thisMonth : resetIn(wall.getUTCMonth() + 1)
}

/**
 * A unix timestamp as `YYYY-MM-DD HH:mm` in server local time (`offset`
 * seconds east of UTC), the clock the refresh day and hour are set in.
 */
export function formatServerTime(timestamp: number, offset: number): string {
  if (!timestamp) return '-'
  return new Date((timestamp + offset) * 1000)
    .toISOString()
    .slice(0, 16)
    .replace('T', ' ')
}
