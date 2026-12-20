<!-- Always present, on every screen — not gated by `mode`, because background music
     (data/backgroundMusic.js) plays everywhere and muting it shouldn't require backing out to
     the home screen first.

     Owns the stage's top-right corner outright. A screen that needs its own UI in that same
     corner (see OnlineRoomPanel.vue) positions itself below this bar rather than this bar trying
     to guess which modes to hide behind — the collision is this component's to avoid, once,
     not every other screen's to rediscover by hardcoding the same `top/right` offset. -->
<script setup>
import LanguageSwitcher from './LanguageSwitcher.vue'
import VolumeToggle from './VolumeToggle.vue'
</script>

<template>
  <div class="global-topbar">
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
