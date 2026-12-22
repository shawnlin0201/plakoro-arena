/*
 * 變幻斬（EBW02-002 へんげぎり）。
 *
 * 卡面：「自分のエネコロを1個選び、カスタムチップを好きなだけつけ替える。
 *        （自分の持っているカスタムチップを使う。）」
 *
 * 這一招原本是種下一個沒有人讀的 mod —— 畫面只跳一句提示，玩家沒有地方真的去換。
 * 所以這裡釘住的是「換上去的真的生效了」，而不是「有跳提示」。
 */
import { describe, expect, it } from 'vitest'
import { advanceEffectQueue } from './effectQueue'
import cards from '../data/cards.json'

const CARD = (cards.waza || []).find(w => w.id === 'EBW02-002')

const die = t => ({
  convexType: t, concaveType: t,
  singleSlots: [{ kind: 'single', type: t }, { kind: 'single', type: t }],
  dualSlots: [{ kind: 'dual', types: [t, t] }, { kind: 'dual', types: [t, t] }]
})
const ctxWith = dice => ({
  moverKey: 'a', oppKey: 'b',
  mover: { energyDice: dice, mods: [], hp: 120, maxHp: 120 },
  opp: { mods: [], hp: 120, maxHp: 120 },
  mv: { id: 'EBW02-002', name: 'へんげぎり', type: 'みず', baseDamage: 20 },
  queue: [{ type: 'SPECIAL_SWAP_CHIP', value: 1 }], cursor: 0,
  dmgToOpp: 20, dmgToSelf: 0
})

describe('卡面還是那張卡', () => {
  it('變幻斬仍然是角色骰效果，而且只准換一顆', () => {
    expect(CARD).toBeTruthy()
    const row = [1, 2, 3].map(i => ({
      ori: CARD[`chara_die${i}`], type: CARD[`chara_effect_type${i}`], value: CARD[`chara_effect_value${i}`]
    })).find(r => r.type === 'SPECIAL_SWAP_CHIP')
    expect(row, '變幻斬應該掛在角色骰的某一面上').toBeTruthy()
    expect(Number(row.value)).toBe(1)
  })
})

describe('效果佇列', () => {
  it('第一次跑會停下來問玩家，而不是自己決定', () => {
    const ctx = ctxWith([die('みず'), die('みず'), die('みず')])
    const ask = advanceEffectQueue(ctx)
    expect(ask).toMatchObject({ kind: 'swapChip', targetKey: 'a', count: 1 })
  })

  it('答完之後，那一顆真的被換掉了', () => {
    const dice = [die('みず'), die('みず'), die('みず')]
    const ctx = ctxWith(dice)
    advanceEffectQueue(ctx)
    const swapped = {
      convexType: 'みず', concaveType: 'みず',
      singleSlots: [{ kind: 'single', type: 'かみなり' }, { kind: 'single', type: 'かみなり' }],
      dualSlots: [{ kind: 'dual', types: ['かみなり', 'みず'] }, { kind: 'dual', types: ['かみなり', 'かみなり'] }]
    }
    advanceEffectQueue(ctx, { dieIndex: 1, die: swapped })
    expect(ctx.mover.energyDice[1]).toEqual(swapped)
  })

  it('只動被選到的那一顆，其餘原封不動', () => {
    const dice = [die('みず'), die('みず'), die('みず')]
    const before0 = JSON.parse(JSON.stringify(dice[0]))
    const before2 = JSON.parse(JSON.stringify(dice[2]))
    const ctx = ctxWith(dice)
    advanceEffectQueue(ctx)
    advanceEffectQueue(ctx, { dieIndex: 1, die: die('かみなり') })
    expect(ctx.mover.energyDice[0]).toEqual(before0)
    expect(ctx.mover.energyDice[2]).toEqual(before2)
  })

  it('玩家看過但決定不換 —— 放棄也是一個答案，流程要走得下去', () => {
    const dice = [die('みず'), die('みず'), die('みず')]
    const before = JSON.parse(JSON.stringify(dice))
    const ctx = ctxWith(dice)
    advanceEffectQueue(ctx)
    const next = advanceEffectQueue(ctx, null)
    expect(next).toBeNull()
    expect(ctx.mover.energyDice).toEqual(before)
  })

  it('指到不存在的骰子不會把資料弄壞', () => {
    const dice = [die('みず')]
    const ctx = ctxWith(dice)
    advanceEffectQueue(ctx)
    advanceEffectQueue(ctx, { dieIndex: 9, die: die('かみなり') })
    expect(ctx.mover.energyDice).toHaveLength(1)
    expect(ctx.mover.energyDice[0]).toEqual(die('みず'))
  })

  it('不再種那個沒人讀的 mod', () => {
    const ctx = ctxWith([die('みず')])
    advanceEffectQueue(ctx)
    advanceEffectQueue(ctx, { dieIndex: 0, die: die('かみなり') })
    expect((ctx.mover.mods || []).filter(m => m.kind === 'swapChip')).toEqual([])
  })
})
