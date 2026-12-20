<script setup>
import { modOf, modSum, STEP } from '../game/turnMods'
import { EVOLVE_FACE, isEvolutionMove } from '../game/evolution'
import { computed, defineAsyncComponent, inject, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { typeBgColor } from '../data/constants'
import { isCharaColorConditionMet } from '../game/damage'
import { charaDiceOrientationAllowed } from '../game/effectQueue'
import { FACE_KEYS, faceTypes } from '../game/diceParts'
import { canPayCost } from '../game/energyPayment'
import { asset } from '../data/assetPath'
import ChipIcon from './dice/ChipIcon.vue'
import EvolveFaceIcon from './EvolveFaceIcon.vue'

// Same treatment as the price-log chart and the 3D dice tray elsewhere: Three.js/cannon-es
// only get downloaded when a turn actually needs the character-die throw (online mode).
const DiceRoll3DCanvas = defineAsyncComponent(() => import('./dice/DiceRoll3DCanvas.vue'))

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

// 「進化チャンス！」要多擲一顆進化骰，而且只擲那顆跟角色骰 —— 卡面寫明是這兩顆同時擲。
//
// 這個值每一次擲骰都要跟 buildThrowFaces 的結果一致，不然讀骰子會錯位（見 onDiceRolled）。
// 綁在同一個 computed 上，兩邊不會各自判斷。
const withEvolveDie = computed(() => !!mv.value && isEvolutionMove(mv.value.id))

// 進化卡不用能量，桌上也就不該有能量骰。擲了也沒有人會去讀那幾顆 —— 只是在桌上多放
// 三顆沒有意義的骰子，還讓人以為這一招要付費用。
const energyCount = computed(() => {
  if (withEvolveDie.value) return 0
  return Math.max(0, (isFirstTurn.value ? 2 : 3) + modSum(p.value, STEP.DICE_ROLL, 'diceCount'))
})
const hasChara = computed(() => mv.value.chara && mv.value.chara.length > 0 && !modOf(p.value, STEP.DICE_ROLL, 'charaDieBlocked'))

// Online only: whoever's turn it is throws their own configured energy dice (see
// EnergyDiceModal.vue) plus the (real, fixed 6-face) character die together in 3D. Both the
// character-die face and whether the roll actually pays this move's cost are real physics
// results now, not self-reported — see onDiceRolled(). The opponent never runs their own
// physics: once state.diceTransforms syncs, their canvas replays the exact same final dice
// pose (see playOpponentReplay()), so both screens show the identical result.
const isMyTurn = computed(() => !online.myKey.value || online.myKey.value === state.turnPlayer)
// 骰子歸誰擲。以前這裡問的是「在不在線上」，因為當時只有連線對戰會擲骰 —— 同機對戰
// 加了虛擬骰之後那個等式就不成立了（見 useBattleState 的 diceMode）。
//
// 下面每一條都是同一個問題的不同面向：要不要顯示擲骰按鈕、擲完要不要先確認、角色骰
// 能不能重擲、「成功／失敗」是程式判的還是人自己報的。真骰模式下 app 什麼都不知道，
// 所以兩邊都開著讓人自己點；虛擬骰模式下結果已經確定，再讓人選就是允許謊報。
const appRollsDice = computed(() => battle.appRollsDice())

// --- 進化骰 ---------------------------------------------------------------
//
// 進化卡沒有傷害，所以「出招成功」那一欄印 0 是沒有意義的 —— 這一擲真正的結果是進化
// 成功還是失敗。那個數字的位置改印結果。
//
// 結果從哪裡來，兩種模式不一樣：虛擬骰是跟角色骰同一次擲出來的，實體骰 app 看不到桌上
// 的骰子，要玩家自己回報（下面那兩顆按鈕）。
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

const needsThrow = computed(() => appRollsDice.value && !state.charaDieFace)
const rolling = ref(false)
const diceCanvasRef = ref(null)
const oppDiceCanvasRef = ref(null)

// Local only, mover's own client: the settled roll stays pinned on screen behind a "確定" button
// instead of falling straight through to the success/fail/chara button list — the transition was
// fast enough that the actual dice result (energy types + chara face) was easy to miss entirely.
// Purely a pacing gate, so it doesn't need to sync — the opponent already has their own separate
// "對方判定招式中/已擲出" status text for the same wait.
const resultAcked = ref(false)
const awaitingAck = computed(() => appRollsDice.value && !!state.charaDieFace && !resultAcked.value)

// Rerolls granted by チャンスタックル / ラッキーパンチ on a previous turn.
//
// In hotseat and solo the player just rerolls their real die, so the move-select notice is the
// whole implementation. Online is the opposite: the app threw the die, so it has to be the app
// that throws it again — a notice there would be telling the player to do something they have
// no way to do.
//
// Counted down locally and not synced: the opponent's replay follows state.diceTransforms,
// which a reroll overwrites like any other throw, so they see the final dice either way.
const rerollsLeft = ref(0)
// Declared before the watcher below, which clears it: `immediate: true` runs during setup, so
// a `const` further down would still be in its temporal dead zone.
const rerollingChara = ref(false)
watch(() => state.phase, phase => {
  if (phase !== 'diceRoll') return
  const granted = modOf(p.value, STEP.DICE_ROLL, 'rerollCharaDie')
  rerollsLeft.value = granted ? granted.n : 0
  rerollingChara.value = false
}, { immediate: true })

const canReroll = computed(() => appRollsDice.value && !!state.charaDieFace && rerollsLeft.value > 0)

// The CHARACTER die only. The card grants another throw of that one die, not of the whole
// handful — the energy that was rolled stays rolled, and with it whether the move can be paid
// for at all. Throwing everything again would quietly re-decide that too.
async function rerollCharaDie() {
  if (rolling.value || rerollingChara.value || rerollsLeft.value <= 0) return
  rerollsLeft.value -= 1
  rerollingChara.value = true
  rolling.value = true
  try {
    const { buildCharaDieFaces } = await import('../game/diceTextures')
    const charaFaces = await buildCharaDieFaces()
    await diceCanvasRef.value.setDice([charaFaces])
  } finally {
    rolling.value = false
  }
}

function waitForCanvas(canvasRef) {
  if (canvasRef.value) return Promise.resolve()
  return new Promise(resolve => {
    const stop = watch(canvasRef, value => { if (value) { stop(); resolve() } })
  })
}

// Which of the mover's configured energy dice get thrown this turn.
//
// Normally all of them (cycling if the count exceeds the three configured). When an effect has
// taken dice away, the player says which ones to leave out — their three dice are usually
// built differently, so "lose one" is a real decision and taking the first N made it for them.
const dropped = ref([])
watch(() => state.phase, phase => { if (phase === 'diceRoll') dropped.value = [] })

const configuredCount = computed(() => (p.value.energyDice || []).length || 3)
// How many have to sit out. Only ever positive when diceMod is negative.
// 這一招一顆能量骰都不擲的話，不是「少擲幾顆」而是根本不用 —— 不該停下來問玩家要留
// 下哪幾顆（問了也選不完，確定鍵會永遠按不下去）。
const mustDrop = computed(() =>
  energyCount.value === 0 ? 0 : Math.max(0, configuredCount.value - energyCount.value))
const choosingDice = computed(() => mustDrop.value > 0 && dropped.value.length < mustDrop.value)

function toggleDropped(i) {
  const at = dropped.value.indexOf(i)
  if (at >= 0) dropped.value.splice(at, 1)
  else if (dropped.value.length < mustDrop.value) dropped.value.push(i)
}

function diceForThrow(energyDiceConfig) {
  const kept = energyDiceConfig
    .map((die, i) => ({ die, i }))
    .filter(({ i }) => !dropped.value.includes(i))
  if (!kept.length) return []
  return Array.from({ length: energyCount.value }, (_, i) => kept[i % kept.length].die)
}

async function buildThrowFaces(energyDiceConfig) {
  const { buildCharaDieFaces, buildEnergyDieFaces, buildEvolveDieFaces } = await import('../game/diceTextures')
  const rollDice = diceForThrow(energyDiceConfig)
  const energyFaces = await Promise.all(rollDice.map(buildEnergyDieFaces))
  const charaFaces = await buildCharaDieFaces()
  const faces = [...energyFaces, charaFaces]
  if (withEvolveDie.value) faces.push(await buildEvolveDieFaces())
  return { rollDice, faces }
}

let lastRollDice = []

// Declared up here because onDiceRolled() reads it, and that runs on every settle.
const rerollingEnergy = ref(false)

async function throwDice() {
  if (rolling.value || !diceCanvasRef.value) return
  resultAcked.value = false
  // A superseded reroll never emits, so the flag could otherwise survive into this throw and
  // make a full roll keep the previous turn's energy.
  rerollingChara.value = false
  rolling.value = true
  try {
    const { rollDice, faces } = await buildThrowFaces(p.value.energyDice)
    lastRollDice = rollDice
    await diceCanvasRef.value.setDice(faces)
  } finally {
    rolling.value = false
  }
}

function onDiceRolled(results, transforms) {
  // An energy reroll throws a subset with no character die in it, so none of the reading
  // below applies — the watcher that started it splices the result back in itself.
  if (rerollingEnergy.value) return
  // 進化骰排在最後，所以角色骰的位置要跟著讓一格。
  const evolveFace = withEvolveDie.value ? results[results.length - 1] : null
  const charaFace = results[results.length - (withEvolveDie.value ? 2 : 1)]
  // A reroll threw one die, so there is no energy in `results` to read — and none to re-read:
  // keep what the original throw produced, including its cost verdict.
  if (rerollingChara.value) {
    rerollingChara.value = false
    // 重擲的是角色骰，進化骰留在桌上不動 —— 沿用這一回合已經擲出的那一面。
    battle.setDiceRollResult(charaFace, state.energyRolledTypes, state.energySuccess, transforms, null, state.evolveDieFace)
    return
  }
  const energyResults = results.slice(0, withEvolveDie.value ? -2 : -1)
  const perDie = energyResults.map((faceKey, i) => faceTypes(lastRollDice[i], faceKey))
  const rolledTypes = perDie.flat()
  const success = canPayCost(rolledTypes, mv.value.cost)
  battle.setDiceRollResult(charaFace, rolledTypes, success, transforms, perDie, evolveFace)
}

// --- ほりかえす / ジュエルフラッシュ: the opponent names dice, this side rethrows them -----

const req = computed(() => state.diceRerollRequest)

// Everything the caster needs to decide with: not just what each die rolled, but what it
// could have rolled. A die showing nothing useful is only worth rerolling if its other five
// faces are better than the one you already have, and that is unknowable from the result
// alone. The target's build is already in shared state (players[key].energyDice), so their
// opponent can draw the real thing rather than a summary of it.
const FACE_LABEL_KEYS = {
  convex: 'convex', concave: 'concave',
  single1: 'single', single2: 'single',
  dual1: 'dual', dual2: 'dual'
}
const REROLL_FACE_ROWS = FACE_KEYS.map(key => ({ key, labelKey: FACE_LABEL_KEYS[key] }))
const rerollTargetDice = computed(() => {
  if (!req.value) return []
  const target = state.players[req.value.targetKey]
  const config = target?.energyDice || []
  const rolled = state.energyDieTypes || []
  // One entry per die actually thrown this turn, which can exceed the configured three when
  // a dice-count modifier is in play — diceForThrow cycles the set, so mirror that here.
  return (rolled.length ? rolled : config).map((types, i) => ({
    index: i,
    die: config.length ? config[i % config.length] : null,
    rolled: rolled[i] || []
  }))
})
// Whoever cast it does the choosing; in hotseat (myKey null) that is simply whoever is holding
// the device, which the move-select notice has already warned about.
const amActor = computed(() => !online.myKey.value || online.myKey.value === state.actorKey)
const iPickReroll = computed(() => state.phase === 'rerollPick' && amActor.value)
// The side whose dice they are does the throwing, because their client owns the canvas.
const iThrowReroll = computed(() => state.phase === 'rerollThrow' && amActor.value)

const rerollPicked = ref([])
watch(req, r => { if (!r) rerollPicked.value = [] })

function toggleRerollPick(i) {
  const at = rerollPicked.value.indexOf(i)
  if (at >= 0) rerollPicked.value.splice(at, 1)
  else if (rerollPicked.value.length < req.value.n) rerollPicked.value.push(i)
}

function confirmRerollPick() {
  if (rerollPicked.value.length !== req.value.n) return
  battle.submitDiceReroll(rerollPicked.value)
}

// Throws only the named dice and splices their new faces back into the existing result —
// the dice nobody pointed at keep what they rolled, and the cost check is redone over the
// whole hand afterwards because a reroll can turn a payable roll into an unpayable one.
//
// Triggered by the player, not automatically. An earlier version watched `iThrowReroll` and
// threw as soon as it turned true, which never fired: the canvas it needs is created by the
// same `v-if` in the same tick, so `diceCanvasRef` was still null and the watcher bailed out
// with nothing to retry it. Putting it behind a button fixes that by construction — by the
// time anyone can press it the canvas is mounted — and it is the right shape anyway, since
// every other throw in this game is something the player does.
async function throwRerollDice() {
  if (rolling.value || rerollingEnergy.value || !req.value?.indices) return
  if (!diceCanvasRef.value) return
  rerollingEnergy.value = true
  rolling.value = true
  try {
    const indices = req.value.indices
    const { buildEnergyDieFaces } = await import('../game/diceTextures')
    // This client threw the original roll, so it still has the die configurations. Falling
    // back to the player's configured set covers a reload mid-turn, where the textures are
    // the same anyway — the dice never change during a match.
    const config = lastRollDice.length ? lastRollDice : diceForThrow(p.value.energyDice)
    const subset = indices.map(i => config[i])
    const faces = await Promise.all(subset.map(buildEnergyDieFaces))
    const results = await diceCanvasRef.value.setDice(faces)
    if (!results) return
    const perDie = [...(state.energyDieTypes || [])]
    indices.forEach((dieIndex, k) => { perDie[dieIndex] = faceTypes(config[dieIndex], results[k]) })
    const rolledTypes = perDie.flat()
    battle.setDiceRollResult(
      state.charaDieFace, rolledTypes, canPayCost(rolledTypes, mv.value.cost),
      state.diceTransforms, perDie)
    battle.clearDiceRerollRequest()
  } finally {
    rerollingEnergy.value = false
    rolling.value = false
  }
}

// Online only, opponent's side: replays the mover's exact throw (same dice, same final pose) —
// see the module doc comment above.
async function playOpponentReplay(transforms) {
  await waitForCanvas(oppDiceCanvasRef)
  const { faces } = await buildThrowFaces(p.value.energyDice)
  oppDiceCanvasRef.value?.replay(faces, transforms)
}
watch(() => state.diceTransforms, transforms => {
  if (isMyTurn.value || !transforms) return
  playOpponentReplay(transforms)
}, { immediate: true })

const diceModBadges = computed(() => {
  const badges = []
  if (isFirstTurn.value) badges.push({ label: t('dice.firstTurnBadge'), firstTurn: true })
  ;(p.value.diceModBadges || []).forEach(b => badges.push({ label: b.name, color: typeBgColor(b.type) }))
  return badges
})

const energyIcons = computed(() => Array.from({ length: energyCount.value }, (_, i) => (i % 6) + 1))

const successDmgClass = computed(() => {
  const m = dmgInfo.value.mode
  return m === 'weak' ? 'weak' : m === 'up' ? 'up' : m === 'down' ? 'down' : ''
})

// Online only: whether the actual rolled energy types can pay this move's cost (see
// onDiceRolled()) — null before the throw, so these stay permissive until then (the whole
// button row is hidden behind needsThrow at that point anyway).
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

// A pinned character die (FIX_CHARADICE_*) leaves only the rows covering the pinned
// orientations selectable, unlike charaDiceBlocked which disables the lot.
function charaAvailable(ce) {
  if (!hasChara.value || !charaDiceOrientationAllowed(ce.orientations, modOf(p.value, STEP.DICE_ROLL, 'fixCharaDie'))) return false
  if (appRollsDice.value && state.charaDieFace && !ce.orientations.includes(state.charaDieFace)) return false
  if (!canSucceed.value) return false
  return true
}

// Online only: disabled either because the energy roll didn't pay the cost, or because the
// character die landed on a face matching one of this move's chara conditions — physically
// that effect must apply, so "success with no chara bonus" stops being a real outcome this turn.
const successOnlyDisabled = computed(() => {
  if (!canSucceed.value) return true
  return appRollsDice.value && !!state.charaDieFace && (mv.value.chara || []).some(charaAvailable)
})

function charaHighlighted(ce) {
  if (!charaAvailable(ce)) return false
  return isCharaColorConditionMet(ce.type, p.value, opp.value)
}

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
function goBack() {
  battle.backToMoveSelect()
}
</script>

<template>
  <div class="dice-overlay">
    <!-- Somebody has to name which of this player's dice go again. Sits above the throw gate
         and replaces it, because the roll is not allowed to settle until it is resolved. -->
    <div v-if="req" class="dr-throw-gate">
      <!-- Only the side that has to rethrow needs a canvas; the caster is just pointing. -->
      <div v-if="iThrowReroll" class="dr-throw-canvas"><DiceRoll3DCanvas ref="diceCanvasRef" @rolled="onDiceRolled" /></div>
      <template v-if="iPickReroll">
        <div class="dr-reroll-title">{{ t('dice.rerollPickTitle', { from: req.from, n: req.n }) }}</div>
        <div class="dr-reroll-dice">
          <button
            v-for="d in rerollTargetDice"
            :key="d.index"
            class="dr-reroll-die"
            :class="{ on: rerollPicked.includes(d.index) }"
            @click="toggleRerollPick(d.index)"
          >
            <div class="dr-reroll-head">
              <span class="dr-reroll-name">{{ t('diceBuilder.die', { n: d.index + 1 }) }}</span>
              <span class="dr-reroll-result">
                <template v-if="d.rolled.length">
                  <span v-for="(ty, j) in d.rolled" :key="j" class="dr-inline-icon half">
                    <img :src="asset(`image/ICON/${ty}.png`)" class="img-icon" :alt="ty">
                  </span>
                </template>
                <span v-else class="dr-reroll-blank">—</span>
              </span>
            </div>
            <!-- All six faces, because "is it worth rerolling" is a question about the five
                 faces that did not come up. -->
            <div v-if="d.die" class="dr-reroll-faces">
              <span v-for="row in REROLL_FACE_ROWS" :key="row.key" class="dr-reroll-face">
                <ChipIcon :types="faceTypes(d.die, row.key)" :size="1.25" />
              </span>
            </div>
          </button>
        </div>
        <button
          class="btn wide"
          :disabled="rerollPicked.length !== req.n"
          :style="rerollPicked.length !== req.n ? 'opacity:.5;' : ''"
          @click="confirmRerollPick"
        >{{ t('common.confirm') }}</button>
      </template>
      <!-- This side's dice were named; they throw the ones that were picked. -->
      <template v-else-if="iThrowReroll">
        <div class="dr-reroll-title">{{ t('dice.rerollThrowTitle', { n: req.indices.length }) }}</div>
        <div class="dr-reroll-dice">
          <div v-for="i in req.indices" :key="i" class="dr-reroll-die">
            <div class="dr-reroll-head">
              <span class="dr-reroll-name">{{ t('diceBuilder.die', { n: i + 1 }) }}</span>
            </div>
            <div v-if="rerollTargetDice[i]?.die" class="dr-reroll-faces">
              <span v-for="row in REROLL_FACE_ROWS" :key="row.key" class="dr-reroll-face">
                <ChipIcon :types="faceTypes(rerollTargetDice[i].die, row.key)" :size="1.25" />
              </span>
            </div>
          </div>
        </div>
        <button
          class="btn wide"
          :disabled="rolling"
          :style="rolling ? 'opacity:.6;' : ''"
          @click="throwRerollDice"
        >{{ rerollingEnergy ? t('dice.rerollThrowing') : t('dice.throwCharaDie') }}</button>
      </template>
      <div v-else class="dr-reroll-title">{{ t('dice.rerollWaiting') }}</div>
    </div>

    <template v-else-if="!isMyTurn">
    <div class="dr-top-row">
      <div
        class="dr-move-card"
        :style="{ backgroundColor: typeBgColor(mv.type), backgroundImage: `url('${asset(`image/BACK/back_${mv.type}.webp`)}')` }"
      >
        <div class="dr-cost-row">
          <div v-for="(costType, i) in mv.cost" :key="i" class="cost-dot"><img :src="asset(`image/ICON/${costType}.png`)" class="img-icon" :alt="costType"></div>
        </div>
        <div class="dr-move-name mc-name-big">{{ mv.name }}</div>
      </div>
      <div class="dr-roll-line">
        <template v-if="hasChara">
          <div class="dr-inline-icon big"><img :src="asset('image/ICON/キャラコロ.png')" class="img-icon" alt="キャラコロ"></div>
          <!-- 進化卡要擲的是這兩顆。沒畫出來的話，桌上只看到角色骰，人會忘記進化骰也要丟。 -->
          <span v-if="withEvolveDie || energyCount > 0" class="dr-flow-word">{{ t('common.and') }}</span>
        </template>
        <div v-if="withEvolveDie" class="dr-inline-icon big"><img :src="asset('image/ICON/進化.png')" class="img-icon" alt="進化"></div>
        <div v-if="energyCount > 0" class="dr-energy-icons one-row">
          <div v-for="(num, i) in energyIcons" :key="i" class="dr-inline-icon big"><img :src="asset(`image/ICON/エネコロ${num}.png`)" class="img-icon" alt="エネコロ"></div>
        </div>
        <span class="dr-flow-word">{{ t('dice.rollSuffix') }}</span>
      </div>
    </div>
    <div class="dr-result-cols">
      <div class="dr-success-col" :style="{ background: typeBgColor(mv.type) }">
        <div class="dr-col-header dr-header-success">{{ t('dice.moveSuccess') }} <span class="arrow">▶</span> <span class="hl">{{ t('dice.charaDiceCheck') }}</span></div>
        <div class="dr-btn-list">
          <div class="dr-success-only-btn dr-readonly" :class="{ 'success-disabled': successOnlyDisabled }">
            <div class="dr-success-only-left">
              <div class="dr-type-icon"><img :src="asset(`image/ICON/${mv.type}.png`)" class="img-icon" :alt="mv.type"></div>
              <div class="dr-chara-btn-text">{{ t('dice.successOnly') }}</div>
            </div>
            <div v-if="withEvolveDie" class="dr-evolve-outcome" :class="{ hit: evolveFace === '進化' }">{{ evolveLabel || '—' }}</div>
            <div v-else class="mc-dmg dr-success-only-dmg" :class="successDmgClass">{{ dmgInfo.display }}</div>
          </div>
          <div
            v-for="(ce, i) in mv.chara"
            :key="i"
            class="dr-chara-btn dr-readonly"
            :class="{ 'chara-unavailable': !charaAvailable(ce) }"
          >
            <div class="dr-chara-btn-icons">
              <div v-for="(ori, j) in ce.orientations" :key="j" class="oi"><img :src="asset(`image/ICON/${ori}.png`)" class="img-icon" :alt="ori"></div>
            </div>
            <div class="dr-chara-btn-text" :style="charaHighlighted(ce) ? 'color:#F5F842;' : ''">{{ ce.text }}</div>
          </div>
        </div>
      </div>
      <div class="dr-right-col">
        <div class="dr-throw-gate">
          <div class="dr-throw-canvas compact"><DiceRoll3DCanvas ref="oppDiceCanvasRef" /></div>
          <div class="dr-opponent-status">
            <template v-if="state.charaDieFace">
              <div class="dr-opponent-result-icons">
                <div v-for="(ty, i) in state.energyRolledTypes" :key="i" class="dr-inline-icon half"><img :src="asset(`image/ICON/${ty}.png`)" class="img-icon" :alt="ty"></div>
                <div class="dr-inline-icon half"><img :src="asset(`image/ICON/${state.charaDieFace}.png`)" class="img-icon" :alt="state.charaDieFace"></div>
                <EvolveFaceIcon v-if="state.evolveDieFace" :face="state.evolveDieFace" />
              </div>
              <span>{{ t('dice.opponentRolled') }}</span>
            </template>
            <span v-else>{{ t('dice.opponentResolving') }}</span>
          </div>
        </div>
      </div>
    </div>
    </template>
    <template v-else>
    <div class="dr-top-row">
      <div
        class="dr-move-card"
        :style="{ backgroundColor: typeBgColor(mv.type), backgroundImage: `url('${asset(`image/BACK/back_${mv.type}.webp`)}')` }"
      >
        <div class="dr-cost-row">
          <div v-for="(costType, i) in mv.cost" :key="i" class="cost-dot"><img :src="asset(`image/ICON/${costType}.png`)" class="img-icon" :alt="costType"></div>
        </div>
        <div class="dr-move-name mc-name-big">{{ mv.name }}</div>
      </div>
      <div class="dr-roll-line">
        <div v-if="diceModBadges.length > 0" class="dice-mod-badges">
          <div
            v-for="(b, i) in diceModBadges"
            :key="i"
            class="dice-mod-badge"
            :class="{ 'first-turn': b.firstTurn }"
            :style="b.firstTurn ? '' : { background: b.color }"
          >{{ b.label }}</div>
        </div>
        <template v-if="hasChara">
          <div class="dr-inline-icon big"><img :src="asset('image/ICON/キャラコロ.png')" class="img-icon" alt="キャラコロ"></div>
          <!-- 進化卡要擲的是這兩顆。沒畫出來的話，桌上只看到角色骰，人會忘記進化骰也要丟。 -->
          <span v-if="withEvolveDie || energyCount > 0" class="dr-flow-word">{{ t('common.and') }}</span>
        </template>
        <div v-if="withEvolveDie" class="dr-inline-icon big"><img :src="asset('image/ICON/進化.png')" class="img-icon" alt="進化"></div>
        <div v-if="energyCount > 0" class="dr-energy-icons one-row">
          <div v-for="(num, i) in energyIcons" :key="i" class="dr-inline-icon big"><img :src="asset(`image/ICON/エネコロ${num}.png`)" class="img-icon" alt="エネコロ"></div>
        </div>
        <span class="dr-flow-word">{{ t('dice.rollSuffix') }}</span>
      </div>
    </div>
    <div v-if="needsThrow || awaitingAck" class="dr-throw-gate">
      <div class="dr-throw-canvas"><DiceRoll3DCanvas ref="diceCanvasRef" @rolled="onDiceRolled" /></div>
      <!-- An effect took dice away: the player says which of their own to leave out, since
           the three are usually built differently and losing one is a real choice. -->
      <template v-if="needsThrow && mustDrop > 0">
        <div class="dr-reroll-title">{{ t('dice.dropPickTitle', { n: mustDrop }) }}</div>
        <div class="dr-reroll-dice">
          <button
            v-for="(die, i) in (p.energyDice || [])"
            :key="i"
            class="dr-reroll-die"
            :class="{ on: dropped.includes(i) }"
            @click="toggleDropped(i)"
          >
            <div class="dr-reroll-head">
              <span class="dr-reroll-name">{{ t('diceBuilder.die', { n: i + 1 }) }}</span>
              <span v-if="dropped.includes(i)" class="dr-reroll-name">{{ t('dice.dropMark') }}</span>
            </div>
            <div class="dr-reroll-faces">
              <span v-for="row in REROLL_FACE_ROWS" :key="row.key" class="dr-reroll-face">
                <ChipIcon :types="faceTypes(die, row.key)" :size="1.25" />
              </span>
            </div>
          </button>
        </div>
      </template>
      <button
        v-if="needsThrow"
        class="btn wide"
        :disabled="rolling || choosingDice"
        :style="(rolling || choosingDice) ? 'opacity:.6;' : ''"
        @click="throwDice"
      >{{ t('dice.throwCharaDie') }}</button>
      <div v-else class="dr-result-ack">
        <div class="dr-opponent-result-icons">
          <div v-for="(ty, i) in state.energyRolledTypes" :key="i" class="dr-inline-icon half"><img :src="asset(`image/ICON/${ty}.png`)" class="img-icon" :alt="ty"></div>
          <div v-if="hasChara" class="dr-inline-icon half"><img :src="asset(`image/ICON/${state.charaDieFace}.png`)" class="img-icon" :alt="state.charaDieFace"></div>
          <EvolveFaceIcon v-if="state.evolveDieFace" :face="state.evolveDieFace" />
        </div>
        <div class="dr-result-ack-label" :class="state.energySuccess ? 'succ' : 'fail'">{{ state.energySuccess ? t('common.success') : t('common.fail') }}</div>
        <!-- Offered before the confirm, because taking it means this result is being thrown
             away: once confirmed the player moves on to picking what the roll achieved. -->
        <button
          v-if="canReroll"
          class="btn wide secondary"
          :disabled="rolling"
          :style="rolling ? 'opacity:.6;' : ''"
          @click="rerollCharaDie"
        >{{ t('dice.rerollCharaDie', { n: rerollsLeft }) }}</button>
        <button class="btn wide" @click="resultAcked = true">{{ t('common.confirm') }}</button>
      </div>
    </div>
    <div v-else class="dr-result-cols">
      <div class="dr-success-col" :style="{ background: typeBgColor(mv.type) }">
        <div class="dr-col-header dr-header-success">{{ t('dice.moveSuccess') }} <span class="arrow">▶</span> <span class="hl">{{ t('dice.charaDiceCheck') }}</span></div>
        <div class="dr-btn-list">
          <!-- 實體骰模式：桌上那顆進化骰 app 看不到，要玩家自己回報。角色骰是另一回事
               （底下那幾列），所以這裡是獨立的一步，不是選項之一。 -->
          <div v-if="canReportEvolve" class="dr-evolve-ask">
            <div class="dr-evolve-ask-label">{{ t('dice.evolveAsk') }}</div>
            <div class="dr-evolve-ask-btns">
              <button
                v-for="face in ['進化', '空白']"
                :key="face"
                class="dr-evolve-ask-btn"
                :class="{ on: evolveFace === face, hit: face === '進化' }"
                @click="reportEvolve(face)"
              >{{ t(face === '進化' ? 'dice.evolveHit' : 'dice.evolveMiss') }}</button>
            </div>
          </div>
          <button class="dr-success-only-btn" :disabled="successOnlyDisabled" :class="{ 'success-disabled': successOnlyDisabled }" @click="pickSuccessOnly">
            <div class="dr-success-only-left">
              <div class="dr-type-icon"><img :src="asset(`image/ICON/${mv.type}.png`)" class="img-icon" :alt="mv.type"></div>
              <div class="dr-chara-btn-text">{{ t('dice.successOnly') }}</div>
            </div>
            <div v-if="withEvolveDie" class="dr-evolve-outcome" :class="{ hit: evolveFace === '進化' }">{{ evolveLabel || '—' }}</div>
            <div v-else class="mc-dmg dr-success-only-dmg" :class="successDmgClass">{{ dmgInfo.display }}</div>
          </button>
          <button
            v-for="(ce, i) in mv.chara"
            :key="i"
            class="dr-chara-btn"
            :class="{ 'chara-unavailable': !charaAvailable(ce) }"
            :disabled="!charaAvailable(ce)"
            @click="pickChara(ce)"
          >
            <div class="dr-chara-btn-icons">
              <div v-for="(ori, j) in ce.orientations" :key="j" class="oi"><img :src="asset(`image/ICON/${ori}.png`)" class="img-icon" :alt="ori"></div>
            </div>
            <div class="dr-chara-btn-text" :style="charaHighlighted(ce) ? 'color:#F5F842;' : ''">{{ ce.text }}</div>
          </button>
        </div>
      </div>
      <div class="dr-right-col">
        <div class="dr-fail-box">
          <div class="dr-col-header dr-header-fail">{{ t('dice.energyShortage') }}</div>
          <button class="dr-fail-btn" :disabled="!canFail" :class="{ 'success-disabled': !canFail }" @click="pickFail">{{ t('dice.moveFail') }}</button>
        </div>
        <div class="dr-back-box">
          <button
            class="dr-back-btn"
            :disabled="state.repeatActive"
            :style="state.repeatActive ? 'opacity:.35; pointer-events:none;' : ''"
            @click="goBack"
          >{{ t('common.back') }}</button>
        </div>
      </div>
    </div>
    </template>
  </div>
</template>

<style scoped>
/* The dice this roll produced, one button each, tapped to nominate it for a rethrow. An empty
   face shows a dash rather than nothing, so a die that contributed no energy is still a thing
   you can point at. */
.dr-reroll-title { font-size: 0.75rem; font-weight: 800; color: var(--ink); text-align: center; padding: 0.25rem 0.5rem; }
.dr-reroll-dice { display: flex; gap: 0.375rem; justify-content: center; flex-wrap: wrap; padding-bottom: 0.375rem; }
.dr-reroll-die {
  display: flex;
  flex-direction: column;
  gap: 0.1875rem;
  padding: 0.3125rem 0.375rem;
  border: 0.125rem solid var(--line);
  border-radius: 0.375rem;
  background: #fff;
  cursor: pointer;
}
/* What it rolled, on the same line as which die it is — the two facts that identify it. */
.dr-reroll-head { display: flex; align-items: center; gap: 0.25rem; }
.dr-reroll-name { font-size: 0.5rem; font-weight: 800; color: var(--sub); }
.dr-reroll-result { display: flex; align-items: center; gap: 0.0625rem; margin-left: auto; }
/* The build underneath, at a glance rather than at reading size: it is there to be compared
   with the other two dice, not studied. */
.dr-reroll-faces { display: flex; gap: 0.0625rem; }
.dr-reroll-face { display: flex; }
.dr-reroll-die.on { border-color: var(--accent-strong); background: var(--bg); }
.dr-reroll-blank { font-size: 0.75rem; font-weight: 800; color: var(--sub); }
</style>
