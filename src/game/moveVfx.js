// 一招打出去的時候要放哪個特效。
//
// 素材是 PVFX Foundry 1.4（453 個像素特效）。sprite-sheet.png 與 manifest.json 是
// CC0，可以直接用、不必標示來源 —— 跟場地圖那幾張不一樣，這批進得了專案。
//
// ── 為什麼不是一招一行的對照表 ──────────────────────────────────────────
// 招式有 239 招，手寫對照表一定會跟卡表脫節：新卡進來沒人補，補了也沒人知道漏了哪
// 幾招。這裡拆成兩個軸：
//
//   形狀（shape）  招式「怎麼打出去」—— 從名字讀：ビーム 是一條線、パンチ 是近身、
//                  ストーム 是範圍。這一軸決定特效的播法（飛過去？在對方身上炸？）
//   元素（type）   招式的屬性，決定那個形狀長什麼顏色、什麼材質。
//
// 兩軸交叉就有 6 × 12 種組合，新卡只要有屬性跟名字就會自動落到某一格，不會沒有特效。
// 對不上的名字會落到該屬性的預設形狀，那是刻意的 —— 寧可給一個合理的，不要開天窗。

/**
 * 特效怎麼播。
 *
 * beam   一道持續的光／水／電，從我方卡拉到對方卡（吐息、光線）
 * bolt   飛行物：flight 在中途飛，到了對方卡再放 impact（火球、水槍）
 * slash  近身斬擊：直接在對方卡上播（爪、刃、葉刃）
 * blunt  近身打擊：拳、腳、衝撞
 * aoe    範圍：在對方卡上放一個大的（暴風、爆炸、地震）
 * self   打在自己身上：強化、回復、自傷
 */
export const SHAPES = ['beam', 'bolt', 'slash', 'blunt', 'aoe', 'self']

// 幾招用關鍵字會判錯，直接指定。數量很少，每一條都有原因：
// 「ドレインビンタ」有 ドレイン 但那是一巴掌、「あついえんまく」是放煙不是噴火。
const OVERRIDES = {
  'ドレインビンタ': 'blunt',
  'あついえんまく': 'self',
  'ふわふわひこう': 'self',
  'リフレクション': 'self',
  'メモリースキップ': 'self',
  'しそくえんざん': 'self',
  'がんせきふうじ': 'aoe',
  'でんじフラッシュ': 'aoe',
  'ジュエルフラッシュ': 'aoe',
  'ハイドロアンガー': 'aoe',
  'そそのかす': 'self',
  'だましうち': 'slash',
  'ボルテッカー': 'blunt',
  'かげうち': 'slash'
}

