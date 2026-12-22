<script setup>
import { computed, inject, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { typeBgColor } from '../../data/constants'
import { asset, bundled } from '../../data/assetPath'
import logoIcon from '../../assets/logo.png'
import { enumerateRolls, charaEffectOdds, jointOdds } from '../../game/energyPayment'
import { moveExpectedValue, payingTypeDistribution, typeCountRows, countedEnergyTypes } from '../../game/moveExpectedValue'
import { buildTempoTable, selfDiceValues } from '../../game/tempoValue'
import { ASSUMED_ENEMY_LAST_DAMAGE } from '../../game/suggestedDice'
import { FACE_KEYS, faceTypes, isAnyFace } from '../../game/diceParts'
import MoveCard from '../MoveCard.vue'
import ChipIcon from './ChipIcon.vue'
import { exportElementAsPng } from '../../data/exportImage'

// Which dice sets exist upstream, and their labels, so this view can report a move's odds
// under each configuration side by side.
const props = defineProps({
  sets: { type: Array, required: true },
  setLabels: { type: Array, required: true },
  // Set when another screen opened this view for one character, so it lands on that
  // character's moves instead of the picker. Read once, at setup: after that the selection is
  // the player's, including their going back to the picker.
  initialCharacterId: { type: String, default: null }
})
const emit = defineEmits(['back'])

const { characters, characterGroups, moves } = inject('characterData')
const { t, locale } = useI18n()

// 查不到就退回原本的屬性名，不是把 key 印出來。
//
// 這裡本來是直接 t(`typeShort.${type}`)，所以表上少一個屬性就會在畫面上（還有分享出去
// 的圖上）看到 "typeShort.ドラゴン"。龍系從來沒有能量晶片，組骰這邊碰不到它，所以那一欄
// 漏了很久都沒人發現 —— 退路不是為了容忍漏字，是為了讓漏字不要變成分享到社群的截圖。
// MoveCard.vue 與 dice/ChipIcon.vue 早就是這樣寫的，這裡是漏掉的第三處。
function typeShort(type) {
  const key = `typeShort.${type}`
  const label = t(key)
  return label === key ? type : label
}

const selectedCharacterId = ref(props.initialCharacterId)
const selectedCharacter = computed(() =>
  characters.value.find(c => c.id === selectedCharacterId.value) || null
)

// How many times each die gets rolled. Some game rules let a player roll a die more than
// once, and it's the player's own call how many times each one goes — not just an on/off
// switch — so this is a per-die count, defaulting to 1 each (i.e. today's normal roll).
// 每一顆骰要擲幾次。長度跟著骰組走，不是寫死三格 —— 骰組的顆數是玩家可以改的，而
// 這份陣列短了的話，多出來的那幾顆 counts[i] 是 undefined，expandDiceByCounts 的迴圈
// 一次都不跑：骰子明明組了五顆，機率卻是照三顆算的，而畫面上沒有任何地方會說。
const diceCounts = ref([])
const diceSlots = computed(() => props.sets.reduce((m, s) => Math.max(m, s.dice.length), 0))
watch(diceSlots, n => {
  const cur = diceCounts.value
  // 既有的次數留著，新長出來的預設擲一次。
  diceCounts.value = Array.from({ length: n }, (_, i) => (cur[i] === undefined ? 1 : cur[i]))
}, { immediate: true })

const activeCount = computed(() => diceCounts.value.reduce((a, b) => a + b, 0))

// Each extra roll multiplies the outcome space by 6 (enumerateRolls is 6^n), so the per-die
// and total caps keep the worst case at 6^9 ≈ 10M — comfortably fast for a single synchronous
// pass, even doubled for a 2-set comparison.
const MAX_PER_DIE = 4
const MAX_TOTAL = 9

function incrementDie(index) {
  if (diceCounts.value[index] >= MAX_PER_DIE) return
  if (activeCount.value >= MAX_TOTAL) return
  diceCounts.value[index] += 1
}
function decrementDie(index) {
  // At least one roll has to stay in play for the odds to mean anything.
  if (diceCounts.value[index] <= 0) return
  if (diceCounts.value[index] <= 1 && activeCount.value <= 1) return
  diceCounts.value[index] -= 1
}

const hasCompare = computed(() => props.sets.length > 1)

// Rolling a die twice is statistically identical to two dice built the same way each rolled
// once, so a die just gets repeated in the list per its count.
function expandDiceByCounts(dice, counts) {
  const expanded = []
  dice.forEach((die, i) => {
    // counts 短於 dice 時預設擲一次，而不是悄悄把那顆骰當成不存在。上面的 watch 已經
    // 讓兩者等長，這裡是最後一道保險 —— 這個 bug 的症狀是一個看起來很正常的機率。
    const n = counts[i] === undefined ? 1 : counts[i]
    for (let k = 0; k < n; k++) expanded.push(die)
  })
  return expanded
}

// One roll-outcome list per dice set, covering each die as many times as it's set to roll.
const rollsPerSet = computed(() =>
  props.sets.map(set => enumerateRolls(expandDiceByCounts(set.dice, diceCounts.value)))
)

const showCounts = ref(false)
const showBreakdownDetail = ref(false)
// 「×N 顆某屬性能量」那幾招的詳細機率。預設關：它只對少數幾招有東西可說，而那幾招
// 的期望效益本來就已經把平均算進去了 —— 這張表是給想知道「平均背後長什麼樣」的人看的。
const showTypeOdds = ref(false)

// 把表格放上剪貼簿。
//
// 直接框選再複製貼到 Google Docs 會變成一長串文字：瀏覽器複製的 text/html 是「被選到
// 的那一段」，框選很難剛好停在 <table> 的邊界上，收到一半的表格 Docs 就只當文字收。
// 這裡自己寫兩種格式 —— text/html 給 Docs／Word（它們認表格結構，會還原成儲存格），
// text/plain 寫成 tab 分隔給試算表跟純文字編輯器。複製的是畫面上已經算好的字，所以
// 「顯示次數」打開時複製到的就是 44/216（20.4%），跟眼前看到的一致。
const copiedTable = ref('')
let copiedTimer = null
async function copyTypeOddsTable(ev, key) {
  const table = ev.currentTarget.closest('.odds-to-block').querySelector('table')
  if (!table) return
  const tsv = [...table.querySelectorAll('tr')]
    .map(tr => [...tr.children].map(c => c.textContent.trim()).join('\t'))
    .join('\n')

  // 選起整張 <table> 再交給瀏覽器複製。選取範圍正好是表格本身，所以它附的 text/html
  // 是完整的一張表 —— Google Docs、Word 看到的是儲存格，不是一串字。
  const copyBySelection = () => {
    const sel = window.getSelection()
    if (!sel) return false
    const saved = [...Array(sel.rangeCount).keys()].map(i => sel.getRangeAt(i))
    const range = document.createRange()
    range.selectNode(table)
    sel.removeAllRanges()
    sel.addRange(range)
    let ok = false
    try { ok = document.execCommand('copy') } catch { ok = false }
    sel.removeAllRanges()
    saved.forEach(r => sel.addRange(r))
    return ok
  }

  let ok = false
  // 先試 async clipboard：它能同時寫 text/html 與 tab 分隔的純文字，貼到試算表會自己
  // 分欄。但它在沒有焦點的分頁、非 https 的頁面上會直接丟例外，所以留著上面那條退路。
  try {
    if (navigator.clipboard && window.ClipboardItem) {
      await navigator.clipboard.write([new window.ClipboardItem({
        'text/html': new Blob([table.outerHTML], { type: 'text/html' }),
        'text/plain': new Blob([tsv], { type: 'text/plain' })
      })])
      ok = true
    }
  } catch {
    ok = false
  }
  if (!ok) ok = copyBySelection()
  if (!ok) return

  copiedTable.value = key
  if (copiedTimer) clearTimeout(copiedTimer)
  copiedTimer = setTimeout(() => { copiedTable.value = '' }, 1600)
}

// 逐顆加上去的讀數：只有骰 1、骰 1+2、全部。
//
// 組骰時真正的問題不是「這個配置多少成功率」，而是「第二顆、第三顆到底幫了多少」——
// 一招從 11% 變 56% 跟從 50% 變 56%，決定的是要不要為它多帶一顆骰。單一個最終數字
// 回答不了，自己把骰子一顆一顆減掉再看一次也不該是使用方式。
const showDiceRamp = ref(false)

// 要列哪幾階。次數是 0 的骰子不會自成一階 —— 那一階跟上一階是同一組骰，列出來只是噪音。
const rampSteps = computed(() => {
  if (!showDiceRamp.value) return []
  const counts = diceCounts.value
  const steps = []
  let prev = 0
  for (let k = 1; k <= counts.length; k++) {
    const used = counts.slice(0, k).reduce((a, b) => a + b, 0)
    if (used === 0 || used === prev) continue
    prev = used
    steps.push({ k, used })
  }
  // 只剩一階時整份不值得列 —— 那一階就是上面那個數字本身。
  return steps.length > 1 ? steps : []
})

// 每一階各自的擲骰結果空間。最後一階如果就是目前的完整配置，直接沿用 rollsPerSet：
// enumerateRolls 是 6^n，最大的那一份算兩次是這個畫面唯一真的會卡住的地方。
const rampRollsPerSet = computed(() =>
  props.sets.map((set, si) => rampSteps.value.map(step => (
    step.used === activeCount.value
      ? rollsPerSet.value[si]
      : enumerateRolls(expandDiceByCounts(set.dice, diceCounts.value.map((c, i) => (i < step.k ? c : 0))))
  )))
)

function rampLabel(step, i) {
  if (i === rampSteps.value.length - 1) return t('diceBuilder.moveOdds.rampAll')
  if (step.k === 1) return t('diceBuilder.moveOdds.rampOnly', { n: 1 })
  return t('diceBuilder.moveOdds.rampUpTo', { n: step.k })
}

// Premises the expected value depends on but the dice can't supply: a few moves only pay out
// below an HP threshold or after a particular previous turn, and the two kinds of non-damage
// worth are only counted if the player wants them counted.
//
// They all start on. The figures a player comes here for are "what is each of these moves
// worth", and the fullest reading of that is the useful default — anyone who wants the bare
// damage can switch a premise off, which is a cheaper action than discovering that six
// switches were quietly suppressing part of every number. 40 HP is the threshold the printed
// low-HP moves key off, so it's the value at which that premise means anything.
const showSettings = ref(false)
const sortByEv = ref(true)
// The same switch, stated the way a player thinks about it: "leave the list in card order".
// Two refs would be two sources of truth for one question and would eventually disagree.
const sortByNumber = computed({
  get: () => !sortByEv.value,
  set: v => { sortByEv.value = !v }
})
// 兩組以上的骰時，期望值排序要照哪一組。並排比較的重點常常是「B 把哪幾招推上來了」，
// 鎖死在 A 的話得自己在兩欄之間用眼睛重排一次。
const sortSetIndex = ref(0)
const countDefensiveValue = ref(true)
const countTempoValue = ref(true)
// 「期望值只算傷害」—— 設定面板裡那兩個折算開關的快捷鍵，外加扣掉回復。
// 回復沒有自己的開關（它不是折算，是真的回血），所以那一項是在 evaluate 裡減掉的。
const pureDamage = ref(false)
const selfHpText = ref('40')
const enemyLastDamageText = ref(String(ASSUMED_ENEMY_LAST_DAMAGE))
const prevEnemyFailed = ref(true)
const prevSelfFailed = ref(true)
const prevPrereqSucceeded = ref(true)
const prevSelfUnhurt = ref(true)
// 角色骰的兩種受限狀態。被禁用時整顆不擲，固定朝下時它不再是機率 —— 下面那一列判定
// 每次都成立，其餘每次都落空。兩個同時成立沒有意義（禁用了就沒有面可以固定），
// 所以禁用優先，面向那個會被停用。
const showDisplayOptions = ref(false)
const charaDieBlocked = ref(false)
const charaDieFaceDown = ref(false)
const CHARA_DIE_DOWN = '下'

// Pricing what a move denies the opponent means running the whole roster against itself
// several times over — a few hundred milliseconds, enough to drop a frame. It's held outside
// the reactive graph and built once after the first paint, so the list appears immediately
// and the tempo terms join it a moment later rather than delaying everything.
const tempoTable = shallowRef(null)
const tempoPending = ref(false)

function ensureTempoTable() {
  if (tempoTable.value || tempoPending.value) return
  tempoPending.value = true
  setTimeout(() => {
    tempoTable.value = buildTempoTable(characters.value, moves.value)
    tempoPending.value = false
  }, 0)
}

onMounted(() => {
  if (countTempoValue.value) ensureTempoTable()
})
watch(countTempoValue, on => {
  if (on) ensureTempoTable()
})

const waitingForTempo = computed(() => countTempoValue.value && !tempoTable.value)

// 換算表攤開來給人看。節奏價值是整個期望值裡唯一「不是從卡面數字直接推出來」的一項，
// 藏著它等於要讀的人相信一個沒寫出來的常數 —— 擺在計算前提裡，至少改不改得動是一回事，
// 知不知道它是多少是另一回事。`self` 是 null 的列代表那個效果只會落在對手身上。
const TEMPO_ROWS = [
  { key: 'denyDice1', label: 'tempoDenyDice1', self: true },
  { key: 'denyDice2', label: 'tempoDenyDice2', self: true },
  { key: 'denyCharaDie', label: 'tempoDenyCharaDie', self: true },
  { key: 'denyDice2AndChara', label: 'tempoDenyDice2AndChara', self: false },
  { key: 'nullifyDamage', label: 'tempoNullifyDamage', self: false },
  { key: 'bindMove', label: 'tempoBindMove', self: false },
  // 只會落在對手身上：自己沒有「被逼著重擲」這回事。
  { key: 'forcedReroll1', label: 'tempoForcedReroll1', self: false },
  { key: 'forcedReroll2', label: 'tempoForcedReroll2', self: false },
  { key: 'gainDice1', label: 'tempoGainDice1', self: true },
  { key: 'gainDice2', label: 'tempoGainDice2', self: true }
]
const tempoPriceRows = computed(() => {
  const table = tempoTable.value
  if (!table) return []
  return TEMPO_ROWS.map(row => ({
    label: t(`diceBuilder.moveOdds.${row.label}`),
    enemy: table[row.key],
    self: selfTempoPerSet.value.map(own => (row.self && own ? own[row.key] : null))
  }))
})

// 對手那張表是「對最強幾隻的平均」，因為對手是誰不知道。自己少一顆骰值多少則沒有未知數
// —— 選了誰、帶了哪組骰子，這個畫面上都有，所以針對自己的效果用算得出來的那個數字。
// 一組骰子一份；牌組只有四張，比整張對手表便宜兩個數量級，不用延後到 paint 之後。
const selfTempoPerSet = computed(() => {
  const character = selectedCharacter.value
  if (!character || !tempoTable.value) return props.sets.map(() => null)
  return props.sets.map(set => selfDiceValues(character, moves.value, set.dice, tempoTable.value))
})

// Left blank, HP conditions stay unmet and say so on the affected moves, rather than the
// view quietly picking a number on the player's behalf.
const selfHp = computed(() => {
  const parsed = parseInt(selfHpText.value, 10)
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null
})

// Cleared, the move that copies the opponent's last attack goes back to being uncountable
// rather than the view inventing a number for it.
const enemyLastDamage = computed(() => {
  const parsed = parseInt(enemyLastDamageText.value, 10)
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null
})

// A note earns its line only by saying something the screen doesn't already. The move's own
// card sits directly below the figure and the breakdown sits directly above it, so anything
// those two already state is left out: `tempo` (the card spells out what a dice-count change
// or move lock does), `unknown` (the card says it copies the opponent's move, or nullifies
// their damage), and `defensive` (the breakdown itemises the reduction as a number). What is
// left is the four things only the calculation knows about its own assumptions.
const NOTE_LABEL_KEYS = {
  needsHp: 'noteNeedsHp',
  needsPrev: 'noteNeedsPrev',
  mirrorDice: 'noteMirrorDice',
  // Shown even though the breakdown itemises the figure, unlike `defensive`: the number
  // there is already capped by the HP premise, and without this nothing says that a heal is
  // worth its printed value only to someone who is actually that hurt.
  heal: 'noteHeal',
  unsupported: 'noteUnsupported'
}

function pct(payable, total) {
  return (payable / total * 100).toFixed(1)
}

function oddsText(payable, total) {
  const percentage = `${pct(payable, total)}%`
  return showCounts.value ? `${payable}/${total}（${percentage}）` : percentage
}

// The move's own success rate, then one more figure per character-die effect it has (joint
// with that effect actually landing) — slash-joined into one number so the two readings sit
// together without needing the die's own orientation icons repeated up here.
//
// 吃的是一組機率而不是一整列，因為骰子階梯要用同一份寫法把每一階都印成這個樣子 ——
// 階梯只印招式本身的成功率的話，「多帶一顆骰幫了多少」只回答得了一半：卡片下半部那
// 幾條角色骰效果，才是多數招式真正在等的東西。
// 進化チャンス！ 那一類：招式本身的成敗不看能量，看進化骰。能量費用是空的，所以
// payable === total，照能量那條路印就會變成「成功率 100%」—— 那不是算出來的。
//
// 進化骰出進化面是 2/3，上半部直接印它。下半部的角色骰不跟它相乘：卡面寫明「進化骰
// 失敗也同樣進行」，那一條是獨立的 1/6。
const EVOLVE_DIE_ODDS = { payable: 2, total: 3 }

// 期望效益這一欄則整格留白。這張卡換掉的是整隻角色 —— 新的 HP、新的招式表、外加一個
// 自己的回合 —— 那個價值不在「這一張招值多少」這個模型裡，暫時也不打算放進來。
//
// 不印 0.0 是因為引擎的 NOTE_UNKNOWN 在這個畫面上沒有對應的標籤（NOTE_LABEL_KEYS
// 沒有 unknown 這一條），印出來就是一個不會自己喊話的零，看起來跟「算過了，不值錢」
// 完全一樣。一槓至少分得出「沒算」和「算出來是零」。
const NOT_SCORED = '—'
function isEvolveCard(mv) {
  return mv.effectType === 'SPECIAL_EVOLVE'
}

function successText(moveOdds, charaOddsList, evolveCard) {
  const parts = [evolveCard
    ? oddsText(EVOLVE_DIE_ODDS.payable, EVOLVE_DIE_ODDS.total)
    : oddsText(moveOdds.payable, moveOdds.total)]
  charaOddsList.forEach(charaOdds => {
    const j = jointOdds(moveOdds, charaOdds)
    parts.push(oddsText(j.payable, j.total))
  })
  // Counts-on readings already contain their own "/" (as in "120/216"), so joining those with
  // "/" too reads as one long ambiguous fraction. "・" stays a list separator either way; plain
  // percentages have no "/" of their own, so "/" is left alone there since it's shorter and
  // already unambiguous.
  return parts.join(showCounts.value ? '・' : '/')
}

// Rounding leaves the odd -0.00000001 behind, which would print as a startling "-0.0".
function clean(value) {
  return Math.abs(value) < 0.05 ? 0 : value
}

function evText(value) {
  return clean(value).toFixed(1)
}

function signedText(value) {
  const rounded = clean(value)
  return `${rounded > 0 ? '+' : ''}${rounded.toFixed(1)}`
}

// Where a move's expected value comes from. The parts are signed and add up to the headline
// figure, so the line reads as its arithmetic rather than as four loose statistics: the
// printed damage first, then what the character die is worth on top, then whatever the move
// costs or gives back in own HP. Parts worth nothing are dropped instead of printing zeroes.
//
// One entry is not an addend: the damage subtotal restates what the two damage parts before
// it come to, because once a move also charges its own HP the reader can no longer see what
// it actually deals without adding two figures in their head. Unsigned is what marks it as a
// running total — every term that really is added to the line carries its sign.
//
// It earns its place only when it says something neither neighbour already does, which needs
// both halves of the sum present AND something non-damage after it (own HP, damage
// reduction, or what the move denies the opponent). With no character-die
// share it would merely repeat the printed damage; with nothing following it, it would be the
// last number on the line, where the damage total is already the only thing on show. That
// also keeps the line at today's length everywhere except the one case it exists to help —
// worth having, since it is set `nowrap` in a grid column it must not outgrow.
function breakdownText(result) {
  const parts = [`${t('diceBuilder.moveOdds.evPartBase')} ${evText(result.evDamageBase)}`]
  const splitDamage = clean(result.evDamageChara) !== 0
  const hasDefensive = clean(result.evDefensive) !== 0
  const hasHeal = clean(result.evHeal) !== 0
  const hasSelf = clean(result.evSelf) !== 0
  const hasTempo = clean(result.evTempo) !== 0
  if (splitDamage) {
    parts.push(`${t('diceBuilder.moveOdds.evPartChara')} ${signedText(result.evDamageChara)}`)
  }
  if (splitDamage && (hasDefensive || hasHeal || hasSelf || hasTempo)) {
    parts.push(`${t('diceBuilder.moveOdds.evPartDamageTotal')} ${evText(result.evDamage)}`)
  }
  if (hasDefensive) {
    parts.push(`${t('diceBuilder.moveOdds.evPartDefensive')} ${signedText(result.evDefensive)}`)
  }
  if (hasHeal) {
    parts.push(`${t('diceBuilder.moveOdds.evPartHeal')} ${signedText(result.evHeal)}`)
  }
  if (hasSelf) {
    parts.push(`${t('diceBuilder.moveOdds.evPartSelf')} ${signedText(-result.evSelf)}`)
  }
  if (clean(result.evTempo) !== 0) {
    parts.push(`${t('diceBuilder.moveOdds.evPartTempo')} ${signedText(result.evTempo)}`)
  }
  return parts.join('　')
}

// Nothing to break down when the printed damage is the whole story.
function hasBreakdown(result) {
  return clean(result.evDamageChara) !== 0 || clean(result.evSelf) !== 0 ||
    clean(result.evDefensive) !== 0 || clean(result.evHeal) !== 0 || clean(result.evTempo) !== 0
}

// Every move the character has, in the order the roster defines — including ones that are
// unpayable with the current dice, since "this build can't cast it at all" is the point.
const moveRows = computed(() => {
  const character = selectedCharacter.value
  if (!character) return []
  // 同一套前提，只有擲骰空間不同 —— 抽出來，骰子階梯才不用把這一大包抄第二份，
  // 也才不會有「主數字算了防禦價值、階梯沒算」這種兩邊前提悄悄走岔的情形。
  const evaluateRaw = (mv, rolls, si) => moveExpectedValue(mv, {
    rolls,
    // The one move that makes the opponent throw energy dice has no other build to go on,
    // so it assumes a mirror of this set and flags that it did.
    enemyDice: props.sets[si].dice,
    charaDiceInPlay: !charaDieBlocked.value,
    charaDieFace: !charaDieBlocked.value && charaDieFaceDown.value ? CHARA_DIE_DOWN : null,
    selfHp: selfHp.value,
    // The character's own printed HP, so a heal can be capped at what is actually missing
    // rather than counted at its face value.
    maxHp: character.hp ?? null,
    enemyLastDamage: enemyLastDamage.value,
    prev: {
      enemyMoveFailed: prevEnemyFailed.value,
      selfMoveFailed: prevSelfFailed.value,
      prereqMoveSucceeded: prevPrereqSucceeded.value,
      selfUnhurt: prevSelfUnhurt.value
    },
    countDefensiveValue: countDefensiveValue.value && !pureDamage.value,
    tempoValues: countTempoValue.value && !pureDamage.value ? tempoTable.value : null,
    selfTempoValues: countTempoValue.value && !pureDamage.value ? selfTempoPerSet.value[si] : null
  })

  // 折算類的兩項靠前提關掉（引擎本來就會連帶不產生那些註記），回復只能在這裡扣。
  // 自傷留著 —— 那也是傷害，只是方向相反。
  const evaluate = (mv, rolls, si) => {
    const result = evaluateRaw(mv, rolls, si)
    if (!pureDamage.value || result.evHeal === 0) return result
    return { ...result, evHeal: 0, ev: result.ev - result.evHeal }
  }

  const rows = character.moves.map(id => moves.value[id]).filter(Boolean).map(mv => {
    // moveExpectedValue reports the payability it had to work out anyway, so the success
    // rate and the expected value share a single pass over the roll space.
    const evs = rollsPerSet.value.map((rolls, si) => evaluate(mv, rolls, si))
    const odds = evs.map(result => result.odds)
    const noteKinds = [...new Set(evs.flatMap(result => result.notes.map(note => note.kind)))]
    return {
      mv,
      odds,
      evs,
      // Drives whether the breakdown is shown or merely held open — the cards sit in a
      // two-column grid, so a line that appears on one move and not its neighbour would
      // knock the two cards out of alignment.
      showBreakdown: evs.some(hasBreakdown),
      // 一顆一顆加上去的讀數。關掉時 rampSteps 是空的，整段不會進到計算。
      ramp: rampSteps.value.map((step, ri) => ({
        label: rampLabel(step, ri),
        perSet: rampRollsPerSet.value.map((rolls, si) => evaluate(mv, rolls[ri], si))
      })),
      noteKeys: noteKinds.map(kind => NOTE_LABEL_KEYS[kind]).filter(Boolean),
      // 角色骰自己的面數，與能量骰無關 —— 每一組骰、每一階骰數都是同一份，聯合機率在
      // 要印的時候才跟當下那組成功率相乘。
      charaOddsList: mv.chara.map(ce => charaEffectOdds(ce.orientations)),
      // 關著的時候連算都不算：每一招每一組骰都要再掃一次整個擲法空間，而有東西可說的
      // 招式是少數。打開才付這個代價。
      typeOdds: showTypeOdds.value
        ? countedEnergyTypes(mv).map(type => ({
          type,
          perSet: rollsPerSet.value.map(rolls => {
            const dist = payingTypeDistribution(rolls, mv.cost, type)
            return { ...dist, rows: typeCountRows(dist) }
          })
        }))
        : [],
      isEvolveCard: isEvolveCard(mv)
    }
  })
  // 並排的兩組骰只能有一個順序，照哪一組由玩家挑（預設 A，比較本來就是以它為基準）。
  // 夾一下上限：這個畫面是 v-if 掛上來的，骰組在它開著的時候不會變，但讀到不存在的那
  // 一組會是 undefined.ev —— 整份排序連同畫面一起垮，不值得賭在別處的掛載方式不變。
  if (sortByEv.value) {
    const si = Math.min(sortSetIndex.value, rollsPerSet.value.length - 1)
    rows.sort((a, b) => b.evs[si].ev - a.evs[si].ev)
  }
  return rows
})

// Snapshots the character header + dice controls + move list as a PNG, so a player can share
// exactly the reading they're looking at (this build, this character) without a screenshot
// tool cropping in the surrounding UI chrome. Excludes the "Back" button below it on purpose —
// that control has no meaning once this is a static image.
const exportTargetRef = ref(null)
const exporting = ref(false)

// 分享用的挑選。四招，因為對戰時手上就是四張招式卡 —— 這個上限不是版面擠不下，是它
// 對應牌組裡真正要帶的那四招，所以挑滿之後再點別招不會替換掉誰（預設替換哪一張都是
// 瞎猜），要換就自己先取消。
const MAX_PICKS = 4
const picked = ref([])
const pickedSet = computed(() => new Set(picked.value))
const pickFull = computed(() => picked.value.length >= MAX_PICKS)

function togglePick(id) {
  const at = picked.value.indexOf(id)
  if (at >= 0) picked.value.splice(at, 1)
  else if (!pickFull.value) picked.value.push(id)
}

// 挑的是「這隻角色的哪四招」，換角色之後那組 id 連指都指不到東西。不清的話，匯出選定
// 招式會在新角色的清單上一招都挑不出來，而按鈕看起來是可以按的。
watch(selectedCharacterId, () => { picked.value = [] })

// 任意面在這裡沿用招式費用的無色符號，跟組骰頁一致。
const ANY_FACE = ['無色']

// 匯出選定招式時，圖上要印的那幾顆骰子。
//
// 畫面上的 .odds-head 只寫「骰子 1 參與 1 顆」—— 在自己的螢幕前那樣就夠了，因為骰子
// 長什麼樣是上一頁剛組出來的。但圖分享出去之後，收圖的人沒有上一頁：少了骰面，那串
// 成功率等於沒有前提，是一組憑空的數字。所以分享圖裡把六個面都畫出來。
const shareDice = computed(() => props.sets.map((set, si) => ({
  label: props.setLabels[si],
  dice: set.dice
    // 參與 0 顆的骰子不印 —— 它對那串數字沒有任何貢獻，印出來只會讓人以為它有份。
    .map((die, di) => ({ die, n: diceCounts.value[di] ?? 0 }))
    .filter(d => d.n > 0)
    .map(d => ({ ...d, faces: FACE_KEYS.map(key => (isAnyFace(d.die, key) ? ANY_FACE : faceTypes(d.die, key))) }))
})))

// 分享版拍的是另一個元素 —— 一張專門為了「被別人看到」排的版，不是這個畫面的截圖。
//
// 螢幕上這一頁是拿來「操作」的：一整排勾選框、加減骰子的 +/−、兩欄撐到 40rem 寬而
// 變形的招式卡。原樣拍下來等於把自己工作中的畫面丟給別人，比例、資訊密度都不是為了
// 閱讀排的。所以分享版自己有一塊版面，寬度、卡片比例、角色欄位都是另外定的。
const shareSheetRef = ref(null)

// 挑中的那幾招，照「挑選的順序」排，不是畫面上的排序 —— 那幾個號碼就是玩家自己排的
// 出招順序，圖上照著印，讀圖的人從左上讀到右下就是他想講的那套。
const shareRows = computed(() => picked.value
  .map(id => moveRows.value.find(r => r.mv.id === id))
  .filter(Boolean))

// 分享版要的是日文原名組出來的檔名，但畫面上的 name 已經被翻成當地語言了。
//
// localizedCharacters 只換 name，imageUrl 仍然是用日文原名組的（見 useCharacterData 的
// imagePath），而去背檔也是同一個原名 —— 所以從 imageUrl 推回去，比在資料層再多開一個
// 欄位可靠：那個欄位會有人忘記填，這個不會。
const charaJaName = computed(() => {
  const m = /\/CHARA\/([^/]+)\.[a-z0-9]+$/i.exec(String(selectedCharacter.value?.imageUrl || ''))
  return m ? decodeURIComponent(m[1]) : ''
})
const charaCutUrl = computed(() =>
  String(selectedCharacter.value?.imageUrl || '').replace('/CHARA/', '/CHARA-cut/').replace(/\.[a-z0-9]+$/i, '.webp'))
// 日文介面下譯名就是原名，再印一次只是重複。
const charaSubName = computed(() =>
  charaJaName.value && charaJaName.value !== selectedCharacter.value?.name ? charaJaName.value : '')


// 把成功率那串斜線拆開。
//
// 「80.1%/26.7%/53.4%」在自己的螢幕前還讀得懂（因為你剛剛才調過那些開關），但圖一旦
// 送出去，收圖的人只看得到三個沒有標籤的百分比。拆成一行一個，每行自己說自己是什麼。
// 數字完全沿用 successText 的來源，沒有重算。
function successRows(row, si) {
  const out = [{ label: t('diceBuilder.moveOdds.shareOddsCast'), value: row.isEvolveCard
    ? oddsText(EVOLVE_DIE_ODDS.payable, EVOLVE_DIE_ODDS.total)
    : oddsText(row.odds[si].payable, row.odds[si].total) }]
  row.charaOddsList.forEach((charaOdds, ci) => {
    const j = jointOdds(row.odds[si], charaOdds)
    out.push({
      label: row.charaOddsList.length > 1
        ? t('diceBuilder.moveOdds.shareOddsCharaN', { n: ci + 1 })
        : t('diceBuilder.moveOdds.shareOddsChara'),
      value: oddsText(j.payable, j.total)
    })
  })
  return out
}

// 角色骰的六個面。順序沿用 diceTextures 的那一組，兩邊講的是同一顆骰子。
const CHARA_DIE_FACES = ['立', '逆', '上', '下', '左', '右']

// 這個角色骰效果對自己是不是壞事。
//
// 不能看型別 —— 型別分不出來。MOD_DICE_SELF 同時收著「自己的能量骰少兩個」跟
// 「多兩個」；DAMAGE_SELF 更誇張，同一個型別底下有「自己也受 20 傷」也有「回復
// 50 HP」。分得出來的是值的正負：資料裡扣自己血記正值、回血記負值；自己的骰子
// 變少記負值、變多記正值。所以判斷看的是號誌，不是名字。
//
// 不確定的一律當成不是副作用。把好處誤標成副作用，比漏標一個副作用更傷 ——
// 讀圖的人會照著圖去避開一招其實該用的招。
function charaEffectHarmful(ce) {
  const type = String(ce.type || '')
  const value = Number(ce.value) || 0
  if (type === 'SPECIAL_MOVE_FAILS') return true
  if (type.startsWith('DAMAGE_SELF')) return value > 0
  if (type.startsWith('MOD_DICE_SELF')) return value < 0
  return false
}

// 角色特性分佈：挑中的那四招，各自吃角色骰的哪幾個面。
//
// 這不是新算出來的量 —— 每一招的 chara[].orientations 本來就寫著它要哪幾面，這裡只是
// 把四招的清單轉成「以面為列」來看。轉個方向之後才看得出配置的破口：某一面六分之一
// 的機率擲到，卻一招都接不上，那一格就是空的。
const shareFaceMap = computed(() => CHARA_DIE_FACES.map(face => ({
  face,
  moves: shareRows.value.map((row, i) => {
    const hits = (row.mv.chara || []).filter(ce => (ce.orientations || []).includes(face))
    if (hits.length === 0) return null
    // 同一面同時掛到好處跟副作用時標成副作用：那一面擲出來副作用就會發生，
    // 不會因為旁邊還有個好處就不算。
    return { no: String(i + 1).padStart(2, '0'), harm: hits.some(charaEffectHarmful) }
  }).filter(Boolean)
})))

// 每一組骰的「核心招式」：挑中的四招裡，用這組骰期望效益最高的那一招。
//
// 這一格一度想寫成「這組骰的整體成功率」。那個量不存在，也不該存在 —— 成功率的定義是
// 「某一招用這組骰打得出來的機率」，離開招式就沒有意義，硬湊一個出來只會是某一招的
// 數字換了個標籤。改成指名道姓的核心招式，數字就有歸屬：它不是新算出來的東西，就是
// 下面那四張卡裡期望效益最高的那一張，只是把它拉上來講明白。
const shareCores = computed(() => props.sets.map((set, si) => {
  let best = null
  shareRows.value.forEach(row => {
    if (row.isEvolveCard) return
    const ev = row.evs[si] ? row.evs[si].ev : 0
    if (!best || ev > best.ev) best = { row, ev }
  })
  return best ? { label: props.setLabels[si], si, row: best.row, ev: best.ev } : null
}).filter(Boolean))

// 一個「設計 px」是多少 rem。1080×1350 的版面全部從這個單位推出來。
//
// 30.72 是 exportImage 的匯出基準 root（EXPORT_ROOT_PX = 16×720/375）。整張紙寫成 rem
// 之後，normalisedScale 會把它拉回同一個基準，所以在哪支手機、哪個視窗寬度按下匯出，
// PNG 都是同一個尺寸（scale 2 → 2160×2700）。直接寫 px 反而會被那個校正乘歪。
const DESIGN_PX = 1 / 30.72

// 骰面基準 48×48、列距 8 —— 三列剛好 160 設計 px，就是這一區給骰面的高度預算。
// 只有在列數變多（多一組骰、多一顆骰子）時才往下縮，所以常見的三列一定是 52，不會
// 因為版面算出一個奇怪的尺寸；列數再多也只是變小，三列水平對齊不會因此破掉。
const LOADOUT_GRID_PX = 160
const FACE_PX = 48
const shareDiceRows = computed(() => shareDice.value.reduce((n, set) => n + set.dice.length, 0))
const shareFacePx = computed(() => {
  const rows = Math.max(1, shareDiceRows.value)
  const labels = hasCompare.value ? shareDice.value.length * 24 : 0
  const px = (LOADOUT_GRID_PX - labels - (rows - 1) * 8) / rows
  return Math.max(18, Math.min(FACE_PX, px))
})
const shareChipSize = computed(() => shareFacePx.value * DESIGN_PX)

// 四張招式卡的外框尺寸是固定的，所以「字要多小才塞得下」只能由最擠的那一張決定 ——
// 四張一起縮，底部才會完全對齊。只縮最擠的那張等於四張各長各的。
//
// 這裡不用公式去猜，而是真的量。
//
// 一度是用「角色骰效果幾列 + 招式效果幾個字」推出一個係數。那個推法一定會錯，因為
// 真正決定高度的是折行結果，而折行取決於字寬、標點、晶片圖示佔掉多少空間 —— 同樣
// 字數的兩句話折出來可以差一整行。掃過 29 隻角色就有六隻溢出十幾 px。
//
// 改成從 1 往下試，每試一級就量一次 scrollHeight，塞得下就停。量的是真的會被拍下來
// 的那幾個元素，所以「圖上有沒有被切掉」這件事不是推論出來的，是看過的。
const SHARE_STEPS = [1, 0.94, 0.88, 0.82, 0.76, 0.7, 0.64, 0.58, 0.52, 0.46]
const shareBodyScale = ref(1)
const shareStatScale = ref(1)
// 角色名是整張圖最大的字，左欄寬度又被角色圖與特性分佈夾著。名字長度差很多
// （「夢幻」兩個字到「波士可多拉」五個字），所以字級一樣用量的，不是寫死的。
const NAME_STEPS = [92, 86, 80, 74, 68]
const shareNamePx = ref(NAME_STEPS[0])

function overflowsAny(root, selector) {
  return [...root.querySelectorAll(selector)].some(el => el.scrollHeight - el.clientHeight > 0.6)
}

// 兩區分開收斂：數據區的高度是固定的 100，上面兩區共用剩下的 204，互不影響。
async function fitShareText() {
  const sheet = shareSheetRef.value
  if (!sheet || shareRows.value.length === 0) return
  const name = sheet.querySelector('.osh-name')
  if (name) {
    for (const px of NAME_STEPS) {
      shareNamePx.value = px
      await nextTick()
      if (name.scrollWidth <= name.clientWidth + 0.6) break
    }
  }
  for (const k of SHARE_STEPS) {
    shareStatScale.value = k
    await nextTick()
    if (!overflowsAny(sheet, '.oshm-stats, .oshm-rates')) break
  }
  for (const k of SHARE_STEPS) {
    shareBodyScale.value = k
    await nextTick()
    if (!overflowsAny(sheet, '.oshm .mc-bottom')) break
  }
}

// 預覽：把分享版拉回畫面中央。看到的是「會被拍下來的那一塊本身」，不是另外做一份
// 示意圖 —— 不然兩份遲早會長得不一樣，而不一樣的那天沒有人會發現。
const sharePreview = ref(false)
// 一招都沒挑的時候沒東西可看（.osh-stage 整個 v-if 掉了），開著只會留一片空的遮罩。
watch(shareRows, rows => { if (rows.length === 0) sharePreview.value = false })

// 分享圖是 1080 設計 px 寬的，比手機視窗寬。預覽時整張等比縮到看得完，但縮放只下在
// 外層的 .osh-fit 上 —— html2canvas 拍的是 .osh 自己的 box，所以按下匯出之前要先把
// 這層縮放拿掉（capturing），不然拍出來會跟著縮。
// 外層帶一個換算過的高度，遮罩才捲得準：transform 不影響排版高度。
const capturing = ref(false)
const fitScale = ref(1)
const fitHeight = ref(0)
const fitStyle = computed(() => (sharePreview.value && !capturing.value && fitScale.value < 1)
  ? { transform: `scale(${fitScale.value})`, transformOrigin: 'top center', height: `${fitHeight.value}px` }
  : {})
function measureFit() {
  const el = shareSheetRef.value
  if (!el || !el.offsetWidth) return
  const f = Math.min(1, (window.innerWidth - 24) / el.offsetWidth)
  fitScale.value = f
  fitHeight.value = el.offsetHeight * f
}
watch(sharePreview, async open => { if (open) { await nextTick(); measureFit() } })

// 點到圖以外的地方就關掉。不用 .self：縮放用的 .osh-fit 版面寬度仍是原寸（transform
// 不改 layout box），縮小後圖兩側那片空白其實還是 .osh-fit，.self 會漏掉那一塊。
// 改成問「這一點是不是落在圖裡面」，不管中間隔了幾層都對。
function onStageClick(e) {
  if (!sharePreview.value || capturing.value) return
  if (e.target.closest && e.target.closest('.osh')) return
  sharePreview.value = false
}
// 換角色、換招、改骰組、換語言都會改變字數，所以每次重排都重新收斂一次。
watch([shareRows, () => props.sets, locale], async () => {
  await nextTick()
  await fitShareText()
}, { deep: true, immediate: true })
onMounted(() => window.addEventListener('resize', measureFit))
onBeforeUnmount(() => window.removeEventListener('resize', measureFit))

/**
 * @param {boolean} onlyPicked  true 匯出分享版（角色＋骰組＋挑中的招）；
 *                              false 匯出目前整個畫面。
 */
async function exportImage(onlyPicked = false) {
  if (exporting.value) return
  const target = onlyPicked ? shareSheetRef.value : exportTargetRef.value
  if (!target) return
  if (onlyPicked && shareRows.value.length === 0) return
  exporting.value = true
  // 預覽中的等比縮放會被一起拍進去，所以先還原成 1:1 再拍。
  capturing.value = true
  try {
    // 等 .odds-exporting 跟 capturing 真的套上去再截圖，否則截到的還是上一個狀態。
    await nextTick()
    // 按下匯出的這一刻再確認一次字級收斂完畢 —— 監看是非同步的，剛改完設定就按
    // 匯出的話，上一輪可能還沒跑完。
    if (onlyPicked) await fitShareText()
    await exportElementAsPng(
      target,
      `plakoro-${selectedCharacter.value.name}${onlyPicked ? '-招式分享' : '-招式機率'}`,
      // 分享版自己有品牌頁尾與 QR，再補一條通用的出處就是同一張圖上兩個 QR。
      onlyPicked ? { credit: false } : {}
    )
  } finally {
    exporting.value = false
    capturing.value = false
  }
}

</script>

<template>
  <!-- padding-top 歸零：捲動容器的上緣內距是在捲動區「裡面」的，內容會從那條縫底下經過，
       釘住的表頭上方就會有一條滑動的字。標題本來就有自己的 margin，少這 0.625rem 不影響。 -->
  <div class="board select-board" style="overflow-y:auto; align-items:center; padding-top:0;">
    <div class="modal-title" style="margin:0.5rem 0 0.25rem;">{{ t('diceBuilder.moveOdds.title') }}</div>

    <!-- character picker -->
    <template v-if="!selectedCharacter">
      <!-- 分組與對戰、單人爬塔的選角同一份（useCharacterData 的 characterGroups）：
           三個選角清單看到的分法要一樣，不然同一隻角色在不同畫面上要用不同方式找。 -->
      <div v-for="g in characterGroups" :key="g.key" class="grid-2">
        <h3 class="pick-group">{{ t(`charSelect.group.${g.key}`) }}</h3>
        <div v-for="c in g.items" :key="c.id" class="pick-card" @click="selectedCharacterId = c.id">
          <div class="pick-top" :style="{ background: typeBgColor(c.type) }">
            <div class="pick-type-icon"><img :src="asset(`image/ICON/${c.type}.png`)" class="img-icon" :alt="c.type"></div>
            <div class="ic"><img :src="c.imageUrl || asset(`image/CHARA/${c.name}.png`)" class="img-icon" :alt="c.name"></div>
          </div>
          <div class="pick-bottom">
            <!-- 弱點自己佔一行，寫法與對戰選角同一套：兩邊看到的東西要一樣，不然同一隻
                 角色在兩個畫面上的資訊量不同，反而要回頭對。 -->
            <div class="nm-row">
              <span class="nm">{{ c.name }}</span>
              <span v-if="c.weaknesses.length > 0" class="nm-wk-line">
                <span>{{ t('charSelect.weaknessShort') }}</span>
                <img v-for="w in c.weaknesses" :key="w.type" :src="asset(`image/ICON/${w.type}.png`)" class="img-icon nm-wk-icon" :alt="w.type">
              </span>
            </div>
          </div>
        </div>
      </div>
      <div style="display:flex; justify-content:center; padding:0.875rem 0 0.25rem;">
        <button class="btn secondary" @click="emit('back')">{{ t('common.back') }}</button>
      </div>
    </template>

    <!-- odds table -->
    <template v-else>
      <div
        ref="exportTargetRef"
        :class="{ 'odds-exporting': exporting }"
        style="display:flex; flex-direction:column; align-items:center; width:100%;"
      >
      <!-- ── 分享版 ──────────────────────────────────────────────────────────
           只有「分享招式到社群」拍 .osh 這一塊。平常它被外層挪到視窗外，按了預覽才
           拉回畫面中央 —— 看到的就是會被拍下來的那一塊本身，不是另外做的示意圖，所以
           不會有「預覽跟實際不一樣」這種事。
           為什麼不是截圖時才建：html2canvas 畫的是複本的版面，在 onclone 裡才插進去的
           <img> 來不及載入就會被畫成空白。先放在真正的頁面上，圖早就在快取裡了。
           也不能用 display:none —— 那樣量不到尺寸，拍出來是空的。 -->
      <div v-if="shareRows.length > 0" class="osh-stage" :class="{ open: sharePreview, capturing }"
           @click="onStageClick">
        <!-- 關閉鍵在 .osh 外面，所以不會被拍進圖裡。 -->
        <button v-if="sharePreview && !capturing" type="button" class="osh-close" @click="sharePreview = false">
          {{ t('common.close') }}
        </button>
        <!-- 外層只負責「預覽時縮到看得完」。拍照前會被拿掉，所以拍到的永遠是 1:1。 -->
        <div class="osh-fit" :style="fitStyle">
        <div ref="shareSheetRef" class="osh" :style="{ '--name': shareNamePx }">
          <!-- 01 Brand Header。右邊印角色編號 —— 圖會被轉來轉去，編號是唯一能對回卡表的東西。 -->
          <header class="osh-brand">
            <img :src="bundled(logoIcon)" class="osh-logo" alt="PLAKORO TAIWAN">
            <span class="osh-wordmark">PLAKORO ARENA</span>
            <span class="osh-brand-r">PLAYER BUILD / {{ selectedCharacter.id }}</span>
          </header>

          <!-- 02 Character Hero。左 55% 文字、右 45% 角色骰原圖，同一條水平基準上
               互相撐住，而不是各自關在一個容器裡。
               去背失敗時退回 CHARA 原圖：去背檔是 scripts/cutout-chara.py 產的，新角色
               加進來而腳本還沒跑的那段時間，寧可是一張方的也不要開天窗。 -->
          <section class="osh-hero">
            <div class="osh-hero-id">
              <div class="osh-tagrow">
                <span class="osh-tag">{{ selectedCharacter.id }}</span>
                <span v-if="charaSubName" class="osh-ja">{{ charaSubName }}</span>
              </div>
              <h1 class="osh-name">{{ selectedCharacter.name }}</h1>
              <div class="osh-stats">
                <div class="osh-hp"><span class="osh-hp-k">HP</span><span class="osh-hp-v">{{ selectedCharacter.hp }}</span></div>
                <div class="osh-rule"></div>
                <div class="osh-tags">
                  <span class="osh-badge">
                    <img :src="asset(`image/ICON/${selectedCharacter.type}.png`)" class="osh-icon" :alt="selectedCharacter.type">
                    <span>{{ typeShort(selectedCharacter.type) }}</span>
                  </span>
                  <!-- 弱點連加成一起印。期望效益不含弱點加成，所以圖上那串數字對上剋的
                       對手還要自己加回去 —— 不寫出來，讀圖的人沒處知道要加多少。 -->
                  <span v-for="w in selectedCharacter.weaknesses" :key="w.type" class="osh-badge weak">
                    <img :src="asset(`image/ICON/${w.type}.png`)" class="osh-icon" :alt="w.type">
                    <span>{{ t('charSelect.weaknessShort') }} +{{ w.damage }}</span>
                  </span>
                </div>
              </div>
            </div>
            <div class="osh-hero-art">
              <img
                :src="charaCutUrl"
                class="osh-cut"
                :alt="selectedCharacter.name"
                @error="$event.target.src = selectedCharacter.imageUrl"
              >
            </div>
            <!-- 角色骰六個面各自接得到哪幾招。以面為列，所以接不到的那幾面是空的 ——
                 那一格就是這套配置的破口，正面列四招的時候看不出來。 -->
            <div class="osh-faces">
              <div class="osh-faces-in">
              <div class="osh-faces-k">
                {{ t('diceBuilder.moveOdds.shareFaceMap') }}
                <span class="osh-faces-en">CHARA DIE</span>
              </div>
              <!-- 顏色自己會說話，但圖是要給別人看的：收圖的人沒有這個對照表。 -->
              <div class="osh-faces-legend">
                <span class="osh-legend"><i class="osh-dot"></i>{{ t('diceBuilder.moveOdds.shareFaceGood') }}</span>
                <span class="osh-legend"><i class="osh-dot harm"></i>{{ t('diceBuilder.moveOdds.shareFaceHarm') }}</span>
              </div>
              <div v-for="f in shareFaceMap" :key="f.face" class="osh-face" :class="{ nil: !f.moves.length }">
                <img :src="asset(`image/ICON/${f.face}.png`)" class="osh-face-icon" :alt="f.face">
                <span v-if="f.moves.length" class="osh-face-tags">
                  <span v-for="m in f.moves" :key="m.no" class="osh-face-tag" :class="{ harm: m.harm }">{{ m.no }}</span>
                </span>
                <span v-else class="osh-face-nil">—</span>
              </div>
              </div>
            </div>
          </section>

          <!-- 03 Energy Loadout。整列橫跨版面，骰面同尺寸同間距、三列對齊。 -->
          <section class="osh-sec osh-sec-dice">
            <div class="osh-sec-head">
              <span class="osh-sec-no">01</span>
              <span class="osh-sec-zh">{{ t('diceBuilder.moveOdds.shareSecLoadout') }}</span>
              <span class="osh-sec-en">ENEKORO SET</span>
              <span class="osh-sec-rule"></span>
            </div>
            <div class="osh-loadout">
            <div class="osh-sets" :style="{ '--face': `${shareChipSize}rem` }">
              <div v-for="(set, si) in shareDice" :key="si" class="osh-set">
                <div v-if="hasCompare" class="osh-set-label">{{ t('diceBuilder.set', { label: set.label }) }}</div>
                <div v-for="(d, di) in set.dice" :key="di" class="osh-die">
                  <!-- 「×2」寫在骰子旁邊而不是另開一行：同一顆骰子丟兩次跟兩顆一樣的
                       骰子對那串機率是同一件事，但讀圖的人要看得出是哪一種。 -->
                  <span class="osh-die-n">{{ t('diceBuilder.die', { n: di + 1 }) }}<template v-if="d.n > 1"> ×{{ d.n }}</template></span>
                  <ChipIcon v-for="(types, fi) in d.faces" :key="fi" :types="types" :size="shareChipSize" />
                </div>
              </div>
            </div>
            <!-- 核心招式不是新算的指標：就是下面四張卡裡期望效益最高的那一張，
                 指名道姓拉上來。讀圖的人一眼知道這套配置在賭哪一招。 -->
            <div class="osh-cores">
              <div v-for="core in shareCores" :key="core.si" class="osh-core">
                <div class="osh-core-k">
                  <span v-if="hasCompare" class="osh-core-set">{{ core.label }}</span>
                  {{ t('diceBuilder.moveOdds.shareCoreMove') }}
                </div>
                <div class="osh-core-name">{{ core.row.mv.name }}</div>
                <div class="osh-core-ev">{{ evText(core.ev) }}</div>
                <div class="osh-core-unit">{{ t('diceBuilder.moveOdds.expectedValue') }}</div>
              </div>
            </div>
            </div>
          </section>

          <!-- 04 Move Set。2×2，四張外框尺寸完全一致。 -->
          <section class="osh-sec osh-sec-moves">
            <div class="osh-sec-head">
              <span class="osh-sec-no">02</span>
              <span class="osh-sec-zh">{{ t('diceBuilder.moveOdds.shareSecMoves') }}</span>
              <span class="osh-sec-en">MOVE SET</span>
              <span class="osh-sec-rule"></span>
            </div>
            <div class="osh-moves" :style="{ '--body': shareBodyScale, '--stat': shareStatScale }">
              <div v-for="(row, mi) in shareRows" :key="row.mv.id" class="oshm">
                <div class="oshm-card">
                  <span class="oshm-no">{{ String(mi + 1).padStart(2, '0') }}</span>
                  <MoveCard :mv="row.mv" :sub-name="row.mv.nameJa !== row.mv.name ? row.mv.nameJa : ''" :clickable="false" />
                </div>
                <!-- 數據接在卡片下緣、同一個深色、同一個圓角，讀起來是這張卡的一部分，
                     不是疊在它下面的第二張卡。 -->
                <div class="oshm-stats">
                  <div v-for="(o, si) in row.odds" :key="si" class="oshm-set">
                    <div class="oshm-rates">
                      <div v-if="hasCompare" class="oshm-set-k">{{ setLabels[si] }}</div>
                      <!-- 一行一個數字、各自帶標籤。原本是「80.1%/26.7%/53.4%」—— 在自己
                           的螢幕前讀得懂，因為那些開關是你剛調的；圖送出去之後，收圖的人
                           只看得到三個沒有標籤的百分比。 -->
                      <div v-for="part in successRows(row, si)" :key="part.label" class="oshm-line">
                        <span class="oshm-k">{{ part.label }}</span>
                        <span class="oshm-v">{{ part.value }}</span>
                      </div>
                    </div>
                    <div class="oshm-ev">
                      <span class="oshm-ev-k">{{ t('diceBuilder.moveOdds.expectedValue') }}</span>
                      <span class="oshm-ev-v" :class="{ nil: row.isEvolveCard }">{{ row.isEvolveCard ? NOT_SCORED : evText(row.evs[si].ev) }}</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </section>

          <!-- 05 Brand Footer。低調的署名，不是第二個主視覺。 -->
          <footer class="osh-foot">
            <img :src="bundled(logoIcon)" class="osh-logo" alt="PLAKORO TAIWAN">
            <span class="osh-motto">BUILD. ROLL. COMPETE.</span>
            <span class="osh-foot-src">
              <span>POWERED BY</span>
              <strong>PLAKORO ARENA · PLAKORO TAIWAN</strong>
            </span>
            <img :src="asset('image/line-invite-qrcode.png')" class="osh-qr" alt="PLAKORO TAIWAN">
          </footer>
        </div>
        </div>
      </div>

      <!-- A column, not a space-between row: each of these is its own line (who is selected,
           which dice are in play, what the table shows). Side by side they shared a line and
           re-flowed into each other at every width. -->
      <!-- 誰被選到：捲走就捲走，往下讀的時候封面上就只有那隻的招式，不會記錯。 -->
      <div class="odds-who">
        <div style="display:flex; align-items:center; gap:0.375rem;">
          <div style="width:2rem; height:2rem; border-radius:0.375rem; overflow:hidden; flex-shrink:0;">
            <img :src="selectedCharacter.imageUrl || asset(`image/CHARA/${selectedCharacter.name}.png`)" class="img-icon" :alt="selectedCharacter.name">
          </div>
          <span style="font-size:0.875rem; font-weight:800;">{{ selectedCharacter.name }}</span>
          <!-- 期望效益不含弱點加成（見下方說明），所以讀表的人得自己把那 +20 加回去 ——
               擺在名字旁邊，才不用為了這件事翻到屬性克制表。寫法跟上一頁的選角卡一致，
               只有顏色要換：卡片那塊是深底，這裡是淺底。 -->
          <span v-if="selectedCharacter.weaknesses.length > 0" class="nm-wk-line" style="color:var(--sub); font-size:0.6875rem;">
            <span>{{ t('charSelect.weaknessShort') }}</span>
            <img v-for="w in selectedCharacter.weaknesses" :key="w.type" :src="asset(`image/ICON/${w.type}.png`)" class="img-icon nm-wk-icon" :alt="w.type">
          </span>
          <button class="btn secondary" style="padding:0.1875rem 0.5rem; font-size:0.625rem;" @click="selectedCharacterId = null">{{ t('diceBuilder.moveOdds.changeCharacter') }}</button>
        </div>
      </div>

      <div class="odds-head">
        <div style="display:flex; align-items:center; gap:0.5rem; flex-wrap:wrap;">
          <span style="font-size:0.75rem; font-weight:800; color:var(--sub);">{{ t('diceBuilder.moveOdds.diceInPlay') }}</span>
          <div
            v-for="(count, di) in diceCounts"
            :key="di"
            style="display:flex; align-items:center; gap:0.25rem; font-size:0.625rem; font-weight:800; color:var(--sub);"
          >
            <span>{{ t('diceBuilder.die', { n: di + 1 }) }}</span>
            <button
              type="button"
              @click="decrementDie(di)"
              style="width:1rem; height:1rem; line-height:1; border:1px solid var(--line); border-radius:0.25rem; background:#fff; font-weight:800; cursor:pointer; padding:0;"
            >−</button>
            <span style="min-width:0.75rem; text-align:center; color:var(--ink);">{{ count }}</span>
            <button
              type="button"
              @click="incrementDie(di)"
              style="width:1rem; height:1rem; line-height:1; border:1px solid var(--line); border-radius:0.25rem; background:#fff; font-weight:800; cursor:pointer; padding:0;"
            >+</button>
          </div>
        </div>

        <!-- 排序自成一行，標題跟上面的擲骰數同一個字級：兩者都在講「這張表是怎麼算出來、
             怎麼排出來的」，跟下面那排「畫面上要顯示什麼」不是同一件事。
             照哪一組骰排，只有兩組以上時才有得選；照編號排的時候與骰組無關。 -->
        <div style="display:flex; align-items:center; gap:0.5rem; flex-wrap:wrap;">
          <span style="font-size:0.75rem; font-weight:800; color:var(--sub);">{{ t('diceBuilder.moveOdds.sortLabel') }}</span>
          <label style="display:flex; align-items:center; gap:0.1875rem; font-size:0.625rem; font-weight:800; color:var(--sub); cursor:pointer;">
            <input type="checkbox" v-model="sortByNumber" style="width:0.75rem; height:0.75rem; margin:0;">
            {{ t('diceBuilder.moveOdds.sortByNumber') }}
          </label>
          <label style="display:flex; align-items:center; gap:0.1875rem; font-size:0.625rem; font-weight:800; color:var(--sub); cursor:pointer;">
            <input type="checkbox" v-model="sortByEv" style="width:0.75rem; height:0.75rem; margin:0;">
            {{ t('diceBuilder.moveOdds.sortBySet') }}
          </label>
          <!-- 下拉放在 label 外面：包進去的話點開選單等於點到那個勾選框。 -->
          <select v-if="hasCompare && sortByEv" v-model.number="sortSetIndex" class="odds-sort-select">
            <option v-for="(label, si) in setLabels" :key="si" :value="si">{{ t('diceBuilder.set', { label }) }}</option>
          </select>
        </div>

        <!-- What the table shows, kept off the dice line above. Those steppers are the thing
             being adjusted most often, and burying them behind a row of checkboxes that wrap
             differently at every width made them hard to find twice in a row. -->
        <div style="display:flex; align-items:center; gap:0.5rem; flex-wrap:wrap;">
          <label style="display:flex; align-items:center; gap:0.1875rem; font-size:0.625rem; font-weight:800; color:var(--sub); cursor:pointer;">
            <input type="checkbox" v-model="pureDamage" style="width:0.75rem; height:0.75rem; margin:0;">
            {{ t('diceBuilder.moveOdds.pureDamage') }}
          </label>
          <label style="display:flex; align-items:center; gap:0.1875rem; font-size:0.625rem; font-weight:800; color:var(--sub); cursor:pointer;">
            <input type="checkbox" v-model="charaDieBlocked" style="width:0.75rem; height:0.75rem; margin:0;">
            {{ t('diceBuilder.moveOdds.charaDieBlocked') }}
          </label>
          <label style="display:flex; align-items:center; gap:0.1875rem; font-size:0.625rem; font-weight:800; color:var(--sub); cursor:pointer;"
                 :style="{ opacity: charaDieBlocked ? 0.45 : 1 }">
            <input type="checkbox" v-model="charaDieFaceDown" :disabled="charaDieBlocked" style="width:0.75rem; height:0.75rem; margin:0;">
            {{ t('diceBuilder.moveOdds.charaDieFaceDown') }}
          </label>
          <button class="btn secondary" style="padding:0.1875rem 0.5rem; font-size:0.625rem;" @click="showDisplayOptions = !showDisplayOptions">
            {{ t('diceBuilder.moveOdds.displayOptions') }}
          </button>
          <button class="btn secondary" style="padding:0.1875rem 0.5rem; font-size:0.625rem;" @click="showSettings = !showSettings">
            {{ t('diceBuilder.moveOdds.settings') }}
          </button>
          <button class="btn secondary" style="padding:0.1875rem 0.5rem; font-size:0.625rem;" :disabled="exporting" @click="exportImage(false)">
            {{ exporting ? t('diceBuilder.moveOdds.exportingImage') : t('diceBuilder.moveOdds.exportAllMoves') }}
          </button>
          <!-- 一招都沒挑就按不下去。挑了幾招寫在按鈕上，因為挑選狀態在底下的清單裡，
               捲到這一排的時候看不到自己挑了什麼。 -->
          <button
            class="btn secondary"
            style="padding:0.1875rem 0.5rem; font-size:0.625rem;"
            :disabled="exporting || picked.length === 0"
            @click="exportImage(true)"
          >
            {{ exporting
              ? t('diceBuilder.moveOdds.exportingImage')
              : t('diceBuilder.moveOdds.shareMoves', { n: picked.length, max: MAX_PICKS }) }}
          </button>
          <!-- 先看再分享。分享圖的版面跟這個畫面不一樣（固定寬度、沒有控制項、招式
               照挑選順序排），按下去才知道長怎樣的話，等於每試一次就多一個下載檔。 -->
          <button
            class="btn secondary"
            style="padding:0.1875rem 0.5rem; font-size:0.625rem;"
            :disabled="picked.length === 0"
            @click="sharePreview = true"
          >
            {{ t('diceBuilder.moveOdds.previewShare') }}
          </button>
        </div>

        <!-- 純粹改變清單長相的兩個，收在自己的按鈕裡 —— 它們不影響任何數字，
             跟旁邊那些會改變算法的前提擺在一起只會讓那一排更難掃。 -->
        <div v-if="showDisplayOptions" class="odds-settings">
          <label style="display:flex; align-items:center; gap:0.25rem; font-size:0.625rem; font-weight:800; color:var(--sub); cursor:pointer;">
            <input type="checkbox" v-model="showBreakdownDetail" style="width:0.75rem; height:0.75rem; margin:0;">
            {{ t('diceBuilder.moveOdds.showBreakdownDetail') }}
          </label>
          <label style="display:flex; align-items:center; gap:0.25rem; font-size:0.625rem; font-weight:800; color:var(--sub); cursor:pointer;">
            <input type="checkbox" v-model="showCounts" style="width:0.75rem; height:0.75rem; margin:0;">
            {{ t('diceBuilder.showCountsLabel') }}
          </label>
          <label style="display:flex; align-items:center; gap:0.25rem; font-size:0.625rem; font-weight:800; color:var(--sub); cursor:pointer;">
            <input type="checkbox" v-model="showDiceRamp" style="width:0.75rem; height:0.75rem; margin:0;">
            {{ t('diceBuilder.moveOdds.showDiceRamp') }}
          </label>
          <label style="display:flex; align-items:center; gap:0.25rem; font-size:0.625rem; font-weight:800; color:var(--sub); cursor:pointer;">
            <input type="checkbox" v-model="showTypeOdds" style="width:0.75rem; height:0.75rem; margin:0;">
            {{ t('diceBuilder.moveOdds.showTypeOdds') }}
          </label>
        </div>

        <!-- what the expected value is allowed to assume; folded away because the defaults are
             the honest ones and most players never need to touch them.
             在 .odds-head 裡面，不是它的兄弟 —— 放外面的話，捲到清單中段再點開，面板是
             展開在文件原本的位置（早就捲出畫面上方了），按下去看起來像沒反應。 -->
        <div
          v-if="showSettings"
          class="odds-settings"
        >
        <div style="display:flex; align-items:center; gap:0.75rem; flex-wrap:wrap;">
          <label style="display:flex; align-items:center; gap:0.25rem; font-size:0.625rem; font-weight:800; color:var(--sub); cursor:pointer;"
                 :style="{ opacity: pureDamage ? 0.45 : 1 }">
            <input type="checkbox" v-model="countDefensiveValue" :disabled="pureDamage" style="width:0.75rem; height:0.75rem; margin:0;">
            {{ t('diceBuilder.moveOdds.countDefensive') }}
          </label>
          <label style="display:flex; align-items:center; gap:0.25rem; font-size:0.625rem; font-weight:800; color:var(--sub); cursor:pointer;"
                 :style="{ opacity: pureDamage ? 0.45 : 1 }">
            <input type="checkbox" v-model="countTempoValue" :disabled="pureDamage" style="width:0.75rem; height:0.75rem; margin:0;">
            {{ t('diceBuilder.moveOdds.countTempo') }}
            <span v-if="waitingForTempo" style="font-weight:700;">{{ t('diceBuilder.moveOdds.tempoCalculating') }}</span>
          </label>
          <label style="display:flex; align-items:center; gap:0.25rem; font-size:0.625rem; font-weight:800; color:var(--sub);">
            {{ t('diceBuilder.moveOdds.enemyLastDamageLabel') }}
            <input
              type="number"
              min="0"
              v-model="enemyLastDamageText"
              :placeholder="t('diceBuilder.moveOdds.selfHpAny')"
              style="width:4.5rem; font-size:0.625rem; font-weight:800; padding:0.125rem 0.25rem; border:0.0625rem solid var(--line); border-radius:0.25rem; background:#fff; color:var(--ink);"
            >
          </label>
          <label style="display:flex; align-items:center; gap:0.25rem; font-size:0.625rem; font-weight:800; color:var(--sub);">
            {{ t('diceBuilder.moveOdds.selfHpLabel') }}
            <input
              type="number"
              min="0"
              v-model="selfHpText"
              :placeholder="t('diceBuilder.moveOdds.selfHpAny')"
              style="width:4.5rem; font-size:0.625rem; font-weight:800; padding:0.125rem 0.25rem; border:0.0625rem solid var(--line); border-radius:0.25rem; background:#fff; color:var(--ink);"
            >
          </label>
        </div>
        <div style="display:flex; flex-direction:column; gap:0.1875rem;">
          <label style="display:flex; align-items:center; gap:0.25rem; font-size:0.625rem; font-weight:800; color:var(--sub); cursor:pointer;">
            <input type="checkbox" v-model="prevEnemyFailed" style="width:0.75rem; height:0.75rem; margin:0;">
            {{ t('diceBuilder.moveOdds.prevEnemyFailed') }}
          </label>
          <label style="display:flex; align-items:center; gap:0.25rem; font-size:0.625rem; font-weight:800; color:var(--sub); cursor:pointer;">
            <input type="checkbox" v-model="prevSelfFailed" style="width:0.75rem; height:0.75rem; margin:0;">
            {{ t('diceBuilder.moveOdds.prevSelfFailed') }}
          </label>
          <label style="display:flex; align-items:center; gap:0.25rem; font-size:0.625rem; font-weight:800; color:var(--sub); cursor:pointer;">
            <input type="checkbox" v-model="prevPrereqSucceeded" style="width:0.75rem; height:0.75rem; margin:0;">
            {{ t('diceBuilder.moveOdds.prevPrereqSucceeded') }}
          </label>
          <label style="display:flex; align-items:center; gap:0.25rem; font-size:0.625rem; font-weight:800; color:var(--sub); cursor:pointer;">
            <input type="checkbox" v-model="prevSelfUnhurt" style="width:0.75rem; height:0.75rem; margin:0;">
            {{ t('diceBuilder.moveOdds.prevSelfUnhurt') }}
          </label>
        </div>
          <div v-if="countTempoValue && !pureDamage && tempoPriceRows.length" class="odds-tempo">
            <div class="odds-tempo-title">{{ t('diceBuilder.moveOdds.tempoPricesTitle') }}</div>
            <table>
              <thead>
                <tr>
                  <th></th>
                  <th>{{ t('diceBuilder.moveOdds.tempoColEnemy') }}</th>
                  <th v-for="(set, si) in sets" :key="si">
                    {{ sets.length > 1 ? t('diceBuilder.moveOdds.tempoColSelfSet', { n: si + 1 }) : t('diceBuilder.moveOdds.tempoColSelf') }}
                  </th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="row in tempoPriceRows" :key="row.label">
                  <td class="odds-tempo-label">{{ row.label }}</td>
                  <td>{{ row.enemy.toFixed(1) }}</td>
                  <td v-for="(value, si) in row.self" :key="si">{{ value === null ? '—' : value.toFixed(1) }}</td>
                </tr>
              </tbody>
            </table>
            <div class="odds-tempo-hint">{{ t('diceBuilder.moveOdds.tempoPricesHint') }}</div>
          </div>
          <div style="font-size:0.5625rem; font-weight:600; color:var(--sub); line-height:1.5;">
            {{ t('diceBuilder.moveOdds.evHint') }}
          </div>
        </div>
      </div>

      <div style="width:100%; max-width:40rem; padding:0 0.625rem;">
        <div class="move-pick-list">
          <!-- 整格可以點，不是只有一個小勾選框：這一格裡面沒有別的可點的東西
               （MoveCard 是 :clickable="false"），所以沒有「想點卡片卻選到招式」的誤觸，
               而手機上整格的命中範圍比勾選框好按得多。
               data-move-id 是匯出選定招式時複本裡的篩選依據，見 exportImage()。 -->
          <div
            v-for="row in moveRows"
            :key="row.mv.id"
            :data-move-id="row.mv.id"
            class="move-pick-cell"
            :class="{ picked: pickedSet.has(row.mv.id), full: pickFull && !pickedSet.has(row.mv.id) }"
            role="checkbox"
            :aria-checked="pickedSet.has(row.mv.id)"
            tabindex="0"
            style="display:flex; flex-direction:column; gap:0.25rem; min-width:0;"
            @click="togglePick(row.mv.id)"
            @keydown.enter.prevent="togglePick(row.mv.id)"
            @keydown.space.prevent="togglePick(row.mv.id)"
          >
            <!-- one row per dice set, success rate on its left edge and expected value on its
                 right edge; a single set already fills the width on its own, and a second
                 set gets its own row underneath rather than squeezing both into one line -->
            <div style="display:flex; flex-direction:column; gap:0.125rem;">
              <!-- Counts make the success reading long, sometimes several payable/total pairs
                   long — one per character-die effect — so it stacks above the expected value
                   instead of sharing a line with it, which is what used to send the two
                   crashing into each other once the text outgrew the row's width. -->
              <div
                v-for="(o, si) in row.odds"
                :key="si"
                :style="{
                  display: 'flex',
                  flexDirection: showCounts ? 'column' : 'row',
                  alignItems: showCounts ? 'flex-start' : 'center',
                  justifyContent: showCounts ? 'flex-start' : 'space-between',
                  gap: showCounts ? '0.125rem' : '0.5rem',
                  padding: '0 0.125rem'
                }"
              >
                <div style="display:flex; align-items:baseline; flex-wrap:wrap; gap:0.25rem; min-width:0;">
                  <span v-if="hasCompare" style="font-size:0.5625rem; font-weight:800; color:var(--sub); flex-shrink:0;">{{ setLabels[si] }}</span>
                  <span style="font-size:0.5625rem; font-weight:800; color:var(--sub); flex-shrink:0;">{{ t('diceBuilder.moveOdds.successRate') }}</span>
                  <!-- the move's own success rate, joined with one more figure per character-die
                       effect it has (joint with that effect actually landing too) -->
                  <span :style="{ fontSize: '0.8125rem', fontWeight: 900, whiteSpace: showCounts ? 'normal' : 'nowrap', color: o.payable === 0 ? 'var(--line)' : 'var(--ink)' }">{{ successText(row.odds[si], row.charaOddsList, row.isEvolveCard) }}</span>
                </div>

                <!-- the headline figure: what the move is worth per cast -->
                <div style="display:flex; align-items:baseline; gap:0.25rem; min-width:0;">
                  <span style="font-size:0.5625rem; font-weight:800; color:var(--sub); flex-shrink:0;">{{ t('diceBuilder.moveOdds.expectedValue') }}</span>
                  <span :style="{ fontSize: '0.8125rem', fontWeight: 900, whiteSpace: 'nowrap', color: row.isEvolveCard || row.evs[si].ev === 0 ? 'var(--line)' : 'var(--ink)' }">{{ row.isEvolveCard ? NOT_SCORED : evText(row.evs[si].ev) }}</span>
                </div>
              </div>
            </div>

            <!-- 一顆一顆加上去的讀數，每一階各自的成功率與期望效益。放在主讀數底下、
                 卡片上方：它是同一個數字的展開，不是另一段獨立資訊。 -->
            <div v-if="row.ramp.length" class="odds-ramp" :class="{ wide: showCounts }">
              <div v-for="(step, ri) in row.ramp" :key="ri" class="odds-ramp-row">
                <span class="odds-ramp-label">{{ step.label }}</span>
                <template v-for="(result, si) in step.perSet" :key="si">
                  <span v-if="hasCompare" class="odds-ramp-set">{{ setLabels[si] }}</span>
                  <span :class="['odds-ramp-pct', { nil: result.odds.payable === 0 }]">
                    {{ successText(result.odds, row.charaOddsList, row.isEvolveCard) }}
                  </span>
                  <span :class="['odds-ramp-ev', { nil: row.isEvolveCard || clean(result.ev) === 0 }]">{{ row.isEvolveCard ? NOT_SCORED : evText(result.ev) }}</span>
                </template>
              </div>
            </div>

            <!-- where that figure came from, shown only on request — turned off by default
                 like showCounts, since most players read the headline figure and move on.
                 One line per dice set whether or not it has anything to say, so every card
                 in the grid starts at the same height. -->
            <div
              v-if="showBreakdownDetail"
              :style="{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'flex-end',
                gap: '0.0625rem',
                padding: '0 0.125rem',
                fontSize: '0.5625rem',
                fontWeight: 700,
                color: 'var(--sub)',
                visibility: row.showBreakdown ? 'visible' : 'hidden'
              }"
              :aria-hidden="!row.showBreakdown"
            >
              <div v-for="(result, si) in row.evs" :key="si" style="white-space:nowrap;">
                <span v-if="hasCompare" style="font-weight:800;">{{ setLabels[si] }} </span>{{ breakdownText(result) }}
              </div>
            </div>

            <!-- 日文原名只在這裡印：這是查表用的畫面，對照日文卡表、跟別人講哪一招的時候，
                 中文譯名對不上印刷品。日文介面下 name 就是原名，再印一次只是重複。 -->
            <div class="odds-card">
              <!-- 挑選的序號。不是打勾，因為順序就是匯出圖上招式的排序，挑的時候看得到
                   比匯出之後才發現順序不對好。匯出的複本裡留著 —— 那幾個數字在圖上就是
                   「第幾招」，拔掉反而少一層資訊。
                   蓋在卡面上而不是整格的左上角：那個角落是成功率那一行，蓋過去會吃掉
                   讀數；卡面本來就是圖，疊一顆號碼上去不會擋到任何要讀的字。 -->
              <div v-if="pickedSet.has(row.mv.id)" class="move-pick-badge">{{ picked.indexOf(row.mv.id) + 1 }}</div>
              <MoveCard
                :mv="row.mv"
                :sub-name="row.mv.nameJa !== row.mv.name ? row.mv.nameJa : ''"
                :clickable="false"
              />
            </div>

            <!-- what the figure above had to assume, or had to leave out -->
            <div v-if="row.noteKeys.length > 0" style="display:flex; flex-direction:column; gap:0.0625rem; padding:0 0.125rem;">
              <div
                v-for="key in row.noteKeys"
                :key="key"
                style="font-size:0.5rem; font-weight:700; color:var(--sub); line-height:1.4;"
              >＊{{ t(`diceBuilder.moveOdds.${key}`) }}</div>
            </div>

            <!-- 「×N 顆某屬性」那幾招：那個 N 的分佈。
                 條件是「付得出這招的擲法」，不是全部擲法 —— 付不出來的那幾擲根本走不到
                 數能量這一步，算進去等於回答了一個沒有人問的問題。期望效益用的也是這個
                 條件平均，所以表尾那個平均跟上面的讀數是同一個數字，不是另外估的。
                 擺在卡片下面而不是上面：行數因招式而異，放上面會讓並排的兩張卡錯開。 -->
            <div v-if="row.typeOdds.length" class="odds-typeodds">
              <div v-for="entry in row.typeOdds" :key="entry.type" class="odds-to-block">
                <div class="odds-to-head">
                  <img :src="asset(`image/ICON/${entry.type}.png`)" class="odds-to-icon" :alt="entry.type">
                  <span>{{ t('diceBuilder.moveOdds.typeOddsTitle', { type: typeShort(entry.type) }) }}</span>
                  <button
                    v-if="entry.perSet.some(d => d.total > 0)"
                    type="button"
                    class="odds-to-copy"
                    @click="copyTypeOddsTable($event, `${row.mv.id}-${entry.type}`)"
                  >
                    {{ copiedTable === `${row.mv.id}-${entry.type}`
                      ? t('diceBuilder.moveOdds.typeOddsCopied')
                      : t('diceBuilder.moveOdds.typeOddsCopy') }}
                  </button>
                </div>
                <div v-for="(dist, si) in entry.perSet" :key="si" class="odds-to-row">
                  <span v-if="hasCompare" class="odds-to-set">{{ setLabels[si] }}</span>
                  <!-- 付不出來就沒有「這招打出去時有幾顆」可言，整列是空的。 -->
                  <span v-if="dist.total === 0" class="odds-to-nil">{{ NOT_SCORED }}</span>
                  <!-- 兩組分母擺在同一張表裡：左半邊的分母是全部擲法（所以已經含了
                       付不出這招的那幾擲），右半邊的分母只有付得出來的那些、自己加起來
                       是 100%。同一列的「實際打出」永遠等於「分佈」乘上出招成功率，
                       拆成兩張表反而要玩家自己乘。 -->
                  <table v-else class="odds-to-table">
                    <thead>
                      <tr>
                        <th>{{ t('diceBuilder.moveOdds.typeOddsColN') }}</th>
                        <th>{{ t('diceBuilder.moveOdds.typeOddsColActualCum') }}</th>
                        <th>{{ t('diceBuilder.moveOdds.typeOddsColActual') }}</th>
                        <th>{{ t('diceBuilder.moveOdds.typeOddsColDistCum') }}</th>
                        <th>{{ t('diceBuilder.moveOdds.typeOddsColDist') }}</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr v-for="r in dist.rows" :key="r.n">
                        <th class="odds-to-rowh">{{ t('diceBuilder.moveOdds.typeOddsUnit', { n: r.n }) }}</th>
                        <td>{{ oddsText(r.atLeast, dist.rollsTotal) }}</td>
                        <td>{{ oddsText(r.count, dist.rollsTotal) }}</td>
                        <td>{{ oddsText(r.atLeast, dist.total) }}</td>
                        <td>{{ oddsText(r.count, dist.total) }}</td>
                      </tr>
                    </tbody>
                    <tfoot>
                      <tr>
                        <th class="odds-to-rowh">{{ t('diceBuilder.moveOdds.typeOddsMean') }}</th>
                        <td colspan="4">{{ dist.mean.toFixed(2) }}</td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
      </div>

      <!-- 兩條退路分開給：看完一隻想換下一隻看，跟看完想回去改骰子，是兩件不同的事，
           以前共用一顆「返回」等於每次都要多繞一層選單。 -->
      <div style="display:flex; justify-content:center; gap:0.5rem; flex-wrap:wrap; padding:0.875rem 0 0.25rem;">
        <button class="btn secondary" @click="selectedCharacterId = null">{{ t('diceBuilder.moveOdds.backToCharacters') }}</button>
        <button class="btn secondary" @click="emit('back')">{{ t('diceBuilder.moveOdds.backToBuilder') }}</button>
      </div>
    </template>
  </div>
