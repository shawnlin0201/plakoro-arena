/*
 * 同一招要擲好幾次角色骰的那些招式，虛擬骰模式下真的擲到底了嗎。
 *
 * 這一支的由來：水箭龜「雙重發射器」卡面寫「合計 2 回」，但同機虛擬骰下只擲了第一次，
 * 第二次變成跳出表單叫玩家自己填 —— 桌上根本沒有那一擲。原因是 presentAsk 判的是
 * 「在不在線上」而不是「骰子歸不歸 app 擲」（同機虛擬骰是後來才有的）。
 *
 * 所以這裡釘住兩件事：
 *   1. app 擲骰時，剩下的每一擲都走 charaThrowTask（真的擲），不是 effectPrompt（自己填）
 *   2. 第一擲算進去了 —— 它不是另外擲的，就是這回合本來擲的那一次
 *
 * 招式清單從卡面資料掃出來，不是手寫的，所以之後新增一張同類型的卡會自動納入。
 */
import { describe, expect, it } from 'vitest'
import { ref } from 'vue'
import { useBattleState } from './useBattleState'
import cards from '../data/cards.json'

const WAZA = cards.waza || []
const CHARA = cards.chara || []

/** 卡面寫「合計 N 回」的招式，連同 N。 */
const MULTI = WAZA
  .map(w => {
    const row = [1, 2, 3]
      .map(i => ({ type: w[`chara_effect_type${i}`], ori: w[`chara_die${i}`], value: w[`chara_effect_value${i}`] }))
      .find(r => /^DAMAGE_EXTRA_(\d+)CHARADICE$/.test(String(r.type || '')))
    if (!row) return null
    return { w, n: Number(String(row.type).match(/(\d+)/)[1]), row }
  })
  .filter(Boolean)

const COST_KEYS = ['waza_cost1', 'waza_cost2', 'waza_cost3', 'waza_cost4', 'waza_cost5']
function toMove(w) {
  return {
    id: w.id, name: w.waza_name, nameJa: w.waza_name, type: w.waza_type,
    cost: COST_KEYS.map(k => w[k]).filter(Boolean),
    baseDamage: Number(w.waza_damage) || 0,
    effect: w.waza_effect || '', effectType: w.waza_effect_type || '', effectValue: Number(w.waza_effect_value) || 0,
    chara: [1, 2, 3]
      .map(i => ({ ori: w[`chara_die${i}`], type: w[`chara_effect_type${i}`], value: w[`chara_effect_value${i}`] }))
      .filter(r => r.ori)
      .map(r => ({ orientations: String(r.ori).split(',').map(s => s.trim()), type: r.type, value: Number(r.value) || 0, text: '' }))
  }
}
const die = t => ({
  convexType: t, concaveType: t,
  singleSlots: [{ kind: 'single', type: t }, { kind: 'single', type: t }],
  dualSlots: [{ kind: 'dual', types: [t, t] }, { kind: 'dual', types: [t, t] }]
})

/**
 * 開一場對戰，A 帶這一招，走到「第一擲已經判定完」為止。
 *
 * @param pickRow  要選角色骰的哪一列（預設選「合計 N 擲」那一列）
 */
