/*
 * 進化線的資料不變式。
 *
 * 進化鏈只寫在一個地方：進化卡的 `evolves_into`。選角畫面的「不能直接選」是從那裡反推的
 * （useCharacterData 的 EVOLUTION_TARGETS），所以這裡守的是那條推論的前提 —— 前提一破，
 * 畫面會默默讓人直接選噴火龍，沒有任何東西會報錯。
 */
import { describe, it, expect } from 'vitest'
import cards from '../data/cards.json'
import { EVOLVES_INTO, EVOLVE_DIE_FACES, EVOLVE_FACE, advanceStage, evolutionTargetOf, isEvolvedOnly } from './evolution'
import { advanceEffectQueue } from './effectQueue'
import { productParts } from '../data/productParts'
import { evolutionBanIds, moveRestriction } from './moveRestriction'
import { STEP } from './turnMods'

const CHARA_BY_ID = new Map(cards.chara.map(c => [String(c.id).trim(), c]))
const EVO_MOVES = cards.waza.filter(w => w.waza_effect_type === 'SPECIAL_EVOLVE')

describe('進化鏈', () => {
  it('每張進化卡都指到一隻存在的角色', () => {
    expect(EVO_MOVES.length).toBeGreaterThan(0)
    for (const w of EVO_MOVES) {
      expect(w.evolves_into, `${w.id} 沒寫 evolves_into`).toBeTruthy()
      expect(CHARA_BY_ID.has(String(w.evolves_into).trim()), `${w.id} 指到不存在的 ${w.evolves_into}`).toBe(true)
    }
  })

  it('進化後血量剛好比前一階多 30', () => {
    for (const w of EVO_MOVES) {
      const from = cards.chara.find(c => String(c.name).trim() === String(w.chara_name).trim())
      const to = CHARA_BY_ID.get(String(w.evolves_into).trim())
      expect(from, `找不到 ${w.chara_name}`).toBeTruthy()
      // 卡面寫「HPを＋30」，所以加的量要跟兩張卡印的血量差對得起來 —— 對不上的話，
      // 引擎照 effect_value 加完會跟角色卡上的數字不一致。
      expect(to.HP - from.HP, `${w.chara_name} → ${to.name}`).toBe(w.waza_effect_value)
    }
  })

  it('進化後的型態不能直接選，前一階可以', () => {
    for (const w of EVO_MOVES) {
      expect(isEvolvedOnly(w.evolves_into), `${w.evolves_into} 應該只能靠進化取得`).toBe(true)
      const from = cards.chara.find(c => String(c.name).trim() === String(w.chara_name).trim())
      // 進化鏈的中段（フシギソウ）自己也是別人的終點，所以這裡只斷言第一階沒被鎖住。
      const isMidChain = EVO_MOVES.some(x => CHARA_BY_ID.get(String(x.evolves_into).trim()) === from)
      if (from && !isMidChain) {
        expect(isEvolvedOnly(from.id), `${w.chara_name} 是第一階，不該被鎖住`).toBe(false)
      }
    }
  })

  it('沒有角色同時是進化後型態又是別人的起點', () => {
    // 鏈是單向的：フシギソウ 既是 フシギダネ 的終點、也是 フシギバナ 的起點，這是對的；
    // 要擋的是「某一隻被兩條不同的線指到」，那會讓「我是從哪裡來的」沒有唯一答案。
    const seen = new Map()
    for (const w of EVO_MOVES) {
      const to = String(w.evolves_into).trim()
      expect(seen.has(to), `${to} 被 ${seen.get(to)} 跟 ${w.id} 同時指到`).toBe(false)
      seen.set(to, w.id)
    }
  })

  it('進化卡不用能量，而且只有進化後的型態沒有再下一張', () => {
    for (const w of EVO_MOVES) {
      expect(String(w.waza_energy || ''), `${w.id} 不該要能量`).toBe('')
      expect(evolutionTargetOf(w.id)).toBe(String(w.evolves_into).trim())
    }
    expect(EVOLVES_INTO.size).toBe(EVO_MOVES.length)
    // 最終型態（沒有人再指出去）身上不該掛著進化卡。
    const starts = new Set(EVO_MOVES.map(w => String(w.chara_name).trim()))
    const finals = EVO_MOVES
      .map(w => CHARA_BY_ID.get(String(w.evolves_into).trim()).name)
      .filter(n => !starts.has(String(n).trim()))
    expect(finals.length).toBeGreaterThan(0)
    for (const n of finals) {
      expect(cards.waza.some(w => w.chara_name === n && w.waza_effect_type === 'SPECIAL_EVOLVE'),
        `${n} 是最終型態，不該有進化卡`).toBe(false)
    }
  })
})