</template>

<style scoped>
.odds-who {
  width: 100%; max-width: 40rem;
  padding: 0 0.625rem 0.375rem;
}
/* 參與擲骰那排以下（骰子數量、顯示選項）釘在捲動區最上面，只讓招式清單捲動。
   這兩排是調整用的，會一邊看數字一邊改；上面「是誰」那排捲走沒差，往下讀的時候
   畫面上就只剩那隻的招式，不會記錯。
   用 sticky 而不是改成「固定表頭 + 內層捲動容器」：內層捲動會把匯出圖片裁成可視範圍，
   而這張圖的重點正是整份清單。sticky 不切斷文件流，匯出照樣是完整的。 */
.odds-head {
  position: sticky;
  /* 0 對齊的是捲動容器的 padding box 上緣 —— 貼齊最上方，上面不會留一條縫讓文字穿過去。 */
  top: 0;
  z-index: 2;
  display: flex; flex-direction: column; gap: 0.375rem;
  width: 100%; max-width: 40rem;
  padding: 0.375rem 0.625rem 0.5rem;
  background: var(--bg);
  border-bottom: 0.0625rem solid var(--line);
}
/* 前提面板。釘住的區塊會因為它變高，所以給一個上限再自己捲，
   免得在手機上整個畫面都被表頭吃掉、看不到底下的招式。 */
