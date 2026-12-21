/*
 * 一個回合的擲骰規則，與畫面無關。
 *
 * 存在的理由：對戰有兩張皮 —— 原本的 2D 版面（DiceOverlay.vue）與 3D 對戰桌。兩邊問的
 * 是同一組問題：這回合擲幾顆能量骰、角色骰能不能擲、哪幾列效果選得了、成功與失敗是
 * 程式判的還是人自己報的。那些答案全部來自引擎種下的 mods（game/turnMods.js），一旦
 * 在兩個檔案裡各算一次，兩張皮就會慢慢對不上 —— 而且是「某張卡的某個效果在 3D 沒生效」
 * 這種只有現場才會發現的對不上。
 *
 * 所以規則住在這裡，畫面只負責畫。寫入引擎的動作（resolveTurn 等）也放這裡，
 * 因為「什麼時候按得下去」跟「按下去送什麼」是同一條規則的兩面。
 */
import { computed, inject, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { modOf, modSum, STEP } from '../game/turnMods'
import { EVOLVE_FACE, isEvolutionMove } from '../game/evolution'
import { isCharaColorConditionMet } from '../game/damage'
import { charaDiceOrientationAllowed } from '../game/effectQueue'
import { moveRestriction } from '../game/moveRestriction'
import { DICE_PHASES } from '../game/turnSteps'

export function useDiceTurn() {
  const battle = inject('battle')
  const online = inject('online')
  const { moves } = inject('characterData')
  const { t } = useI18n()
  const state = battle.state

  const mv = computed(() => moves.value[state.selectedMove])
  const p = computed(() => state.players[state.turnPlayer])
  const opp = computed(() => state.players[battle.opponentKey(state.turnPlayer)])
  const dmgInfo = computed(() => battle.computeDisplayDamage(mv.value, p.value, opp.value))
  const isFirstTurn = computed(() => state.turnCount === 0)

  // 骰子歸誰擲。以前這裡問的是「在不在線上」，因為當時只有連線對戰會擲骰 —— 同機對戰
  // 加了虛擬骰之後那個等式就不成立了（見 useBattleState 的 diceMode）。
  //
  // 下面每一條都是同一個問題的不同面向：要不要顯示擲骰按鈕、擲完要不要先確認、角色骰
  // 能不能重擲、「成功／失敗」是程式判的還是人自己報的。真骰模式下 app 什麼都不知道，
  // 所以兩邊都開著讓人自己點；虛擬骰模式下結果已經確定，再讓人選就是允許謊報。
  const appRollsDice = computed(() => battle.appRollsDice())

  // 這一擲是誰的回合、誰在看。鏡像的那一側只能看，不能按。
  const isMyTurn = computed(() => !online.myKey.value || online.myKey.value === state.turnPlayer)

  // ── 進化骰 ──────────────────────────────────────────────────────────────
  // 「進化チャンス！」要多擲一顆，卡面寫明跟角色骰同時擲。
  const withEvolveDie = computed(() => !!mv.value && isEvolutionMove(mv.value.id))
  const evolveFace = computed(() => state.evolveDieFace)
  const evolveAnswered = computed(() => !!evolveFace.value)
  const evolveLabel = computed(() =>
    !evolveAnswered.value ? '' : t(evolveFace.value === EVOLVE_FACE.hit ? 'dice.evolveHit' : 'dice.evolveMiss'))
  // 實體骰才給點。虛擬骰那一面是擲出來的，再讓人改就是允許謊報。
  const canReportEvolve = computed(() => withEvolveDie.value && !appRollsDice.value)
  function reportEvolve(face) {
    if (!canReportEvolve.value) return
    battle.setEvolveDieFace(face)
  }

  // ── 這一擲有幾顆骰 ──────────────────────────────────────────────────────
  // 進化卡不用能量，桌上也就不該有能量骰。擲了也沒有人會去讀那幾顆 —— 只是在桌上多放
  // 三顆沒有意義的骰子，還讓人以為這一招要付費用。
  // 基礎三顆，每進化一次多一顆（進化套組一盒五顆能量骰、三隻角色骰，剛好對得上
  // 三個階段）。新的那顆在進化當下就生效 —— 角色骰站立多出來的那一回合用的是新的顆數。
  const stageBonus = computed(() => p.value.stageIndex || 0)
  const energyCount = computed(() => {
    if (withEvolveDie.value) return 0
    return Math.max(0, (isFirstTurn.value ? 2 : 3) + stageBonus.value + modSum(p.value, STEP.DICE_ROLL, 'diceCount'))
  })
  const hasChara = computed(() =>
    mv.value && mv.value.chara && mv.value.chara.length > 0 && !modOf(p.value, STEP.DICE_ROLL, 'charaDieBlocked'))

  // 這一階段用得到的那幾顆。配骰時一次配滿五顆，但第四、第五顆要進化之後才解鎖 ——
  // 不切的話開場就會被要求「選兩顆不擲」，而那兩顆根本還不該在桌上。
  const availableDice = computed(() => (p.value.energyDice || []).slice(0, 3 + stageBonus.value))
  const configuredCount = computed(() => availableDice.value.length || 3)
  // 這一招一顆能量骰都不擲的話，不是「少擲幾顆」而是根本不用 —— 不該停下來問玩家要留
  // 下哪幾顆（問了也選不完，確定鍵會永遠按不下去）。
  const mustDrop = computed(() =>
    energyCount.value === 0 ? 0 : Math.max(0, configuredCount.value - energyCount.value))
  // 效果把骰子拿走時，由玩家說哪幾顆不擲 —— 三顆通常組得不一樣，「少一顆」是個真的選擇。
  const dropped = ref([])
  const choosingDice = computed(() => mustDrop.value > 0 && dropped.value.length < mustDrop.value)
  function toggleDropped(i) {
    const at = dropped.value.indexOf(i)
    if (at >= 0) dropped.value.splice(at, 1)
    else if (dropped.value.length < mustDrop.value) dropped.value.push(i)
  }
  function resetDropped() { dropped.value = [] }

  /** 這一擲真正要丟的那幾顆（扣掉玩家指定不擲的，不足就循環取用）。 */
  function diceForThrow(energyDiceConfig) {
    const kept = (energyDiceConfig || availableDice.value)
      .map((die, i) => ({ die, i }))
      .filter(({ i }) => !dropped.value.includes(i))
    if (!kept.length) return []
    return Array.from({ length: energyCount.value }, (_, i) => kept[i % kept.length].die)
  }

  // ── 現在輪得到我動嗎 ────────────────────────────────────────────────────
  //
  // 兩個問題疊在一起，而且兩個都不是「現在是誰的回合」：
  //   actorKey —— 這一步是誰的決定。多數時候就是回合的主人，但そそのかす 會把選招
  //               交給對手，重擲則是「下指令的人挑、骰子的主人擲」，中途換人。
  //   phase    —— 這一步是不是還開著。結算到一半、對手回合、勝利畫面，都不該還能出招。
  //
  // 放在這裡而不是各畫面各判一次：漏掉的那一邊不會壞掉給你看，它只是允許了一個
  // 不該允許的動作，而那在對戰現場才會發現。
  const amActor = computed(() => !online.myKey.value || online.myKey.value === state.actorKey)
  /** 現在可以選招嗎。 */
  const canPickMove = computed(() => state.phase === 'moveSelect' && amActor.value)
  /** 現在可以結算這一擲嗎（擲骰與它的兩個重擲階段）。 */
  const canResolveRoll = computed(() => DICE_PHASES.includes(state.phase) && amActor.value)

  // ── 選招：哪幾張現在不能用 ──────────────────────────────────────────────
  // 上一回合用過的、被效果封住的（含剛用過進化）。兩張皮共用同一份判斷，
  // 不然同一張牌會在其中一邊打得出來、另一邊打不出來。
  const moveBlockOf = mid => moveRestriction(p.value, mid)
  // 對手指定我這一回合要出哪一招（そそのかす）。
  const pickedByOpponent = computed(() => modOf(p.value, STEP.MOVE_SELECT, 'pickedByOpponent'))

  // ── 角色骰的重擲次數 ────────────────────────────────────────────────────
  // 由效果種下（rerollCharaDie）。在本機扣次數、不同步：對手的畫面跟著 diceTransforms
  // 重播，重擲跟任何一次擲骰一樣會覆蓋它，所以兩邊看到的都是最後那一擲。
  const rerollsLeft = ref(0)
  watch(() => state.phase, phase => {
    if (phase !== 'diceRoll') return
    const granted = modOf(p.value, STEP.DICE_ROLL, 'rerollCharaDie')
    rerollsLeft.value = granted ? granted.n : 0
  }, { immediate: true })
  const canReroll = computed(() => appRollsDice.value && !!state.charaDieFace && rerollsLeft.value > 0)

  // ── 這一擲算什麼：哪幾個選項按得下去 ────────────────────────────────────
  const canSucceed = computed(() => {
    // 進化卡要先知道進化骰停在哪一面才能結算 —— 效果佇列讀的就是那一面（SPECIAL_EVOLVE）。
    // 實體骰模式下沒回報就結算，等於一律當成失敗。
    if (withEvolveDie.value && !evolveAnswered.value) return false
    return !appRollsDice.value || state.energySuccess !== false
  })
  // 進化卡不用能量，所以它永遠付得起 —— 「能量不足出招失敗」對它不存在。
  const canFail = computed(() => {
    if (withEvolveDie.value) return false
    return !appRollsDice.value || state.energySuccess !== true
  })

  // 角色骰被釘住（FIX_CHARADICE_*）時，只有涵蓋那個方位的效果選得了 ——
  // 跟 charaDiceBlocked 把整組關掉不一樣。
  function charaAvailable(ce) {
    if (!hasChara.value || !charaDiceOrientationAllowed(ce.orientations, modOf(p.value, STEP.DICE_ROLL, 'fixCharaDie'))) return false
    if (appRollsDice.value && state.charaDieFace && !ce.orientations.includes(state.charaDieFace)) return false
    if (!canSucceed.value) return false
    return true
  }

  // 角色骰停在有效果的那一面，那條效果就一定要生效 —— 骰子已經那樣躺著了，
  // 「成功但不加成」這個結果這一擲根本不存在。真骰模式下 app 讀不到骰子，所以不擋。
  const successOnlyDisabled = computed(() => {
    if (!canSucceed.value) return true
    return appRollsDice.value && !!state.charaDieFace && (mv.value.chara || []).some(charaAvailable)
  })

  function charaHighlighted(ce) {
    if (!charaAvailable(ce)) return false
    return isCharaColorConditionMet(ce.type, p.value, opp.value)
  }

  // ── 寫回引擎 ────────────────────────────────────────────────────────────
  // 守門寫在這裡而不是只擋在按鈕上：兩張皮各自畫按鈕，漏掉一個就等於讓人謊報結果。
  function pickSuccessOnly() {
    if (successOnlyDisabled.value) return
    battle.resolveTurn({ kind: 'success', dmgInfo: dmgInfo.value })
  }
  function pickChara(ce) {
    if (!charaAvailable(ce)) return
    battle.resolveTurn({ kind: 'chara', ce, dmgInfo: dmgInfo.value })
  }
  function pickFail() {
    if (!canFail.value) return
    battle.resolveTurn({ kind: 'fail' })
  }
  function goBack() { battle.backToMoveSelect() }

  return {
    battle, online, state, t,
    mv, p, opp, dmgInfo, isFirstTurn, isMyTurn, appRollsDice,
    withEvolveDie, evolveFace, evolveAnswered, evolveLabel, canReportEvolve, reportEvolve,
    energyCount, hasChara, configuredCount, availableDice, stageBonus, mustDrop, dropped, choosingDice, toggleDropped,
    resetDropped, diceForThrow, rerollsLeft, canReroll,
    moveBlockOf, pickedByOpponent, amActor, canPickMove, canResolveRoll,
    canSucceed, canFail, charaAvailable, successOnlyDisabled, charaHighlighted,
    pickSuccessOnly, pickChara, pickFail, goBack
  }
}
