import { describe, it, expect } from 'vitest'
import { planAlternatives, planPurchase, planWithUpcoming, requiredParts, totalPieces, unbuyableParts } from './dicePartsPlan'
import { shortfall } from './dicePartsPlan'
import { LINE_KEYS, buyStep, categoriesOfLines, productParts } from '../data/productParts'

// 寫死日期，否則「哪些商品上市了」會跟著今天跑，測試就會在某一天自己變色。
const AS_OF = new Date('2026-12-31')

const emptyGap = () => ({ convex: {}, concave: {}, single: {}, dual: {}, convexAny: 0, concaveAny: 0 })
const gapOf = patch => ({ ...emptyGap(), ...patch })

const categoriesIn = plan => [...new Set(plan.boxes.map(b => b.product.category))]

describe('購買規劃的商品線限定', () => {
  it('全部勾選等於沒有限制', () => {
    expect(categoriesOfLines(LINE_KEYS)).toBeNull()
    expect(categoriesOfLines([])).toBeNull()
    expect(categoriesOfLines(null)).toBeNull()
  })

  // 不限制時，最便宜的答案本來就會用到探險盒 —— 下面幾條「限定之後不一樣」才有對照組。
  it('不限制時會用到探險盒', () => {
    const gap = gapOf({ single: { くさ: 2 }, dual: { 'くさ+くさ': 1 } })
    const plan = planPurchase(gap, { asOf: AS_OF })
    expect(plan.complete).toBe(true)
    expect(categoriesIn(plan)).toEqual(['expedition01'])
  })

  it('只勾啟程時，答案裡只會有啟程套組', () => {
    const gap = gapOf({ single: { くさ: 2 }, dual: { 'くさ+くさ': 1 } })
    const plan = planPurchase(gap, { asOf: AS_OF, categories: categoriesOfLines(['starter']) })
    expect(plan.complete).toBe(true)
    expect(categoriesIn(plan)).toEqual(['starter'])
  })

  it('只勾探險時，答案裡只會有探險盒', () => {
    const gap = gapOf({ single: { くさ: 2 }, dual: { 'くさ+くさ': 1 } })
    const plan = planPurchase(gap, { asOf: AS_OF, categories: categoriesOfLines(['expedition']) })
    expect(plan.complete).toBe(true)
    categoriesIn(plan).forEach(c => expect(c.startsWith('expedition')).toBe(true))
  })

  // 探險盒整條線都沒有半骰（只有角色＋晶片），所以限定到它就一定湊不齊固定面。
  it('限定到湊不齊時會誠實說湊不齊，並給出放寬後的答案', () => {
    const gap = gapOf({ convex: { くさ: 1 } })
    const categories = categoriesOfLines(['expedition'])
    const plans = planWithUpcoming(gap, { asOf: AS_OF, categories })

    expect(plans.now.complete).toBe(false)
    expect(plans.unrestricted).not.toBeNull()
    expect(plans.unrestricted.complete).toBe(true)
  })

  // 便宜的答案被限定擋掉時也要講 —— 湊得齊但多花錢，玩家有權知道。
  it('限定之後變貴時也會報出不限定的盒數', () => {
    const gap = gapOf({ single: { くさ: 2 }, dual: { 'くさ+くさ': 1 } })
    const plans = planWithUpcoming(gap, { asOf: AS_OF, categories: categoriesOfLines(['starter']) })

    expect(plans.now.complete).toBe(true)
    expect(plans.unrestricted).not.toBeNull()
    expect(plans.unrestricted.totalJpy).toBeLessThan(plans.now.totalJpy)
  })

  it('沒有限定時不會報放寬的答案', () => {
    const gap = gapOf({ single: { くさ: 2 }, dual: { 'くさ+くさ': 1 } })
    expect(planWithUpcoming(gap, { asOf: AS_OF }).unrestricted).toBeNull()
  })

  // 「這個分類買不到」跟「根本沒有商品在賣」是兩件事，畫面上也是兩句不同的話。
  it('unbuyableParts 吃得到商品線限定', () => {
    const gap = gapOf({ convex: { くさ: 1 } })
    const everywhere = unbuyableParts(gap, productParts, AS_OF)
    const inExpedition = unbuyableParts(gap, productParts, AS_OF, categoriesOfLines(['expedition']))

    expect(everywhere.convex.くさ).toBeUndefined()
    expect(inExpedition.convex.くさ).toBe(1)
  })
})