.odds-settings {
  padding: 0.5rem 0.625rem;
  border: 0.0625rem solid var(--line);
  border-radius: 0.5rem;
  display: flex; flex-direction: column; gap: 0.375rem;
  max-height: 45vh; max-height: 45dvh;
  overflow-y: auto;
}
.odds-tempo { display: flex; flex-direction: column; gap: 0.1875rem; }
.odds-tempo-title { font-size: 0.5625rem; font-weight: 800; color: var(--sub); }
.odds-tempo table {
  border-collapse: collapse;
  font-size: 0.5625rem; font-weight: 800; color: var(--ink);
  font-variant-numeric: tabular-nums;
}
.odds-tempo th, .odds-tempo td {
  padding: 0.125rem 0 0.125rem 0.75rem;
  text-align: right; white-space: nowrap;
}
.odds-tempo th { font-weight: 800; color: var(--sub); }
/* 名稱靠左、數字靠右，短名稱那幾列中間會空一大段，眼睛接不起來。
   每列拉一條虛線把兩端連住 —— 比把數字也靠左好，欄位對齊才能上下比。 */
.odds-tempo tbody tr { border-bottom: 0.0625rem dotted var(--line); }
.odds-tempo tbody tr:last-child { border-bottom: 0; }
.odds-tempo th:first-child, .odds-tempo .odds-tempo-label {
  text-align: left; color: var(--sub); font-weight: 700; padding-left: 0;
}
.odds-tempo td:not(.odds-tempo-label) { min-width: 2.5rem; }
.odds-tempo-hint { font-size: 0.5625rem; font-weight: 600; color: var(--sub); line-height: 1.5; }
/* 匯出時攤平。html2canvas 是照版面位置畫的，釘住的元素會疊在清單開頭上面。 */
.odds-exporting .odds-head { position: static; border-bottom: 0; }

