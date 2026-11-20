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

import { MULTI_KEY_STATUS } from '../../constants'
import {
  useQuotaFormatter,
  useServerDateFormatter,
} from '../../hooks/use-key-quota-format'
import type { ChannelKeyRow } from '../../types'
import { KeyQuotaMeter } from './key-quota-usage'

/** Name and masked key. */
export function KeyNameCell(props: { row: ChannelKeyRow }) {
  const { t } = useTranslation()
  return (
    <div className='flex min-w-0 flex-col gap-0.5'>
      <span
        className={
          props.row.name ? 'truncate font-medium' : 'text-muted-foreground'
        }
      >
        {props.row.name || t('Unnamed')}
      </span>
      <span className='text-muted-foreground font-mono text-xs'>
        {props.row.preview || '-'}
      </span>
    </div>
  )
}

/** This period's usage against the key's cap. */
export function KeyUsageCell(props: { row: ChannelKeyRow }) {
  const formatQuota = useQuotaFormatter()
  const quota = props.row.effective_quota
  if (!quota?.enabled || !(quota.monthly_quota > 0)) {
    return <span className='text-muted-foreground'>-</span>
  }
  const used = props.row.used_quota ?? 0
  const text = `${formatQuota(used)} / ${formatQuota(quota.monthly_quota)}`
  return (
    <KeyQuotaMeter
      className='max-w-56 text-xs'
      percent={props.row.percent ?? (used / quota.monthly_quota) * 100}
      warnPercent={quota.warn_percent}
      stopPercent={quota.stop_percent}
      ariaLabel={text}
    >
      {text}
    </KeyQuotaMeter>
  )
}

/** "Resumes 12/17" under a cooling key's status. */
export function KeyResumeHint(props: { row: ChannelKeyRow | undefined }) {
  const { t } = useTranslation()
  const formatDate = useServerDateFormatter()
  if (
    props.row?.status !== MULTI_KEY_STATUS.QUOTA_PAUSED ||
    !props.row.next_reset_at
  ) {
    return null
  }
  return (
    <span className='text-muted-foreground text-xs whitespace-nowrap'>
      {t('Resumes {{date}}', { date: formatDate(props.row.next_reset_at) })}
    </span>
  )
}
