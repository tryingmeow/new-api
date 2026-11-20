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
import { Loader2 } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'
import { Field, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { getCurrencyLabel } from '@/lib/currency'
import { handleServerError } from '@/lib/handle-server-error'
import { createServerError } from '@/lib/server-error-message'

import { saveChannelKeyMeta } from '../../api'
import { useQuotaFormatter } from '../../hooks/use-key-quota-format'
import type { ChannelKeyRow, KeyQuotaConfig } from '../../types'
import { MonthlyQuotaInput } from './key-quota-fields'

type EditKeyDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  channelId: number
  row: ChannelKeyRow
  /** The channel's cap, which a key follows unless set separately. */
  channelQuota: KeyQuotaConfig | null
  onSaved: () => void
}

type QuotaMode = 'inherit' | 'custom'

/** Name and quota of one key of a multi-key channel. */
export function EditKeyDialog(props: EditKeyDialogProps) {
  const { t } = useTranslation()
  const formatQuota = useQuotaFormatter()
  const customQuota = props.row.custom_quota ?? 0
  const [name, setName] = useState(props.row.name ?? '')
  // The stored mode and amount are sent back even while the controls are
  // hidden, because a save without them drops the key's own amount.
  const [mode, setMode] = useState<QuotaMode>(
    customQuota > 0 ? 'custom' : 'inherit'
  )
  const [amount, setAmount] = useState(customQuota)
  const [showErrors, setShowErrors] = useState(false)
  const channelCapped = props.channelQuota?.enabled === true
  const amountInvalid = mode === 'custom' && !(amount > 0)

  const mutation = useMutation({
    mutationFn: async () => {
      const res = await saveChannelKeyMeta(props.channelId, {
        fingerprint: props.row.fingerprint,
        name: name.trim(),
        quota_mode: mode,
        monthly_quota: mode === 'custom' ? amount : undefined,
      })
      if (!res.success) throw createServerError(res, t('Failed to save key'))
      return res
    },
    onSuccess: () => {
      toast.success(t('Key saved'))
      props.onSaved()
      props.onOpenChange(false)
    },
    onError: (error) => handleServerError(error, t('Failed to save key')),
  })

  const handleSave = () => {
    if (amountInvalid) {
      setShowErrors(true)
      return
    }
    mutation.mutate()
  }

  const modeOptions: { value: QuotaMode; label: string }[] = [
    {
      value: 'inherit',
      label: t('Follow channel ({{amount}})', {
        amount: formatQuota(props.channelQuota?.monthly_quota ?? 0),
      }),
    },
    { value: 'custom', label: t('Set separately') },
  ]
  const amountError = showErrors && amountInvalid

  return (
    <Dialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      title={t('Edit key')}
      description={props.row.preview}
      descriptionClassName='font-mono'
      contentClassName='max-h-[min(90dvh,var(--dialog-available-height))] max-w-lg'
      contentHeight='auto'
      bodyClassName='space-y-5'
      footer={
        <>
          <Button variant='outline' onClick={() => props.onOpenChange(false)}>
            {t('Cancel')}
          </Button>
          <Button onClick={handleSave} disabled={mutation.isPending}>
            {mutation.isPending && (
              <Loader2 className='mr-2 h-4 w-4 animate-spin' />
            )}
            {t('Save Changes')}
          </Button>
        </>
      }
    >
      <Field>
        <FieldLabel htmlFor='edit-key-name'>{t('Key name')}</FieldLabel>
        <Input
          id='edit-key-name'
          value={name}
          maxLength={64}
          placeholder={t('Optional, e.g. card ending 1234')}
          onChange={(e) => setName(e.target.value)}
        />
      </Field>

      {channelCapped ? (
        <div className='space-y-3'>
          <Label id='edit-key-quota-mode'>{t('Quota cap')}</Label>
          <RadioGroup
            aria-labelledby='edit-key-quota-mode'
            value={mode}
            onValueChange={(value) => setMode(value as QuotaMode)}
            className='grid gap-2 sm:grid-cols-2'
          >
            {modeOptions.map((option) => (
              <Label
                key={option.value}
                htmlFor={`edit-key-mode-${option.value}`}
                className='hover:bg-muted/30 flex cursor-pointer items-center gap-3 rounded-lg border px-4 py-3 font-normal'
              >
                <RadioGroupItem
                  id={`edit-key-mode-${option.value}`}
                  value={option.value}
                />
                {option.label}
              </Label>
            ))}
          </RadioGroup>
          {mode === 'custom' && (
            <Field>
              <FieldLabel htmlFor='edit-key-amount'>
                {t('Quota per period ({{currency}})', {
                  currency: getCurrencyLabel(),
                })}
              </FieldLabel>
              <MonthlyQuotaInput
                id='edit-key-amount'
                value={amount}
                disabled={mutation.isPending}
                invalid={amountError}
                describedBy={amountError ? 'edit-key-amount-error' : undefined}
                onChange={setAmount}
              />
              {amountError && (
                <FieldError id='edit-key-amount-error'>
                  {t('Quota must be greater than 0')}
                </FieldError>
              )}
            </Field>
          )}
        </div>
      ) : (
        <p className='text-muted-foreground text-sm'>
          {t('The channel quota cap is off')}
        </p>
      )}
    </Dialog>
  )
}