/* The odds are the point of this view, so the card is scaled down to a reference thumbnail.
   MoveCard sizes everything in rem (root-relative), so a parent font-size can't scale it —
   each size has to be overridden explicitly. */
/* 挑選序號的定位基準。MoveCard 裡面沒有任何絕對定位的東西，所以這一行只影響那顆號碼。 */
.odds-card { position: relative; }

/* ── 分享版 ────────────────────────────────────────────────────────────────
   挪到視窗外而不是 display:none —— 要拍它就得量得到尺寸。固定寬度，不跟著視窗走：
   這是一張檔案，在誰的螢幕上匯出都該是同一張。
   這個寬度同時決定招式卡的比例，兩者只能一起調。畫面上那份排到 40rem 兩欄，每張卡
   接近 2.6:1，長得像橫幅而不是卡；30rem 兩欄之後每張約 13.7rem 寬、11.25rem 高，
   回到 1.2:1 —— 接近實體卡的比例。 */
/* 定位收在外層，.osh 本身只管版面 —— 它是「要被拍的那張圖」，不該知道自己現在
   是躲在視窗外還是攤在畫面中央。 */
.osh-stage { position: fixed; left: -200vw; top: 0; z-index: -1; }
.osh-stage.open {
  position: fixed; inset: 0; left: 0; z-index: 60;
  display: flex; flex-direction: column; align-items: center; gap: 0.5rem;
  /* 下緣要留出關閉鍵的位置 —— 它是 fixed 的，不佔位，不墊的話會蓋住圖的最後一段。
     env(safe-area-inset-bottom) 是 iPhone 底部那條 home indicator。 */
  padding: 0.75rem 0 calc(4rem + env(safe-area-inset-bottom, 0px));
  background: rgba(0, 0, 0, .5);
  /* 分享圖比手機螢幕高，預覽要捲得動。-webkit-overflow-scrolling 是 iOS 的慣性捲動。 */
  overflow: auto; -webkit-overflow-scrolling: touch;
}
/* 只在預覽時：圓角與陰影是「畫面上的卡片」才有的東西。拍照前（capturing）要拿掉，
   不然圓角會被一起拍進 PNG 的四個角，分享圖就缺了四塊。 */
