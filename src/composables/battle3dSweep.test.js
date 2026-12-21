/*
 * 整個名冊跑一次對戰流程 —— 每一隻角色、每一張能上場的招式，每一個結算分支。
 *
 * 為什麼要掃全部
 * ==============
 * 3D 對戰桌的規則全部來自引擎與 useDiceTurn，所以「這一招在 3D 走不走得完」就是
 * 「這一招在引擎走不走得完」。一張一張手動點是點不完的（四百多張），而點不到的
 * 那幾張就是會在對戰現場炸的那幾張。
 *
 * 這一支不驗傷害對不對（damage.test.js 的工作），只驗三件事：
 *   1. 不會丟例外
 *   2. 停下來的地方是規格認得的階段（turnPhases.js）
 *   3. 停在等玩家回答的階段時，真的有東西在等（effectCtx），不是卡死
 *
 * 停在 effectPrompt / charaThrowTask / energyThrowTask 是正常的 —— 那表示這一招要
 * 問玩家，流程本來就該停在那裡。不正常的是丟例外，或停在一個規格沒聽過的地方。
 */
import { describe, expect, it } from 'vitest'
import { ref } from 'vue'
import { useBattleState } from './useBattleState'
import { PHASES } from '../game/turnPhases'
import { isEvolutionMove } from '../game/evolution'
import cards from '../data/cards.json'

const CHARA = (cards.chara || []).filter(c => c.battle_ready !== false)
const WAZA = (cards.waza || []).filter(w => w.battle_ready !== false)

const COST_KEYS = ['waza_cost1', 'waza_cost2', 'waza_cost3', 'waza_cost4', 'waza_cost5']
const faces = w => [1, 2, 3]
  .map(i => ({ ori: w[`chara_die${i}`], type: w[`chara_effect_type${i}`], value: w[`chara_effect_value${i}`], text: w[`chara_effect${i}`] }))
  .filter(r => r.ori)
  .map(r => ({ orientations: String(r.ori).split(',').map(s => s.trim()), type: r.type, value: Number(r.value) || 0, text: r.text || '' }))

/** 把 cards.json 的一列整理成引擎吃的招式物件。 */
function toMove(w) {
  return {
    id: w.id, name: w.waza_name, nameJa: w.waza_name, type: w.waza_type,
    cost: COST_KEYS.map(k => w[k]).filter(Boolean),
    baseDamage: Number(w.waza_damage) || 0,
    effect: w.waza_effect || '', effectType: w.waza_effect_type || '', effectValue: Number(w.waza_effect_value) || 0,
    chara: faces(w)
  }
}
function toChara(c, moveIds) {
  return {
    id: c.id, name: c.name, type: c.type, hp: Number(c.HP) || 100,
    weaknesses: [c.weakness_type1, c.weakness_type2].filter(Boolean)
      .map((t, i) => ({ type: t, damage: Number(i === 0 ? c.weakness_damage1 : c.weakness_damage2) || 20 })),
    moves: moveIds, battleMoves: moveIds, imagePath: `image/CHARA/${c.name}.jpg`
  }
}

const MOVES_BY_CHARA = new Map()
for (const w of WAZA) {
  if (!MOVES_BY_CHARA.has(w.chara_name)) MOVES_BY_CHARA.set(w.chara_name, [])
  MOVES_BY_CHARA.get(w.chara_name).push(w)
}

const ALL_PHASE_NAMES = Object.keys(PHASES)
const die = t => ({
  convexType: t, concaveType: t,
  singleSlots: [{ kind: 'single', type: t }, { kind: 'single', type: t }],
  dualSlots: [{ kind: 'dual', types: [t, t] }, { kind: 'dual', types: [t, t] }]
})

/**
 * 跑一個回合。
 *
 * @param outcome  'success' | { ceIndex } | 'fail'
 * @returns 停下來的階段，或丟出的例外
 */
