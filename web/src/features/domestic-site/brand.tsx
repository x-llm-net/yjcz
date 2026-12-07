export const domesticBrandName = '光年以内'
export const domesticBrandMark = '/yunjichuangzhi-mark.png'

export function DomesticBrand() {
  return (
    <>
      <img
        className='domestic-mark'
        src={domesticBrandMark}
        alt=''
        width={36}
        height={24}
      />
      <span>{domesticBrandName}</span>
    </>
  )
}