.osh-stage.open:not(.capturing) .osh {
  border-radius: 0.75rem;
  box-shadow: 0 1rem 3rem rgba(0, 0, 0, .35);
}
.osh-fit { flex: none; }
/* 固定在螢幕下方，不跟著預覽捲動 —— 圖比螢幕高，捲到一半還是按得到。
   .osh-stage.open 是 position: fixed，但 fixed 的定位基準是視窗本身，所以這裡
   量的是螢幕底部，不是那個捲動容器的底部。 */
.osh-close {
  position: fixed; z-index: 2;
  left: 50%; transform: translateX(-50%);
  bottom: calc(1.25rem + env(safe-area-inset-bottom, 0px));
  padding: 0.5rem 1.5rem; border: 0; border-radius: 1.25rem; cursor: pointer;
  background: var(--card); color: var(--ink);
  font-size: 0.75rem; font-weight: 900; font-family: inherit;
  box-shadow: 0 0.25rem 0.75rem rgba(0, 0, 0, .3);
}

/* ── 分享圖版面：固定 1080×1350（4:5） ─────────────────────────────────────
   IG／Discord／LINE 直式貼文的尺寸。整張紙的每一個長度都從 --px 推出來，
   一個「設計 px」= 1/30.72 rem。
   30.72 是 exportImage 的匯出基準 root（EXPORT_ROOT_PX = 16×720/375）：寫成 rem，
   normalisedScale 會把它拉回同一個基準，所以在哪支手機、哪個視窗寬度按下匯出，
   PNG 都是 2160×2700。這裡直接寫 px 反而會被那個校正乘歪，是刻意不寫的。
   grid 的五列就是各區塊的高度預算，加上下 40 的安全邊距剛好 1350 —— 任何一區
   長出來都會被 overflow:hidden 切掉，所以字級是算過才敢固定的（見 --body/--stat）。 */
