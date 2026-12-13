// 「×N 顆某屬性能量」那幾招：N 的分佈，以及它跟期望值用的那個平均是不是同一件事。
//
// 這張表最容易出的錯不是算錯，是「算的跟畫面上那個數字不是同一回事」—— 表上列的是
// 全部擲法的分佈、期望值用的卻是付得出這招的條件分佈，兩邊各自正確，合起來自相矛盾，
// 而且沒有人看得出來（兩個數字都很合理）。所以這裡驗的主要是一致性，不是數值本身。
import { describe, it, expect } from 'vitest'
import { payingTypeDistribution, countedEnergyTypes, moveExpectedValue } from './moveExpectedValue'
import { enumerateRolls } from './energyPayment'
import cards from '../data/cards.json'

const die = (convex, concave, singles, duals) => ({
  convexType: convex, concaveType: concave,
  singleSlots: singles.map(type => ({ type })),
  dualSlots: duals.map(types => ({ types }))
})

// 六面：火 / 惡 / 火 / 火 / 火+火 / 火+水 —— 一擲的火量是 1,0,1,1,2,1
const FIRE = () => die('ほのお', 'あく', ['ほのお', 'ほのお'], [['ほのお', 'ほのお'], ['ほのお', 'みず']])

const effectSlots = w => [
  { type: w.waza_effect_type, die: null },
  ...[1, 2, 3].map(i => ({ type: w[`chara_effect_type${i}`], die: w[`chara_die${i}`] }))
].filter(s => s.type)

const toMove = w => ({
  id: w.id, name: w.waza_name, type: w.waza_type, baseDamage: w.waza_damage || 0,
  cost: String(w.waza_energy || '').split(',').map(s => s.trim()).filter(Boolean),
  effectType: w.waza_effect_type, effectValue: w.waza_effect_value || 0,
  chara: effectSlots(w).filter(s => s.die).map(s => ({
    orientations: s.die.split(',').map(x => x.trim()).filter(Boolean),
    type: s.type, value: 0
  }))
})

describe('屬性數量分佈', () => {
  it('沒有費用時就是全部擲法的分佈', () => {
    const rolls = enumerateRolls([FIRE()])
    const d = payingTypeDistribution(rolls, [], 'ほのお')
    expect(d.total).toBe(6)
    // 0 顆 ×1（惡面）、1 顆 ×4、2 顆 ×1（火+火 的雙晶片）
    expect(d.counts).toEqual([1, 4, 1])
    expect(d.mean).toBeCloseTo(6 / 6, 10)
  })

  it('有費用時只數付得出的那些擲法', () => {
    const rolls = enumerateRolls([FIRE(), FIRE()])
    const all = payingTypeDistribution(rolls, [], 'ほのお')
    const paying = payingTypeDistribution(rolls, ['ほのお', 'ほのお', 'ほのお'], 'ほのお')
    expect(all.total).toBe(36)
    // 付得出三顆火的擲法一定至少有三顆火，所以條件分佈的起點比無條件的高
    expect(paying.total).toBeLessThan(all.total)
    expect(paying.counts.slice(0, 3).every(n => n === 0)).toBe(true)
    expect(paying.mean).toBeGreaterThan(all.mean)
  })

  it('次數加總等於樣本數，而平均就是那張表自己的平均', () => {
    const rolls = enumerateRolls([FIRE(), FIRE(), FIRE()])
    const d = payingTypeDistribution(rolls, ['無色', '無色', '無色', '無色'], 'ほのお')
    const sum = d.counts.reduce((a, b) => a + b, 0)
    expect(sum).toBe(d.total)
    const weighted = d.counts.reduce((acc, n, i) => acc + n * i, 0)
    expect(d.mean).toBeCloseTo(weighted / d.total, 10)
  })

  it('一張都付不出來的時候是空的，不是零顆佔百分之百', () => {
    const rolls = enumerateRolls([FIRE()])
    // 一顆骰最多兩顆能量，付不出五顆
    const d = payingTypeDistribution(rolls, ['無色', '無色', '無色', '無色', '無色'], 'ほのお')
    expect(d.total).toBe(0)
    expect(d.mean).toBe(0)
  })
})

describe('哪幾招會數屬性', () => {
  const NAMED = /^(?:DAMAGE_EXTRA_ENE|HEAL_SELF_ENE|MOD_REDUCE_TAKEN_ENE)_(.+)$/

  // 資料走一遍，而不是把當下那五張卡寫死：新套組上架時，漏掉的那幾張正好就是沒有人
  // 記得補測試的那幾張。
  cards.waza.forEach(w => {
    const types = effectSlots(w).map(s => s.type)
    const expected = []
    types.forEach(t => {
      if (t === 'DAMAGE_EXTRA_ENE') { if (!expected.includes(w.waza_type)) expected.push(w.waza_type) }
      const m = NAMED.exec(t || '')
      if (m && !expected.includes(m[1])) expected.push(m[1])
    })
    if (expected.length === 0) return
    it(`${w.chara_name} ${w.waza_name} (${w.id}) 數的是 ${expected.join('、')}`, () => {
      expect(countedEnergyTypes(toMove(w))).toEqual(expected)
    })
  })

  it('不數屬性的招式回空陣列', () => {
    const plain = cards.waza.find(w => effectSlots(w).every(s => s.type !== 'DAMAGE_EXTRA_ENE' && !NAMED.test(s.type || '')))
    expect(countedEnergyTypes(toMove(plain))).toEqual([])
  })
})

describe('表上的平均就是期望值用的那個數', () => {
  // ヒトカゲ フレアストーム：費用五顆無色，角色骰三面「擲出的火 ×10 追加傷害」。
  const w = cards.waza.find(x => x.id === 'STW02-005')
  it('拆開重算期望值，跟引擎算的對得上', () => {
    const mv = toMove(w)
    mv.chara[0].value = 10
    const rolls = enumerateRolls([FIRE(), FIRE(), FIRE()])
    const r = moveExpectedValue(mv, { rolls })
    const d = payingTypeDistribution(rolls, mv.cost, 'ほのお')

    const pHit = mv.chara[0].orientations.length / 6
    const hit = mv.baseDamage + d.mean * 10
    const miss = mv.baseDamage
    const expectedEv = r.pSuccess * (pHit * hit + (1 - pHit) * miss)

    expect(d.total).toBe(r.odds.payable)
    expect(r.ev).toBeCloseTo(expectedEv, 6)
  })
})
