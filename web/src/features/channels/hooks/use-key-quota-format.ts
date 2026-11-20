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

import { toIntlLocale } from '@/i18n/languages'
import { formatQuotaWithCurrency } from '@/lib/currency'

import { formatServerDate } from '../lib/key-quota'
import { useServerUtcOffset } from './use-server-utc-offset'

/** Formats quota units as money; `masked` hides the amount. */
export function useQuotaFormatter(options?: {
  masked?: boolean
  showSymbol?: boolean
}): (quota: number) => string {
  const { i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  return (quota: number) => {
    if (options?.masked) return '••••'
    return formatQuotaWithCurrency(quota, {
      digitsLarge: 2,
      digitsSmall: 2,
      abbreviate: false,
      showSymbol: options?.showSymbol,
      locale,
    })
  }
}

/** Formats a unix timestamp (seconds) as a date in server time. */
export function useServerDateFormatter(): (
  timestamp: number,
  withTime?: boolean
) => string {
  const { i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const utcOffset = useServerUtcOffset()
  return (timestamp: number, withTime?: boolean) =>
    formatServerDate(new Date(timestamp * 1000), utcOffset, locale, withTime)
}