describe('進化骰', () => {
  it('四面進化、兩面空白 —— 成功率 2/3', () => {
    expect(EVOLVE_DIE_FACES).toHaveLength(6)
    expect(EVOLVE_DIE_FACES.filter(f => f === EVOLVE_FACE.hit)).toHaveLength(4)
    expect(EVOLVE_DIE_FACES.filter(f => f === EVOLVE_FACE.miss)).toHaveLength(2)
  })

  it('面的組成跟商品零件表對得起來', () => {
    // 盒裡：兩片半骰（都是進化面）＋四片晶片（兩片進化、兩片空白）。對不上的話，
    // 不是這裡的常數錯，就是零件表錯 —— 兩邊各自寫死，沒有東西會發現它們分家了。
    const evoDie = productParts.find(p => p.key === 'es02').evoDie
    const halves = Object.values(evoDie.halves).reduce((a, b) => a + b, 0)
    const chips = Object.values(evoDie.chips).reduce((a, b) => a + b, 0)
    expect(halves + chips).toBe(6)
    expect((evoDie.halves['進化'] || 0) + (evoDie.chips['進化'] || 0))
      .toBe(EVOLVE_DIE_FACES.filter(f => f === EVOLVE_FACE.hit).length)
  })
})

describe('進化換階', () => {
  const loadout = () => [
    { char: { id: 'STC02-001', name: 'ヒトカゲ', hp: 120 }, moveIds: ['a', 'b', 'c', 'ESW02-012'] },
    { char: { id: 'ESC02-002', name: 'リザード', hp: 150 }, moveIds: ['d', 'e', 'f', 'ESW02-013'] },
    { char: { id: 'ESC02-003', name: 'リザードン', hp: 180 }, moveIds: ['g', 'h', 'i', 'j'] }
  ]
  const player = () => ({ loadout: loadout(), stageIndex: 0, character: loadout()[0].char, moveIds: ['a', 'b', 'c', 'ESW02-012'], hp: 120, maxHp: 120 })

  it('換上下一階的角色與那一階選好的四招', () => {
    const p = player()
    expect(advanceStage(p, 30)).toBe(true)
    expect(p.character.name).toBe('リザード')
    expect(p.moveIds).toEqual(['d', 'e', 'f', 'ESW02-013'])
  })

  it('血量上限與現值一起 +30', () => {
    const p = player()
    p.hp = 60   // 受過傷
    advanceStage(p, 30)
    // 只加 hp 會把受傷的一方補滿，只加 maxHp 等於進化沒加血。兩個都要動。
    expect(p.maxHp).toBe(150)
    expect(p.hp).toBe(90)
  })

  it('最終型態再進化沒有效果', () => {
    const p = player()
    advanceStage(p, 30)
    advanceStage(p, 30)
    expect(p.character.name).toBe('リザードン')
    const before = { hp: p.hp, maxHp: p.maxHp, moveIds: [...p.moveIds] }
    expect(advanceStage(p, 30)).toBe(false)
    expect(p.hp).toBe(before.hp)
    expect(p.maxHp).toBe(before.maxHp)
    expect(p.moveIds).toEqual(before.moveIds)
  })

  it('沒帶進化卡（只有一階）不會動', () => {
    const p = { loadout: [{ char: { id: 'STC04-001', hp: 120 }, moveIds: ['x'] }], stageIndex: 0, hp: 120, maxHp: 120 }
    expect(advanceStage(p, 30)).toBe(false)
    expect(p.maxHp).toBe(120)
  })

  it('單人爬塔那種沒有 loadout 的玩家不會爆炸', () => {
    const p = { character: { id: 'X' }, moveIds: ['x'], hp: 100, maxHp: 100 }
    expect(advanceStage(p, 30)).toBe(false)
    expect(p.hp).toBe(100)
  })
})

