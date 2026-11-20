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
import { Loader2 } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Dialog } from '@/components/dialog'
import { StatusBadge } from '@/components/status-badge'
import { Button } from '@/components/ui/button'

import { MULTI_KEY_STATUS } from '../../constants'
import { useChannelKeys } from '../../hooks/use-channel-keys'
import {
  useQuotaFormatter,
  useServerDateFormatter,
} from '../../hooks/use-key-quota-format'
import { getMultiKeyStatusConfig } from '../../lib/multi-key-utils'
import type { ChannelKeyRow } from '../../types'
import {
  KeyQuotaActionConfirm,
  type KeyQuotaAction,
} from './key-quota-action-confirm'
import { KeyQuotaMeter, QuotaDot, type QuotaDotTone } from './key-quota-usage'

type KeyUsageDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  channelId: number
  channelName: string
}

function KeyUsageBody(props: { row: ChannelKeyRow }) {
  const { t } = useTranslation()
  const formatQuota = useQuotaFormatter()
  const formatDate = useServerDateFormatter()
  const row = props.row
  const quota = row.effective_quota
  if (!quota?.enabled || !(quota.monthly_quota > 0)) {
    return <p className='text-muted-foreground py-6'>{t('Quota cap is off')}</p>
  }

  let tone: QuotaDotTone = 'neutral'
  let status = t(getMultiKeyStatusConfig(row.status).label)
  if (row.status === MULTI_KEY_STATUS.ENABLED) {
    tone = 'success'
    status = t('Available')
  } else if (row.status === MULTI_KEY_STATUS.QUOTA_PAUSED) {
    tone = 'danger'
    status = t('Cooling down')
  }
  const isCooling = row.status === MULTI_KEY_STATUS.QUOTA_PAUSED
  const used = row.used_quota ?? 0
  const usage = t('This month {{used}} / {{limit}}', {
    used: formatQuota(used),
    limit: formatQuota(quota.monthly_quota),
  })

  return (
    <div className='space-y-4 py-2'>
      <div className='flex items-center gap-2 text-sm'>
        <QuotaDot tone={tone} />
        <span className='font-medium'>{status}</span>
        {isCooling && row.next_reset_at && (
          <span className='text-muted-foreground'>
            · {t('Resumes {{date}}', { date: formatDate(row.next_reset_at) })}
          </span>
        )}
      </div>
      <KeyQuotaMeter
        className='text-sm'
        percent={row.percent ?? (used / quota.monthly_quota) * 100}
        warnPercent={quota.warn_percent}
        stopPercent={quota.stop_percent}
        ariaLabel={usage}
      >
        {usage}
      </KeyQuotaMeter>
      {row.next_reset_at && (
        <p className='text-muted-foreground text-xs'>
          {t('Next refresh {{time}}', {
            time: formatDate(row.next_reset_at, true),
          })}
        </p>
      )}
    </div>
  )
}

/** This month's usage of a single-key channel, with clear and resume. */
export function KeyUsageDialog(props: KeyUsageDialogProps) {
  const { t } = useTranslation()
  const keysQuery = useChannelKeys(props.channelId, props.open)
  const [action, setAction] = useState<KeyQuotaAction | null>(null)
  const row = keysQuery.data?.keys[0]
  const capped = row?.effective_quota?.enabled === true

  let body: React.ReactNode
  if (keysQuery.isLoading) {
    body = (
      <div className='flex items-center justify-center py-8'>
        <Loader2 className='text-muted-foreground h-6 w-6 animate-spin' />
      </div>
    )
  } else if (!row) {
    body = <p className='text-muted-foreground py-6'>{t('No keys found')}</p>
  } else {
    body = <KeyUsageBody row={row} />
  }

  let footer: React.ReactNode
  if (row && capped) {
    footer = (
      <>
        <Button variant='outline' onClick={() => setAction('reset')}>
          {t("Clear this month's usage")}
        </Button>
        {row.status === MULTI_KEY_STATUS.QUOTA_PAUSED && (
          <Button onClick={() => setAction('resume')}>{t('Resume now')}</Button>
        )}
      </>
    )
  }

  return (
    <>
      <Dialog
        open={props.open}
        onOpenChange={props.onOpenChange}
        title={
          <>
            {t('Usage')}
            {props.channelName && (
              <StatusBadge
                label={props.channelName}
                variant='neutral'
                copyable={false}
              />
            )}
          </>
        }
        titleClassName='flex items-center gap-2'
        contentClassName='max-w-md sm:max-w-md'
        contentHeight='auto'
        footer={footer}
      >
        {body}
      </Dialog>
      {row && (
        <KeyQuotaActionConfirm
          channelId={props.channelId}
          fingerprint={row.fingerprint}
          isMultiKey={false}
          action={action}
          onActionChange={setAction}
          onDone={keysQuery.refresh}
        />
      )}
    </>
  )
}
