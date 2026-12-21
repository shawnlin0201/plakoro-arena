<script setup>
import { computed, inject, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import MoveCard from './MoveCard.vue'
import EnergyDiceModal from './EnergyDiceModal.vue'
import { asset } from '../data/assetPath'

const battle = inject('battle')
const online = inject('online')
const { moves } = inject('characterData')
const { t } = useI18n()
const state = battle.state
const ep = computed(() => state.effectPrompt)

// bindWaza is the one prompt kind still standing in for a genuine choice rather than a die read
// (see useBattleState.js) — it's the opponent's own choice of which of THEIR moves to sacrifice,
// so only ep.targetKey's own client may pick a row; the other side gets a read-only wait state.
const isBindTarget = computed(() => ep.value.kind !== 'bindWaza' || !online.myKey.value || online.myKey.value === ep.value.targetKey)

const diceCountLabel = computed(() => t('effectPrompt.diceRollLabel', { n: ep.value.max === 6 ? 3 : ep.value.max === 4 ? 2 : 1 }))
const diceSub = computed(() => ep.value.max === 2 ? t('effectPrompt.diceSubSingle') : t('effectPrompt.diceSubMulti'))

const target = computed(() => ep.value.kind === 'bindWaza' ? state.players[ep.value.targetKey] : null)
const targetOpp = computed(() => target.value ? state.players[battle.opponentKey(ep.value.targetKey)] : null)
const bindRemaining = computed(() => ep.value.kind === 'bindWaza' ? ep.value.count - ep.value.picked.length : 0)

// 變幻斬：換裝晶片。借配骰畫面同一個編輯器（swapMode），所以晶片怎麼選、怎麼畫都只有
// 一份實作 —— 另寫一個的話，之後加一種晶片就要記得改兩個地方。
//
// 跟 bindWaza 一樣，只有骰子的主人能動；對手看到的是等待。
const isSwapTarget = computed(() =>
  ep.value.kind !== 'swapChip' || !online.myKey.value || online.myKey.value === ep.value.targetKey)
function confirmSwap(result) {
  battle.submitEffectPrompt(result || null)
}
const bindMoveRows = computed(() => {
  if (ep.value.kind !== 'bindWaza') return []
  return target.value.moveIds.map(mid => {
    const mv = moves.value[mid]
    const isPrevUsed = mid === target.value.lastMoveId
    const isPicked = ep.value.picked.includes(mid)
    const dmgInfo = battle.computeDisplayDamage(mv, target.value, targetOpp.value)
    return { mid, mv, dmgInfo, disabled: isPrevUsed || isPicked }
  })
})

const repeatCount = ref(1)
const eneCountValue = ref(0)
watch(() => state.effectPrompt, () => {
  repeatCount.value = 1
  eneCountValue.value = 0
})

function submit(value) {
  battle.submitEffectPrompt(value)
}
function pickBindMove(mid) {
  battle.pickBindWazaMove(mid)
}
</script>

<template>
  <div class="overlay full">
    <template v-if="ep.kind === 'diceNumber'">
      <div class="overlay-title">{{ t('effectPrompt.enemyRollTitle', { label: diceCountLabel }) }}</div>
      <div class="overlay-sub">{{ diceSub }}</div>
      <div style="display:flex; gap:0.625rem; flex-wrap:wrap; justify-content:center; margin-top:0.625rem;">
        <button v-for="n in ep.max" :key="n" class="btn" @click="submit(n)">{{ n }}</button>
      </div>
    </template>

    <!-- One throw at a time. The card says "throw the character die N times in total", and
         that is how it is played at a table: throw, look, throw again. Asking for the whole
         tally in one go made the player do the counting, and hid the fact that the throw
         which selected this effect already counted as the first. -->
    <template v-else-if="ep.kind === 'charaDiceStep'">
      <div class="overlay-title">
        {{ ep.total
          ? t('effectPrompt.charaDiceStepTitle', { index: ep.index, total: ep.total })
          : t('effectPrompt.charaDiceStepOpen', { index: ep.index }) }}
      </div>
      <div class="overlay-sub">
        {{ t('effectPrompt.charaDiceStepHint') }}
        <img v-for="(ori, i) in ep.orientations" :key="i" :src="asset(`image/ICON/${ori}.png`)" :alt="ori" style="height:1em; width:1em; object-fit:contain; vertical-align:-0.15em; margin:0 0.0625rem;">
        <span class="hl">{{ t('effectPrompt.charaDiceStepHits', { hits: ep.hits }) }}</span>
      </div>
      <div style="width:100%; max-width:18.75rem; margin:0.625rem auto 0;">
        <MoveCard :mv="ep.mv" :dmg-info="ep.dmgInfo" :owner="ep.mover" :opponent="ep.opp" :clickable="false" style="min-height:10.75rem;" />
      </div>
      <div style="display:flex; gap:0.75rem; justify-content:center; margin-top:0.875rem;">
        <button class="btn" @click="submit(true)">{{ t('common.success') }}</button>
        <button class="btn fail" @click="submit(false)">{{ t('common.fail') }}</button>
      </div>
    </template>

    <template v-else-if="ep.kind === 'charaDiceRepeat'">
      <div class="overlay-title">{{ t('effectPrompt.charaDiceRepeatTitle') }}</div>
      <div style="width:100%; max-width:18.75rem; margin:0.625rem auto 0;">
        <MoveCard :mv="ep.mv" :dmg-info="ep.dmgInfo" :owner="ep.mover" :opponent="ep.opp" :clickable="false" style="min-height:10.75rem;" />
      </div>
      <div style="display:flex; align-items:center; justify-content:center; gap:0.75rem; margin-top:0.875rem;">
        <select v-model.number="repeatCount" style="font-size:1.125rem; font-weight:800; padding:0.5rem 0.75rem; border-radius:0.625rem; border:0.125rem solid #EDEBE3; background:#fff; color:var(--ink);">
          <option v-for="n in 20" :key="n" :value="n">{{ n }}</option>
        </select>
        <button class="btn" @click="submit(repeatCount)">{{ t('common.confirm') }}</button>
      </div>
    </template>

    <template v-else-if="ep.kind === 'bindWaza'">
      <div class="overlay-title">{{ t('effectPrompt.bindWazaTitle') }}</div>
      <div class="overlay-sub">{{ isBindTarget ? t('effectPrompt.bindWazaRemaining', { remaining: bindRemaining }) : t('turnResult.waiting') }}</div>
      <div class="ms-grid" style="margin-top:0.625rem; width:100%; max-width:40rem; flex:1 1 auto; min-height:0;">
        <MoveCard
          v-for="row in bindMoveRows"
          :key="row.mid"
          :mv="row.mv"
          :dmg-info="row.dmgInfo"
          :owner="target"
          :opponent="targetOpp"
          :disabled="row.disabled || !isBindTarget"
          :clickable="!row.disabled && isBindTarget"
          @pick="pickBindMove"
        />
      </div>
    </template>

    <!-- 變幻斬。編輯器自己就是一層 modal，所以這裡不另外包標題框。 -->
    <template v-else-if="ep.kind === 'swapChip'">
      <template v-if="isSwapTarget">
        <EnergyDiceModal
          :initial-dice="ep.dice"
          swap-mode
          @close="confirmSwap(null)"
          @confirm="confirmSwap"
        />
      </template>
      <template v-else>
        <div class="overlay-title">{{ t('effectPrompt.swapChipTitle') }}</div>
        <div class="overlay-sub">{{ t('turnResult.waiting') }}</div>
      </template>
    </template>

    <template v-else-if="ep.kind === 'eneCount'">
      <!-- Names the energy, because it is not always the move's own type: EBW02-049 is a
           Fire-cost Dragon move that counts Lightning, and "target energy" alone would leave
           the player guessing which pile to count. -->
      <div class="overlay-title">
        <img
          v-if="ep.countedType"
          :src="asset(`image/ICON/${ep.countedType}.png`)"
          :alt="ep.countedType"
          style="height:1em; width:1em; object-fit:contain; vertical-align:-0.15em; margin-right:0.25rem;"
        >{{ t('effectPrompt.eneCountTitle') }}
      </div>
      <div style="width:100%; max-width:18.75rem; margin:0.625rem auto 0;">
        <MoveCard :mv="ep.mv" :dmg-info="ep.dmgInfo" :owner="ep.mover" :opponent="ep.opp" :clickable="false" style="min-height:10.75rem;" />
      </div>
      <div style="display:flex; align-items:center; justify-content:center; gap:0.75rem; margin-top:0.875rem;">
        <select v-model.number="eneCountValue" style="font-size:1.125rem; font-weight:800; padding:0.5rem 0.75rem; border-radius:0.625rem; border:0.125rem solid #EDEBE3; background:#fff; color:var(--ink);">
          <option v-for="n in 13" :key="n" :value="n - 1">{{ n - 1 }}</option>
        </select>
        <button class="btn" @click="submit(eneCountValue)">{{ t('common.confirm') }}</button>
      </div>
    </template>

    <!-- The defender cast ふわふわひこう last turn; this asks the attacker what their own
         character die just did. Yes cancels the damage and nothing else, which is why the
         buttons say blocked / landed rather than success / fail. No move card: the question
         is about the die, not about the move being cast. -->
    <template v-else-if="ep.kind === 'charaShield'">
      <div class="overlay-title">
        {{ t('effectPrompt.charaShieldPrefix', { from: ep.sourceName }) }}<img v-for="(ori, i) in ep.orientations" :key="i" :src="asset(`image/ICON/${ori}.png`)" :alt="ori" style="height:1em; width:1em; object-fit:contain; vertical-align:-0.15em; margin:0 0.0625rem;">{{ t('effectPrompt.charaShieldSuffix') }}
      </div>
      <div style="display:flex; gap:0.75rem; justify-content:center; margin-top:0.875rem;">
        <button class="btn" @click="submit(true)">{{ t('effectPrompt.charaShieldYes') }}</button>
        <button class="btn fail" @click="submit(false)">{{ t('effectPrompt.charaShieldNo') }}</button>
      </div>
    </template>

    <template v-else-if="ep.kind === 'charaDiceEnemyManual'">
      <div class="overlay-title">
        {{ t('effectPrompt.charaDiceEnemyPrefix') }}<img v-for="(ori, i) in ep.orientations" :key="i" :src="asset(`image/ICON/${ori}.png`)" :alt="ori" style="height:1em; width:1em; object-fit:contain; vertical-align:-0.15em; margin:0 0.0625rem;">{{ t('effectPrompt.charaDiceEnemySuffix') }}
      </div>
      <div style="width:100%; max-width:18.75rem; margin:0.625rem auto 0;">
        <MoveCard :mv="ep.mv" :dmg-info="ep.dmgInfo" :owner="ep.mover" :opponent="ep.opp" :clickable="false" style="min-height:10.75rem;" />
      </div>
      <div style="display:flex; gap:0.75rem; justify-content:center; margin-top:0.875rem;">
        <button class="btn" @click="submit(true)">{{ t('common.success') }}</button>
        <button class="btn fail" @click="submit(false)">{{ t('common.fail') }}</button>
      </div>
    </template>


    <!-- Which orientation the die actually landed on — only the player at the table can see it,
         so it's reported rather than rolled. Each choice is its own icon button. -->
    <template v-else-if="ep.kind === 'charaDiceSelect'">
      <div class="overlay-title">
        {{ ep.target === 'enemy' ? t('effectPrompt.charaDiceSelectEnemyTitle') : t('effectPrompt.charaDiceSelectSelfTitle') }}
      </div>
      <div style="width:100%; max-width:18.75rem; margin:0.625rem auto 0;">
        <MoveCard :mv="ep.mv" :dmg-info="ep.dmgInfo" :owner="ep.mover" :opponent="ep.opp" :clickable="false" style="min-height:10.75rem;" />
      </div>
      <div style="display:flex; gap:0.625rem; flex-wrap:wrap; justify-content:center; margin-top:0.875rem;">
        <button
          v-for="(ori, i) in ep.orientations"
          :key="i"
          class="btn"
          style="display:flex; align-items:center; gap:0.25rem; padding:0.5rem 0.75rem;"
          @click="submit(ori)"
        >
          <img :src="asset(`image/ICON/${ori}.png`)" :alt="ori" style="height:1.25rem; width:1.25rem; object-fit:contain;">
        </button>
      </div>
    </template>
  </div>
</template>
