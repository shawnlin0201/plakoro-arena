/*
 * 指定屬性組合的查詢。
 *
 * 這個功能最容易悄悄壞掉的地方不是算錯，是語意跑掉：查「火3」如果變成「剛好三個火」，
 * 數字看起來依然合理（只是小一點），但它回答的已經不是玩家問的問題 —— 一招要三個火，
 * 擲出四個火一樣付得起。所以下面有一半的測試在驗「以上」而不是驗某個數值。
 */
import { describe, expect, it } from 'vitest'
import { countMatchingCombos, isQueryEmpty, maxOf, queryToCost } from './typeQuery'
import { COLORLESS, enumerateRolls, payableCount } from './energyPayment'

const FIRE = 'ほのお'
const FIGHT = 'かくとう'
const WATER = 'みず'

/** 直接寫出來的組合表，欄位形狀跟畫面上那張一樣：{ types, counts: [每組骰的擲法數] }。 */
const combo = (types, ...counts) => ({ types, counts })

describe('queryToCost', () => {
  it('把每種屬性的個數攤平成費用清單', () => {
    expect(queryToCost({ [FIRE]: 1, [FIGHT]: 2 })).toEqual([FIRE, FIGHT, FIGHT])
  })

  it('個數 0 的屬性不會留下空位', () => {
    expect(queryToCost({ [FIRE]: 0, [FIGHT]: 1 })).toEqual([FIGHT])
  })

  it('無色接在指定顏色後面', () => {
    expect(queryToCost({ [FIRE]: 1 }, 2)).toEqual([FIRE, COLORLESS, COLORLESS])
  })
})

describe('isQueryEmpty', () => {
  it('什麼都沒點就是空的', () => {
    expect(isQueryEmpty({})).toBe(true)
    expect(isQueryEmpty({ [FIRE]: 0 }, 0)).toBe(true)
  })

  it('只點了無色也算有問', () => {
    expect(isQueryEmpty({}, 1)).toBe(false)
  })
})

describe('countMatchingCombos', () => {
  const combos = [
    combo([FIRE], 10, 1),
    combo([FIRE, FIRE], 20, 2),
    combo([FIRE, FIRE, FIRE], 30, 3),
    combo([FIRE, FIGHT], 40, 4),
    combo([FIRE, FIGHT, FIGHT], 50, 5),
    combo([WATER], 60, 6)
  ]

  it('查「火1鬥2」只數得到同時滿足兩邊的那幾列', () => {
    const cost = queryToCost({ [FIRE]: 1, [FIGHT]: 2 })
    expect(countMatchingCombos(combos, cost, 0)).toBe(50)
  })

  it('是「以上」不是「剛好」—— 查火2，三個火的那列也算進去', () => {
    const cost = queryToCost({ [FIRE]: 2 })
    expect(countMatchingCombos(combos, cost, 0)).toBe(20 + 30)
  })

  it('數的是指定那一組骰的次數', () => {
    const cost = queryToCost({ [FIRE]: 2 })
    expect(countMatchingCombos(combos, cost, 1)).toBe(2 + 3)
  })

  it('無色吃的是扣掉指定顏色之後剩下的能量', () => {
    // 火1＋無色1：火火、火鬥、火鬥鬥、火火火 都付得起；只有一個火的那列不行。
    const cost = queryToCost({ [FIRE]: 1 }, 1)
    expect(countMatchingCombos(combos, cost, 0)).toBe(20 + 30 + 40 + 50)
  })

  it('空查詢回 0，不是全部', () => {
    expect(countMatchingCombos(combos, [], 0)).toBe(0)
  })
})

describe('maxOf', () => {
  const combos = [combo([FIRE], 1), combo([FIRE, FIRE, FIGHT], 1), combo([WATER], 1)]

  it('某屬性最多擲得出幾個', () => {
    expect(maxOf(combos, FIRE)).toBe(2)
    expect(maxOf(combos, FIGHT)).toBe(1)
  })

  it('骰組上沒有的屬性是 0', () => {
    expect(maxOf(combos, 'はがね')).toBe(0)
  })

  it('無色問的是總能量上限', () => {
    expect(maxOf(combos, COLORLESS)).toBe(3)
  })
})

/*
 * 跟窮舉對答案。
 *
 * 查詢是在「相異組合＋各自幾種擲法」那張壓縮過的表上加總的，窮舉則是一條一條走完 6^n。
 * 兩者算出來必須一樣 —— 壓縮那一步要是把某個組合的次數算錯，整張機率表跟這個查詢會
 * 一起錯，而且錯得一致，光看畫面分辨不出來。
 */
describe('跟窮舉算出來的一致', () => {
  const die = (convex, concave, singles, duals) => ({
    convexType: convex, concaveType: concave,
    singleSlots: singles.map(type => ({ type })),
    dualSlots: duals.map(types => ({ types }))
  })
  // 六面：火 / 鬥 / 火 / 水 / 火+鬥 / 火+水
  const mixed = () => die(FIRE, FIGHT, [FIRE, WATER], [[FIRE, FIGHT], [FIRE, WATER]])
  const dice = [mixed(), mixed(), mixed()]

  /** 把窮舉結果壓成畫面上那張表的形狀。 */
  function combosFromRolls(rolls) {
    const byKey = new Map()
    rolls.forEach(types => {
      const sorted = [...types].sort()
      const key = sorted.join(',')
      const hit = byKey.get(key)
      if (hit) hit.counts[0] += 1
      else byKey.set(key, { types: sorted, counts: [1] })
    })
    return [...byKey.values()]
  }

  const rolls = enumerateRolls(dice)
  const combos = combosFromRolls(rolls)

  it('壓縮過的表總數等於 6^n', () => {
    expect(rolls.length).toBe(6 ** 3)
    expect(combos.reduce((a, c) => a + c.counts[0], 0)).toBe(6 ** 3)
  })

  it.each([
    [{ [FIRE]: 1 }, 0],
    [{ [FIRE]: 1, [FIGHT]: 2 }, 0],
    [{ [FIRE]: 3 }, 0],
    [{ [FIGHT]: 1, [WATER]: 1 }, 0],
    [{ [FIRE]: 2 }, 2]
  ])('查 %o（無色 %i）跟 payableCount 同一個數字', (counts, colorless) => {
    const cost = queryToCost(counts, colorless)
    expect(countMatchingCombos(combos, cost, 0)).toBe(payableCount(rolls, cost).payable)
  })
})
