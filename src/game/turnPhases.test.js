/*
 * 規格對得上引擎嗎。
 *
 * 這一組測試是 turnPhases.js 能被信任的理由。一份寫得很漂亮但沒人檢查的規格，
 * 半年後就會變成註解 —— 引擎加了階段、改了轉移，規格原地不動，而讀規格的人
 * （包括之後要寫伺服器的人）不會知道。
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'fs'
import { ACTOR, ALL_PHASES, EVOLUTION_MUTATES, PHASES, isLegalTransition, phaseAccepts } from './turnPhases'
import { DICE_PHASES, IN_TURN_PHASES, OUTSIDE_TURN, RESOLVING_PHASES, TURN_STEPS } from './turnSteps'
import { advanceStage } from './evolution'

const ENGINE = readFileSync('src/composables/useBattleState.js', 'utf8')

describe('規格涵蓋引擎真的會做的事', () => {
  it('引擎進得去的每一個階段都在規格裡', () => {
    const entered = [...new Set([...ENGINE.matchAll(/enterPhase\("(\w+)"/g)].map(m => m[1]))]
    expect(entered.length).toBeGreaterThan(0)
    expect(entered.filter(p => !PHASES[p])).toEqual([])
  })

  it('規格裡的每一個階段，引擎真的到得了（沒有寫假的）', () => {
    const entered = new Set([...ENGINE.matchAll(/enterPhase\("(\w+)"/g)].map(m => m[1]))
    // select 是開局狀態、drawingFirst 由連線流程直接指派，兩者不經過 enterPhase。
    const setByOtherMeans = ['select', 'drawingFirst']
    const unreachable = ALL_PHASES.filter(p => !entered.has(p) && !setByOtherMeans.includes(p))
    expect(unreachable).toEqual([])
  })

  it('每個階段在等的動作，引擎真的有那個函式', () => {
    const missing = []
    for (const [phase, spec] of Object.entries(PHASES)) {
      for (const action of spec.waitingOn) {
        if (!new RegExp(`function ${action}\\b`).test(ENGINE)) missing.push(`${phase} → ${action}`)
      }
    }
    expect(missing).toEqual([])
  })
})

describe('轉移圖本身是完整的', () => {
  it('每一條 next 都指向真的存在的階段', () => {
    const bad = []
    for (const [phase, spec] of Object.entries(PHASES)) {
      for (const to of spec.next) if (!PHASES[to]) bad.push(`${phase} → ${to}`)
    }
    expect(bad).toEqual([])
  })

  it('除了開局，每個階段都有人走得進去', () => {
    const reachable = new Set(['select'])
    for (const spec of Object.values(PHASES)) spec.next.forEach(p => reachable.add(p))
    expect(ALL_PHASES.filter(p => !reachable.has(p))).toEqual([])
  })

  it('每個階段都有出路，不會走進死巷', () => {
    expect(ALL_PHASES.filter(p => PHASES[p].next.length === 0)).toEqual([])
  })

  it('actor 只用定義好的那幾種', () => {
    const allowed = Object.values(ACTOR)
    expect(ALL_PHASES.filter(p => !allowed.includes(PHASES[p].actor))).toEqual([])
  })

  it('每個階段都講得出重連要帶什麼', () => {
    // resolve 之外都要有；resolve 也有（effectCtx），所以一律要求非空。
    expect(ALL_PHASES.filter(p => PHASES[p].needs.length === 0)).toEqual([])
  })
})

describe('跟既有的 turnSteps 對得上', () => {
  it('標成 step 的階段，turnSteps 裡也在同一個 step', () => {
    for (const [phase, spec] of Object.entries(PHASES)) {
      if (!spec.step) continue
      const owner = TURN_STEPS.find(s => s.phases.includes(phase))
      expect(owner, `${phase} 不在任何 turnSteps 的步驟裡`).toBeTruthy()
      expect(owner.key, `${phase} 的步驟對不上`).toBe(spec.step)
    }
  })

  it('沒有 step 的階段就是回合外的那幾個', () => {
    const outside = ALL_PHASES.filter(p => !PHASES[p].step)
    expect([...outside].sort()).toEqual([...OUTSIDE_TURN].sort())
  })

  it('回合內的階段兩邊一致', () => {
    const inTurn = ALL_PHASES.filter(p => PHASES[p].step)
    expect([...inTurn].sort()).toEqual([...IN_TURN_PHASES].sort())
  })

  it('擲骰那一段三個階段都在', () => {
    const dice = ALL_PHASES.filter(p => PHASES[p].step === 'diceRoll')
    expect([...dice].sort()).toEqual([...DICE_PHASES].sort())
  })

  it('結算那一段兩邊一致', () => {
    const resolving = ALL_PHASES.filter(p => ['resolve', 'damage'].includes(PHASES[p].step))
    expect([...resolving].sort()).toEqual([...RESOLVING_PHASES].sort())
  })
})

describe('進化改的欄位', () => {
  it('EVOLUTION_MUTATES 跟 advanceStage 真的改的東西一致', () => {
    // 這一條是為了重連：少列一樣，重連回來就會變成「進化過的角色用著進化前的手牌」。
    const p = {
      stageIndex: 0,
      character: { id: 'c1', name: '一階' },
      moveIds: ['a', 'b', 'c', 'd'],
      maxHp: 120,
      hp: 100,
      loadout: [
        { char: { id: 'c1', name: '一階' }, moveIds: ['a', 'b', 'c', 'd'] },
        { char: { id: 'c2', name: '二階' }, moveIds: ['e', 'f', 'g', 'h'] }
      ]
    }
    const before = JSON.parse(JSON.stringify(p))
    expect(advanceStage(p, 30)).toBe(true)
    const changed = Object.keys(p).filter(k => JSON.stringify(p[k]) !== JSON.stringify(before[k]))
    expect([...changed].sort()).toEqual([...EVOLUTION_MUTATES].sort())
  })

  it('進化加的血，上限跟現值一起加', () => {
    const p = {
      stageIndex: 0, character: { id: 'c1' }, moveIds: ['a'], maxHp: 120, hp: 100,
      loadout: [{ char: { id: 'c1' }, moveIds: ['a'] }, { char: { id: 'c2' }, moveIds: ['b'] }]
    }
    advanceStage(p, 30)
    expect(p.maxHp).toBe(150)
    expect(p.hp).toBe(130)
  })
})

describe('伺服器拿來擋指令的兩個函式', () => {
  it('phaseAccepts 只放行那個階段在等的動作', () => {
    expect(phaseAccepts('moveSelect', 'pickMove')).toBe(true)
    expect(phaseAccepts('moveSelect', 'resolveTurn')).toBe(false)
    expect(phaseAccepts('resolve', 'pickMove')).toBe(false)
    expect(phaseAccepts('沒這個階段', 'pickMove')).toBe(false)
  })

  it('isLegalTransition 擋得住亂跳', () => {
    expect(isLegalTransition('moveSelect', 'diceRoll')).toBe(true)
    expect(isLegalTransition('diceRoll', 'resolve')).toBe(true)
    // 連打：結算完回到擲骰，同一招再來一次。
    expect(isLegalTransition('resolve', 'diceRoll')).toBe(true)
    // 選招不能直接跳到結算。
    expect(isLegalTransition('moveSelect', 'resolve')).toBe(false)
    expect(isLegalTransition('win', 'diceRoll')).toBe(false)
  })
})
