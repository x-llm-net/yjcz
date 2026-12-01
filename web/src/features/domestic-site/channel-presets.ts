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

import type { Channel } from '@/features/channels/types'

export const domesticChannelPresets = {
  tokenhub: { type: 23, baseURL: 'https://tokenhub.tencentmaas.com' },
  siliconflow: { type: 40, baseURL: 'https://api.siliconflow.cn' },
  bailian: { type: 17, baseURL: 'https://dashscope.aliyuncs.com' },
} as const

export const tokenHubSingaporeURL = 'https://tokenhub-intl.tencentmaas.com'

export type DomesticChannelPreset = keyof typeof domesticChannelPresets

export function getDomesticChannelPreset(
  channel: Channel
): DomesticChannelPreset | undefined {
  if (channel.type === domesticChannelPresets.tokenhub.type) {
    const baseURL = (channel.base_url ?? '').replace(/\/$/, '')
    if (
      baseURL === domesticChannelPresets.tokenhub.baseURL ||
      baseURL === tokenHubSingaporeURL ||
      baseURL === 'https://tokenhub.tencentmaas.cn' ||
      baseURL === 'https://tokenhub-intl.tencentmaas.cn'
    ) {
      return 'tokenhub'
    }
    return undefined
  }
  if (channel.type === domesticChannelPresets.siliconflow.type) {
    return 'siliconflow'
  }
  if (channel.type === domesticChannelPresets.bailian.type) return 'bailian'
}