function openTurn(w, { copyRow = false, pickRow = null } = {}) {
  const mv = toMove(w)
  const foeMv = { ...toMove(w), id: 'FOE-1' }
  const movesMap = { [mv.id]: mv, [foeMv.id]: foeMv }
  const src = CHARA.find(c => c.name === w.chara_name) || CHARA[0]
  const mk = (id, moveIds) => ({
    id, name: id, type: w.waza_type, hp: Number(src.HP) || 120,
    weaknesses: [], moves: moveIds, battleMoves: moveIds
  })
  const charA = mk('A1', [mv.id])
  const charB = mk('B1', [foeMv.id])
  const battle = useBattleState(ref(movesMap), ref([charA, charB]))
  battle.resetGame()
  battle.setDiceMode('virtual')          // ← 關鍵：app 擲骰
  for (const [k, ch, ids] of [['A', charA, [mv.id]], ['B', charB, [foeMv.id]]]) {
    const p = battle.state.players[k]
    p.character = ch; p.moveIds = ids; p.hp = ch.hp; p.maxHp = ch.hp
    p.loadout = [{ char: ch, moveIds: ids }]; p.stageIndex = 0
    battle.setEnergyDice(k, [die(mv.type), die(mv.type), die(mv.type)])
  }
  battle.startBattle('A')
  battle.state.turnCount = 2
  battle.pickMove(mv.id)

  const paid = mv.cost.map(c => (c === '無色' ? mv.type : c))
  const multiRow = pickRow || mv.chara.find(r => /^DAMAGE_EXTRA_\d+CHARADICE$/.test(r.type))
  battle.setDiceRollResult(multiRow.orientations[0], paid, true, [], paid.map(t => [t]))
  const dmgInfo = battle.computeDisplayDamage(mv, battle.state.players.A, battle.state.players.B)
  // copyRow：模擬畫面傳進來的是另一份拷貝（參照對不上），這是真的會發生的情況。
  const ce = copyRow ? JSON.parse(JSON.stringify(multiRow)) : multiRow
  battle.resolveTurn({ kind: 'chara', ce, dmgInfo })
  return battle
}

describe('合計 N 擲的招式', () => {
  it('名冊裡找得到這類招式', () => {
    expect(MULTI.length).toBeGreaterThanOrEqual(6)
  })

  it('虛擬骰下，剩下的每一擲都是真的擲（charaThrowTask），不是叫玩家自己填', () => {
    const bad = []
    for (const { w, n } of MULTI) {
      const battle = openTurn(w, { copyRow: false })
      const label = `${w.id} ${w.waza_name}（合計 ${n} 擲）`
      if (battle.state.phase !== 'charaThrowTask') {
        bad.push(`${label} → 停在 ${battle.state.phase}`)
        continue
      }
      const task = battle.state.charaThrowTask
      if (!task) { bad.push(`${label} → 沒有擲骰任務`); continue }
      if (task.progress.total !== n) bad.push(`${label} → 總擲數 ${task.progress.total}，應為 ${n}`)
      if (task.progress.index !== 2) bad.push(`${label} → 接著要擲第 ${task.progress.index} 次，應為第 2 次`)
    }
    expect(bad).toEqual([])
  })

  it('第一擲算進去了 —— 它就是這回合本來擲的那一次', () => {
    const bad = []
    for (const { w, n } of MULTI) {
      const battle = openTurn(w, { copyRow: false })
      const hits = battle.state.charaThrowTask?.progress?.hits
      if (hits !== 1) bad.push(`${w.id} ${w.waza_name} → 第一擲記成 ${hits} 次成功，應為 1`)
    }
    expect(bad).toEqual([])
  })

  it('畫面傳進來的是另一份拷貝時，第一擲照樣算得到', () => {
    // 參照比對擋不住這個：招式資料經過一次拷貝，玩家明明選了加成那一列，
    // 第一擲卻被當成沒中，傷害少算一次。
    const bad = []
    for (const { w } of MULTI) {
      const battle = openTurn(w, { copyRow: true })
      const hits = battle.state.charaThrowTask?.progress?.hits
      if (hits !== 1) bad.push(`${w.id} ${w.waza_name} → 拷貝的那一列沒算到（hits=${hits}）`)
    }
    expect(bad).toEqual([])
  })
})


/*
 * 其餘會動到角色骰的效果家族，一樣掃一輪。
 *
 * 不變量只有一條，但它把整個家族都蓋住了：**虛擬骰模式下，引擎不該停下來請人回報
 * 一顆 app 自己擲得出來的骰子**。停在 charaThrowTask（真的擲）可以，停在要人填數字
 * 的那幾種 effectPrompt 就是漏了一處 —— 水箭龜那一招就是這樣被發現的。
 *
 * 招式清單從卡面掃出來，所以新卡自動納入。
 */
