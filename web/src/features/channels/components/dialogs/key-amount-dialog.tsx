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
import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { getCurrencyLabel } from '@/lib/currency'
import {
  formatQuota,
  getEditableQuotaStep,
  parseQuotaFromDollars,
  quotaUnitsToEditableAmount,
} from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'

import { saveChannelKeyMeta } from '../../api'
import { channelsQueryKeys } from '../../lib'
import type { ChannelKeyRow } from '../../types'

type KeyAmountDialogProps = {
  channelId: number
  /** The channel amount, which a key without its own amount follows. */
  channelAmount: number
  keyRow: ChannelKeyRow | null
  onOpenChange: (open: boolean) => void
}

/** Gives one key of a multi-key channel its own amount per period. */
export function KeyAmountDialog({
  channelId,
  channelAmount,
  keyRow,
  onOpenChange,
}: KeyAmountDialogProps) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [amount, setAmount] = useState(() =>
    keyRow?.quota_mode === 'custom' && keyRow.effective_quota
      ? String(quotaUnitsToEditableAmount(keyRow.effective_quota.monthly_quota))
      : ''
  )
  const [saving, setSaving] = useState(false)

  const handleSave = async () => {
    if (!keyRow) return
    // An empty amount lets the key follow the channel again.
    const value = parseQuotaFromDollars(Number.parseFloat(amount) || 0)
    setSaving(true)
    try {
      const result = await saveChannelKeyMeta(channelId, {
        fingerprint: keyRow.fingerprint,
        name: keyRow.name,
        quota_mode: value > 0 ? 'custom' : 'inherit',
        monthly_quota: value > 0 ? value : undefined,
      })
      if (result.success) {
        toast.success(t('Operation successful'))
        queryClient.invalidateQueries({
          queryKey: channelsQueryKeys.keys(channelId),
        })
        onOpenChange(false)
      } else {
        handleServerError(result, t('Operation failed'))
      }
    } catch (error: unknown) {
      handleServerError(error, t('Operation failed'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog
      open={keyRow !== null}
      onOpenChange={onOpenChange}
      title={t('Set amount')}
      description={keyRow ? `#${keyRow.index + 1}` : undefined}
      contentHeight='auto'
      bodyClassName='space-y-2'
      footer={
        <>
          <Button variant='outline' onClick={() => onOpenChange(false)}>
            {t('Cancel')}
          </Button>
          <Button onClick={handleSave} disabled={saving}>
            {t('Save')}
          </Button>
        </>
      }
    >
      <Label htmlFor='key-amount'>
        {t('Amount per period')} ({getCurrencyLabel()})
      </Label>
      <Input
        id='key-amount'
        type='number'
        min={0}
        step={getEditableQuotaStep()}
        placeholder={t('Follow channel ({{amount}})', {
          amount: formatQuota(channelAmount),
        })}
        value={amount}
        onChange={(e) => setAmount(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') handleSave()
        }}
      />
    </Dialog>
  )
}