// 名字裡出現這些字，就是這個形狀。由上往下比，先中的贏 ——
// 所以「かえんほうしゃ」會先被 ほうしゃ 接走，不會掉到火屬性的預設。
const SHAPE_RULES = [
  // 打在自己身上的：強化、硬化、回復、擺姿勢。排最前面，不然「カチカチこうら」會被
  // 後面的打擊規則接走。
  ['self', ['つめとぎ', 'つるぎのまい', 'ちょうのまい', 'てっぺき', 'からにこもる', 'まもる', 'バリア',
    'こうごうせい', 'ねむる', 'じこさいせい', 'ヒートアップ', 'リサイクル', 'チャージ', 'たくわえる',
    'こうそくいどう', 'ビルドアップ', 'めいそう', 'たえる', 'しゅうちゅう', 'はねやすめ', 'ぶんしん',
    'カチカチ', 'ボディ', 'シールド', 'ウォール', 'タマゴ', 'アップ', '進化チャンス']],
  // 一條線打過去：吐息、光線、吸取。
  ['beam', ['ビーム', 'こうせん', 'ほうしゃ', 'レーザー', 'ブレス', 'いぶき', 'はかいこうせん', 'かえん',
    'ひをはく', 'ねっぷう', 'ほうでん', 'ボルト', 'ドレイン', 'サイコ', 'ねんりき', 'ウェーブ', 'フォース',
    'オーラ', 'はっけい']],
  // 範圍：捲起來的、炸開的、灑出去的。
  ['aoe', ['ストーム', 'だいばくはつ', 'じしん', 'ふぶき', 'なみのり', 'うずしお', 'ハリケーン', 'テンペスト',
    'ばくはつ', 'じばく', 'ふんか', 'あらし', 'ブリザード', 'クエイク', 'たつまき', 'ぼうふう', 'うず',
    'バースト', 'ブラスト', 'なだれ', 'ガス', 'こな', 'ごな', 'ぜったいれいど', 'もえつきる', 'トルネード',
    'かぜ', 'バーン']],
  // 近身的刃：爪、鉗、翅、刀。
  ['slash', ['ひっかく', 'ひっかける', 'きりさく', 'ツメ', 'つめ', 'クロー', 'スラッシュ', 'カッター',
    'きり', 'ぎり', 'シザー', 'ばさみ', 'ハサミ', 'ギロチン', 'ブレード', 'やいば', 'つばさ', 'ウイング',
    'つばめがえし', 'ひきさく', 'ブレイカー', 'リーフ', 'かまいたち', 'つつく']],
  // 近身的撞擊：拳、腳、尾、頭、衝。
  ['blunt', ['パンチ', 'キック', 'たいあたり', 'のしかかり', 'スマッシュ', 'ドリル', 'ハンマー', 'アタック',
    'ラリアット', 'ずつき', 'ヘッドバット', 'かみつく', 'かむ', 'かじる', 'キバ', 'とっしん', 'タックル',
    'なげ', 'たたく', 'たたき', 'ほりかえす', 'どつく', 'ぶつかる', 'とつげき', 'はたく', 'ひらてうち', 'ぶちかます',
    'しんそく', 'ダッシュ', 'ラッシュ', 'テール', 'ヘッド', 'スタンプ', 'プレス', 'ストライク', 'インパクト',
    'ボンバー', 'ドライブ', 'アクセル', 'たきのぼり', 'じゃれつく', 'なきわめく', 'あまえる', 'けたぐり',
    'まわしげり', 'かわらわり', 'じごくぐるま', 'ころばす', 'まっさかさま', 'スイング', 'そらをとぶ',
    'バード', 'ダイブ', 'ビンタ', 'むすび', 'くさわけ', 'はねまわる', 'ぜんりょく', 'スチール',
    'ころがる', 'つのでたたく']],
  // 丟出去的：球、彈、針、飛鏢。
  ['bolt', ['でっぽう', 'ショット', 'シュート', 'ボール', 'だん', 'だま', 'はどう', 'マシンガン', 'ミサイル',
    'バブル', 'あわ', 'タネ', 'ばり', 'いわおとし', 'おとし', 'なげつける', 'アロー', 'しゅりけん',
    'ランチャー', 'ボム', 'ベノム', 'ポイズン', 'どく', 'ヘドロ', 'ムチ', 'つる', 'かける', 'チェイン']]
]

// 名字對不上任何規則時，看屬性決定。選的是「這個屬性最常見的打法」：
// 格鬥是近身、超能力是光束、鋼是硬碰硬。
const TYPE_SHAPE = {
  'ほのお': 'beam',
  'みず': 'bolt',
  'かみなり': 'bolt',
  'くさ': 'bolt',
  'はがね': 'blunt',
  'あく': 'slash',
  'かくとう': 'blunt',
  'ちょう': 'beam',
  'ひこう': 'slash',
  'ドラゴン': 'beam',
  '無色': 'blunt',
  '進化': 'self'
}

