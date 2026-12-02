export function parseRechargeFen(amount: string) {
  if (!/^\d+(\.\d{1,2})?$/.test(amount)) return 0
  const n = Math.round(Number(amount) * 100)
  return Number.isSafeInteger(n) && n > 0 ? n : 0
}
