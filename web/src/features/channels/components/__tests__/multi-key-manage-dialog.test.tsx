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
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18next from 'i18next'
import { useEffect, useState } from 'react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'
import { api } from '@/lib/api'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import { channelsQueryKeys } from '../../lib'
import { channelSchema, type Channel, type KeyStatus } from '../../types'
import { ChannelsProvider, useChannels } from '../channels-provider'
import { MultiKeyManageDialog } from '../dialogs/multi-key-manage-dialog'

/** The keys endpoint, which gives each key its name and usage. */
function mockKeys(data: object) {
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/channel/7/keys') return { data: { success: true, data } }
    throw new Error(`Unexpected GET ${url}`)
  })
}

beforeEach(() => {
  mockKeys({ is_multi_key: true, quota: null, keys: [] })
})

afterEach(async () => {
  vi.restoreAllMocks()
  useAuthStore.getState().auth.reset()
  await i18next.changeLanguage('en')
})

const multiKeyChannel = {
  id: 7,
  type: 61,
  key: '',
  name: 'Account Live',
  status: 1,
  created_time: 1,
  test_time: 0,
  response_time: 0,
  balance_updated_time: 0,
  channel_info: {
    is_multi_key: true,
    multi_key_size: 2,
    multi_key_polling_index: 0,
    multi_key_mode: 'random',
  },
}

function keyStatusResponse(keys: KeyStatus[]) {
  const count = (status: number) =>
    keys.filter((key) => key.status === status).length
  return {
    data: {
      success: true,
      data: {
        keys,
        total: keys.length,
        page: 1,
        page_size: 10,
        total_pages: 1,
        enabled_count: count(1),
        manual_disabled_count: count(2),
        auto_disabled_count: count(3),
        quota_paused_count: count(4),
      },
    },
  }
}

function OpenDialog(props: { channel: Channel }) {
  const { setCurrentRow } = useChannels()
  useEffect(() => {
    setCurrentRow(props.channel)
  }, [props.channel, setCurrentRow])
  return <MultiKeyManageDialog open onOpenChange={() => {}} />
}

test('translates the disabled reasons the server writes and shows upstream text as written', async () => {
  i18next.addResourceBundle('zhCN', 'translation', {
    'Plugin credential needs a new login': '插件凭证需要重新登录',
  })
  await i18next.changeLanguage('zhCN')
  const upstream = 'upstream said {{bad}}'
  vi.spyOn(api, 'post').mockResolvedValue({
    data: {
      success: true,
      data: {
        keys: [
          {
            index: 0,
            status: 3,
            disabled_time: 1,
            reason: 'Plugin credential needs a new login',
          },
          { index: 1, status: 3, disabled_time: 1, reason: upstream },
        ],
        total: 2,
        page: 1,
        page_size: 10,
        total_pages: 1,
        enabled_count: 0,
        manual_disabled_count: 0,
        auto_disabled_count: 2,
      },
    },
  })
  const channel = channelSchema.parse(multiKeyChannel)

  render(
    <QueryClientProvider client={new QueryClient()}>
      <ChannelsProvider>
        <OpenDialog channel={channel} />
      </ChannelsProvider>
    </QueryClientProvider>
  )

  expect(await screen.findByText('插件凭证需要重新登录')).toBeInTheDocument()
  expect(screen.getByText(upstream)).toBeInTheDocument()
})

/** Opens Manage Keys from inside another dialog, as the channel drawer does. */
function ManageKeysInsideDialog(props: { channel: Channel }) {
  const { setCurrentRow } = useChannels()
  const [editOpen, setEditOpen] = useState(true)
  const [manageOpen, setManageOpen] = useState(false)
  useEffect(() => {
    setCurrentRow(props.channel)
  }, [props.channel, setCurrentRow])
  return (
    <Dialog open={editOpen} onOpenChange={setEditOpen} title='Edit Channel'>
      <Button onClick={() => setManageOpen(true)}>Manage Keys</Button>
      <MultiKeyManageDialog open={manageOpen} onOpenChange={setManageOpen} />
    </Dialog>
  )
}

