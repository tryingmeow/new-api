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
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

import {
  useQuotaFormatter,
  useServerDateFormatter,
} from '../../hooks/use-key-quota-format'
import { DEFAULT_KEY_QUOTA, parseChannelKeyQuota } from '../../lib/key-quota'
import type { Channel } from '../../types'
import { useChannels } from '../channels-provider'
import { KeyQuotaMeter, QuotaDot } from './key-quota-usage'

type KeyQuotaSummaryBarProps = {
  channel: Channel
  /** Hide the amounts (sensitive values hidden in the list). */
  masked?: boolean
  showSymbol?: boolean
  className?: string
}

/**
 * The channel's usage this period. A single key shows whether it is cooling
 * down; a multi-key channel shows how many keys are available and cooling.
 * Opens the key usage (single key) or key management (multi-key) dialog.
 */
export function KeyQuotaSummaryBar(props: KeyQuotaSummaryBarProps) {
  const { t } = useTranslation()
  const { setCurrentRow, setOpen } = useChannels()
  const formatQuota = useQuotaFormatter({
    masked: props.masked,
    showSymbol: props.showSymbol,
  })
  const formatDate = useServerDateFormatter()

  const summary = props.channel.key_quota_summary
  if (!summary?.enabled || !(summary.limit_quota > 0)) return null
  const isMultiKey = props.channel.channel_info?.is_multi_key === true
  // A single key that is neither usable nor cooling is disabled by hand or
  // by errors; its status badge already says so.
  if (!isMultiKey && summary.available_keys + summary.paused_keys === 0) {
    return null
  }

  const config =
    parseChannelKeyQuota(props.channel.settings) ?? DEFAULT_KEY_QUOTA
  const percent =
    summary.percent ?? (summary.used_quota / summary.limit_quota) * 100
  const amounts = {
    used: formatQuota(summary.used_quota),
    limit: formatQuota(summary.limit_quota),
  }
  const usage = isMultiKey
    ? t('This period {{used}} / {{limit}}', amounts)
    : t('This month {{used}} / {{limit}}', amounts)
  const meterProps = {
    percent,
    warnPercent: summary.warn_percent || config.warn_percent,
    stopPercent: summary.stop_percent || config.stop_percent,
    ariaLabel: usage,
  }

  let content: React.ReactNode
  let statusText: string
  if (isMultiKey) {
    const available = t('{{count}} available', {
      count: summary.available_keys,
    })
    const cooling = t('{{count}} cooling', { count: summary.paused_keys })
    statusText = `${available} · ${cooling}`
    content = (
      <>
        <KeyQuotaMeter {...meterProps}>{usage}</KeyQuotaMeter>
        <span className='text-muted-foreground flex items-center gap-3'>
          <span className='inline-flex items-center gap-1.5'>
            <QuotaDot
              tone={summary.available_keys > 0 ? 'success' : 'neutral'}
            />
            {available}
          </span>
          <span className='inline-flex items-center gap-1.5'>
            <QuotaDot tone={summary.paused_keys > 0 ? 'danger' : 'neutral'} />
            {cooling}
          </span>
        </span>
      </>
    )
  } else {
    const isCooling = summary.paused_keys > 0
    const resumes =
      isCooling && summary.next_reset_at
        ? t('Resumes {{date}}', { date: formatDate(summary.next_reset_at) })
        : null
    statusText = [isCooling ? t('Cooling down') : t('Available'), resumes]
      .filter(Boolean)
      .join(' · ')
    content = (
      <>
        <KeyQuotaMeter {...meterProps}>
          <QuotaDot
            tone={isCooling ? 'danger' : 'success'}
            className='mr-1.5 align-middle'
          />
          {usage}
        </KeyQuotaMeter>
        {resumes && <span className='text-muted-foreground'>{resumes}</span>}
      </>
    )
  }

  return (
    <Button
      type='button'
      variant='ghost'
      aria-label={`${statusText} · ${usage} · ${Math.round(percent)}%`}
      className={cn(
        '-mx-1.5 h-auto w-[calc(100%+0.75rem)] max-w-64 flex-col items-stretch gap-1 px-1.5 py-1 text-left font-normal whitespace-normal',
        props.className
      )}
      onClick={() => {
        setCurrentRow(props.channel)
        setOpen(isMultiKey ? 'multi-key-manage' : 'key-usage')
      }}
    >
      {content}
    </Button>
  )
}
