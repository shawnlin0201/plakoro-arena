<!-- Always present, on every screen — not gated by `mode`, because background music
     (data/backgroundMusic.js) plays everywhere and muting it shouldn't require backing out to
     the home screen first.

     Owns the stage's top-right corner outright. A screen that needs its own UI in that same
     corner (see OnlineRoomPanel.vue) positions itself below this bar rather than this bar trying
     to guess which modes to hide behind — the collision is this component's to avoid, once,
     not every other screen's to rediscover by hardcoding the same `top/right` offset. -->
<script setup>
import { computed, inject } from 'vue'
import LanguageSwitcher from './LanguageSwitcher.vue'
import VolumeToggle from './VolumeToggle.vue'
import BoardModeToggle from './BoardModeToggle.vue'
import { BOARD_MODE } from '../composables/useBattleState'
import { IN_TURN_PHASES } from '../game/turnSteps'

// 2D 版面時這一列掛切回 3D 的按鈕。
//
// 3D 那邊按鈕在左下角（俯視、看對方招式旁邊），這裡不跟 —— 2D 的左下角是招式卡，
// 按鈕放上去會蓋住其中一張。對戰以外的畫面不出現：沒有桌子可切。
const battle = inject('battle', null)
const show2dToggle = computed(() => {
  if (!battle) return false
  return battle.state.boardMode === BOARD_MODE.panel && IN_TURN_PHASES.includes(battle.state.phase)
})
</script>

<template>
  <div class="global-topbar">
    <BoardModeToggle v-if="show2dToggle" class="gtb-btn" />
    <VolumeToggle />
    <LanguageSwitcher />
  </div>
</template>

<style scoped>
.global-topbar {
  position: absolute;
  /* 絕對定位不吃 #app 的 safe-area padding（對齊的是 padding box 外緣），所以要自己加。 */
  /*
   * --topbar-offset 讓某個模式把這一列往下推。3D 對戰桌在畫面最上緣放了一條對戰
   * banner，這一列得讓開 —— 由那個模式自己設定（見 Battle3DPreviewApp），因為
   * banner 多高只有它知道。沒人設就是原本的位置。
   */
  top: calc(var(--topbar-offset, 0.375rem) + env(safe-area-inset-top, 0px));
  right: calc(0.375rem + env(safe-area-inset-right, 0px));
  z-index: 300;
  display: flex;
  gap: 0.375rem;
}
</style>
