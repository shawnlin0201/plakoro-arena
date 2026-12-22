/*
 * 這一回合，手上哪幾張招式不能用。
 *
 * 三個來源，卡面上是三件不同的事，但對玩家來說是同一句話「這張現在點不下去」：
 *   1. 上一回合用過的那張（基本規則：同一招不能連續使用）
 *   2. 被效果封住的（banMoves，例如 そそのかす 之外的封招效果，或進化剛用過）
 *   3. 進化卡 —— 見下面 evolutionJustUsed
 *
 * 抽出來是因為有兩張皮要問同一件事（2D 的 MovesGrid、3D 對戰桌的拖曳）。寫兩份的話，
 * 其中一邊遲早會漏掉第三種，而漏掉的結果是「這張牌在 3D 打得出來、在 2D 打不出來」。
 */
import { modOf, STEP } from './turnMods'
import { isEvolutionMove } from './evolution'

/**
 * 這張招式現在能不能用。
 *
 * @returns {null|{reason: 'lastUsed'|'banned', from?: string}}
 *   null = 可以用；否則說明是被哪一條擋下來的，介面才講得出原因。
 */
export function moveRestriction(player, mid) {
  if (!player || !mid) return null
  if (mid === player.committedLastMoveId) return { reason: 'lastUsed' }
  const ban = modOf(player, STEP.MOVE_SELECT, 'banMoves')
  if (ban && (ban.ids || []).includes(mid)) return { reason: 'banned', from: ban.from }
  return null
}

/** 這一回合還能用的招式。 */
export function usableMoveIds(player) {
  return (player?.moveIds || []).filter(mid => !moveRestriction(player, mid))
}

/**
 * 剛用過進化卡的人，下一回合不能再用進化卡。
 *
 * 不能靠「上一招用過的不能再用」擋：進化成功之後手上換成下一階的四招，裡面那張進化卡
 * 是另一個 id，比對 id 擋不到。進化失敗倒是擋得到，但兩種情況的規則是一樣的，所以一律
 * 用這一條，不去分成功失敗。
 *
 * 擋的是「手上所有的進化卡」而不是剛剛那一張 —— 角色骰站立多一回合時，站立連出就能
 * 一路進化到底。
 */
export function evolutionBanIds(player) {
  return (player?.moveIds || []).filter(isEvolutionMove)
}