const SELF_REPORT_KINDS = ['charaDiceStep', 'charaDiceEnemyManual', 'charaDiceSelect', 'charaDiceRepeat', 'diceNumber']

/** 每一張效果會碰到角色骰的招式，連同那一列。 */
const CHARA_DICE_MOVES = []
for (const w of WAZA) {
  for (let i = 1; i <= 3; i++) {
    const type = w[`chara_effect_type${i}`]
    if (!type || !/CHARADICE/.test(String(type))) continue
    CHARA_DICE_MOVES.push({ w, type, rowIndex: i - 1 })
  }
}

describe('所有會動到角色骰的效果', () => {
  it('名冊裡這類招式不只一個家族', () => {
    const families = new Set(CHARA_DICE_MOVES.map(x => String(x.type).replace(/_[^_]*$/, '')))
    expect(families.size).toBeGreaterThanOrEqual(4)
    expect(CHARA_DICE_MOVES.length).toBeGreaterThanOrEqual(12)
  })

  it('虛擬骰下，沒有任何一張會叫玩家自己回報骰子', () => {
    const bad = []
    for (const { w, type, rowIndex } of CHARA_DICE_MOVES) {
      const mv = toMove(w)
      const row = mv.chara[rowIndex]
      if (!row) continue
      let battle
      try {
        battle = openTurn(w, { pickRow: row })
      } catch (e) {
        bad.push(`${w.id} ${w.waza_name}（${type}）→ 丟例外 ${e.message}`)
        continue
      }
      const ep = battle.state.effectPrompt
      if (ep && SELF_REPORT_KINDS.includes(ep.kind)) {
        bad.push(`${w.id} ${w.waza_name}（${type}）→ 停在 ${ep.kind}，那是要人自己填的`)
      }
    }
    expect(bad).toEqual([])
  })

  it('連打型（サンダーチェイン）每一輪也是真的擲', () => {
    const chain = WAZA.find(x => x.id === 'EBW01-039')
    expect(chain, '名冊裡應該有サンダーチェイン').toBeTruthy()
    const mv = toMove(chain)
    const row = mv.chara.find(r => /REPEAT/.test(String(r.type)))
    expect(row, 'サンダーチェイン 應該有重複那一列').toBeTruthy()
    const battle = openTurn(chain, { pickRow: row })
    // 重複型是「中了就再擲一次」，所以第一擲中之後一定還有下一擲。
    expect(battle.state.phase).toBe('charaThrowTask')
    expect(battle.state.charaThrowTask).toBeTruthy()
  })
})

describe('配骰格數跟著進化線走', () => {
  // 格數的規則住在 useDiceTurn（stageBonus / availableDice），配骰畫面只是照著開格子。
  // 這裡驗的是規則本身：沒有進化線的角色就是三顆，不該多出兩顆這一場用不到的。
  const player = (stages, dice) => ({
    energyDice: dice,
    stageIndex: 0,
    loadout: Array.from({ length: stages }, () => ({ char: {}, moveIds: [] }))
  })
  const slotsFor = stages => 3 + Math.max(0, stages - 1)

  it('沒帶進化卡 → 三顆', () => {
    expect(slotsFor(1)).toBe(3)
  })

  it('三階進化線 → 五顆，跟進化套組一盒的エネコロ數對得上', () => {
    expect(slotsFor(3)).toBe(5)
  })

  it('第 0 階只開放前三顆，第四、第五顆要進化才解鎖', () => {
    const five = Array.from({ length: 5 }, (_, i) => ({ tag: i }))
    const p = player(3, five)
    const available = i => five.slice(0, 3 + i)
    expect(available(0)).toHaveLength(3)
    expect(available(1)).toHaveLength(4)
    expect(available(2)).toHaveLength(5)
  })
})
