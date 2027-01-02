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

import { CHANNEL_TYPE_NEW_API } from '@/features/channels/constants'
import { CHANNEL_TYPE_ADVANCED_CUSTOM } from '@/features/channels/lib/advanced-custom'
import type { Channel } from '@/features/channels/types'

type ChannelPreset = {
  label: string
  type: number
  baseURL: string
  fetchModels?: boolean
  matchBaseURL?: boolean
  keyPrompt?: string
}

export const domesticChannelPresets = {
  tokenhub: {
    label: 'Tencent TokenHub',
    type: 23,
    baseURL: 'https://tokenhub.tencentmaas.com',
  },
  xllm: {
    label: 'x-llm',
    type: CHANNEL_TYPE_NEW_API,
    baseURL: 'https://x-llm.net',
    matchBaseURL: true,
  },
  siliconflow: {
    label: 'SiliconFlow',
    type: 40,
    baseURL: 'https://api.siliconflow.cn',
  },
  bailian: {
    label: 'Ali',
    type: 17,
    baseURL: 'https://dashscope.aliyuncs.com',
  },
  ark: {
    label: 'VolcEngine',
    type: 45,
    baseURL: 'https://ark.cn-beijing.volces.com',
  },
  qianfan: {
    label: 'Baidu Qianfan',
    type: 46,
    baseURL: 'https://qianfan.baidubce.com',
    fetchModels: false,
  },
  huawei: {
    label: 'Huawei Cloud MaaS',
    type: 1,
    baseURL: 'https://api.modelarts-maas.com/openai',
    matchBaseURL: true,
  },
  deepseek: {
    label: 'DeepSeek',
    type: 43,
    baseURL: 'https://api.deepseek.com',
  },
  zhipu: { label: 'Zhipu GLM', type: 26, baseURL: 'https://open.bigmodel.cn' },
  moonshot: {
    label: 'Moonshot AI',
    type: 25,
    baseURL: 'https://api.moonshot.cn',
  },
  minimax: {
    label: 'MiniMax',
    type: 35,
    baseURL: 'https://api.minimax.chat',
    fetchModels: false,
  },
  stepfun: {
    label: 'StepFun',
    type: 1,
    baseURL: 'https://api.stepfun.com',
    matchBaseURL: true,
  },
  spark: {
    label: 'iFlytek Spark',
    type: 1,
    baseURL: 'https://spark-api-open.xf-yun.com',
    fetchModels: false,
    matchBaseURL: true,
    keyPrompt: 'Enter Spark APIPassword',
  },
  gateway: {
    label: 'Compatible Gateway',
    type: CHANNEL_TYPE_NEW_API,
    baseURL: '',
  },
  custom: {
    label: 'Custom connection',
    type: CHANNEL_TYPE_ADVANCED_CUSTOM,
    baseURL: '',
  },
} satisfies Record<string, ChannelPreset>

export const tokenHubSingaporeURL = 'https://tokenhub-intl.tencentmaas.com'

export type DomesticChannelPreset = keyof typeof domesticChannelPresets

export const domesticChannelOptions = Object.keys(
  domesticChannelPresets
) as DomesticChannelPreset[]

export const domesticChannelFilterOptions = domesticChannelOptions
  .filter((preset) => {
    const config: ChannelPreset = domesticChannelPresets[preset]
    return preset !== 'gateway' && !config.matchBaseURL
  })
  .map((preset) => ({
    value: domesticChannelPresets[preset].type,
    label:
      preset === 'tokenhub' ? 'Tencent' : domesticChannelPresets[preset].label,
  }))

export function getDomesticChannelPreset(
  channel: Channel
): DomesticChannelPreset | undefined {
  const baseURL = (channel.base_url ?? '').replace(/\/$/, '')
  if (channel.type === domesticChannelPresets.tokenhub.type) {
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

  return domesticChannelOptions.find((preset) => {
    const config: ChannelPreset = domesticChannelPresets[preset]
    return (
      channel.type === config.type &&
      (!config.matchBaseURL || baseURL === config.baseURL)
    )
  })
}
