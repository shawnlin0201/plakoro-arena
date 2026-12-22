<script setup>
/*
 * 擲骰結果裡那一顆進化骰停在哪一面。
 *
 * 進化面有現成的圖示（image/ICON/進化.png），空白面沒有 —— 盒裡那兩片本來就是空白晶片，
 * 上面什麼都沒印。所以空白面是畫出來的，不是找一張圖：跟其他骰面同樣大小的圓，中間留空。
 *
 * 不用「進化圖示調淡」來表示空白：那看起來像圖還沒載好，而不是像一面沒有圖案的骰子。
 */
import { asset } from '../data/assetPath'
import { EVOLVE_FACE } from '../game/evolution'

defineProps({
  face: { type: String, required: true },
  size: { type: String, default: 'half' }
})
</script>

<template>
  <div class="dr-inline-icon" :class="size">
    <img
      v-if="face === EVOLVE_FACE.hit"
      :src="asset('image/ICON/進化.png')"
      class="img-icon"
      :alt="face"
    >
    <span v-else class="evo-blank" :title="face" :aria-label="face"></span>
  </div>
</template>

<style scoped>
.evo-blank {
  display: block; width: 100%; height: 100%;
  border-radius: 50%;
  background: #EFEDE6;
  /* 邊框用內陰影而不是 border：border 會把內容盒縮小，跟旁邊那幾顆圖示就差了一圈。 */
  box-shadow: inset 0 0 0 0.125rem #2A2A2A;
}
</style>