describe('問號面（任意）', () => {
  const die = extra => ({
    convexType: 'くさ', concaveType: 'あく',
    singleSlots: [{ kind: 'single', type: 'くさ' }, { kind: 'single', type: 'くさ' }],
    dualSlots: [{ kind: 'dual', types: ['くさ', 'くさ'] }, { kind: 'dual', types: ['くさ', 'くさ'] }],
    ...extra
  })

  it('一顆骰永遠是六件，標成任意也一樣', () => {
    expect(totalPieces(requiredParts([die()]))).toBe(6)
    expect(totalPieces(requiredParts([die({ convexAny: true })]))).toBe(6)
  })

  it('任意面進的是萬用計數，不是指定零件', () => {
    const need = requiredParts([die({
      convexAny: true,
      singleSlots: [{ kind: 'single', any: true }, { kind: 'single', type: 'くさ' }],
      dualSlots: [{ kind: 'dual', any: true }, { kind: 'dual', types: ['くさ', 'くさ'] }]
    })])
    expect(need.convexAny).toBe(1)
    expect(need.singleAny).toBe(1)
    expect(need.dualAny).toBe(1)
    expect(need.convex).toEqual({})
    expect(need.single).toEqual({ くさ: 1 })
    expect(need.dual).toEqual({ 'くさ+くさ': 1 })
  })

  // 問號的用處就在這裡：指定得越少，湊齊越便宜。
  it('標成任意只會讓答案更便宜或一樣，不會更貴', () => {
    const pinned = planPurchase(shortfall(requiredParts([die(), die(), die()]), {}), { asOf: AS_OF })
    const loose = planPurchase(shortfall(requiredParts([
      die({ dualSlots: [{ kind: 'dual', any: true }, { kind: 'dual', any: true }] }),
      die({ dualSlots: [{ kind: 'dual', any: true }, { kind: 'dual', any: true }] }),
      die({ dualSlots: [{ kind: 'dual', any: true }, { kind: 'dual', any: true }] })
    ]), {}), { asOf: AS_OF })
    expect(loose.complete).toBe(true)
    expect(loose.totalJpy).toBeLessThanOrEqual(pinned.totalJpy)
  })

  // 探險盒整條線沒有半骰，所以連「隨便一片凸面」都給不出來 —— 那是整個插槽都買不到，
  // 跟「這個屬性沒人賣」是不同的一句話。
  it('整個插槽都買不到時，萬用需求也會被列進買不到', () => {
    const gap = { ...shortfall(requiredParts([die({ convexAny: true })]), {}) }
    const out = unbuyableParts(gap, productParts, AS_OF, categoriesOfLines(['expedition']))
    expect(out.convexAny).toBe(1)
  })
})

describe('其他湊法', () => {
  const gapOfDice = dice => shortfall(requiredParts(dice), {})
  const pureGrass = {
    convexType: 'くさ', concaveType: 'あく', deadFace: 'concave',
    singleSlots: [{ kind: 'single', type: 'くさ' }, { kind: 'single', type: 'くさ' }],
    dualSlots: [{ kind: 'dual', types: ['くさ', 'くさ'] }, { kind: 'dual', types: ['くさ', 'くさ'] }]
  }

  const sig = boxes => boxes.map(b => b.product.key + '*' + b.qty).sort().join(',')

  it('每個替代方案都湊得齊，而且彼此不重複、也不等於主方案', () => {
    const gap = gapOfDice([pureGrass, pureGrass, pureGrass])
    const base = planPurchase(gap, { asOf: AS_OF })
    const alts = planAlternatives(gap, { asOf: AS_OF })

    expect(alts.length).toBeGreaterThan(1)
    const seen = new Set([sig(base.boxes)])
    alts.forEach(a => {
      // 湊得齊：把方案當成持有量扣掉之後不該還缺東西
      const owned = { convex: {}, concave: {}, single: {}, dual: {} }
      a.boxes.forEach(b => ['convex', 'concave', 'single', 'dual'].forEach(k =>
        Object.entries(b.product[k] || {}).forEach(([t, n]) => {
          owned[k][t] = (owned[k][t] || 0) + n * b.qty
        })))
      expect(totalPieces(shortfall(gap, owned))).toBe(0)

      const s = sig(a.boxes)
      expect(seen.has(s)).toBe(false)
      seen.add(s)
    })
  })

  // 列表要錯開，不然六列會是同一組換一盒 —— 那等於只給一個答案。
  it('列出來的方案彼此用到的商品要夠分散', () => {
    const gap = gapOfDice([pureGrass, pureGrass, pureGrass])
    const alts = planAlternatives(gap, { asOf: AS_OF })
    const products = new Set(alts.flatMap(a => a.boxes.map(b => b.product.key)))
    expect(products.size).toBeGreaterThan(alts.length)
  })

  // 「用不到」要以購買單位為準，不是以盒為準：探險盒兩盒一組，拆掉其中一盒不是一個
  // 買得到的選項，所以那一盒看起來多餘並不代表方案有浪費。
  it('沒有方案帶著用不到的盒子', () => {
    const gap = gapOfDice([pureGrass, pureGrass, pureGrass])
    planAlternatives(gap, { asOf: AS_OF }).forEach(a => {
      a.boxes.forEach(drop => {
        const owned = { convex: {}, concave: {}, single: {}, dual: {} }
        a.boxes.forEach(b => {
          const qty = b === drop ? b.qty - buyStep(b.product) : b.qty
          if (!qty) return
          ;['convex', 'concave', 'single', 'dual'].forEach(k =>
            Object.entries(b.product[k] || {}).forEach(([t, n]) => {
              owned[k][t] = (owned[k][t] || 0) + n * qty
            }))
        })
        expect(totalPieces(shortfall(gap, owned))).toBeGreaterThan(0)
      })
    })
  })

  it('照價錢排序，而且不超過 limit', () => {
    const gap = gapOfDice([pureGrass, pureGrass, pureGrass])
    const alts = planAlternatives(gap, { asOf: AS_OF, limit: 2 })
    expect(alts.length).toBeLessThanOrEqual(2)
    const costs = alts.map(a => a.totalJpy)
    expect(costs).toEqual([...costs].sort((a, b) => a - b))
  })

  it('主方案本身湊不齊時不給替代方案', () => {
    const gap = gapOf({ dual: { 'かくとう+ほのお': 1 } })
    expect(planPurchase(gap, { asOf: AS_OF }).complete).toBe(false)
    expect(planAlternatives(gap, { asOf: AS_OF })).toEqual([])
  })
})