.osh {
  --px: 0.03255208333rem;
  --lime: #AEFF3E;
  /* 招式模組的深色跟 .mc-bottom 同一支，兩塊接起來才看不出接縫。 */
  --ink2: #262420;
  position: relative; isolation: isolate;
  box-sizing: border-box; overflow: hidden;
  width: 35.15625rem;   /* 1080 設計 px */
  height: 43.9453125rem; /* 1350 設計 px */
  padding: calc(var(--px) * 40);
  background: #FAF9F4;
  color: var(--ink);
  display: grid;
  /* 五列加起來 1270，配上下各 40 的安全邊距剛好 1350。每一個數字都有來源：
     骰組 = 52×3 + 8×2 = 172；招式 = 304×2 + 24 = 632；頁尾含與招式區之間的 24。 */
  grid-template-rows:
    calc(var(--px) * 48)    /* Brand Header */
    calc(var(--px) * 256)   /* Character Hero  —— 角色圖的高度就是這一列扣掉內距 */
    calc(var(--px) * 206)   /* Energy Loadout  = 46 + 160 */
    calc(var(--px) * 674)   /* Move Set        = 46 + 628 */
    calc(var(--px) * 86);   /* Brand Footer    = 10 + 2 + 2 + 72 */
  font-variant-numeric: tabular-nums;
}

