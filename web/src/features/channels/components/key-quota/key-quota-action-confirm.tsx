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
import { useMutation } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { handleServerError } from '@/lib/handle-server-error'
import { createServerError, getServerMessage } from '@/lib/server-error-message'

import { resetChannelKeyUsage, resumeChannelKey } from '../../api'

export type KeyQuotaAction = 'reset' | 'resume'

type KeyQuotaActionConfirmProps = {
  channelId: number
  fingerprint: string
  /** A multi-key channel counts by period, a single key by month. */
  isMultiKey: boolean
  /** The action waiting for confirmation, or null when closed. */
  action: KeyQuotaAction | null
  onActionChange: (action: KeyQuotaAction | null) => void
  /** Called after the action succeeds. */
  onDone: () => void
}

/** Confirms and runs "clear usage" or "resume now" for one key. */
export function KeyQuotaActionConfirm(props: KeyQuotaActionConfirmProps) {
  const { t } = useTranslation()

  const mutation = useMutation({
    mutationFn: async (action: KeyQuotaAction) => {
      const res =
        action === 'reset'
          ? await resetChannelKeyUsage(props.channelId, props.fingerprint)
          : await resumeChannelKey(props.channelId, props.fingerprint)
      if (!res.success) throw createServerError(res, t('Operation failed'))
      return res
    },
    onSuccess: (res) => {
      toast.success(getServerMessage(res) || t('Operation successful'))
      props.onDone()
    },
    onError: (error) => handleServerError(error, t('Operation failed')),
    onSettled: () => props.onActionChange(null),
  })

  let title = t('Resume now?')
  let desc = t(
    'The key works again before the refresh. If it is still over the stop line, it cools down again on its next request.'
  )
  let confirmText = t('Resume now')
  if (props.action === 'reset') {
    title = props.isMultiKey
      ? t("Clear this period's usage?")
      : t("Clear this month's usage?")
    desc = t(
      'Usage goes back to 0 and the key works again right away. The upstream still bills what was really used.'
    )
    confirmText = t('Clear')
  }

  return (
    <ConfirmDialog
      open={props.action !== null}
      onOpenChange={(open) => !open && props.onActionChange(null)}
      title={title}
      desc={desc}
      destructive
      confirmText={confirmText}
      isLoading={mutation.isPending}
      handleConfirm={() => props.action && mutation.mutate(props.action)}
    />
  )
}
