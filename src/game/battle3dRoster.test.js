/*
 * 整個名冊在 3D 對戰桌上畫得出來嗎。
 *
 * 3D 的卡面是自己用 canvas 畫的（Battle3DPreviewApp 的 moveTexture），跟 2D 的卡片
 * 元件不是同一套程式。它會去拿一組圖：屬性底圖、屬性圖示、每個費用的圖示、角色骰
 * 每一面的圖示。少了其中一張，canvas 不會報錯 —— 那一塊就是空白，而要發現它只能
 * 一張一張卡打開來看。
 *
 * 所以在這裡一次掃完整個名冊。這一組測試不保證 3D 的流程對，流程那一份在
 * turnPhases.test.js；這一份只回答「每一隻角色、每一張招式，桌上畫得出來嗎」。
 */
import { describe, expect, it } from 'vitest'
import { existsSync } from 'fs'
import cards from '../data/cards.json'
import { TYPE_BG_COLORS } from '../data/constants'
import { moveVfx } from './moveVfx'
import { EVOLVES_INTO, isEvolutionMove } from './evolution'

const pub = p => `public/${p}`
const WAZA = (cards.waza || []).filter(w => w.battle_ready !== false)
const CHARA = cards.chara || []

/** 3D 卡面會去拿的每一張圖（照 moveTexture 的順序抄）。 */
function texturesFor(w) {
  const urls = [`image/BACK/back_${w.waza_type}.webp`, `image/ICON/${w.waza_type}.png`]
  const cost = [w.waza_cost1, w.waza_cost2, w.waza_cost3, w.waza_cost4, w.waza_cost5].filter(Boolean)
  cost.forEach(ty => urls.push(`image/ICON/${ty}.png`))
  for (let i = 1; i <= 3; i++) {
    const faces = w[`chara_die${i}`]
    if (!faces) continue
    String(faces).split(',').map(s => s.trim()).filter(Boolean)
      .forEach(ori => urls.push(`image/ICON/${ori}.png`))
  }
  return urls
}

describe('招式在 3D 卡面上畫得出來', () => {
  it('每一張招式要的圖都在 public 裡', () => {
    const missing = []
    for (const w of WAZA) {
      for (const url of texturesFor(w)) {
        if (!existsSync(pub(url))) missing.push(`${w.id} ${w.waza_name} → ${url}`)
      }
    }
    expect([...new Set(missing)]).toEqual([])
  })

  it('每一種招式屬性都有底色 —— 沒有的話整張卡會退成灰底', () => {
    const types = [...new Set(WAZA.map(w => w.waza_type))]
    expect(types.filter(t => !TYPE_BG_COLORS[t])).toEqual([])
  })

  it('沒有招式帶超過三列角色骰效果 —— 卡面只畫得下三列', () => {
    const over = WAZA.filter(w => [1, 2, 3].every(i => w[`chara_die${i}`]) && w.chara_die4)
      .map(w => `${w.id} ${w.waza_name}`)
    expect(over).toEqual([])
  })

  it('每一張招式都排得出特效，不會在出招時當掉', () => {
    const broken = []
    for (const w of WAZA) {
      const mv = { id: w.id, name: w.waza_name, type: w.waza_type, baseDamage: w.waza_damage, effectType: w.waza_effect_type }
      try {
        const spec = moveVfx(mv)
        if (!spec || !spec.shape) broken.push(`${w.id} ${w.waza_name}`)
      } catch (e) {
        broken.push(`${w.id} ${w.waza_name} → ${e.message}`)
      }
    }
    expect(broken).toEqual([])
  })
})

describe('角色在 3D 桌上畫得出來', () => {
  it('每一隻角色的去背圖都在', () => {
    // 讀的是 imagePath（本機去背圖，檔名是日文原名），不是 image_URL ——
    // 那一欄是官方圖鑑的網址，3D 桌上不會用到它。
    const missing = CHARA
      .map(c => ({ c, path: `image/CHARA/${c.name}.jpg` }))
      .filter(({ path }) => !existsSync(pub(path)))
      .map(({ c, path }) => `${c.id} ${c.name} → ${path}`)
    expect(missing).toEqual([])
  })

  it('每一隻角色都有屬性底色（立牌與 banner 都讀它）', () => {
    expect(CHARA.filter(c => !TYPE_BG_COLORS[c.type]).map(c => `${c.id} ${c.name} ${c.type}`)).toEqual([])
  })

  it('每一隻角色都有 HP —— 血條的分母', () => {
    expect(CHARA.filter(c => !(Number(c.HP) > 0)).map(c => `${c.id} ${c.name}`)).toEqual([])
  })
})

describe('進化線在 3D 走得完', () => {
  it('每一張進化卡指向的下一階真的存在', () => {
    const byId = new Map(CHARA.map(c => [String(c.id), c]))
    const broken = [...EVOLVES_INTO.entries()]
      .filter(([, to]) => !byId.has(String(to)))
      .map(([from, to]) => `${from} → ${to}`)
    expect(broken).toEqual([])
  })

  it('進化後的每一階都畫得出來（去背圖、底色、HP）', () => {
    const byId = new Map(CHARA.map(c => [String(c.id), c]))
    const bad = []
    for (const to of EVOLVES_INTO.values()) {
      const c = byId.get(String(to))
      if (!c) continue
      if (c.image_URL && !existsSync(pub(String(c.image_URL).replace(/^\//, '')))) bad.push(`${c.id} 缺圖`)
      if (!TYPE_BG_COLORS[c.type]) bad.push(`${c.id} 缺底色`)
      if (!(Number(c.HP) > 0)) bad.push(`${c.id} 缺 HP`)
    }
    expect(bad).toEqual([])
  })

  it('進化卡不用能量 —— 桌上那一擲只放進化骰跟角色骰', () => {
    const withCost = WAZA
      .filter(w => isEvolutionMove(w.id))
      .filter(w => [1, 2, 3, 4, 5].some(i => w[`waza_cost${i}`]))
      .map(w => `${w.id} ${w.waza_name}`)
    expect(withCost).toEqual([])
  })
})
