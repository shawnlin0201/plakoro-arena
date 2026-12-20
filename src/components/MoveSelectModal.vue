<script setup>
import { computed, inject, watch, nextTick } from 'vue'
import { useI18n } from 'vue-i18n'
import MoveCard from './MoveCard.vue'
import { loadMoveHistory } from '../data/moveHistory'
import { evolutionTargetOf } from '../game/evolution'

const props = defineProps({
  playerKey: { type: String, required: true }
})

const battle = inject('battle')
const { moves } = inject('characterData')
const { t } = useI18n()
const state = battle.state
const modal = computed(() => state.modals[props.playerKey])

// 這一階是進化後的型態（第二次以後才會有 stages），標題底下要說一句，不然畫面
// 會莫名其妙從小火龍跳到火恐龍。
const isEvolvedStage = computed(() => (modal.value.stages || []).length > 0)
// 勾了進化卡，按下去不會結束，而是接著問進化後那一階 —— 按鈕得先講。
const leadsToNextStage = computed(() => modal.value.tempMoves.some(mid => evolutionTargetOf(mid)))

const orderedMoveIds = computed(() => {
  const tempChar = modal.value.tempChar
  const hist = loadMoveHistory()
  const saved = hist[tempChar.id]
  // battleMoves 而不是 moves：還不能上場的卡不列進選招。
  const pool = tempChar.battleMoves || tempChar.moves
  const historySet = (Array.isArray(saved) && saved.length === 4 && saved.every(mid => pool.includes(mid)))
    ? new Set(saved)
    : null
  return historySet ? [...saved, ...pool.filter(mid => !historySet.has(mid))] : pool
})

function orderOf(mid) {
  const i = modal.value.tempMoves.indexOf(mid)
  return i === -1 ? null : i + 1
}

function pick(mid) {
  battle.toggleMoveInModal(props.playerKey, mid)
}

watch(() => modal.value && modal.value.tempMoves.length, async (len) => {
  if (len === 4) {
    await nextTick()
    const sheet = document.querySelector('.modal-sheet')
    if (sheet) sheet.scrollTo({ top: sheet.scrollHeight, behavior: 'smooth' })
  }
})
</script>

<template>
  <div class="modal-title">{{ t('moveSelect.title', { name: modal.tempChar.name }) }}</div>
  <div v-if="isEvolvedStage" class="move-stage-note">{{ t('moveSelect.evolveStage') }}</div>
  <div class="move-pick-list">
    <MoveCard
      v-for="mid in orderedMoveIds"
      :key="mid"
      :mv="moves[mid]"
      :selected="modal.tempMoves.includes(mid)"
      :order="orderOf(mid)"
      :disabled="!modal.tempMoves.includes(mid) && modal.tempMoves.length >= 4"
      @pick="pick"
    />
  </div>
  <button
    class="btn wide"
    :disabled="modal.tempMoves.length !== 4"
    :style="{
      opacity: modal.tempMoves.length !== 4 ? 0.4 : 1,
      background: '#AEFF3E',
      color: '#2A2A2A',
      boxShadow: '0 3px 10px rgba(174,255,62,.4)',
      padding: '1.5rem 1.25rem',
      marginTop: '0.625rem',
      fontSize: '1.125rem',
      fontFamily: `'CorporateLogoBold',var(--ui-cjk)`
    }"
    @click="battle.confirmCharacterMoves(playerKey)"
  >{{ t(leadsToNextStage ? 'moveSelect.evolveNext' : 'moveSelect.confirm') }}</button>
</template>
