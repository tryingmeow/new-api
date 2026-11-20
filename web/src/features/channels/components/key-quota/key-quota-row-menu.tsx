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
import { Eraser, MoreHorizontal, Pencil, Play } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'

import { MULTI_KEY_STATUS } from '../../constants'
import type { ChannelKeyRow, KeyQuotaConfig } from '../../types'
import { EditKeyDialog } from './edit-key-dialog'
import {
  KeyQuotaActionConfirm,
  type KeyQuotaAction,
} from './key-quota-action-confirm'

type KeyQuotaRowMenuProps = {
  channelId: number
  row: ChannelKeyRow
  channelQuota: KeyQuotaConfig | null
  /** Called after a change so the caller reloads its rows. */
  onChanged: () => void
}

/** Edit, clear this period's usage and resume now, for one key of a multi-key channel. */
export function KeyQuotaRowMenu(props: KeyQuotaRowMenuProps) {
  const { t } = useTranslation()
  const [editOpen, setEditOpen] = useState(false)
  const [action, setAction] = useState<KeyQuotaAction | null>(null)
  const capped = props.row.quota_mode !== 'none'
  const cooling = props.row.status === MULTI_KEY_STATUS.QUOTA_PAUSED

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant='ghost'
              className='data-popup-open:bg-muted flex h-8 w-8 p-0'
            />
          }
        >
          <MoreHorizontal className='h-4 w-4' />
          <span className='sr-only'>{t('Open menu')}</span>
        </DropdownMenuTrigger>
        <DropdownMenuContent align='end' className='w-44'>
          <DropdownMenuItem onClick={() => setEditOpen(true)}>
            {t('Edit')}
            <DropdownMenuShortcut>
              <Pencil size={16} />
            </DropdownMenuShortcut>
          </DropdownMenuItem>
          {capped && (
            <DropdownMenuItem onClick={() => setAction('reset')}>
              {t("Clear this period's usage")}
              <DropdownMenuShortcut>
                <Eraser size={16} />
              </DropdownMenuShortcut>
            </DropdownMenuItem>
          )}
          {cooling && (
            <DropdownMenuItem onClick={() => setAction('resume')}>
              {t('Resume now')}
              <DropdownMenuShortcut>
                <Play size={16} />
              </DropdownMenuShortcut>
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      {editOpen && (
        <EditKeyDialog
          open
          onOpenChange={setEditOpen}
          channelId={props.channelId}
          row={props.row}
          channelQuota={props.channelQuota}
          onSaved={props.onChanged}
        />
      )}

      <KeyQuotaActionConfirm
        channelId={props.channelId}
        fingerprint={props.row.fingerprint}
        isMultiKey
        action={action}
        onActionChange={setAction}
        onDone={props.onChanged}
      />
    </>
  )
}
