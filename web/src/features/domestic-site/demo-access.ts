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
export const domesticPreviewPath = '/portal/account'

export function isDomesticLocalPreview() {
  const host = typeof window === 'undefined' ? '' : window.location.hostname
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]'
}

const campaignKey = 'domestic-portal.campaigns.v1'
const previewKey = 'domestic-portal.preview.v1'
const awardsKey = 'domestic-portal.awards.v1'
const shopDay = 86_400_000

export type DomesticCampaign = {
  code: string
  name: string
  credit: number
  startsAt: number
  endsAt: number
  paused: boolean
}

type DomesticPreview = { inviteCode: string; credit: number }
type DomesticCampaignAward = { code: string; credit: number; issuedAt: number }

function readLocal<T>(key: string): T | null {
  try {
    const raw = window.localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : null
  } catch {
    return null
  }
}

function sampleCampaigns(now: number): DomesticCampaign[] {
  return [
    {
      code: 'TEST',
      name: '新用户体验活动',
      credit: 3,
      startsAt: now - shopDay,
      endsAt: now + 30 * shopDay,
      paused: false,
    },
    {
      code: 'NEXT',
      name: '下一期体验活动',
      credit: 5,
      startsAt: now + shopDay,
      endsAt: now + 10 * shopDay,
      paused: false,
    },
    {
      code: 'PAST',
      name: '往期体验活动',
      credit: 2,
      startsAt: now - 10 * shopDay,
      endsAt: now - shopDay,
      paused: false,
    },
  ]
}

export function readDomesticCampaigns(): DomesticCampaign[] {
  const campaigns = readLocal<DomesticCampaign[]>(campaignKey)
  if (Array.isArray(campaigns)) return campaigns
  const samples = sampleCampaigns(Date.now())
  writeDomesticCampaigns(samples)
  return samples
}

export function writeDomesticCampaigns(campaigns: DomesticCampaign[]): void {
  window.localStorage.setItem(campaignKey, JSON.stringify(campaigns))
}

export function getDomesticCampaign(
  code: string
): DomesticCampaign | undefined {
  return readDomesticCampaigns().find(
    (item) => item.code === code.trim().toUpperCase()
  )
}

export function domesticCampaignStatus(
  campaign: DomesticCampaign,
  now = Date.now()
): 'pending' | 'active' | 'paused' | 'expired' {
  if (now >= campaign.endsAt) return 'expired'
  if (campaign.paused) return 'paused'
  return now < campaign.startsAt ? 'pending' : 'active'
}

export function getDomesticPreview(): DomesticPreview | null {
  return isDomesticLocalPreview()
    ? readLocal<DomesticPreview>(previewKey)
    : null
}

export function getDomesticCampaignAwards(): DomesticCampaignAward[] {
  return readLocal<DomesticCampaignAward[]>(awardsKey) ?? []
}

export function enterDomesticPreview(inviteCode = ''): void {
  if (!isDomesticLocalPreview()) throw new Error('preview_unavailable')
  if (getDomesticPreview()) return

  const code = inviteCode.trim().toUpperCase()
  if (code && !/^[A-Z0-9]{4}$/.test(code)) throw new Error('invalid_campaign')
  const campaign = code ? getDomesticCampaign(code) : undefined
  if (code && !campaign) throw new Error('invalid_campaign')
  if (campaign && domesticCampaignStatus(campaign) !== 'active') {
    throw new Error('inactive_campaign')
  }

  const credit = campaign?.credit ?? 0
  const preview = { inviteCode: code, credit }
  if (campaign) {
    window.localStorage.setItem(
      awardsKey,
      JSON.stringify([
        ...getDomesticCampaignAwards(),
        { code, credit, issuedAt: Date.now() },
      ])
    )
  }
  window.localStorage.setItem(previewKey, JSON.stringify(preview))
}
