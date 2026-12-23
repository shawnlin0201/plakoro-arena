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

/*
 * 傷害增減的符號。骰子那組（上面）是同一種錯的另一半 —— 這一半是水箭龜那條進化線
 * 發現的：「龜殼壓制」卡面寫「受けるダメージを-30する」，資料卻填 +30。
 *
 * MOD_REDUCE_TAKEN 的值會原封不動變成 damageDelta，而 computeDisplayDamage 是
 * `base += delta`，所以正值不是「減得比較少」，是實實在在把傷害加上去，畫面還會
 * 照著 `delta > 0` 標成紅色的「增加」。一張減傷卡於是變成替對手加傷的卡。
 *
 * 上面那組用「少なく／多く」兩個詞當對照，這一組改用卡面自己寫的正負號：
 * 「-30する」裡的那個減號。它比關鍵字可靠 —— 關鍵字要窮舉，正負號只有兩種。
 */

/** 值會直接變成傷害增減量的那幾種（見 effectQueue 的 damageDelta）。 */
const DAMAGE_DELTA = /^MOD_REDUCE_TAKEN(_\d+HP_LOW|_ENE_.+)?$/

/** 卡面文字裡寫明正負號、而且數字對得上的那一個。沒有就回 null。 */
function signedInText(text, value) {
  const n = Math.abs(Number(value))
  if (!Number.isFinite(n) || n === 0) return null
  const m = new RegExp(`([+-])\\s*${n}(?![0-9])`).exec(text || '')
  return m ? (m[1] === '-' ? -1 : 1) : null
}

describe('傷害增減的符號', () => {
  it('名冊裡真的有這類效果，不是掃了個空', () => {
    const n = WAZA.flatMap(rowsOf).filter(r => DAMAGE_DELTA.test(r.type)).length
    expect(n).toBeGreaterThanOrEqual(15)
  })

  it('減傷類的值一律是負的 —— 正值會變成替對手加傷', () => {
    const bad = WAZA.flatMap(w => rowsOf(w)
      .filter(r => DAMAGE_DELTA.test(r.type))
      .filter(r => !(Number(r.value) < 0))
      .map(r => `${w.id} ${w.waza_name} / ${r.where} / ${r.type} = ${r.value}`))
    expect(bad).toEqual([])
  })

  it('每一條都在卡面寫明減多少 —— 沒寫的話沒有東西可以對照', () => {
    const vague = WAZA.flatMap(w => rowsOf(w)
      .filter(r => DAMAGE_DELTA.test(r.type))
      .filter(r => signedInText(r.text, r.value) === null)
      .map(r => `${w.id} ${w.waza_name} / ${r.where} / ${r.type} = ${r.value}`))
    expect(vague).toEqual([])
  })

  /*
   * 門檻不是增減量，所以不在上面那條規則裡：「受けるダメージが30以下なら」的 30 是
   * 拿來比大小的，正值才對。單獨列出來，免得哪天有人看到它是正的就跟著把減傷也改成正的。
   */
  it('NULLIFY_TAKEN_LE 的值是正的 —— 它是門檻，不是增減量', () => {
    const bad = WAZA.flatMap(w => rowsOf(w)
      .filter(r => r.type === 'NULLIFY_TAKEN_LE')
      .filter(r => !(Number(r.value) > 0))
      .map(r => `${w.id} ${w.waza_name} = ${r.value}`))
    expect(bad).toEqual([])
  })
})

/*
 * 通則，蓋住上面兩組點名不到的型別。
 *
 * 卡面只要自己寫了正負號、而且數字跟資料對得上，兩者的正負就該一致。這條規則不必
 * 知道任何一種效果是做什麼的 —— 新效果型別進來時它自動適用，不用有人記得回來加一行。
 */
describe('卡面寫了正負號時，數值要跟著', () => {
  it('對得上', () => {
    const bad = []
    for (const w of WAZA) {
      for (const r of rowsOf(w)) {
        const want = signedInText(r.text, r.value)
        if (want === null) continue
        const got = Number(r.value) < 0 ? -1 : 1
        if (want !== got) {
          bad.push(`${w.id} ${w.waza_name} / ${r.where} / ${r.type} = ${r.value}，但卡面寫 ${want < 0 ? '-' : '+'}${Math.abs(r.value)}`)
        }
      }
    }
    expect(bad).toEqual([])
  })
})
