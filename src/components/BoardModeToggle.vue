<!-- 對戰版面的 2D／3D 切換。
     文案印的是「按下去會變成什麼」，不是現在是什麼 —— 一顆只有兩個字的按鈕沒有空間
     寫「切換到」，印現狀的話，人會以為自己已經在那個模式。 -->
<script setup>
import { computed, inject } from 'vue'
import { BOARD_MODE } from '../composables/useBattleState'

const battle = inject('battle')
const state = battle.state
const next = computed(() =>
  state.boardMode === BOARD_MODE.table3d ? BOARD_MODE.panel : BOARD_MODE.table3d)
const label = computed(() => (next.value === BOARD_MODE.panel ? '2D' : '3D'))
</script>

<template>
  <button class="board-mode" :title="label" @click="battle.setBoardMode(next)">{{ label }}</button>
</template>

<style scoped>
.board-mode {
  display: flex; align-items: center; justify-content: center;
  width: 2.125rem; height: 2.125rem; padding: 0;
  border-radius: 50%;
  font-weight: 800;
  font-size: 0.8125rem;
  letter-spacing: 0.02em;
  /* 數字跟字母混排，用表格數字對齊才不會兩個字寬度跳來跳去。 */
  font-variant-numeric: tabular-nums;
}
</style>