describe('進化卡在對戰中的兩個結果', () => {
  const EVO_CARD = { id: 'ESW02-012', name: '進化チャンス！', type: '進化' }
  function ctxWith(face) {
    const mover = {
      loadout: [
        { char: { id: 'STC02-001', hp: 120 }, moveIds: ['a', 'b', 'c', 'ESW02-012'] },
        { char: { id: 'ESC02-002', hp: 150 }, moveIds: ['d', 'e', 'f', 'ESW02-013'] }
      ],
      stageIndex: 0, hp: 120, maxHp: 120, mods: [], diceModBadges: []
    }
    return {
      mover, opp: { mods: [], diceModBadges: [] }, mv: EVO_CARD,
      evolveFace: face, queue: [], cursor: 0, dmgToOpp: 0, dmgToSelf: 0
    }
  }

  it('進化骰出進化 → 換階', () => {
    const ctx = ctxWith(EVOLVE_FACE.hit)
    ctx.queue = [{ type: 'SPECIAL_EVOLVE', value: 30 }]
    expect(advanceEffectQueue(ctx)).toBeNull()
    expect(ctx.evolved).toBe(true)
    expect(ctx.mover.stageIndex).toBe(1)
    expect(ctx.mover.maxHp).toBe(150)
  })

  it('進化骰出空白 → 什麼都不發生，連記號都不留', () => {
    const ctx = ctxWith(EVOLVE_FACE.miss)
    ctx.queue = [{ type: 'SPECIAL_EVOLVE', value: 30 }]
    expect(advanceEffectQueue(ctx)).toBeNull()
    expect(ctx.evolved).toBeFalsy()
    expect(ctx.mover.stageIndex).toBe(0)
    expect(ctx.mover.maxHp).toBe(120)
    expect(ctx.mover.mods).toEqual([])
  })

  it('角色骰站立的額外回合，跟進化成不成功無關', () => {
    // 卡面括號：「進化サイコロが失敗でも行う。」
    for (const face of [EVOLVE_FACE.hit, EVOLVE_FACE.miss]) {
      const ctx = ctxWith(face)
      ctx.queue = [{ type: 'SPECIAL_EVOLVE', value: 30 }, { type: 'SPECIAL_EXTRA_TURN', value: 1 }]
      expect(advanceEffectQueue(ctx)).toBeNull()
      expect(ctx.extraTurn, `進化骰 ${face}`).toBe(1)
    }
  })

  it('沒擲到站立就沒有額外回合', () => {
    const ctx = ctxWith(EVOLVE_FACE.hit)
    ctx.queue = [{ type: 'SPECIAL_EVOLVE', value: 30 }]
    advanceEffectQueue(ctx)
    expect(ctx.extraTurn).toBeUndefined()
  })
})

describe('用過進化卡之後的封鎖', () => {
  it('每一張進化卡都會被列進封鎖名單，不分階段', () => {
    // 封的是「手上所有的進化卡」而不是剛剛那一張：進化成功後手牌換成下一階，
    // 那一階的進化卡是另一個 id，比對 id 擋不到。
    const chain = [...EVOLVES_INTO.keys()]
    expect(chain.length).toBeGreaterThan(0)
    for (const moveId of chain) {
      const p = { moveIds: [moveId, 'STW01-001', 'STW01-002', 'STW01-003'] }
      expect(evolutionBanIds(p)).toEqual([moveId])
    }
  })

  it('手上沒有進化卡就不封任何東西', () => {
    const p = { moveIds: ['STW01-001', 'STW01-002'] }
    expect(evolutionBanIds(p)).toEqual([])
  })

  it('封鎖名單進了 banMoves 之後，moveRestriction 就擋得住那張卡', () => {
    const moveId = [...EVOLVES_INTO.keys()][0]
    const p = { moveIds: [moveId, 'STW01-001'], mods: [] }
    expect(moveRestriction(p, moveId)).toBeNull()
    p.mods.push({ step: STEP.MOVE_SELECT, kind: 'banMoves', ids: evolutionBanIds(p), from: '進化チャンス！' })
    expect(moveRestriction(p, moveId)).toEqual({ reason: 'banned', from: '進化チャンス！' })
    // 同一回合的其他招式不受影響。
    expect(moveRestriction(p, 'STW01-001')).toBeNull()
  })

  it('上一回合用過的招式本來就擋得住（跟進化那條是兩回事）', () => {
    const p = { moveIds: ['STW01-001'], committedLastMoveId: 'STW01-001' }
    expect(moveRestriction(p, 'STW01-001')).toEqual({ reason: 'lastUsed' })
  })
})
