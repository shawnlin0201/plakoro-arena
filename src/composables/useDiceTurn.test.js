/*
 * 「現在輪得到我動嗎」的規則。
 *
 * 這一組測試存在的理由很具體：3D 對戰桌接上引擎的過程中，同一種錯反覆出現了五次 ——
 * 畫面自己記一份狀態，然後在引擎改變狀態時沒跟上（出招槽、判定面板、傷害數字、
 * 連打、選招時機）。每一次的修法都是「改成問引擎」。
 *
 * 所以把「問引擎」這件事釘在這裡：規則只有一份，兩張皮共用，而且有測試擋著。
 */
import { describe, expect, it } from 'vitest'
import { DICE_PHASES, IN_TURN_PHASES, OUTSIDE_TURN, TURN_STEPS } from '../game/turnSteps'
import { moveRestriction, usableMoveIds } from '../game/moveRestriction'
import { STEP } from '../game/turnMods'

describe('回合階段的名冊', () => {
  it('擲骰那一段包含兩個重擲階段 —— 重擲是擲骰的一部分，不是另一步', () => {
    expect(DICE_PHASES).toContain('diceRoll')
    expect(DICE_PHASES).toContain('rerollPick')
    expect(DICE_PHASES).toContain('rerollThrow')
  })

  it('選招不在擲骰那一段裡 —— 兩者能不能動的條件不一樣', () => {
    expect(DICE_PHASES).not.toContain('moveSelect')
    expect(IN_TURN_PHASES).toContain('moveSelect')
  })

  it('回合內與回合外的階段沒有重疊', () => {
    for (const p of OUTSIDE_TURN) expect(IN_TURN_PHASES).not.toContain(p)
  })

  it('每一步都至少有一個階段，沒有空的步驟', () => {
    for (const step of TURN_STEPS) expect(step.phases.length).toBeGreaterThan(0)
  })
})

describe('哪幾張招式現在不能用', () => {
  const player = (over = {}) => ({ moveIds: ['m1', 'm2', 'm3', 'm4'], mods: [], ...over })

  it('上一回合用過的那張擋住', () => {
    const p = player({ committedLastMoveId: 'm2' })
    expect(moveRestriction(p, 'm2')).toEqual({ reason: 'lastUsed' })
    expect(moveRestriction(p, 'm1')).toBeNull()
  })

  it('被效果封住的擋住，而且說得出是被誰封的', () => {
    const p = player({ mods: [{ step: STEP.MOVE_SELECT, kind: 'banMoves', ids: ['m3'], from: 'そそのかす' }] })
    expect(moveRestriction(p, 'm3')).toEqual({ reason: 'banned', from: 'そそのかす' })
  })

  it('兩條同時成立時，先報「上一回合用過」—— 那是玩家自己做的事，比較好懂', () => {
    const p = player({
      committedLastMoveId: 'm1',
      mods: [{ step: STEP.MOVE_SELECT, kind: 'banMoves', ids: ['m1'], from: '縛る' }]
    })
    expect(moveRestriction(p, 'm1').reason).toBe('lastUsed')
  })

  it('usableMoveIds 把擋住的都濾掉', () => {
    const p = player({
      committedLastMoveId: 'm1',
      mods: [{ step: STEP.MOVE_SELECT, kind: 'banMoves', ids: ['m2', 'm3'], from: 'X' }]
    })
    expect(usableMoveIds(p)).toEqual(['m4'])
  })

  it('DICE_ROLL 的 mod 不會擋到選招 —— 兩個步驟各管各的', () => {
    const p = player({ mods: [{ step: STEP.DICE_ROLL, kind: 'banMoves', ids: ['m1'], from: 'X' }] })
    expect(moveRestriction(p, 'm1')).toBeNull()
  })

  it('沒有玩家或沒有招式時不當掉，回傳沒擋住', () => {
    expect(moveRestriction(null, 'm1')).toBeNull()
    expect(moveRestriction(player(), null)).toBeNull()
    expect(usableMoveIds(null)).toEqual([])
  })
})