test('after a key is deleted, Escape closes Manage Keys and not the dialog that opened it', async () => {
  useAuthStore
    .getState()
    .auth.setUser({ id: 1, username: 'root', role: ROLE.SUPER_ADMIN })
  const post = vi.spyOn(api, 'post')
  post
    .mockResolvedValueOnce(
      keyStatusResponse([
        { index: 0, status: 1 },
        { index: 1, status: 1 },
      ])
    )
    .mockResolvedValueOnce({ data: { success: true, message: '' } })
    .mockResolvedValueOnce(keyStatusResponse([{ index: 0, status: 1 }]))
  const queryClient = new QueryClient()
  const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
  const user = userEvent.setup()

  render(
    <QueryClientProvider client={queryClient}>
      <ChannelsProvider>
        <ManageKeysInsideDialog
          channel={channelSchema.parse(multiKeyChannel)}
        />
      </ChannelsProvider>
    </QueryClientProvider>
  )

  await user.click(screen.getByRole('button', { name: 'Manage Keys' }))
  const manage = await screen.findByRole('dialog', {
    name: /Multi-Key Management/,
  })
  const row = await within(manage).findByRole('row', { name: /^#2\s/ })
  await user.click(within(row).getByRole('button', { name: 'Delete' }))
  await user.click(await screen.findByRole('button', { name: 'Continue' }))

  await waitFor(() =>
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  )
  expect(within(manage).queryByText('#2')).not.toBeInTheDocument()
  expect(post).toHaveBeenNthCalledWith(
    2,
    '/api/channel/multi_key/manage',
    { channel_id: 7, action: 'delete_key', key_index: 1 },
    expect.anything()
  )
  // The credential panel in the edit drawer shows the lines that are left.
  expect(invalidate).toHaveBeenCalledWith({
    queryKey: channelsQueryKeys.pluginCredentials(7),
  })
  await waitFor(() =>
    expect(manage.contains(document.activeElement)).toBe(true)
  )

  await user.keyboard('{Escape}')
  await waitFor(() =>
    expect(
      screen.queryByRole('dialog', { name: /Multi-Key Management/ })
    ).not.toBeInTheDocument()
  )
  expect(screen.getByRole('dialog', { name: 'Edit Channel' })).toBeVisible()
})

test('a plugin channel shows each key its own balance', async () => {
  vi.spyOn(api, 'post').mockResolvedValue(
    keyStatusResponse([
      { index: 0, status: 1 },
      { index: 1, status: 1 },
      { index: 2, status: 1 },
    ])
  )
  const channel = channelSchema.parse({
    ...multiKeyChannel,
    channel_info: { ...multiKeyChannel.channel_info, multi_key_size: 3 },
    balance_detail: {
      amount: null,
      currency: 'USD',
      unlimited: false,
      windows: [],
      keys: {
        '0': { amount: 42, currency: 'CNY', unlimited: false, windows: [] },
        '1': {
          amount: null,
          currency: 'USD',
          unlimited: false,
          windows: [{ name: 'Daily', used: 30, limit: 40 }],
          error: 'Key rejected by upstream',
        },
      },
    },
  })

  render(
    <QueryClientProvider client={new QueryClient()}>
      <ChannelsProvider>
        <OpenDialog channel={channel} />
      </ChannelsProvider>
    </QueryClientProvider>
  )

  const first = await screen.findByRole('row', { name: /^#1\s/ })
  expect(within(first).getByText('CN¥42')).toBeInTheDocument()
  const second = screen.getByRole('row', { name: /^#2\s/ })
  expect(within(second).getByText('75% used')).toBeInTheDocument()
  expect(within(second).getByText('Daily: 30 / 40')).toBeInTheDocument()
  expect(
    within(second).getByText('Last error: Key rejected by upstream')
  ).toBeInTheDocument()
  const balanceColumn = screen
    .getAllByRole('columnheader')
    .findIndex((header) => header.textContent === 'Balance')
  const third = screen.getByRole('row', { name: /^#3\s/ })
  expect(within(third).getAllByRole('cell')[balanceColumn]).toHaveTextContent(
    /^-$/
  )
})

/**
 * Opens Manage Keys on a capped channel. Key #1 follows the channel; key #2
 * has its own name, refresh day and amount, and is cooling down.
 */
function renderCappedChannel(amount = 1000) {
  useAuthStore
    .getState()
    .auth.setUser({ id: 1, username: 'root', role: ROLE.SUPER_ADMIN })
  const quota = {
    enabled: true,
    monthly_quota: amount,
    reset_day: 1,
    reset_hour: 0,
    warn_percent: 80,
    stop_percent: 90,
  }
  mockKeys({
    is_multi_key: true,
    quota,
    keys: [
      {
        index: 0,
        fingerprint: 'fp-0',
        preview: 'sk-abc…0000',
        name: '',
        status: 1,
        quota_mode: 'inherit',
        reset_day: 0,
        custom_quota: 0,
        effective_quota: quota,
        used_quota: 100,
        percent: amount ? 10 : null,
        next_reset_at: 0,
      },
      {
        index: 1,
        fingerprint: 'fp-1',
        preview: 'sk-def…1111',
        name: 'Team A',
        status: 4,
        quota_mode: 'custom',
        reset_day: 15,
        custom_quota: 500000,
        effective_quota: { ...quota, monthly_quota: 500000, reset_day: 15 },
        used_quota: 495000,
        percent: 99,
        next_reset_at: 0,
      },
    ],
  })
  const post = vi.spyOn(api, 'post').mockImplementation(async (url) =>
    url === '/api/channel/multi_key/manage'
      ? keyStatusResponse([
          { index: 0, status: 1 },
          { index: 1, status: 4 },
        ])
      : { data: { success: true } }
  )
  const channel = channelSchema.parse({
    ...multiKeyChannel,
    key_quota_summary: { enabled: true, paused_keys: 1 },
  })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ChannelsProvider>
        <OpenDialog channel={channel} />
      </ChannelsProvider>
    </QueryClientProvider>
  )
  return post
}

test('a capped channel lists each key by name with its own refresh day', async () => {
  renderCappedChannel()

  await screen.findByRole('columnheader', { name: 'This period' })
  const first = await screen.findByRole('row', { name: /sk-abc…0000/ })
  expect(within(first).getByText('Follow channel')).toBeInTheDocument()
  const second = screen.getByRole('row', { name: /Team A/ })
  expect(within(second).getByText('sk-def…1111')).toBeInTheDocument()
  expect(within(second).getByText('15')).toBeInTheDocument()
})

test('a capped channel resumes a cooling key by its fingerprint', async () => {
  const post = renderCappedChannel()
  const user = userEvent.setup()

  await screen.findByRole('columnheader', { name: 'This period' })
  expect(
    screen.getByRole('button', { name: 'Resume all cooling' })
  ).toBeInTheDocument()
  const row = await screen.findByRole('row', { name: /Team A/ })
  expect(within(row).getByText('Cooling down')).toBeInTheDocument()
  await user.click(within(row).getByRole('button', { name: 'Resume now' }))
  await user.click(await screen.findByRole('button', { name: 'Continue' }))

  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      '/api/channel/7/keys/resume',
      { fingerprint: 'fp-1' },
      expect.anything()
    )
  )
})

test('a channel capped without an amount shows each key only its usage', async () => {
  renderCappedChannel(0)

  await screen.findByRole('columnheader', { name: 'This period' })
  const period = screen
    .getAllByRole('columnheader')
    .findIndex((header) => header.textContent === 'This period')
  const row = await screen.findByRole('row', { name: /sk-abc…0000/ })
  const cell = within(row).getAllByRole('cell')[period]
  expect(cell).not.toHaveTextContent('-')
  expect(cell).not.toHaveTextContent('/')
})

test('renaming a key saves it with the refresh day and amount it already has', async () => {
  const post = renderCappedChannel()
  const user = userEvent.setup()

  const row = await screen.findByRole('row', { name: /Team A/ })
  await user.click(within(row).getByRole('button', { name: 'Edit' }))
  const dialog = await screen.findByRole('dialog', { name: 'Edit' })
  const name = within(dialog).getByLabelText('Name')
  await user.clear(name)
  await user.type(name, 'Team B')
  await user.click(within(dialog).getByRole('button', { name: 'Save' }))

  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      '/api/channel/7/keys/meta',
      {
        fingerprint: 'fp-1',
        name: 'Team B',
        reset_day: 15,
        quota_mode: 'custom',
        monthly_quota: 500000,
      },
      expect.anything()
    )
  )
})

test('a key amount left empty follows the channel again', async () => {
  const post = renderCappedChannel()
  const user = userEvent.setup()

  const row = await screen.findByRole('row', { name: /Team A/ })
  await user.click(within(row).getByRole('button', { name: 'Edit' }))
  const dialog = await screen.findByRole('dialog', { name: 'Edit' })
  await user.clear(within(dialog).getByLabelText(/^Amount/))
  await user.click(within(dialog).getByRole('button', { name: 'Save' }))

  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      '/api/channel/7/keys/meta',
      {
        fingerprint: 'fp-1',
        name: 'Team A',
        reset_day: 15,
        quota_mode: 'inherit',
        monthly_quota: undefined,
      },
      expect.anything()
    )
  )
})
