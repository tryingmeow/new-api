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
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { Row } from '@tanstack/react-table'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, test, vi } from 'vitest'

import { TooltipProvider } from '@/components/ui/tooltip'
import { api } from '@/lib/api'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import { channelSchema, type Channel } from '../../types'
import { ChannelsProvider } from '../channels-provider'
import { DataTableRowActions } from '../data-table-row-actions'

afterEach(() => {
  vi.restoreAllMocks()
  useAuthStore.getState().auth.reset()
})

function renderRowActions(channel: Record<string, unknown>) {
  useAuthStore
    .getState()
    .auth.setUser({ id: 1, username: 'root', role: ROLE.SUPER_ADMIN })
  const row = {
    original: channelSchema.parse({
      id: 3,
      name: 'Channel',
      type: 1,
      key: '',
      status: 1,
      created_time: 1,
      test_time: 0,
      response_time: 0,
      balance_updated_time: 0,
      ...channel,
    }),
  } as Row<Channel>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ChannelsProvider>
        <TooltipProvider>
          <DataTableRowActions row={row} />
        </TooltipProvider>
      </ChannelsProvider>
    </QueryClientProvider>
  )
}

test('clears the month usage of a capped single-key channel', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({
    data: { success: true, data: { keys: [{ fingerprint: 'fp-0' }] } },
  })
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValue({ data: { success: true } })
  renderRowActions({ key_quota_summary: { enabled: true } })
  const user = userEvent.setup()

  await user.click(screen.getByRole('button', { name: 'Open menu' }))
  expect(
    screen.queryByRole('menuitem', { name: 'Resume now' })
  ).not.toBeInTheDocument()
  await user.click(await screen.findByRole('menuitem', { name: 'Clear usage' }))
  await user.click(await screen.findByRole('button', { name: 'Continue' }))

  await vi.waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      '/api/channel/3/keys/reset_usage',
      { fingerprint: 'fp-0' },
      expect.anything()
    )
  )
})

test('resumes a cooling channel now', async () => {
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValue({ data: { success: true } })
  renderRowActions({ status: 4 })
  const user = userEvent.setup()

  await user.click(screen.getByRole('button', { name: 'Open menu' }))
  expect(
    screen.queryByRole('menuitem', { name: 'Clear usage' })
  ).not.toBeInTheDocument()
  await user.click(await screen.findByRole('menuitem', { name: 'Resume now' }))
  await user.click(await screen.findByRole('button', { name: 'Continue' }))

  await vi.waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      '/api/channel/3/keys/resume_all',
      {},
      expect.anything()
    )
  )
})
