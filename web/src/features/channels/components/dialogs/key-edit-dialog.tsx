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
import { type FormEvent, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { getCurrencyLabel } from '@/lib/currency'
import {
  getEditableQuotaStep,
  parseQuotaFromDollars,
  quotaUnitsToEditableAmount,
} from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'

import { saveChannelKeyMeta } from '../../api'
import { channelsQueryKeys } from '../../lib'
import { KEY_QUOTA_DAYS } from '../../lib/key-quota'
import type { ChannelKeyRow } from '../../types'

type KeyEditDialogProps = {
  channelId: number
  keyRow: ChannelKeyRow | null
  /** Shows the refresh day and amount, which only apply with a usage cap. */
  capped: boolean
  onOpenChange: (open: boolean) => void
}

/** Names one key of a multi-key channel and gives it its own refresh day and amount. */
export function KeyEditDialog(props: KeyEditDialogProps) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const row = props.keyRow
  const [name, setName] = useState(row?.name ?? '')
  // 0 and an empty amount follow the channel.
  const [day, setDay] = useState(String(row?.reset_day || 0))
  const [amount, setAmount] = useState(
    row?.custom_quota
      ? String(quotaUnitsToEditableAmount(row.custom_quota))
      : ''
  )
  const [saving, setSaving] = useState(false)
  const dayItems = [
    { value: '0', label: t('Follow channel') },
    ...KEY_QUOTA_DAYS,
  ]

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault()
    if (!row) return
    const quota = parseQuotaFromDollars(Number(amount) || 0)
    setSaving(true)
    try {
      const result = await saveChannelKeyMeta(props.channelId, {
        fingerprint: row.fingerprint,
        name: name.trim(),
        reset_day: Number(day),
        quota_mode: quota > 0 ? 'custom' : 'inherit',
        monthly_quota: quota > 0 ? quota : undefined,
      })
      if (result.success) {
        toast.success(t('Operation successful'))
        queryClient.invalidateQueries({
          queryKey: channelsQueryKeys.keys(props.channelId),
        })
        props.onOpenChange(false)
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
      open={row !== null}
      onOpenChange={props.onOpenChange}
      title={t('Edit')}
      description={row ? `#${row.index + 1} ${row.preview}` : undefined}
      footer={
        <>
          <Button variant='outline' onClick={() => props.onOpenChange(false)}>
            {t('Cancel')}
          </Button>
          <Button type='submit' form='key-edit-form' disabled={saving}>
            {t('Save')}
          </Button>
        </>
      }
    >
      <form
        id='key-edit-form'
        className='grid gap-4 sm:grid-cols-2'
        onSubmit={handleSubmit}
      >
        <div className='grid gap-2 sm:col-span-2'>
          <Label htmlFor='key-name'>{t('Name')}</Label>
          <Input
            id='key-name'
            maxLength={64}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        {props.capped && (
          <>
            <div className='grid gap-2'>
              <Label htmlFor='key-reset-day'>{t('Refresh day')}</Label>
              <Select
                items={dayItems}
                value={day}
                onValueChange={(value) => value !== null && setDay(value)}
              >
                <SelectTrigger id='key-reset-day' className='w-full'>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent alignItemWithTrigger={false}>
                  <SelectGroup>
                    {dayItems.map((item) => (
                      <SelectItem key={item.value} value={item.value}>
                        {item.label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </div>
            <div className='grid gap-2'>
              <Label htmlFor='key-amount'>
                {t('Amount')} ({getCurrencyLabel()})
              </Label>
              <Input
                id='key-amount'
                type='number'
                min={0}
                step={getEditableQuotaStep()}
                placeholder={t('Follow channel')}
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            </div>
          </>
        )}
      </form>
    </Dialog>
  )
}
