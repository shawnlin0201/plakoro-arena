/*
 * 增減能量骰的那些效果，符號有沒有跟卡面文字對上。
 *
 * 妙蛙花「パワードレイン」寫的是「相手の振るエネコロを2個少なくする」，資料裡卻填了
 * +2 —— 引擎照著做，於是對手下一回合多擲兩顆。這種錯不會報錯，只會把一張削弱卡
 * 變成強化對手的卡，而要發現它得真的打到那一張。
 *
 * 所以這裡用卡面文字當對照：寫「少なく」的值必須是負的，寫「多く」的必須是正的。
 * 文字是人寫給玩家看的，數值是給程式讀的，兩者本來就該一致 —— 不一致時，錯的那個
 * 幾乎都是數值。
 */
import { describe, expect, it } from 'vitest'
import cards from '../data/cards.json'

const WAZA = cards.waza || []

/*
 * 值直接當成增減量用的那幾種（見 effectQueue 的 plantMod delta）。
 *
 * MOD_DICE_STEAL 不在裡面：它是「搶過來」，一個正值同時代表對手 -N、自己 +N，
 * 所以它的正負跟文字對不上是正常的。
 */
const DIRECT_DELTA = ['MOD_DICE_SELF', 'MOD_DICE_ENEMY', 'MOD_DICE-CHARADICE_ENEMY']

/** 一張卡上所有「效果型別 + 文字 + 數值」的組合。 */
function rowsOf(w) {
  const rows = [{ type: w.waza_effect_type, text: w.waza_effect, value: w.waza_effect_value, where: '招式' }]
  for (let i = 1; i <= 3; i++) {
    rows.push({ type: w[`chara_effect_type${i}`], text: w[`chara_effect${i}`], value: w[`chara_effect_value${i}`], where: `角色骰${i}` })
  }
  return rows.filter(r => r.type)
}

describe('增減能量骰的符號', () => {
  it('名冊裡真的有這類效果，不是掃了個空', () => {
    const n = WAZA.flatMap(rowsOf).filter(r => DIRECT_DELTA.includes(r.type)).length
    expect(n).toBeGreaterThanOrEqual(20)
  })

  it('寫「少なく」的值是負的，寫「多く」的值是正的', () => {
    const bad = []
    for (const w of WAZA) {
      for (const r of rowsOf(w)) {
        if (!DIRECT_DELTA.includes(r.type)) continue
        const v = Number(r.value)
        const label = `${w.id} ${w.waza_name} / ${r.where} / ${r.type} = ${r.value}`
        if (/少なく/.test(r.text || '') && !(v < 0)) bad.push(`${label} → 文字寫「少なく」`)
        if (/多く/.test(r.text || '') && !(v > 0)) bad.push(`${label} → 文字寫「多く」`)
      }
    }
    expect(bad).toEqual([])
  })

  it('每一條都寫明是加還是減 —— 沒寫的話沒有東西可以對照', () => {
    const vague = WAZA.flatMap(w => rowsOf(w)
      .filter(r => DIRECT_DELTA.includes(r.type))
      .filter(r => !/少なく|多く/.test(r.text || ''))
      .map(r => `${w.id} ${w.waza_name} / ${r.where}`))
    expect(vague).toEqual([])
  })

  it('搶骰子（MOD_DICE_STEAL）的值是正的 —— 它代表搶幾顆', () => {
    const bad = WAZA.flatMap(w => rowsOf(w)
      .filter(r => r.type === 'MOD_DICE_STEAL')
      .filter(r => !(Number(r.value) > 0))
      .map(r => `${w.id} ${w.waza_name} = ${r.value}`))
    expect(bad).toEqual([])
  })
})
