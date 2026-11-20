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
import { dotColorMap } from '@/components/status-badge'
import { Progress } from '@/components/ui/progress'
import { cn } from '@/lib/utils'

import {
  getKeyQuotaLevel,
  KEY_QUOTA_LEVEL_INDICATOR_CLASS,
} from '../../lib/key-quota'

type KeyQuotaMeterProps = {
  /** The line above the bar, such as "This month $8.40 / $10". */
  children: React.ReactNode
  percent: number
  warnPercent: number
  stopPercent: number
  ariaLabel: string
  className?: string
}

/** Usage text with its percent, over a bar colored by the warn and stop lines. */
export function KeyQuotaMeter(props: KeyQuotaMeterProps) {
  const level = getKeyQuotaLevel(
    props.percent,
    props.warnPercent,
    props.stopPercent
  )
  return (
    <div className={cn('min-w-0 space-y-1', props.className)}>
      <div className='flex items-baseline justify-between gap-3'>
        <span className='min-w-0 truncate tabular-nums'>{props.children}</span>
        <span className='text-muted-foreground shrink-0 tabular-nums'>
          {Math.round(props.percent)}%
        </span>
      </div>
      <Progress
        value={Math.min(100, Math.max(0, props.percent))}
        aria-label={props.ariaLabel}
        className={cn('gap-0', KEY_QUOTA_LEVEL_INDICATOR_CLASS[level])}
      />
    </div>
  )
}

export type QuotaDotTone = 'success' | 'danger' | 'neutral'

/** A status dot in the theme's status colors. */
export function QuotaDot(props: { tone: QuotaDotTone; className?: string }) {
  return (
    <span
      aria-hidden='true'
      className={cn(
        'inline-block size-2 shrink-0 rounded-full',
        props.tone === 'neutral'
          ? 'bg-muted-foreground/40'
          : dotColorMap[props.tone],
        props.className
      )}
    />
  )
}
