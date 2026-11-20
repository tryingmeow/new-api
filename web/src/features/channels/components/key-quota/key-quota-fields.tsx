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
import { useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'

import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from '@/components/ui/input-group'
import { Switch } from '@/components/ui/switch'
import { getCurrencyLabel } from '@/lib/currency'
import {
  getEditableQuotaStep,
  parseQuotaFromDollars,
  quotaUnitsToEditableAmount,
} from '@/lib/format'

import { useServerDateFormatter } from '../../hooks/use-key-quota-format'
import { useServerUtcOffset } from '../../hooks/use-server-utc-offset'
import { computeNextReset, type KeyQuotaField } from '../../lib/key-quota'
import type { KeyQuotaConfig } from '../../types'

type KeyQuotaFieldsProps = {
  value: KeyQuotaConfig
  onChange: (value: KeyQuotaConfig) => void
  /** The amount is per key and per period on a multi-key channel. */
  isMultiKey: boolean
  /** i18n keys of the fields' errors. */
  errors?: Partial<Record<KeyQuotaField, string | undefined>>
  disabled?: boolean
}

/** A money amount edited in the display currency and stored in quota units. */
export function MonthlyQuotaInput(props: {
  id: string
  value: number
  onChange: (quota: number) => void
  disabled?: boolean
  invalid: boolean
  describedBy?: string
}) {
  const toText = (quota: number) =>
    quota > 0 ? String(quotaUnitsToEditableAmount(quota)) : ''
  const [text, setText] = useState(() => toText(props.value))
  const [editing, setEditing] = useState(false)

  useEffect(() => {
    if (!editing) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setText(toText(props.value))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.value, editing])

  return (
    <Input
      id={props.id}
      type='number'
      inputMode='decimal'
      min={0}
      step={getEditableQuotaStep()}
      value={text}
      disabled={props.disabled}
      aria-invalid={props.invalid || undefined}
      aria-describedby={props.describedBy}
      onFocus={() => setEditing(true)}
      onBlur={() => setEditing(false)}
      onChange={(e) => {
        setText(e.target.value)
        const amount = Number.parseFloat(e.target.value)
        props.onChange(
          Number.isFinite(amount) ? parseQuotaFromDollars(amount) : 0
        )
      }}
    />
  )
}

function SuffixedIntegerInput(props: {
  id?: string
  value: number
  min: number
  max: number
  suffix: string
  onChange: (value: number) => void
  disabled?: boolean
  invalid: boolean
  describedBy?: string
  ariaLabel?: string
}) {
  return (
    <InputGroup>
      <InputGroupInput
        id={props.id}
        type='number'
        inputMode='numeric'
        min={props.min}
        max={props.max}
        step={1}
        value={props.value}
        disabled={props.disabled}
        aria-label={props.ariaLabel}
        aria-invalid={props.invalid || undefined}
        aria-describedby={props.describedBy}
        onChange={(e) => {
          const parsed = Number.parseInt(e.target.value, 10)
          props.onChange(Number.isFinite(parsed) ? parsed : 0)
        }}
      />
      <InputGroupAddon align='inline-end'>
        <InputGroupText>{props.suffix}</InputGroupText>
      </InputGroupAddon>
    </InputGroup>
  )
}

/** The quota cap: switch, amount, refresh time and the warn/stop lines. */
export function KeyQuotaFields(props: KeyQuotaFieldsProps) {
  const { t } = useTranslation()
  const baseId = useId()
  const formatDate = useServerDateFormatter()
  const utcOffset = useServerUtcOffset()
  const value = props.value
  const set = <K extends KeyQuotaField>(field: K, next: KeyQuotaConfig[K]) =>
    props.onChange({ ...value, [field]: next })
  const error = (field: KeyQuotaField) => props.errors?.[field]
  const errorId = (field: KeyQuotaField) =>
    error(field) ? `${baseId}-${field}-error` : undefined
  const renderError = (field: KeyQuotaField) => {
    const message = error(field)
    if (!message) return null
    return <FieldError id={errorId(field)}>{t(message)}</FieldError>
  }

  const switchRow = (
    <Field orientation='horizontal' className='justify-between'>
      <div className='space-y-0.5'>
        <FieldLabel htmlFor={`${baseId}-enabled`}>
          {t('Enable quota cap')}
        </FieldLabel>
        <FieldDescription>
          {t('Cools down at the stop line and comes back on the refresh day')}
        </FieldDescription>
      </div>
      <Switch
        id={`${baseId}-enabled`}
        checked={value.enabled}
        disabled={props.disabled}
        onCheckedChange={(checked) => set('enabled', checked)}
      />
    </Field>
  )
  if (!value.enabled) return switchRow

  const currency = getCurrencyLabel()
  const validTime =
    value.reset_day >= 1 &&
    value.reset_day <= 31 &&
    value.reset_hour >= 0 &&
    value.reset_hour <= 23
  const nextReset = validTime
    ? computeNextReset(value.reset_day, value.reset_hour, utcOffset)
    : null
  const timeDescId = `${baseId}-next-reset`
  const timeDescribedBy =
    [timeDescId, errorId('reset_day'), errorId('reset_hour')]
      .filter(Boolean)
      .join(' ') || undefined

  return (
    <div className='space-y-4'>
      {switchRow}

      <div className='grid gap-4 sm:grid-cols-2'>
        <Field>
          <FieldLabel htmlFor={`${baseId}-monthly_quota`}>
            {props.isMultiKey
              ? t('Quota per key per period ({{currency}})', { currency })
              : t('Monthly quota ({{currency}})', { currency })}
          </FieldLabel>
          <MonthlyQuotaInput
            id={`${baseId}-monthly_quota`}
            value={value.monthly_quota}
            disabled={props.disabled}
            invalid={Boolean(error('monthly_quota'))}
            describedBy={errorId('monthly_quota')}
            onChange={(quota) => set('monthly_quota', quota)}
          />
          {renderError('monthly_quota')}
        </Field>

        <Field aria-labelledby={`${baseId}-time-label`}>
          <FieldLabel id={`${baseId}-time-label`}>
            {t('Refresh time')}
          </FieldLabel>
          <div className='grid grid-cols-2 gap-2'>
            <SuffixedIntegerInput
              value={value.reset_day}
              min={1}
              max={31}
              suffix={t('day of the month')}
              ariaLabel={t('day of the month')}
              disabled={props.disabled}
              invalid={Boolean(error('reset_day'))}
              describedBy={timeDescribedBy}
              onChange={(day) => set('reset_day', day)}
            />
            <SuffixedIntegerInput
              value={value.reset_hour}
              min={0}
              max={23}
              suffix={t("o'clock")}
              ariaLabel={t("o'clock")}
              disabled={props.disabled}
              invalid={Boolean(error('reset_hour'))}
              describedBy={timeDescribedBy}
              onChange={(hour) => set('reset_hour', hour)}
            />
          </div>
          {nextReset && (
            <FieldDescription id={timeDescId}>
              {t('Next refresh {{time}}', {
                time: formatDate(nextReset.getTime() / 1000, true),
              })}
            </FieldDescription>
          )}
          {renderError('reset_day')}
          {renderError('reset_hour')}
        </Field>

        <Field>
          <FieldLabel htmlFor={`${baseId}-warn_percent`}>
            {t('Warning line')}
          </FieldLabel>
          <SuffixedIntegerInput
            id={`${baseId}-warn_percent`}
            value={value.warn_percent}
            min={1}
            max={99}
            suffix='%'
            disabled={props.disabled}
            invalid={Boolean(error('warn_percent'))}
            describedBy={errorId('warn_percent')}
            onChange={(percent) => set('warn_percent', percent)}
          />
          {renderError('warn_percent')}
        </Field>

        <Field>
          <FieldLabel htmlFor={`${baseId}-stop_percent`}>
            {t('Stop line')}
          </FieldLabel>
          <SuffixedIntegerInput
            id={`${baseId}-stop_percent`}
            value={value.stop_percent}
            min={1}
            max={100}
            suffix='%'
            disabled={props.disabled}
            invalid={Boolean(error('stop_percent'))}
            describedBy={errorId('stop_percent')}
            onChange={(percent) => set('stop_percent', percent)}
          />
          {renderError('stop_percent')}
        </Field>
      </div>
    </div>
  )
}
