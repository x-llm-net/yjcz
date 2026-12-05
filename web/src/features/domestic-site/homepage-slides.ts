import { api } from '@/lib/api'
import { requireServerSuccess } from '@/lib/server-error-message'

export type HomepageSlide = {
  title: string
  description: string
  image: string
  button: string
  href: string
  model: string
  enabled: boolean
}

export const homepageSlidesKey = ['domestic-homepage-slides']
export const homepageAdminUrl = '/api/domestic/admin/homepage'
export const homepageFeaturedModel = 'deepseek-v4.1-flash'

export async function fetchHomepageSlides(url = '/api/domestic/homepage') {
  const { data } = await api.get<{
    success: boolean
    data: HomepageSlide[] | null
  }>(url, { skipErrorHandler: true })
  return requireServerSuccess(data).data
}