/* ── Brand Header ──────────────────────────────────────────────────────── */
.osh-brand {
  display: flex; align-items: center; gap: calc(var(--px) * 12);
  padding-bottom: calc(var(--px) * 6);
  border-bottom: calc(var(--px) * 2) solid var(--ink);
}
/* 同樣不靠 object-fit：原圖 1800×1536，寫死 40×40 的 box 匯出來會被壓成正方形。
   鎖高度、寬度 auto，box 自己就是原比例。 */
.osh-logo { flex: none; display: block; height: calc(var(--px) * 40); width: auto; }
.osh-wordmark { font-size: calc(var(--px) * 22); font-weight: 900; letter-spacing: 0.08em; }
.osh-brand-r {
  margin-left: auto; font-size: calc(var(--px) * 16); font-weight: 800; letter-spacing: 0.12em;
  color: var(--sub); font-style: italic;
}

/* ── Character Hero ────────────────────────────────────────────────────── */
/* 非對稱：左 55% 的文字欄與右邊的角色圖在同一條水平基準上互相撐住。名字上方不留
   空白 —— 之前那片空白不是留白，是容器高度減去內容的餘數。 */
.osh-hero {
  display: flex; align-items: center; gap: 0;
  min-height: 0;
}
.osh-hero-id {
  flex: none; width: calc(var(--px) * 380); min-width: 0;
  padding-right: calc(var(--px) * 8); box-sizing: border-box;
  display: flex; flex-direction: column; justify-content: center; gap: calc(var(--px) * 8);
}
.osh-tagrow { display: flex; align-items: center; gap: calc(var(--px) * 10); }
.osh-tag {
  padding: calc(var(--px) * 3) calc(var(--px) * 10); border-radius: calc(var(--px) * 4);
  background: var(--ink); color: #FAF9F4;
  font-size: calc(var(--px) * 17); font-weight: 900; letter-spacing: 0.08em;
}
.osh-ja { font-size: calc(var(--px) * 19); font-weight: 800; color: var(--sub); letter-spacing: 0.06em; }
.osh-name {
  margin: 0;
  font-family: 'CorporateLogoBold', var(--ui-cjk);
  font-size: calc(var(--px) * var(--name)); font-weight: 900; line-height: 0.92; letter-spacing: 0.01em;
  white-space: nowrap; overflow: hidden;
  color: var(--ink);
}
.osh-stats { display: flex; align-items: center; gap: calc(var(--px) * 18); }
/* HP 是角色唯一的硬指標，其他都是分類 —— 所以它是這一區第二大的字。 */
.osh-hp { display: flex; align-items: baseline; gap: calc(var(--px) * 6); }
.osh-hp-k { font-size: calc(var(--px) * 20); font-weight: 900; font-style: italic; color: var(--sub); }
.osh-hp-v {
  font-family: 'CorporateLogoBold', var(--ui-cjk);
  font-size: calc(var(--px) * 80); font-weight: 900; line-height: 1; color: var(--ink);
}
.osh-rule { width: calc(var(--px) * 2); align-self: stretch; background: var(--line); }
.osh-tags { display: flex; flex-direction: column; gap: calc(var(--px) * 4); }
.osh-badge {
  display: flex; align-items: center; gap: calc(var(--px) * 7);
  font-size: calc(var(--px) * 21); font-weight: 900; color: var(--ink);
}
.osh-badge.weak { color: #C8203C; }
.osh-icon { width: calc(var(--px) * 26); height: calc(var(--px) * 26); display: block; flex: none; }

/* 角色圖佔的是「名字與特性分佈之間剩下的全部」，在那塊空間裡置中、吃滿高度。
   不寫死寬高，是因為名字長短差很多（兩個字到五個字），寫死的框會讓短名字那邊多出
   一塊空白、長名字那邊又把圖擠扁 —— 圖的位置會跟著名字長度漂。交給 flex:1 之後，
   圖永遠在剩下的那塊的正中間。
   另一個重點是「不靠 object-fit 維持比例」：html2canvas 不實作 object-fit，它把圖
   直接畫滿元素的 box。contain 只改變「怎麼畫」、不改變 box 的尺寸，所以螢幕上是對
   的、匯出來被拉成容器的長寬比 —— 原始素材接近正方（フシギダネ 425×441），拉進
   1.2:1 的框裡就是整隻被壓扁。
   改成讓 box 自己等於圖的比例：max-width/max-height 限住、寬高都 auto，瀏覽器排出
   來的 box 本身就是等比縮好的，html2canvas 再怎麼「畫滿」也是畫對的。 */
.osh-hero-art {
  position: relative; flex: 1; min-width: calc(var(--px) * 180); align-self: stretch;
  display: flex; align-items: center; justify-content: center;
}
.osh-cut {
  position: relative; display: block;
  max-width: 100%; max-height: 100%; width: auto; height: auto;
}

/* 角色特性分佈。六列，一列一個骰面 —— 規格表的長相，不是又一張卡片。 */
.osh-faces {
  flex: none; width: calc(var(--px) * 380); align-self: stretch;
  display: flex; align-items: center; justify-content: flex-end;
}
/* 內容維持 232 寬、靠右貼齊：欄位跟左邊的名字欄等寬是為了讓中間那格落在紙面
   正中央，但欄位變寬不代表內容要跟著散開。 */
.osh-faces-in {
  width: calc(var(--px) * 232); box-sizing: content-box;
  display: flex; flex-direction: column;
  padding-left: calc(var(--px) * 16);
  border-left: calc(var(--px) * 2) solid var(--line);
}
.osh-faces-k {
  display: flex; align-items: baseline; gap: calc(var(--px) * 8);
  padding-top: calc(var(--px) * 8); margin-bottom: calc(var(--px) * 6);
  font-size: calc(var(--px) * 18); font-weight: 900; color: var(--ink);
  white-space: nowrap;
}
.osh-faces-en { font-size: calc(var(--px) * 12); font-weight: 800; letter-spacing: 0.1em; color: var(--sub); }
.osh-faces-legend { display: flex; gap: calc(var(--px) * 12); margin-bottom: calc(var(--px) * 6); }
.osh-legend {
  display: flex; align-items: center; gap: calc(var(--px) * 5);
  font-size: calc(var(--px) * 13); font-weight: 800; color: var(--sub);
}
.osh-dot {
  width: calc(var(--px) * 9); height: calc(var(--px) * 9); border-radius: 50%;
  background: #6FB80A; display: block; flex: none;
}
.osh-dot.harm { background: #C8203C; }
.osh-face {
  display: flex; align-items: center; gap: calc(var(--px) * 10);
  padding: calc(var(--px) * 2) 0;
}
.osh-face-icon { width: calc(var(--px) * 26); height: calc(var(--px) * 26); display: block; flex: none; }
.osh-face-tags { display: flex; flex-wrap: nowrap; gap: calc(var(--px) * 5); }
.osh-face-tag {
  min-width: calc(var(--px) * 30);
  padding: calc(var(--px) * 1) calc(var(--px) * 5);
  border-radius: calc(var(--px) * 3);
  background: var(--ink); color: var(--lime);
  font-family: 'CorporateLogoBold', var(--ui-cjk);
  font-size: calc(var(--px) * 18); font-weight: 900; font-style: italic; line-height: 1.3;
  text-align: center;
}
/* 紅字＝這一面擲出來，這一招的角色骰效果是自己吃虧（自傷、自己的能量骰變少、
   或整招失敗）。判斷依據見 charaEffectHarmful。 */
.osh-face-tag.harm { color: #FF5A6E; }
/* 接不到的面留一個破折號，不是留白 —— 留白看起來像還沒畫完，破折號才是「這裡是空的」。 */
.osh-face.nil .osh-face-icon { opacity: 0.32; }
.osh-face-nil { font-size: calc(var(--px) * 20); font-weight: 900; color: var(--line); }

/* ── 分區標頭 ──────────────────────────────────────────────────────────── */
.osh-sec { display: flex; flex-direction: column; min-height: 0; }
.osh-sec-head {
  flex: none; display: flex; align-items: baseline; gap: calc(var(--px) * 10);
  /* line-height 鎖 1：normal 行高下 24px 的中文字行框約 35，比內容高度還高，整行
     往下溢出去就把 padding-bottom 吃掉了 —— 內距設了卻看不到，就是這個原因。
     上下各 8 的內距含在這個區塊的高度預算裡（30 + 8 + 8 = 46）。 */
  height: calc(var(--px) * 30); box-sizing: content-box; line-height: 1;
  padding: calc(var(--px) * 8) 0;
}
.osh-sec-no {
  font-family: 'CorporateLogoBold', var(--ui-cjk);
  font-size: calc(var(--px) * 26); font-weight: 900; font-style: italic; color: var(--ink);
}
.osh-sec-zh { font-size: calc(var(--px) * 24); font-weight: 900; color: var(--ink); }
.osh-sec-en { font-size: calc(var(--px) * 16); font-weight: 800; letter-spacing: 0.14em; color: var(--sub); }
.osh-sec-rule { flex: 1; height: calc(var(--px) * 2); background: var(--line); }

/* ── Energy Loadout ────────────────────────────────────────────────────── */
/* 骰組是一個群組，不是一張表格：固定 52 的骰面、12 的欄距、8 的列距，整組置中。
   之前把六個面平均攤到整張紙的寬度，骰面之間離了一百多 px，三顆骰子看起來像三排
   不相干的圖示 —— 骰組要讀成「這是同一套配置」，靠的就是彼此挨著。
   所以這裡不用 space-between / space-around，欄寬寫死成骰面本身的尺寸。 */
.osh-loadout {
  flex: none; height: calc(var(--px) * 160);
  display: flex; align-items: center; gap: calc(var(--px) * 32);
}
.osh-sets {
  flex: none;
  display: flex; flex-direction: column; justify-content: center; align-items: center;
  row-gap: calc(var(--px) * 8);
}
.osh-loadout > .osh-sets { height: 100%; }
/* 核心招式。靠左的萊姆綠邊是唯一的標記，不另外做一張卡 —— 它講的是下面那四張裡的
   一張，視覺上不該變成第五張。 */
.osh-cores { flex: 1; min-width: 0; display: flex; flex-direction: column; justify-content: center; gap: calc(var(--px) * 10); }
.osh-core {
  display: grid; grid-template-columns: 1fr auto; align-items: baseline;
  column-gap: calc(var(--px) * 12);
  padding: calc(var(--px) * 12) calc(var(--px) * 16);
  border-left: calc(var(--px) * 5) solid var(--lime);
  background: rgba(255, 255, 255, .62);
}
.osh-core-k {
  grid-column: 1; font-size: calc(var(--px) * 18); font-weight: 800; letter-spacing: 0.06em;
  color: var(--sub);
}
.osh-core-set { margin-right: calc(var(--px) * 6); color: var(--ink); }
.osh-core-name {
  grid-column: 1; font-size: calc(var(--px) * 30); font-weight: 900; color: var(--ink);
  overflow-wrap: anywhere;
}
.osh-core-ev {
  grid-column: 2; grid-row: 1 / span 2; align-self: center;
  font-family: 'CorporateLogoBold', var(--ui-cjk);
  font-size: calc(var(--px) * 56); font-weight: 900; line-height: 1; color: var(--ink);
}
.osh-core-unit {
  grid-column: 2; font-size: calc(var(--px) * 15); font-weight: 800; color: var(--sub);
  text-align: right;
}
.osh-set { display: grid; row-gap: calc(var(--px) * 8); width: max-content; }
.osh-set-label {
  height: calc(var(--px) * 24); font-size: calc(var(--px) * 18); font-weight: 900; color: var(--sub);
}
.osh-die {
  display: grid; grid-template-columns: calc(var(--px) * 80) repeat(6, var(--face));
  column-gap: calc(var(--px) * 12);
  align-items: center;
}
/* 編號刻意壓低存在感：讀圖的人要看的是六個面，編號只是用來分行。 */
.osh-die-n {
  text-align: right; padding-right: calc(var(--px) * 4);
  font-size: calc(var(--px) * 19); font-weight: 800; color: var(--sub);
}

/* ── Move Set ──────────────────────────────────────────────────────────── */
/* 2×2，四張的外框寬高完全一樣（1fr 1fr / 1fr 1fr），不是依內容長高。
   --body / --stat 是四張共用的字級係數：最擠的那一張決定四張一起縮多少，
   這樣四張的底部才會對齊，而不是各縮各的。 */
.osh-moves {
  flex: none; height: calc(var(--px) * 628);   /* 302×2 + 24 */
  display: grid; grid-template-columns: 1fr 1fr; grid-template-rows: 1fr 1fr;
  gap: calc(var(--px) * 24);
}
.oshm { min-width: 0; min-height: 0; display: flex; flex-direction: column; }
.oshm-card { position: relative; flex: 1; min-height: 0; }
/* 編號是綠色角標，同時是閱讀順序：01 → 02 → 03 → 04。 */
.oshm-no {
  position: absolute; top: 0; left: 0; z-index: 2;
  padding: calc(var(--px) * 3) calc(var(--px) * 11);
  border-radius: calc(var(--px) * 6) 0 calc(var(--px) * 6) 0;
  background: var(--lime); color: var(--ink);
  font-family: 'CorporateLogoBold', var(--ui-cjk);
  font-size: calc(var(--px) * 20); font-weight: 900; font-style: italic; line-height: 1.2;
}
/* 背景補一層深色：下半部與卡號之間會有一條次像素的縫，卡片本身沒有底色的話，
   透出來的是紙面的米色 —— 看起來就像卡號上面多畫了一條線。 */
.oshm :deep(.move-card) {
  height: 100%; margin-bottom: 0; transform: none; box-shadow: none; border: 0;
  border-radius: calc(var(--px) * 6) calc(var(--px) * 6) 0 0;
  background: var(--ink2);
}
/* 上半部照內容收，剩下的全給效果欄 —— 50/50 會讓只有一行效果的卡上半部被壓扁。 */
/* 內距與列距也掛在 --body 上：收斂的時候先把留白讓出來，字才動。
   min-height 給上半部一個下限（模組 294 的四成），不然只有一行名字的招式，卡圖
   會被壓成一條。 */
.oshm :deep(.mc-top) {
  flex: 0 0 auto; min-height: calc(var(--px) * 118);
  padding: calc(var(--px) * 9 * var(--body)) calc(var(--px) * 12) calc(var(--px) * 7 * var(--body));
  gap: calc(var(--px) * 4 * var(--body));
}
.oshm :deep(.mc-bottom) {
  flex: 1 1 auto;
  padding: calc(var(--px) * 7 * var(--body)) calc(var(--px) * 12) calc(var(--px) * 2);
  gap: calc(var(--px) * 4 * var(--body)); overflow: hidden;
}
.oshm :deep(.mc-type-icon) { width: calc(var(--px) * 32 * var(--body)); height: calc(var(--px) * 32 * var(--body)); }
/* 招式名跟效果文字不共用係數。效果文字小一點還讀得到，招式名小了整張卡就沒有
   入口 —— 讀圖的人是先認名字再看數字的。名字住在上半部，而上半部有 118 的下限，
   在那個額度裡放大它不會從效果文字那邊拿空間。 */
.oshm :deep(.mc-name-big) { font-size: calc(var(--px) * 38 * max(0.82, var(--body))); }
.oshm :deep(.mc-name-ja) { font-size: calc(var(--px) * 20 * max(0.82, var(--body))); }
.oshm :deep(.cost-dot) { width: calc(var(--px) * 28 * var(--body)); height: calc(var(--px) * 28 * var(--body)); }
.oshm :deep(.mc-dmg) {
  font-family: 'CorporateLogoBold', var(--ui-cjk);
  font-size: calc(var(--px) * 50 * var(--body)); line-height: 1;
}
/* 畫面上招式效果是一行帶省略號的；圖送出去之後沒有「點開來看」這件事，所以整句印完。 */
.oshm :deep(.mc-effect) {
  font-size: calc(var(--px) * 21 * var(--body)); line-height: 1.3;
  white-space: normal; overflow: visible; text-overflow: clip;
}
.oshm :deep(.mc-chara-row) {
  font-size: calc(var(--px) * 21 * var(--body)); line-height: 1.25;
  padding-top: calc(var(--px) * 3 * var(--body)); margin-top: 0; gap: calc(var(--px) * 7);
}
.oshm :deep(.mc-chara-row .oi) { width: calc(var(--px) * 26 * var(--body)); height: calc(var(--px) * 26 * var(--body)); }
.oshm :deep(.mc-chara-row .txt) { white-space: normal; overflow: visible; text-overflow: clip; }
/* 卡號在畫面上是一張浮在右下角的小貼紙，自帶底色蓋住它壓到的那半行字。在螢幕上
   可以接受（想看就把卡片點開），但分享圖上那半行字就真的沒了。
   改成下半部最後一行，靠右、同底色 —— 不會蓋到任何字，而且位置還是右下角。 */
.oshm :deep(.mc-code) {
  position: static; align-self: stretch;
  padding: 0 calc(var(--px) * 12) calc(var(--px) * 6);
  border-radius: 0; background: var(--ink2); text-align: right;
  font-size: calc(var(--px) * 15);
}

/* 數據區跟效果區同一個底色、同一塊，只用一條細線分開 —— 不是疊在卡片下面的第二張卡。 */
.oshm-stats {
  flex: none; height: calc(var(--px) * 108); box-sizing: border-box; /* 模組 302 的三分之一多 */
  padding: calc(var(--px) * 9) calc(var(--px) * 14);
  border-radius: 0 0 calc(var(--px) * 6) calc(var(--px) * 6);
  border-top: calc(var(--px) * 1) solid rgba(255, 255, 255, .18);
  background: var(--ink2);
}
.oshm-set { height: 100%; display: flex; align-items: stretch; gap: calc(var(--px) * 14); }
.oshm-rates { flex: 0 0 65%; min-width: 0; display: flex; flex-direction: column; justify-content: center; gap: calc(var(--px) * 5); }
.oshm-set-k { font-size: calc(var(--px) * 16 * var(--stat)); font-weight: 900; color: rgba(255, 255, 255, .5); }
.oshm-line { display: flex; align-items: baseline; justify-content: space-between; gap: calc(var(--px) * 10); line-height: 1.12; }
.oshm-k { font-size: calc(var(--px) * 19 * var(--stat)); font-weight: 800; color: rgba(255, 255, 255, .62); flex: none; }
.oshm-v { font-size: calc(var(--px) * 26 * var(--stat)); font-weight: 900; line-height: 1.12; color: #fff; }
/* 期望效益是整張卡唯一的主要指標：右欄、螢光綠、最大的字。成功率是次要的。 */
.oshm-ev {
  flex: 1; min-width: 0; display: flex; flex-direction: column; align-items: flex-end; justify-content: center;
  gap: calc(var(--px) * 2);
  padding-left: calc(var(--px) * 14);
  border-left: calc(var(--px) * 1) solid rgba(255, 255, 255, .18);
}
.oshm-ev-k { font-size: calc(var(--px) * 17); font-weight: 800; color: rgba(255, 255, 255, .6); white-space: nowrap; }
.oshm-ev-v {
  font-family: 'CorporateLogoBold', var(--ui-cjk);
  font-size: calc(var(--px) * 50); font-weight: 900; line-height: 1; color: var(--lime);
}
/* 進化卡沒有期望效益，印的是一個破折號。CorporateLogoBold 沒有這個字，匯出時整格會
   是空的 —— 畫面上看不出來（瀏覽器自己換字型補上了），只有匯出才會發現。 */
.oshm-ev-v.nil { font-family: var(--ui-cjk); color: rgba(255, 255, 255, .45); }

/* ── Brand Footer ──────────────────────────────────────────────────────── */
/* margin-top 是「分隔線不要貼著招式卡底部」的那 24 —— 它在格線那一列的裡面，
   所以整張紙的總高還是 1350。 */
.osh-foot {
  display: flex; align-items: center; gap: calc(var(--px) * 14);
  margin-top: calc(var(--px) * 10);
  padding-top: calc(var(--px) * 2);
  border-top: calc(var(--px) * 2) solid var(--ink);
}
/* nowrap：這句標語折成兩行就不是標語了，是兩個半句。 */
.osh-motto {
  flex: none; white-space: nowrap;
  font-family: 'CorporateLogoBold', var(--ui-cjk);
  font-size: calc(var(--px) * 24); font-weight: 900; font-style: italic; letter-spacing: 0.02em;
  color: var(--ink);
}
.osh-foot-src {
  margin-left: auto; display: flex; flex-direction: column; align-items: flex-end;
  font-size: calc(var(--px) * 15); font-weight: 700; letter-spacing: 0.08em; color: var(--sub);
  line-height: 1.5; white-space: nowrap;
}
.osh-foot-src strong { font-weight: 900; color: var(--ink); }
/* QR 要留白邊（quiet zone）才掃得到 —— 直接貼在米底上，碼的淺色模組會跟紙面連成一片。 */
.osh-qr {
  width: calc(var(--px) * 72); height: calc(var(--px) * 72); flex: none; display: block;
  box-sizing: border-box; padding: calc(var(--px) * 5);
  background: #fff; border-radius: calc(var(--px) * 4);
}

/* 「×N 顆某屬性」的數量分佈。長得像一排讀數而不是一張表格：它是註腳，不是這張卡
   的主要內容，排成表格會跟上面的成功率／期望效益搶同一個閱讀層級。 */
.odds-typeodds {
  display: flex; flex-direction: column; gap: 0.25rem;
  padding: 0.25rem 0.125rem 0;
}
.odds-to-block { display: flex; flex-direction: column; gap: 0.125rem; }
.odds-to-head {
  display: flex; align-items: center; gap: 0.25rem;
  font-size: 0.5rem; font-weight: 800; color: var(--sub);
}
.odds-to-icon { width: 0.6875rem; height: 0.6875rem; display: block; flex: none; }
.odds-to-copy {
  margin-left: auto; flex: none;
  padding: 0.0625rem 0.375rem;
  border: 0.0625rem solid var(--line); border-radius: 0.625rem;
  background: var(--card); color: var(--sub);
  font-size: 0.5rem; font-weight: 800; font-family: inherit; cursor: pointer;
}
.odds-to-copy:hover { color: var(--ink); border-color: var(--ink); }
/* 手機上這張表擠在半欄裡，四欄百分比排不下。寧可讓它橫著捲，也不要讓 100.0% 斷成
   兩行 —— 一欄數字一旦開始換行，上下兩列就對不齊，掃不動。 */
.odds-to-row { display: flex; flex-direction: column; gap: 0.125rem; overflow-x: auto; -webkit-overflow-scrolling: touch; }
.odds-to-set { font-size: 0.5rem; font-weight: 800; color: var(--sub); flex: none; }
.odds-to-nil { font-size: 0.5625rem; font-weight: 800; color: var(--line); }
/* min-width: max-content —— 欄寬由數字決定，不夠寬就讓外層捲，而不是把數字折斷。
   標題仍然可以換行（它的 min-content 只有一個字寬），所以撐開表格的永遠是數字。 */
.odds-to-table {
  width: 100%; min-width: max-content;
  border-collapse: collapse;
  font-variant-numeric: tabular-nums;
}
.odds-to-table th,
.odds-to-table td {
  border: 0.0625rem solid var(--line);
  padding: 0.125rem 0.1875rem;
  text-align: right;
  overflow-wrap: anywhere;
}
.odds-to-table thead th {
  font-size: 0.4375rem; font-weight: 800; line-height: 1.25;
  color: var(--sub); background: rgba(0, 0, 0, .03);
}
.odds-to-table tbody td { font-size: 0.5625rem; font-weight: 900; color: var(--ink); white-space: nowrap; }
/* 顆數那一欄靠左，跟右邊四欄數字分開 —— 它是列的名字，不是另一個讀數。
   橫著捲的時候黏在左邊不動，不然捲到「分佈機率」那兩欄就不知道自己在看第幾顆。 */
.odds-to-rowh {
  position: sticky; left: 0; z-index: 1;
  width: 2.125rem;
  /* 黏住的那一格必須是不透明的，不然捲過去的數字會透出來疊在上面。這兩個顏色就是
     表格底下那片 --bg，以及 --bg 疊上表頭那層 3% 黑之後的結果 —— 寫死是因為
     sticky 的格子沒辦法「借用」背後的顏色。 */
  background: var(--bg);
  font-size: 0.5rem; font-weight: 800; color: var(--sub);
  text-align: left; white-space: nowrap;
}
.odds-to-table thead th:first-child { position: sticky; left: 0; z-index: 1; background: #f3f3ef; }
.odds-to-table tfoot th,
.odds-to-table tfoot td { background: var(--ink); border-color: var(--ink); }
.odds-to-table tfoot th { color: rgba(255, 255, 255, .62); }
.odds-to-table tfoot td { font-size: 0.5625rem; font-weight: 900; color: #AEFF3E; text-align: left; }

.odds-card :deep(.move-card) { min-height: 7.25rem; }
.odds-card :deep(.mc-top) { padding: 0.25rem 0.375rem 0.1875rem; }
.odds-card :deep(.mc-bottom) { padding: 0.125rem 0.375rem 0.25rem; }
.odds-card :deep(.mc-type-icon) { width: 1.125rem; height: 1.125rem; }
.odds-card :deep(.mc-name-big) { font-size: 0.8125rem; }
.odds-card :deep(.mc-name-ja) { font-size: 0.5625rem; }

/* 照哪一組骰排。長得跟旁邊那兩個勾選項同一個分量 —— 它是同一排的設定，不是主按鈕。 */
.odds-sort-select {
  padding: 0.0625rem 0.25rem;
  border: 1px solid var(--line); border-radius: var(--radius-sm);
  background: #fff; color: var(--ink);
  font: inherit; font-size: 0.625rem; font-weight: 800; cursor: pointer;
}

/* 骰子階梯。欄位對齊成一張小表，三行要能用掃的看出「第二顆加了多少」—— 數字各自
   靠左擺的話，就得一行一行讀。 */
.odds-ramp {
  display: flex; flex-direction: column; gap: 0.0625rem;
  margin: 0.125rem 0.125rem 0;
  padding: 0.1875rem 0.25rem;
  border-left: 0.125rem solid var(--line);
  font-size: 0.5625rem; font-weight: 700; color: var(--sub);
}
.odds-ramp-row { display: flex; align-items: baseline; gap: 0.25rem; }
/* 讀數比預期長的時候讓標題先讓位 —— 被切掉半個「全部骰子」還讀得出來，數字被壓住就不行。 */
.odds-ramp-label { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.odds-ramp-set { flex: none; font-weight: 800; }
.odds-ramp-pct, .odds-ramp-ev {
  flex: none; text-align: right; color: var(--ink);
  font-variant-numeric: tabular-nums; white-space: nowrap;
}
.odds-ramp-pct { min-width: 2.75rem; }
.odds-ramp-ev { min-width: 2rem; }
.odds-ramp-pct.nil, .odds-ramp-ev.nil { color: var(--line); }

/* 顯示次數時一個讀數就是「66/216（30.6%）・198/1296（15.3%）」那麼長，三欄排不回一行。
   標題自己一行、數字接在下面 —— 跟上方主讀數在同一個開關下改成直排是同一個決定。 */
.odds-ramp.wide .odds-ramp-row { flex-wrap: wrap; }
.odds-ramp.wide .odds-ramp-label { flex: 1 1 100%; }
.odds-ramp.wide .odds-ramp-pct {
  flex: 1 1 auto; min-width: 0; text-align: left; white-space: normal;
}
/* 換行後期望效益會自己落成一行，推到右邊才看得出它是那一階的另一欄，而不是被遺忘的數字。 */
.odds-ramp.wide .odds-ramp-ev { margin-left: auto; }
.odds-card :deep(.cost-dot) { width: 0.8125rem; height: 0.8125rem; }
.odds-card :deep(.mc-dmg) { font-size: 1rem; }
.odds-card :deep(.mc-dmg .orig) { font-size: 0.5rem; }
.odds-card :deep(.mc-effect) { font-size: 0.5rem; }
.odds-card :deep(.mc-chara-row) { font-size: 0.5rem; gap: 0.1875rem; padding-top: 0.125rem; }
.odds-card :deep(.mc-chara-row .oi) { width: 0.75rem; height: 0.75rem; }
</style>
