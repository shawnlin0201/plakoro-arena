<script setup>
/*
 * 同機對戰開場問的一件事：這一場的骰子是誰在擲。
 *
 * 擋在選角前面而不是做成選角畫面上的一個開關 —— 虛擬骰要配骰，配骰是選角流程的一部分，
 * 選到一半才改模式等於把前面做的事作廢。
 *
 * 連線對戰不會走到這裡：兩個人不在同一張桌子旁邊，沒有一顆真骰子是兩邊都看得到的，
 * 所以一進房就定成虛擬骰（見 useOnlineRoom）。
 */
import { inject } from 'vue'
import { useI18n } from 'vue-i18n'
import { DICE_MODE } from '../composables/useBattleState'

const battle = inject('battle')
const { t } = useI18n()

// 沒有放骰子圖示：能量骰的圖只有面上的符號不同，兩張並排看起來是同一顆 —— 那會變成
// 一個看起來有意義、實際上沒有的差別。差別在「誰擲」，所以用顏色講：app 要動的那一張
// 帶強調色，人自己擲的那張維持素面。
const OPTIONS = [DICE_MODE.physical, DICE_MODE.virtual]
</script>

<template>
  <div class="dmp">
    <div class="dmp-title">{{ t('diceMode.title') }}</div>
    <div class="dmp-list">
      <button
        v-for="mode in OPTIONS"
        :key="mode"
        class="dmp-card"
        :class="{ accent: mode === 'virtual' }"
        @click="battle.setDiceMode(mode)"
      >
        <div class="dmp-name">{{ t(`diceMode.${mode}.name`) }}</div>
        <div class="dmp-desc">{{ t(`diceMode.${mode}.desc`) }}</div>
      </button>
    </div>
  </div>
</template>

<style scoped>
.dmp {
  display: flex; flex-direction: column; justify-content: center;
  gap: 1rem; height: 100%; padding: 1rem 1.25rem;
}
.dmp-title { font-size: 1.0625rem; font-weight: 800; text-align: center; color: var(--ink); }
.dmp-list { display: flex; flex-direction: column; gap: 0.75rem; }
.dmp-card {
  display: block; width: 100%;
  padding: 1rem; text-align: left; cursor: pointer;
  border: 0.125rem solid var(--line); border-radius: var(--radius);
  background: var(--card); color: var(--ink);
  font-family: inherit; box-shadow: var(--shadow);
}
.dmp-card.accent { border-color: var(--accent-strong); }
.dmp-card:active { background: var(--accent); }
.dmp-name { font-size: 1rem; font-weight: 800; }
.dmp-desc { font-size: 0.75rem; font-weight: 600; color: var(--sub); line-height: 1.5; margin-top: 0.25rem; }
</style>
