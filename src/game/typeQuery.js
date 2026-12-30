// 「這一組骰子擲出 火1 鬥2 的機率是多少？」
//
// 結果機率表本來能回答兩種問題：某一個**確切**組合的機率（整張表），以及某**一種**屬性
// 出現 n 個以上的機率（依數量分組）。中間那一塊是空的 —— 同時指定兩種以上屬性沒有地方問，
// 而那正是讀一張招式費用時最常問的事：火1鬥2 的招，我這組骰打不打得出來。
//
// 語意是「以上」而不是「剛好」。一招要三個火，擲出四個火一樣付得起，所以這裡沿用
// canPayCost —— 它就是為了費用判定寫的，而這個查詢問的本來就是同一件事。把它接過來
// 而不是另寫一套比大小，也保證查詢的答案跟招式機率那邊算出來的是同一個數字。
import { COLORLESS, canPayCost } from './energyPayment'

/**
 * 把「每種屬性要幾個」攤平成 canPayCost 看得懂的費用清單。
 *
 * counts 是 { 屬性: 個數 }，colorless 是另外要的無色數量。無色在這裡的意思跟卡面上一樣：
 * 任何顏色都付得起的那幾格，所以它要的是「扣掉指定顏色之後還剩幾個能量」。
 */
export function queryToCost(counts, colorless = 0) {
  const cost = []
  Object.keys(counts || {}).forEach(type => {
    const n = Number(counts[type]) || 0
    for (let i = 0; i < n; i++) cost.push(type)
  })
  for (let i = 0; i < (Number(colorless) || 0); i++) cost.push(COLORLESS)
  return cost
}

/**
 * 這個查詢有沒有問到東西。
 *
 * 全部是 0 的查詢答案永遠是 100%，那不是一個答案，是還沒開始問 —— 畫面該顯示空白而不是
 * 一個會讓人以為自己查到了什麼的數字。
 */
export function isQueryEmpty(counts, colorless = 0) {
  return queryToCost(counts, colorless).length === 0
}

/**
 * 在已經算好的組合表上數出滿足查詢的擲法數。
 *
 * 吃 combos 而不是重新窮舉：那張表（每個確切組合，以及它在每一組骰裡出現幾次）本來就為了
 * 畫表算過一次了，而窮舉是 6^n。查詢只是在同一份資料上換一種加總方式。
 */
export function countMatchingCombos(combos, cost, setIndex) {
  if (!cost || cost.length === 0) return 0
  let hit = 0
  ;(combos || []).forEach(combo => {
    if (canPayCost(combo.types, cost)) hit += (combo.counts[setIndex] || 0)
  })
  return hit
}

/**
 * 某一種屬性在這組骰子上最多能擲出幾個（無色則是總能量上限）。
 *
 * 用來把查詢的數字夾在擲得出來的範圍內。問「火 5 個」而骰組最多只有 3 個火，答案是 0% ——
 * 正確，但那是一個玩家按出來的死路：他會以為自己點錯了，而不是發現這組骰湊不到。所以上限
 * 直接不讓他點過去。
 */
export function maxOf(combos, type) {
  let max = 0
  ;(combos || []).forEach(combo => {
    const n = type === COLORLESS
      ? combo.types.length
      : combo.types.filter(ty => ty === type).length
    if (n > max) max = n
  })
  return max
}