// 形狀 × 屬性 → 特效。值是 PVFX 的路徑（家族/名稱）。
// bolt 是一組兩個：飛行 + 命中；其餘是單一個。
const FX = {
  'ほのお': {
    beam: 'fire/flamethrower',
    bolt: ['projectiles/fireball-flight', 'projectiles/fireball-impact'],
    slash: 'melee/heavy-cleave',
    blunt: 'impacts/heavy-punch-ring',
    aoe: 'explosions/fire-nova',
    self: 'status/burning-aura'
  },
  'みず': {
    beam: 'water/water-jet',
    bolt: ['projectiles/water-bolt-flight', 'projectiles/water-bolt-impact'],
    slash: 'water/water-whip',
    blunt: 'water/water-splash',
    aoe: 'water/tidal-wave',
    self: 'water/bubble-shield'
  },
  'かみなり': {
    beam: 'lightning/arc-discharge',
    bolt: ['projectiles/lightning-bolt-flight', 'projectiles/lightning-bolt-impact'],
    slash: 'lightning/lightning-whip',
    blunt: 'lightning/static-burst',
    aoe: 'lightning/thunderclap',
    self: 'status/electrified'
  },
  'くさ': {
    beam: 'nature/acid-spit',
    bolt: ['projectiles/thorn-shot-flight', 'projectiles/thorn-shot-impact'],
    slash: 'nature/leaf-storm',
    blunt: 'nature/vine-snare',
    aoe: 'nature/spore-burst',
    self: 'nature/rejuvenation-vines'
  },
  'はがね': {
    beam: 'scifi/laser-beam',
    bolt: ['projectiles/shuriken-flight', 'projectiles/shuriken-impact'],
    slash: 'melee/x-slash',
    blunt: 'impacts/metal-clang',
    aoe: 'impacts/armor-break-shards',
    self: 'status/fortify-armor'
  },
  'あく': {
    beam: 'shadow/shadow-tendrils',
    bolt: ['projectiles/shadow-bolt-flight', 'projectiles/shadow-bolt-impact'],
    slash: 'melee/shadow-claw',
    blunt: 'shadow/shadow-burst',
    aoe: 'shadow/dark-mist',
    self: 'status/stealth-cloak'
  },
  'かくとう': {
    beam: 'wind/shock-cone',
    bolt: ['projectiles/arcane-bolt-flight', 'impacts/heavy-punch-ring'],
    slash: 'melee/flurry-strikes',
    blunt: 'melee/uppercut',
    aoe: 'impacts/shockwave-ring',
    self: 'status/power-up-aura'
  },
  'ちょう': {
    beam: 'arcane/arcane-beam',
    bolt: ['projectiles/arcane-bolt-flight', 'projectiles/arcane-bolt-impact'],
    slash: 'arcane/dispel',
    blunt: 'arcane/gravity-well',
    aoe: 'arcane/arcane-rain',
    self: 'arcane/magic-circle'
  },
  'ひこう': {
    beam: 'wind/gale-tunnel',
    bolt: ['projectiles/arrow-flight', 'projectiles/arrow-impact'],
    slash: 'wind/wind-slash-wave',
    blunt: 'wind/air-burst',
    aoe: 'wind/whirlwind',
    self: 'movement/super-jump-launch'
  },
  'ドラゴン': {
    beam: 'fire/fire-breath',
    bolt: ['projectiles/arcane-bolt-flight', 'explosions/arcane-burst'],
    slash: 'melee/greatsword-sweep',
    blunt: 'impacts/ground-slam',
    aoe: 'explosions/big-explosion',
    self: 'status/berserk'
  },
  '無色': {
    beam: 'arcane/arcane-beam',
    bolt: ['projectiles/magic-missile', 'impacts/hit-spark'],
    slash: 'melee/x-slash',
    blunt: 'impacts/punch-hit',
    aoe: 'explosions/small-explosion',
    self: 'status/power-up-aura'
  },
  '進化': {
    beam: 'holy/blessing-beam',
    bolt: ['projectiles/holy-lance-flight', 'projectiles/holy-lance-impact'],
    slash: 'holy/holy-smite',
    blunt: 'holy/radiant-burst',
    aoe: 'holy/holy-nova',
    self: 'ui/level-up'
  }
}

/** 招式名屬於哪一種打法。對不上就回 null，由屬性決定。 */
export function shapeOfName(name) {
  const n = String(name || '')
  if (OVERRIDES[n]) return OVERRIDES[n]
  for (const [shape, keys] of SHAPE_RULES) {
    if (keys.some(k => n.includes(k))) return shape
  }
  return null
}

/**
 * 一招要放的特效。
 *
 * @param {{ name?: string, nameJa?: string, type?: string }} mv
 * @returns {{ shape: string, type: string, flight: string|null, impact: string }}
 *   flight 只有 bolt 有：那是從我方卡飛到對方卡的那一段。其餘形狀都只在目標身上播，
 *   所以 flight 是 null、impact 就是整個特效。
 */
export function moveVfx(mv) {
  const type = FX[mv?.type] ? mv.type : '無色'
  // 用原文名判斷 —— 譯名會跟著介面語言變，特效不該因為切到英文就換一個。
  const shape = shapeOfName(mv?.nameJa || mv?.name) || TYPE_SHAPE[type]
  const picked = FX[type][shape]
  return Array.isArray(picked)
    ? { shape, type, flight: picked[0], impact: picked[1] }
    : { shape, type, flight: null, impact: picked }
}
