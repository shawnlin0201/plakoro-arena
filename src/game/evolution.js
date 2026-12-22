/*
 * 進化線。
 *
 * 鏈只寫在一個地方：進化卡（waza_effect_type === 'SPECIAL_EVOLVE'）的 `evolves_into`。
 * 這裡不另外維護名單，全部從那一欄推出來 —— 多一張對照表就多一個會跟卡表對不上的
 * 地方，而新卡一定會有 evolves_into，人卻會忘記去補那張表。
 *
 * 放在 game/ 而不是 composables/：它是純資料推導，沒有 Vue、沒有語言。選角畫面要用，
 * 對戰引擎判進化成功時也要用，兩邊讀同一份。
 */
import cards from '../data/cards.json'

const id = v => String(v ?? '').trim()

const EVO_MOVES = (cards.waza || []).filter(w => w.waza_effect_type === 'SPECIAL_EVOLVE')

/** 進化卡 id → 進化後的角色 id。 */
export const EVOLVES_INTO = new Map(
  EVO_MOVES.filter(w => w.evolves_into).map(w => [id(w.id), id(w.evolves_into)])
)

/**
 * 只能靠進化拿到的角色 id。
 *
 * 跟 battleReady 是兩件事：battleReady 是「這張卡還不能玩」，這裡是「這張卡能玩，
 * 但不是用選的」。選角畫面把兩種情況標成不同的字，因為玩家要做的事不一樣 ——
 * 一個是等，一個是去帶「進化チャンス！」。
 */
export const EVOLUTION_TARGET_IDS = new Set(EVOLVES_INTO.values())

/** 這張招式卡會把使用者變成誰；不是進化卡就回 null。 */
export function evolutionTargetOf(moveId) {
  return EVOLVES_INTO.get(id(moveId)) || null
}

/** 這隻角色是不是只能靠進化取得。 */
export function isEvolvedOnly(charaId) {
  return EVOLUTION_TARGET_IDS.has(id(charaId))
}

/** 這張卡是不是「進化チャンス！」。 */
export function isEvolutionMove(moveId) {
  return EVOLVES_INTO.has(id(moveId))
}

/**
 * 進化骰的面。
 *
 * 六面＝兩片半骰（都是進化面）＋四片晶片（兩片進化、兩片空白），所以四面進化、兩面
 * 空白 —— 成功率 2/3。零件組成記在 data/productParts.js 的 `evoDie`，這裡只是把它
 * 攤成骰子的六個面。
 */
export const EVOLVE_FACE = { hit: '進化', miss: '空白' }
export const EVOLVE_DIE_FACES = [
  EVOLVE_FACE.hit, EVOLVE_FACE.miss, EVOLVE_FACE.hit,
  EVOLVE_FACE.miss, EVOLVE_FACE.hit, EVOLVE_FACE.hit
]

/**
 * 進化成功，換上下一階。
 *
 * 四招不是在這裡挑的 —— 選角時整條進化線的每一階就都選好了（見 useBattleState 的
 * confirmCharacterMoves）。進化發生在對手等著的時候，那不是停下來挑牌的時機。
 *
 * 回傳有沒有真的換過去：沒有下一階（最終型態、或根本沒帶進化卡）就什麼都不動。
 */
export function advanceStage(p, hpBonus = 0) {
  const at = p.stageIndex || 0
  const next = (p.loadout || [])[at + 1]
  if (!next) return false
  p.stageIndex = at + 1
  p.character = next.char
  p.moveIds = [...next.moveIds]
  // 上限跟現值一起加。卡面寫「HPを＋30」，加的是這一隻的血量上限，不是補血 ——
  // 只加 hp 的話受過傷的一方會被補滿到新上限，只加 maxHp 的話進化等於沒加。
  p.maxHp += hpBonus
  p.hp += hpBonus
  return true
}
