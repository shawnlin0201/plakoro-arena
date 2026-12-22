export const TYPE_KANJI = {
  "くさ": "草",
  "ほのお": "炎",
  "みず": "水",
  "かみなり": "電",
  "エスパー": "超",
  "かくとう": "闘",
  "あく": "悪",
  "はがね": "鋼",
  "ひこう": "飛",
  "ドラゴン": "龍",
  "ノーマル": "無"
}

export function typeVar(t) {
  return `var(--t-${t})`
}

export const TYPE_BG_COLORS = {
  "無色": "#E4DFD2",
  "ちょう": "#DCC4EC",
  "かくとう": "#FFC79A",
  "ほのお": "#FFACAC",
  "みず": "#A8D4EA",
  "くさ": "#B8E6C0",
  "はがね": "#D3D6DA",
  "あく": "#A3D9CE",
  "ひこう": "#C6E6FA",
  "かみなり": "#FFE58A",
  // 龍系沒有能量晶片（它只出現在角色、招式與弱點上），所以組骰那邊一直沒碰到它，
  // 這張表也就漏了 —— 漏掉的後果是快龍跟烈空坐的卡面退回灰底，而其他屬性都有自己的色。
  // 色票取自 style.css 的 --t-ドラゴン，兩邊是同一個顏色。
  "ドラゴン": "#B8A9E0",
  // 進化卡的屬性是「進化」，不是一般的能量屬性，所以組骰那邊同樣碰不到它 ——
  // 跟龍系漏掉的是同一個原因，後果也一樣：六張進化卡的卡面退回灰底。
  // 色票是進化圖示（image/ICON/進化.png）的主色調淡過來的，卡面是淺底深字。
  "進化": "#A9DEDE"
}

export const TYPE_BG_FALLBACK = "#ECEAE3"

// The saturated colour each energy badge is printed in, sampled from the icon PNGs themselves
// (public/image/ICON/*.png) at full resolution, so the two can never drift apart. Sampling a
// downscaled copy is not good enough: the averaging shifted every value enough to leave a
// visible patch where a badge sat on top of a fill that was supposed to match it exactly.
//
// Distinct from TYPE_BG_COLORS above, which are the pale card tints. These are needed wherever a
// chip has to be drawn rather than shown: a dual-energy chip is one square split corner to corner
// in two colours, and filling it means knowing the colour, not just having the badge image.
export const TYPE_CHIP_COLORS = {
  "くさ": "#1FAC48",
  "ほのお": "#E72148",
  "みず": "#0077C5",
  "かみなり": "#FBC200",
  "はがね": "#8A8FA7",
  "あく": "#007D97",
  "かくとう": "#EE7300",
  "ちょう": "#CE3A90",
  "ひこう": "#49BDEA",
  "無色": "#BCACAD",
  // 進化晶片不是能量，是進化骰的面。色票取自官方商品照（進化セットの K/I ランナー）。
  "進化": "#00D8C8"
}

export function typeChipColor(t) {
  return TYPE_CHIP_COLORS[t] || TYPE_BG_FALLBACK
}

export const CARD_BOTTOM_DARK = "#262420"

export function typeBgColor(t) {
  return TYPE_BG_COLORS[t] || TYPE_BG_FALLBACK
}
