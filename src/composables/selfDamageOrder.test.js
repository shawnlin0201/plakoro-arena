/*
 * 自傷招式的結算順序。
 *
 * 規則：先結算自己傷害自己的那一下，再打對面。自傷把自己打到 0 的話，這一局就結束，
 * 出招的這一方輸 —— 對面那一下不會發生。
 *
 * 順序不只是演出。ボルテッカー（打 40、自傷 30）、だいばくはつ（打 100、自傷 120）
 * 這類招式，同一個局面在兩種順序下會走到不同的結果：先打對面的話，雙方可能同時歸零，
 * 而那是另一種局面。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { useBattleState } from './useBattleState'

const mv = (id, baseDamage, selfDamage) => ({
  id, name: id, nameJa: id, type: 'かみなり',
  cost: ['かみなり'], baseDamage,
  effect: '', effectType: selfDamage ? 'DAMAGE_SELF' : '', effectValue: selfDamage || 0,
  chara: []
})
const MOVES = {
  // 打 40、自傷 30（ボルテッカー 的形狀）
  SUICIDE: mv('SUICIDE', 40, 30),
  // 打 100、自傷 120（だいばくはつ 的形狀）
  BOOM: mv('BOOM', 100, 120),
  // 不自傷的對照組
  PLAIN: mv('PLAIN', 40, 0),
  // 回血
  HEAL: mv('HEAL', 0, -30)
}
const ch = id => ({ id, name: id, type: 'かみなり', hp: 120, weaknesses: [], moves: Object.keys(MOVES), battleMoves: Object.keys(MOVES) })

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

/**
 * 開一局，A 用 moveId 打 B，雙方血量自訂。
 *
 * 非同步：倒下的動畫是 Promise 串的（frameOutDeadMon），只推進假時鐘不夠 ——
 * 還要讓 microtask 跑完，勝負才會寫進 state。
 */
async function play(moveId, { aHp, bHp }) {
  const battle = useBattleState(ref(MOVES), ref([ch('A1'), ch('B1')]))
  battle.resetGame()
  battle.setDiceMode('physical')
  for (const [k, id] of [['A', 'A1'], ['B', 'B1']]) {
    const p = battle.state.players[k]
    p.character = ch(id); p.moveIds = Object.keys(MOVES)
    p.hp = k === 'A' ? aHp : bHp; p.maxHp = 120
    p.loadout = [{ char: ch(id), moveIds: Object.keys(MOVES) }]; p.stageIndex = 0
  }
  battle.startBattle('A')
  battle.state.turnCount = 2
  battle.pickMove(moveId)
  const m = MOVES[moveId]
  const dmgInfo = battle.computeDisplayDamage(m, battle.state.players.A, battle.state.players.B)
  battle.resolveTurn({ kind: 'success', dmgInfo })
  await vi.advanceTimersByTimeAsync(20000)
  return battle
}

describe('自傷先結算', () => {
  it('自傷把自己打到 0 → 出招那一方輸，對面毫髮無傷', async () => {
    // A 剩 20，用自傷 30 的招式打滿血的 B。自傷先結算 → A 歸零 → A 輸，B 沒掉血。
    const b = await play('SUICIDE', { aHp: 20, bHp: 120 })
    expect(b.state.phase).toBe('win')
    expect(b.state.winner).toBe('B')
    expect(b.state.players.A.hp).toBe(0)
    expect(b.state.players.B.hp, '對面那一下不該發生').toBe(120)
  })

  it('自爆也一樣：自己先倒就是自己輸，不是同歸於盡', async () => {
    // 先自傷的話 A 先倒，B 活著。
    const b = await play('BOOM', { aHp: 100, bHp: 50 })
    expect(b.state.winner).toBe('B')
    expect(b.state.players.A.hp).toBe(0)
    expect(b.state.players.B.hp).toBe(50)
  })

  it('自傷沒把自己打死 → 照常打對面', async () => {
    const b = await play('SUICIDE', { aHp: 120, bHp: 120 })
    expect(b.state.players.A.hp).toBe(90)
    expect(b.state.players.B.hp).toBe(80)
    expect(b.state.phase).not.toBe('win')
  })

  it('自傷活下來、對面被打死 → 出招那一方贏', async () => {
    const b = await play('SUICIDE', { aHp: 120, bHp: 30 })
    expect(b.state.winner).toBe('A')
    expect(b.state.players.A.hp).toBe(90)
    expect(b.state.players.B.hp).toBe(0)
  })

  it('剛好剩一滴血：自傷扣到 0 才算倒，扣不到 0 就繼續', async () => {
    const b = await play('SUICIDE', { aHp: 31, bHp: 120 })
    expect(b.state.players.A.hp).toBe(1)
    expect(b.state.players.B.hp, 'A 活著，對面照樣要挨打').toBe(80)
    expect(b.state.phase).not.toBe('win')
  })

  it('不自傷的招式不受影響', async () => {
    const b = await play('PLAIN', { aHp: 10, bHp: 120 })
    expect(b.state.players.A.hp).toBe(10)
    expect(b.state.players.B.hp).toBe(80)
  })

  it('回血型的自傷（負值）照樣先結算，而且不會讓人歸零', async () => {
    const b = await play('HEAL', { aHp: 50, bHp: 120 })
    expect(b.state.players.A.hp).toBe(80)
    expect(b.state.players.B.hp).toBe(120)
  })

  it('回血不會超過上限', async () => {
    const b = await play('HEAL', { aHp: 110, bHp: 120 })
    expect(b.state.players.A.hp).toBe(120)
  })
})
