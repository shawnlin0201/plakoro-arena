/*
 * 每個在卡表裡出現過的屬性，三種語言都要有一個字的代號，而且要有卡面底色。
 *
 * 會有這個測試是因為龍系漏了很久：它沒有能量晶片，組骰那邊碰不到，所以 typeShort 少
 * 了那一欄也沒人發現 —— 直到有人把招式機率分享到社群，圖上印著 "typeShort.ドラゴン"。
 *
 * 守的是「資料裡有的，介面都講得出來」，所以清單是從 cards.json 長出來的，不是另外
 * 維護一份。新增一個屬性而忘了補字，這裡會先擋下來。
 */
import { describe, it, expect } from 'vitest'
import cards from '../data/cards.json'
import { TYPE_BG_COLORS } from '../data/constants'
import zhTW from './locales/zh-TW.json'
import ja from './locales/ja.json'
import en from './locales/en.json'

const LOCALES = { 'zh-TW': zhTW, ja, en }

/** 卡表裡真的出現過的屬性：角色屬性、弱點、招式屬性、招式費用。 */
const USED_TYPES = (() => {
  const out = new Set()
  for (const c of cards.chara) {
    if (c.type) out.add(c.type)
    for (const k of ['weakness_type1', 'weakness_type2']) if (c[k]) out.add(c[k])
  }
  for (const w of cards.waza) {
    if (w.waza_type) out.add(w.waza_type)
    for (const t of String(w.waza_energy || '').split(',')) if (t.trim()) out.add(t.trim())
  }
  return [...out].sort()
})()

describe('屬性的介面文字', () => {
  it('卡表裡不只有能量那幾種屬性', () => {
    // 這個測試的前提：有屬性是只出現在角色/招式上、從來不是能量的（龍、進化）。
    // 哪天不成立了，上面那段說明就過時了。
    expect(USED_TYPES.length).toBeGreaterThan(10)
    expect(USED_TYPES).toContain('ドラゴン')
  })

  for (const [name, dict] of Object.entries(LOCALES)) {
    it(`${name}：每個屬性都有 typeShort`, () => {
      const missing = USED_TYPES.filter(t => !dict.typeShort || !dict.typeShort[t])
      expect(missing, `${name} 缺少 typeShort：${missing.join('、')}`).toEqual([])
    })

    it(`${name}：typeShort 沒有多餘的欄位`, () => {
      // 多出來的欄位代表資料改了而文字沒跟著清，下一個讀這張表的人會以為那個屬性還在。
      const extra = Object.keys(dict.typeShort || {}).filter(t => !USED_TYPES.includes(t))
      expect(extra, `${name} 多餘：${extra.join('、')}`).toEqual([])
    })
  }

  it('每個屬性都有自己的卡面底色，不會退回灰底', () => {
    // 進化不算：它不是卡面屬性，是進化骰的面，底色走 TYPE_CHIP_COLORS。
    const missing = USED_TYPES.filter(t => t !== '進化' && !TYPE_BG_COLORS[t])
    expect(missing, `缺少卡面底色：${missing.join('、')}`).toEqual([])
  })
})