// 同價的答案不只一種，而挑哪一個不能靠「搜尋先碰到誰」—— 那等於是商品在檔案裡的排列順序。
describe('同價時的取捨', () => {
  const pureFire = {
    convexType: 'ほのお', concaveType: 'あく', concaveAny: true,
    singleSlots: [{ kind: 'single', type: 'ほのお' }, { kind: 'single', type: 'ほのお' }],
    dualSlots: [{ kind: 'dual', types: ['ほのお', 'ほのお'] }, { kind: 'dual', types: ['ほのお', 'ほのお'] }]
  }
  const gap = () => shortfall(requiredParts([pureFire, pureFire, pureFire]), {})

  it('純火骰不會被推薦草屬套組', () => {
    const plan = planPurchase(gap(), { asOf: AS_OF })
    expect(plan.complete).toBe(true)
    expect(plan.boxes.map(b => b.product.shortName)).toEqual(['小火龍 02'])
    expect(plan.boxes[0].qty).toBe(3)
  })

  it('勾了分散才會換成不同款，而且不會更貴', () => {
    const tight = planPurchase(gap(), { asOf: AS_OF })
    const spread = planPurchase(gap(), { asOf: AS_OF, preferVariety: true })
    expect(spread.boxes.length).toBeGreaterThan(tight.boxes.length)
    expect(spread.totalJpy).toBe(tight.totalJpy)
  })
})


// 探險小盒零售是兩盒一組，所以建議「買一盒」是買不到的東西。
describe('購買單位', () => {
  const anyDual = {
    convexType: 'くさ', concaveType: 'あく', deadFace: 'concave',
    singleSlots: [{ kind: 'single', any: true }, { kind: 'single', any: true }],
    dualSlots: [{ kind: 'dual', any: true }, { kind: 'dual', any: true }]
  }

  const expeditionQtys = plan => plan.boxes
    .filter(b => b.product.category.startsWith('expedition'))
    .map(b => b.qty)

  it('探險盒一定是偶數盒', () => {
    const gap = shortfall(requiredParts([anyDual, anyDual, anyDual]), {})
    const plan = planPurchase(gap, { asOf: AS_OF })
    const alts = planAlternatives(gap, { asOf: AS_OF })
    ;[plan, ...alts].forEach(p => expeditionQtys(p).forEach(q => expect(q % 2).toBe(0)))
  })

  it('只用探險盒時也是偶數，而且價錢照兩盒算', () => {
    const gap = shortfall(requiredParts([anyDual]), {})
    const plan = planPurchase(gap, { asOf: AS_OF, categories: categoriesOfLines(['expedition']) })
    expect(plan.complete).toBe(false) // 沒有半骰，固定面永遠湊不齊
    const only = planPurchase(
      { ...shortfall(requiredParts([anyDual]), {}), convex: {}, concave: {}, convexAny: 0, concaveAny: 0 },
      { asOf: AS_OF, categories: categoriesOfLines(['expedition']) })
    expect(only.complete).toBe(true)
    expect(only.boxes.every(b => b.qty % 2 === 0)).toBe(true)
    expect(only.totalJpy).toBe(only.boxes.reduce((n, b) => n + b.product.jpy * b.qty, 0))
  })

  it('啟程套組不受影響，單盒就能被推薦', () => {
    const one = {
      convexType: 'ほのお', concaveType: 'あく', concaveAny: true,
      singleSlots: [{ kind: 'single', type: 'ほのお' }, { kind: 'single', type: 'ほのお' }],
      dualSlots: [{ kind: 'dual', types: ['ほのお', 'ほのお'] }, { kind: 'dual', types: ['ほのお', 'ほのお'] }]
    }
    const plan = planPurchase(shortfall(requiredParts([one]), {}), { asOf: AS_OF })
    expect(plan.boxes).toEqual([expect.objectContaining({ qty: 1 })])
  })
})