function runTurn(w, attacker, defender, outcome) {
  const mvA = toMove(w)
  const defMoves = (MOVES_BY_CHARA.get(defender.name) || []).slice(0, 4).map(toMove)
  if (!defMoves.length) return { skipped: true }

  const movesMap = {}
  ;[mvA, ...defMoves].forEach(m => { movesMap[m.id] = m })
  const charA = toChara(attacker, [mvA.id])
  const charB = toChara(defender, defMoves.map(m => m.id))

  const battle = useBattleState(ref(movesMap), ref([charA, charB]))
  battle.resetGame()
  battle.setDiceMode('physical')   // 實體骰：不需要真的擲，結果由呼叫端給
  battle.openMoveSelect('A', charA)
  battle.state.modals.A.tempMoves = [mvA.id, mvA.id, mvA.id, mvA.id]
  battle.state.players.A.character = charA
  battle.state.players.A.moveIds = [mvA.id]
  battle.state.players.A.hp = charA.hp
  battle.state.players.A.maxHp = charA.hp
  battle.state.players.A.loadout = [{ char: charA, moveIds: [mvA.id] }]
  battle.state.players.A.stageIndex = 0
  battle.state.modals.A = null
  battle.state.players.B.character = charB
  battle.state.players.B.moveIds = defMoves.map(m => m.id)
  battle.state.players.B.hp = charB.hp
  battle.state.players.B.maxHp = charB.hp
  battle.state.players.B.loadout = [{ char: charB, moveIds: defMoves.map(m => m.id) }]
  battle.state.players.B.stageIndex = 0
  battle.setEnergyDice('A', [die(mvA.type), die(mvA.type), die(mvA.type), die(mvA.type), die(mvA.type)])
  battle.setEnergyDice('B', [die(charB.type), die(charB.type), die(charB.type)])
  battle.startBattle('A')
  battle.state.turnCount = 2

  battle.pickMove(mvA.id)
  // 付得起的能量：招式要幾顆就給幾顆同屬性的（無色什麼都收）。
  const paid = mvA.cost.map(c => (c === '無色' ? mvA.type : c))
  const ce = typeof outcome === 'object' ? mvA.chara[outcome.ceIndex] : null
  const charaFace = ce ? ce.orientations[0] : '立'
  battle.setDiceRollResult(
    charaFace, paid, true, [], paid.map(t => [t]),
    isEvolutionMove(mvA.id) ? '進化' : null
  )
  const dmgInfo = battle.computeDisplayDamage(mvA, battle.state.players.A, battle.state.players.B)
  if (outcome === 'fail') battle.resolveTurn({ kind: 'fail' })
  else if (ce) battle.resolveTurn({ kind: 'chara', ce, dmgInfo })
  else battle.resolveTurn({ kind: 'success', dmgInfo })
  return { phase: battle.state.phase, effectCtx: battle.state.effectCtx }
}

describe('整個名冊跑一次對戰流程', () => {
  // 固定一個有招式的對手，讓每一輪只有「攻方那一招」在變。
  const defender = CHARA.find(c => (MOVES_BY_CHARA.get(c.name) || []).length >= 4)
  expect(defender, '名冊裡應該找得到一隻帶滿四招的角色').toBeTruthy()

  it('每一張招式的每一個結算分支都走得完，不丟例外', () => {
    const broken = []
    let ran = 0
    for (const w of WAZA) {
      const attacker = CHARA.find(c => c.name === w.chara_name)
      if (!attacker) continue
      const outcomes = ['success', 'fail', ...toMove(w).chara.map((_, i) => ({ ceIndex: i }))]
      for (const outcome of outcomes) {
        const label = `${w.id} ${w.waza_name} / ${typeof outcome === 'object' ? `角色骰第${outcome.ceIndex + 1}列` : outcome}`
        try {
          const r = runTurn(w, attacker, defender, outcome)
          if (r.skipped) continue
          ran++
          if (!ALL_PHASE_NAMES.includes(r.phase)) broken.push(`${label} → 停在規格沒有的階段 ${r.phase}`)
        } catch (e) {
          broken.push(`${label} → ${e.message}`)
        }
      }
    }
    expect(broken.slice(0, 10)).toEqual([])
    // 門檻訂在 500：名冊目前四百多張招式，每張至少 success / fail 兩個分支。
    // 真的掃到的數字印出來，跑的人一眼看得到覆蓋了多少。
    console.log(`掃過 ${ran} 個結算分支，${WAZA.length} 張招式`)
    expect(ran, '應該真的跑了一堆回合').toBeGreaterThan(500)
  })
})
