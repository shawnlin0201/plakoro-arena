import { describe, it, expect } from 'vitest'
import { planPurchase, planWithUpcoming, unbuyableParts } from './dicePartsPlan'
import { LINE_KEYS, categoriesOfLines, productParts } from '../data/productParts'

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
