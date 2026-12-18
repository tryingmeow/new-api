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
import { Edit3, Play, Power, RotateCcw, Trash2 } from 'lucide-react'

import { Button } from '@/components/ui/button'

import { MULTI_KEY_STATUS } from '../../constants'
import type { MultiKeyConfirmAction } from '../../types'

type MultiKeyTableRowActionsProps = {
  keyIndex: number
  status: number
  canDelete: boolean
  onAction: (action: MultiKeyConfirmAction) => void
  /** Shows Clear usage while the channel has a usage cap. */
  capped?: boolean
  onEdit?: () => void
}

export function MultiKeyTableRowActions({
  keyIndex,
  status,
  canDelete,
  onAction,
  capped,
  onEdit,
}: MultiKeyTableRowActionsProps) {
  const { t } = useTranslation()
  const isEnabled = status === 1
  const isCooling = status === MULTI_KEY_STATUS.QUOTA_PAUSED

  return (
    <div className='flex justify-end gap-1'>
      {isEnabled && (
        <Button
          variant='outline'
          size='sm'
          className='h-8 w-8 p-0'
          title={t('Disable')}
          onClick={() => onAction({ type: 'disable', keyIndex })}
        >
          <Power className='h-4 w-4' />
        </Button>
      )}
      {isCooling && (
        <Button
          variant='outline'
          size='sm'
          className='h-8 w-8 p-0'
          title={t('Resume now')}
          onClick={() => onAction({ type: 'resume', keyIndex })}
        >
          <Play className='h-4 w-4' />
        </Button>
      )}
      {!isEnabled && !isCooling && (
        <Button
          variant='outline'
          size='sm'
          className='h-8 w-8 p-0'
          title={t('Enable')}
          onClick={() => onAction({ type: 'enable', keyIndex })}
        >
          <Power className='h-4 w-4' />
        </Button>
      )}
      {capped && (
        <Button
          variant='outline'
          size='sm'
          className='h-8 w-8 p-0'
          title={t('Clear usage')}
          onClick={() => onAction({ type: 'reset-usage', keyIndex })}
        >
          <RotateCcw className='h-4 w-4' />
        </Button>
      )}
      {onEdit && (
        <Button variant='outline' size='sm' className='h-8 w-8 p-0' title={t('Edit')} onClick={onEdit}>
          <Edit3 className='h-4 w-4' />
        </Button>
      )}
      <Button
        variant='destructive'
        size='sm'
        className='h-8 w-8 p-0'
        aria-label={t('Delete')}
        onClick={() => {
          if (!canDelete) return
          onAction({ type: 'delete', keyIndex })
        }}
        disabled={!canDelete}
        title={
          canDelete ? t('Delete') : t('No permission to perform this action')
        }
      >
        <Trash2 className='h-4 w-4' />
      </Button>
    </div>
  )
}
