import { describe, it, expect } from 'vitest'
import { moveVfx, shapeOfName, SHAPES } from './moveVfx'
import cards from '../data/cards.json'

const MOVES = cards.waza.map(w => ({ id: w.id, nameJa: w.waza_name, type: w.waza_type }))

describe('招式特效對應', () => {
  it('每一招都對得到特效', () => {
    const broken = MOVES.filter(mv => {
      const fx = moveVfx(mv)
      return !fx || !fx.impact || !SHAPES.includes(fx.shape)
    })
    expect(broken.map(m => m.nameJa), '這些招式沒有特效').toEqual([])
  })

  it('特效路徑都長成「家族/名稱」', () => {
    const bad = []
    MOVES.forEach(mv => {
      const fx = moveVfx(mv)
      ;[fx.flight, fx.impact].filter(Boolean).forEach(path => {
        if (!/^[a-z]+\/[a-z0-9-]+$/.test(path)) bad.push(`${mv.nameJa} → ${path}`)
      })
    })
    expect(bad).toEqual([])
  })

  // bolt 是唯一「會飛過去」的形狀，其餘都只在目標身上播。播放端是照這個分的，
  // 所以這條錯了的話，近身招式會變成從自己臉上飛出去。
  it('只有 bolt 有飛行段', () => {
    MOVES.forEach(mv => {
      const fx = moveVfx(mv)
      if (fx.shape === 'bolt') expect(fx.flight, `${mv.nameJa} 是 bolt 卻沒有飛行段`).toBeTruthy()
      else expect(fx.flight, `${mv.nameJa} 不是 bolt 卻有飛行段`).toBeNull()
    })
  })

  it('名字判得出形狀的比例夠高', () => {
    // 判不出來的會掉到「這個屬性最常見的打法」。那是安全網不是常態 ——
    // 掉下去的一多，就表示卡表進了一批名字型態沒人看過的新卡，規則該補了。
    const byName = MOVES.filter(mv => shapeOfName(mv.nameJa) !== null)
    expect(byName.length / MOVES.length).toBeGreaterThan(0.9)
  })

  it('同名招式在不同卡上拿到一樣的特效', () => {
    const seen = new Map()
    MOVES.forEach(mv => {
      const key = `${mv.nameJa}|${mv.type}`
      const fx = JSON.stringify(moveVfx(mv))
      if (seen.has(key)) expect(seen.get(key), `${mv.nameJa} 在不同卡上對到不同特效`).toBe(fx)
      else seen.set(key, fx)
    })
  })

  it('形狀是看原文名，不是看譯名', () => {
    // 譯名會跟著介面語言變。特效不該因為切到英文就換一個。
    const jp = moveVfx({ nameJa: 'ひっかく', name: 'Scratch', type: '無色' })
    const en = moveVfx({ nameJa: 'ひっかく', name: '抓撓', type: '無色' })
    expect(jp).toEqual(en)
    expect(jp.shape).toBe('slash')
  })

  it('認不得的屬性退回無色，不會爆掉', () => {
    const fx = moveVfx({ nameJa: 'なぞのわざ', type: 'まだないタイプ' })
    expect(fx.type).toBe('無色')
    expect(fx.impact).toBeTruthy()
  })
})
