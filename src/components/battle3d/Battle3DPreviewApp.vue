<script setup>
/*
 * 3D 對戰桌。
 *
 * 兩種用法，同一個場景：
 *   live = false（首頁那張預覽卡）—— 四張招式、血條、骰子是寫死的假資料，用來調版面。
 *   live = true （真的對戰）      —— 角色、手牌、血量全部來自引擎，操作寫回引擎。
 *
 * 之所以是同一個元件而不是兩份：這張桌子的座標、鏡頭、佈景全是手調出來的，複製一份
 * 等於從此要調兩次，而且第二次一定會忘。資料的來源在最上面收斂成同一組名字，底下
 * 兩千行只認那組名字，不必到處問「現在是哪一種」—— 問了就會有地方忘記問。
 *
 * 版面（由上往下看，+Z 是靠近自己這邊）：
 *
 *        遠 ──────────────────────────────── -Z
 *        │   [對手立牌]  [對手血條]              z = -3.0
 *        │   [對手出招槽]                        z = -1.1
 *        │ ─────────────── 中線 ──────────────   z =  0
 *        │   [我的出招槽]                        z = +1.1
 *        │   [我的立牌] [我的血條]   [骰子區]    z = +2.8
 *        │   [招1][招2][招3][招4]                z = +4.4
 *        近 ──────────────────────────────── +Z
 *
 * 操作：拖招式 → 放到出招槽 → 點骰子 → 進入備擲。這三步對應現有的 moveSelect →
 * diceRoll 兩個 phase（見 game/turnSteps.js），所以之後要接真的時不用改流程，只要把
 * 這裡的 emit 換成 battle 的 action。
 */
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import * as THREE from 'three'
import * as CANNON from 'cannon-es'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { useI18n } from 'vue-i18n'
import { typeBgColor, typeChipColor } from '../../data/constants'
import { FACE_KEYS, faceTypes } from '../../game/diceParts'
import ChipIcon from '../dice/ChipIcon.vue'
import { moveVfx } from '../../game/moveVfx'
import { asset, bundled } from '../../data/assetPath'
import logoUrl from '../../assets/logo.png'
import { useCharacterData } from '../../composables/useCharacterData'
import { useDiceTurn } from '../../composables/useDiceTurn'
import { EVOLVE_FACE } from '../../game/evolution'
import EvolveFaceIcon from '../EvolveFaceIcon.vue'
import BoardModeToggle from '../BoardModeToggle.vue'
import { currentIdentity } from '../../data/currentPlayer'
import { fallbackNameplate } from '../../game/playerNameplate'
import PlayerBanner from '../tournament/PlayerBanner.vue'

const emit = defineEmits(['back'])
const props = defineProps({
  // 接真的對戰狀態。false 時整桌是假資料（首頁預覽用）。
  live: { type: Boolean, default: false }
})

// live 才需要引擎。預覽模式下沒有對戰可讀，呼叫它只會拿到一桌 undefined。
const turn = props.live ? useDiceTurn() : null
const { t } = useI18n()

const canvasRef = ref(null)
// 系統設定說要少一點動畫就不轉。這種持續的背景動作正是那個設定在講的東西。
const reduceMotion = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
// 給 DOM 那層的提示文字用：0 挑招式、1 已放上、2 備擲。
const rolled = ref(null)
// 擲骰結果看完了沒。讀數是給人對照桌上那幾顆骰子的，對完就該讓路 —— 但不能自己消失，
// 多久算「看完」只有看的人知道。所以留一顆關閉鍵，關掉為止都還在。
const resultClosed = ref(false)
// 放在出招槽上的那一招，與擲完之後要選的那一步。
const playedMove = ref(null)
const picked = ref(null)

// ── 資料 ──────────────────────────────────────────────────────────────────
// 角色與招式走 App 自己那份資料（跟招式機率頁同一個來源），只有「誰在打誰、剩多少
// 血」是擺出來的 ——
// 要看的是四張卡的字長度、費用排得下排不下，那得拿真的卡才看得準。
const MY_CHARA = 'STC02-001'   // ヒトカゲ
const FOE_CHARA = 'STC03-001'  // ゼニガメ
// 挑的是費用由少到多的四招，涵蓋單屬性、他屬性、全無色三種成本型態 ——
// 這四種在卡面上的費用排法不一樣，正好拿來看版面撐不撐得住。
const MY_MOVES = [
  'STW02-001', // ひのこ          ほのお×2
  'STW02-003', // かえんほうしゃ  ほのお×3
  'STW02-007', // メタルクロー    はがね + 無色×2
  'STW02-005'  // フレアストーム  無色×5
]
// 對手那四張，一樣是費用由少到多。
const FOE_MOVES = [
  'STW03-001', // みずでっぽう      みず×1
  'STW03-003', // みずのはどう      みず×2
  'STW03-004', // シェルアタック    みず×3
  'STW03-006'  // ハイドロアンガー  みず×4
]


// 招式直接拿 App 自己那一份（跟招式機率頁同一個來源）—— 名字是當地語言、原文名、
// 效果、角色骰那幾列都已經組好，不必在這裡重組一次。
const { moves, characters } = useCharacterData()
const charaOf = id => characters.value.find(c => c.id === id)
// ── 這一桌的內容 ────────────────────────────────────────────────────────
//
// live 時全部來自引擎，否則用上面那組假資料。兩條路在這裡收斂成同一組名字。
//
// 誰坐在近側：連線對戰是「我」，同機對戰是「現在輪到的人」—— 同機是兩個人輪流拿同一
// 支手機，正在操作的那個人本來就該在自己面前看到自己的牌。
// 誰坐在近側。在 setup 當下定下來就不再變 —— 換手時整張桌子會重建（App.vue 的
// boardSeat 當 :key），所以這一桌的座位從頭到尾是固定的。
//
// 寫成會跟著 turnPlayer 翻的 computed 不行：血量的 watcher 讀的是「近側的血、遠側的
// 血」，座位一翻等於兩個數字對調，看起來就像雙方同時被打了一記。
const bottomKey = turn ? (turn.online.myKey.value || turn.state.turnPlayer) : null
const topKey = bottomKey === 'A' ? 'B' : 'A'
const livePlayer = key => (turn ? turn.state.players[key] : null)

const MOVES = props.live
  ? livePlayer(bottomKey).moveIds.map(id => moves.value[id])
  : MY_MOVES.map(id => moves.value[id])
const FOE_HAND = props.live
  ? livePlayer(topKey).moveIds.map(id => moves.value[id])
  : FOE_MOVES.map(id => moves.value[id])

const mine = props.live ? livePlayer(bottomKey).character : charaOf(MY_CHARA)
const foe = props.live ? livePlayer(topKey).character : charaOf(FOE_CHARA)

// 血量是擺的（預覽）或真的（live）：滿血對滿血看不出血條在做什麼。
// art 另外存日文名：去背圖的檔名是日文的，但 name 會跟著介面語言變。
// reactive：血量同時有兩個讀者 —— 桌面上那條 3D 血條（自己重畫，見 hpBars）跟畫面
// 上方那條 banner（Vue 綁的）。不是 reactive 的話，扣血只有 3D 那條會動。
//
// live 時這兩個是引擎玩家的鏡子，每一幀同步一次（見 syncLiveHp）—— 直接拿引擎的物件
// 來用不行，它沒有 hpMax、art 這些這張桌子要的欄位。
const ME = reactive({
  name: mine.name, art: mine.imagePath, type: mine.type,
  hp: props.live ? livePlayer(bottomKey).hp : 80,
  hpMax: props.live ? livePlayer(bottomKey).maxHp : mine.hp
})
const FOE = reactive({
  name: foe.name, art: foe.imagePath, type: foe.type,
  hp: props.live ? livePlayer(topKey).hp : 120,
  hpMax: props.live ? livePlayer(topKey).maxHp : foe.hp
})

// 備戰的角色。一方最多三隻，上場的那隻是 ME / FOE，其餘留在這裡等換人。
//
// `revealed` 分開存，不是用「有沒有圖」判斷：對手還沒派出來之前，你不該知道他備戰的是
// 誰。自己這邊永遠是掀開的，對手那邊要等上場才翻。少了這一欄，banner 會把對手的底牌
// 直接畫出來。
const BENCH_SIZE = 2
const benchOf = (ids, revealed) => reactive(ids.slice(0, BENCH_SIZE).map(id => {
  const c = charaOf(id)
  return { name: c.name, art: c.imagePath, revealed }
}))
// live 的備戰來自 loadout（進化線上還沒上場的那幾階）。自己的掀開，對手的蓋著。
const liveBench = (key, revealed) => {
  const p = livePlayer(key)
  const rest = (p.loadout || []).slice((p.stageIndex || 0) + 1)
  return reactive(rest.slice(0, BENCH_SIZE).map(st => ({
    name: st.char.name, art: st.char.imagePath, revealed
  })))
}
const MY_BENCH = props.live ? liveBench(bottomKey, true) : benchOf(['STC01-001', 'STC04-001'], true)
const FOE_BENCH = props.live ? liveBench(topKey, false) : benchOf(['STC05-001', 'STC07-001'], false)

// ── 場地 ──────────────────────────────────────────────────────────────────
//
// 墊子是只有球場白線的那張廣場圖，建築物全部另外立成 3D（見下面 BUILDINGS）。
// 外框與中線是圖上印好的，不是我另外畫的。
//
// ⚠️ 圖放在 temp/（.gitignore 第 32 行），不在專案裡 —— dev server 讀得到，正式版讀
// 不到。要上線得先決定它放哪、授權怎麼算，不能直接丟進 public/。
const MAT_URL = '/image/scene/expanded-taipei-city-court-layout-taller.webp'
const MAT_IMG = { w: 1448, h: 1406 }

// 立在桌上的佈景。跟墊子一樣放在 temp/，不在專案裡。
// img 是圖的長寬比，拿來由高度算出寬度 —— 不手寫寬度，就不會把圖拉扁。
const PROP_ART = {
  lamp: {
    url: '/image/scene/ornate-street-lamp-with-red-banner.webp',
    img: { w: 1024, h: 1536 },
    h: 2.8,
    body: 0.3,
    // 燈柱不在圖的正中間（旗子佔掉右半邊），所以實體要往左挪，不然骰子會撞到空氣。
    // 單位是圖寬的比例，鏡像的那幾根會自己換邊。
    poleX: -0.12,
    // logo 印在旗子中間那段白色人字上。座標是量圖量出來的比例：
    // 旗布 x 456–700、白色那段 y 671–887（原圖 1024×1536）。
    logo: { x0: 0.445, x1: 0.684, y0: 0.437, y1: 0.578 }
  },
  bollard: { url: '/image/scene/cartoon-stone-bollard-with-red-band.webp', img: { w: 1312, h: 1199 }, h: 0.95, body: 0.6 }
}

// 沿著球場白線外側擺一圈。
//
// 路燈六根，排成骰子六點的樣子：上面兩角、中間兩側、下面兩角 —— 也就是左右兩條線上
// 各三根（角、腰、角）。石墩填在它們之間的空檔，所以繞一圈看過去是燈、墩、燈、墩。
//
// 位置用算的不是手寫座標：球場尺寸一改，這一圈會自己跟著重排。
function propLayout(court) {
  const x = court.w / 2 + 0.34   // 離白線多遠。貼著線站，不是壓在線上
  const z = court.d / 2 + 0.34
  return [
    {
      ...PROP_ART.lamp,
      at: [[-x, -z], [x, -z], [-x, 0], [x, 0], [-x, z], [x, z]]
    },
    {
      // 石墩四顆，左右兩條線上各兩顆 —— 落在相鄰兩根燈的中點。上下兩條線不放：
      // 那兩邊的燈本來就在角上，中間空著反而看得出場地有多寬。
      ...PROP_ART.bollard,
      at: [[-x, -z / 2], [x, -z / 2], [-x, z / 2], [x, z / 2]]
    }
  ]
}

// 球場白框在圖上的位置（佔整張圖的比例）。掃圖量出來的：左右框線中心在 x = 249 /
// 1197，上下在 y = 494.5 / 1181.5，中線 838 剛好是上下的中點 —— 兩人各一半，分在短邊
// 的中間。圖上還有一圈細的外框線（x 214.5/1231.5），那是廣場的邊，不是球場。
//
// 圖是在原圖上加高的（見 public/image/scene/…-taller.webp）：道路與路牌留在最上面，中間插了
// 一段石磚地。球場的像素尺寸沒動，所以世界座標的球場大小也沒變 —— COURT.d 只跟球場
// 的像素高度與 MAT.w 有關，跟圖多高無關。多出來的是球場上方的廣場。
const COURT_FRAC = { x0: 0.1720, x1: 0.8267, y0: 0.3517, y1: 0.8403 }

// 球場要多寬。其餘尺寸都從這個數字推出來 —— 要讓場地大一點小一點，改這一個就好。
const COURT_W = 8.6
const MAT = {
  w: COURT_W / (COURT_FRAC.x1 - COURT_FRAC.x0),
  get d() { return this.w * MAT_IMG.h / MAT_IMG.w }
}
const COURT = {
  w: COURT_W,
  d: (COURT_FRAC.y1 - COURT_FRAC.y0) * MAT.d
}
// 圖的中心跟球場的中心不是同一點，所以墊子要偏移，才能讓球場的中線落在世界座標的
// z = 0 —— 底下所有位置都以球場中心為原點算。
const MAT_OFFSET = {
  x: -((COURT_FRAC.x0 + COURT_FRAC.x1) / 2 - 0.5) * MAT.w,
  z: -((COURT_FRAC.y0 + COURT_FRAC.y1) / 2 - 0.5) * MAT.d
}
const HALF_D = COURT.d / 2        // 自己那半的深度。球場是寬扁的，所以這個數字不大。
const PROPS = propLayout(COURT)

// 把廣場上的建築立成去背圖。地面那張只有球場白線，房子全部在這裡擺。
//
// box 是圖裡真正有畫東西的範圍（量 alpha 量出來的比例）。四周的透明邊不裁掉的話，房子
// 會浮在半空中、而且寬高比是連空白一起算的，會被拉扁。
const BUILDING_ART = {
  store: {
    url: '/image/scene/colorful-24h-convenience-storefront.webp',
    img: { w: 1327, h: 1186 }, box: { x0: 0.047, y0: 0.103, x1: 0.876, y1: 0.894 }, h: 2.3
  },
  mrt: {
    url: '/image/scene/taipei-mrt-exit-5-isometric-sticker.webp',
    img: { w: 1312, h: 1199 }, box: { x0: 0.205, y0: 0.076, x1: 0.795, y1: 0.930 }, h: 3.5
  },
  blueHouse: {
    url: '/image/scene/pixel-art-house-with-blue-roof-and-flower-planters.webp',
    img: { w: 1774, h: 887 }, box: { x0: 0.190, y0: 0.233, x1: 0.822, y1: 0.917 }, h: 1.9
  },
  gardenHouse: {
    url: '/image/scene/pixel-art-house-with-rooftop-garden.webp',
    img: { w: 1774, h: 887 }, box: { x0: 0.182, y0: 0.050, x1: 0.803, y1: 0.911 }, h: 2.0
  },
  temple: {
    url: '/image/scene/ornate-chinese-temple-with-guardian-lions.webp',
    img: { w: 1774, h: 887 }, box: { x0: 0.048, y0: 0.171, x1: 0.953, y1: 0.900 }, h: 2.4
  },
  // 這張的去背邊緣帶一圈光暈（alpha 0 的暖色），alphaTest 會把它切掉，所以 box 量的是
  // alpha > 0.4 的範圍，不是 alpha > 0 的 —— 用後者會多框進一圈看不見的邊，房子被拉扁。
  nightMarket: {
    url: '/image/scene/shilin-night-market-entrance-stall.webp',
    img: { w: 1536, h: 1024 }, box: { x0: 0.067, y0: 0.147, x1: 0.943, y1: 0.846 }, h: 2.3
  },
  // 廣場上的老榕樹，樹下一圈磚砌花台加一張長椅。原圖那張場地的右上角就是它。
  banyan: {
    url: '/image/scene/glowing-banyan-tree-with-curved-bench.webp',
    img: { w: 1536, h: 1024 }, box: { x0: 0.087, y0: 0.011, x1: 0.936, y1: 0.946 }, h: 2.5
  },
  // 磚砌花台。矮而寬，拿來填牆腳的空檔 —— 牆與地面之間少了這一層，房子看起來像貼上去的。
  planter: {
    url: '/image/scene/colorful-brick-planter-with-blooming-flowers.webp',
    img: { w: 1774, h: 887 }, box: { x0: 0.227, y0: 0.280, x1: 0.773, y1: 0.664 }, h: 0.52
  },
  // 桌椅不是建築，高度照人的尺度抓 —— 一把陽傘大概到路燈的一半，不是一棟房子那麼高。
  foodStall: {
    url: '/image/scene/night-market-food-stall-with-bubble-tea-sign.webp',
    img: { w: 1536, h: 1024 }, box: { x0: 0.167, y0: 0.070, x1: 0.826, y1: 0.919 }, h: 1.6
  }
}

// 房子排成 ㄇ 字：遠邊一橫，左右兩豎往自己這邊延伸，近邊不封（那是玩家坐的位置）。
//
// 三道邊都壓在墊子的邊界線上，不往內縮 —— 往內縮會在牆與墊子邊之間留一條空地，
// 看起來像房子擺在廣場裡，而不是廣場的邊就是這些房子。
//
// 邊界直接從墊子算，不是手寫座標：換一張墊子圖或改球場尺寸，整個 ㄇ 自己跟著走。
const MAT_EDGE = {
  // 往內縮一段再站。貼著最外緣站的話，房子背後直接就是背景色 —— 看起來像立在桌子邊上
  // 的紙牌，不像蓋在廣場上。留一段地在它們後面，才踩得住。
  //
  // 左右縮得比遠邊少一半：球場左右各只有 2.27 的空地（墊子 13.14、球場 8.6），縮太多
  // 兩道牆就壓到球場白線上了。遠邊那一側因為圖加高過，後面空地多得是。
  side: 0.25,
  far_: 2.0,
  get left() { return MAT_OFFSET.x - MAT.w / 2 + this.side },
  get right() { return MAT_OFFSET.x + MAT.w / 2 - this.side },
  get far() { return MAT_OFFSET.z - MAT.d / 2 + this.far_ },
  // 近邊例外，不往內縮：手牌就鋪在那附近，往內縮等於站到卡上面去。
  get near() { return MAT_OFFSET.z + MAT.d / 2 }
}

// 兩豎上每一棟站的位置。間距抓得比最寬的那一棟還寬 —— 排滿會變成一道連續的牆，
// 中間看不出是幾棟房子；留空才看得出來這是一條街。
//
// 兩豎上每一棟站的位置。轉角那一棟不在這裡面 —— 它是遠排跟側排共用的一棟（見下面的
// 轉角），排進來就會兩棟疊在同一個角上。
//
// 間距 2.75，而每一棟的寬度都壓在 2.75 以下（高度就是照這個回推的，見各棟的 h）：
// 縫留得出來，但不會大到看起來像缺了一棟。
const LEG_Z = [-3.25, -0.5, 2.25, 5.0]
// 相鄰兩棟中間那一點。花圃塞在這裡 —— 房子與房子之間那道縫是整條街上唯一空著的地方，
// 填起來街就連成一氣，不填會一直看到縫後面的背景。
const LEG_GAP = LEG_Z.slice(0, -1).map((z, i) => (z + LEG_Z[i + 1]) / 2)

// 房子排成 ㄇ 字：遠邊一橫，左右兩豎往自己這邊延伸，近邊不封（那是玩家坐的位置）。
//
// yaw 分兩類，因為建築跟擺設在現實裡本來就不是同一回事：
//
//   建築物順著它站的那條邊界 —— 遠邊一橫面向玩家（0°），左右兩豎面向球場（±90°）。
//   房子是沿街蓋的，牆面貼著路。
//
//   擺設物（夜市桌椅、花台、榕樹）維持平躺在場上的朝向（小角度）。它們是擺在廣場上的
//   東西，不是牆的一部分，沒有理由跟著邊界轉 —— 轉過去就只剩一條邊，桌椅跟花叢本來
//   就是要給人看正面的。
//
// 哪一邊放什麼照原本那張夜市場地圖：超商與捷運口在左、夜市在右、天后宮在正後方。
const BUILDINGS = [
  // ㄇ 的那一橫。天后宮擺中間當主景。
  { ...BUILDING_ART.temple, at: [0, MAT_EDGE.far], yaw: 0, h: 3.0  },

  // 兩個轉角各一棟，不是遠排跟側排各站一棟 —— 那兩棟會疊在同一個角上。
  // 角度取 25°：遠排是 0°、側排是 90°，轉角剛好夾在中間偏向鏡頭，就像真的街角房子
  // 兩面都臨街。完全不轉會跟遠排連成一直線，轉到 90° 又跟側排連成一直線，都看不出是角。
  { ...BUILDING_ART.blueHouse, at: [MAT_EDGE.left + 1, MAT_EDGE.far], yaw: 25, h: 1.9 },
  { ...BUILDING_ART.gardenHouse, at: [MAT_EDGE.right - 1, MAT_EDGE.far], yaw: -25, h: 2.3 },

  // 左腳：捷運口在正中間（第 2、3 格之間的那一格），超商與民宅排兩側。
  { ...BUILDING_ART.store, at: [MAT_EDGE.left + 0.2, LEG_Z[0]+0.4], yaw: 85, h: 3.2 },
  { ...BUILDING_ART.mrt, at: [MAT_EDGE.left, LEG_Z[1] + 0.4], yaw: 87, h: 3.5 },
  { ...BUILDING_ART.gardenHouse, at: [MAT_EDGE.left + 0.2, LEG_Z[2] + 0.8], yaw: 90, h: 2.3 },


  // 右腳：夜市入口在正中間。
  // 夜市那張圖最寬（寬高比 1.88），所以它的高度壓得比旁邊的民宅低 —— 不壓的話那一格
  // 會撐破間距，整條街變成一片連在一起的牆。
  { ...BUILDING_ART.blueHouse, at: [MAT_EDGE.right, LEG_Z[0]], yaw: -90, h: 2 },
  { ...BUILDING_ART.nightMarket, at: [MAT_EDGE.right -0.2, LEG_Z[1]], yaw: -90, h: 2.5 },
  { ...BUILDING_ART.gardenHouse, at: [MAT_EDGE.right, LEG_Z[2] + 0.6], yaw: -90, h: 2.1 },


  // 夜市桌椅擺在夜市入口前面的廣場上，不在牆線上 —— 它是擺設，不是牆。
  { ...BUILDING_ART.foodStall, at: [MAT_EDGE.right - 1, 1], yaw: -30 },

  // 榕樹站在那一橫前面，不跟房子切齊在同一條線上 —— 一排東西全部對齊會像佈景板。
  // 不能再往前：它的樹冠有 3.4 寬，站到對手手牌那一排（z −4.07）就會蓋住卡。
  { ...BUILDING_ART.banyan, at: [3.2, MAT_EDGE.far + 0.6], yaw: -6 },

  // 花台塞在側排房子與房子的縫裡，順著牆站（±90°）—— 橫著放的話它比縫還寬，
  // 會變成擺在街中間而不是嵌在縫裡。
  { ...BUILDING_ART.planter, at: [MAT_EDGE.left +0.4, LEG_GAP[0]+0.4], yaw: 90 , h: 0.6},
  { ...BUILDING_ART.planter, at: [MAT_EDGE.left +0.4, LEG_GAP[1]+0.5], yaw: 90 , h: 0.6},
  { ...BUILDING_ART.planter, at: [MAT_EDGE.right -0.8, LEG_GAP[0]-0.4], yaw: -90 , h: 0.6},
  { ...BUILDING_ART.planter, at: [MAT_EDGE.right -0.4, LEG_GAP[2]+0.5], yaw: -90 , h: 0.6},

  // 遠排那一道的縫也補一個，橫著放 —— 那一排是正面朝鏡頭的，花圃跟著橫。
  { ...BUILDING_ART.planter, at: [-3.0, MAT_EDGE.far + 0.7], yaw: 0 },

  // 近邊只有花台，沒有房子：ㄇ 的開口在這裡，而且房子站在這裡會夾在鏡頭與手牌之間。
  { ...BUILDING_ART.planter, at: [-4.6, MAT_EDGE.near], yaw: 3 },
  { ...BUILDING_ART.planter, at: [-1.55, MAT_EDGE.near], yaw: 1 },
  { ...BUILDING_ART.planter, at: [1.55, MAT_EDGE.near], yaw: -1 },
  { ...BUILDING_ART.planter, at: [4.6, MAT_EDGE.near], yaw: -3 }
]

// ── 桌面座標 ──────────────────────────────────────────────────────────────
// 招式卡。要讀得到卡上的字，卡本身就得夠大 —— 四張並排會比球場寬，但手牌本來就擺在
// 球場外面那圈廣場上，放得下。
// 厚度是真的卡片的厚度，不是積木 —— 厚了之後骰子停在卡上會明顯歪一邊，而且卡邊的
// 陰影會像一塊磚頭躺在桌上。
const SLAB = { w: 2.2, h: 0.07, d: 1.23 }
// 圓角不能超過最短邊的一半，不然 RoundedBoxGeometry 會自己扭掉。
const CARD_R = Math.min(0.04, SLAB.h * 0.4)
// 角色卡跟招式是同一種長方體 —— 實體上它們就是同一疊卡，差別在卡面印什麼。
const CHARA_CARD = { ...SLAB }
// 手牌不在球場裡 —— 那四張是「還沒打出去的」，擺在自己面前，跟實體玩法一樣。
const HAND_Z = HALF_D + 0.95
// 間距抓得比卡寬再多一點點，四張剛好排滿鏡頭框得到的寬度 —— 再寬出去，最外側兩張的
// 名字就會被螢幕切掉（手牌離鏡頭近，透視會把它放大，比球場邊界更早出框）。
const HAND_X = [-3.5, -1.1725, 1.1725, 3.5]
// 半場是寬扁的，所以同一半裡的東西是左右排開，不是前後疊著：
// 出招槽在左、角色卡在中、骰子在右。對手整組是鏡像（他的左手邊就是我們看到的右邊）。
const MY_SLOT = new THREE.Vector3(-2.6, 0, 1.45)
const FOE_SLOT = new THREE.Vector3(2.6, 0, -1.45)
const MY_CHARA_POS = new THREE.Vector3(0.1, 0, 1.45)
const FOE_CHARA_POS = new THREE.Vector3(-0.1, 0, -1.45)
// 四顆骰子排開來的中心。整排要落在擲骰區裡 —— 有一顆站在牆外的話，物理一開場就把它
// 推出去，上一版那顆站進出招槽的骰子就是這樣來的。
const DICE_ORIGIN = new THREE.Vector3(2.55, 0, 1.5)
const SNAP_RADIUS = 1.3

// 相機要看進去的範圍。桌面物件大致落在 x ±4.4、z -3.6～+5.2 之間，取一顆包得住的球 ——
// 比例一變（手機直的、桌機寬的）就重算距離，不是寫死一個座標。寫死的那版在直式螢幕上
// 左右兩排招式會被切掉，因為 FOV 是垂直的，螢幕一窄水平視角就跟著窄。
// 鏡頭框的是「整個球場 + 自己面前那排手牌」。招式卡上的字要讀得到，那是這個距離唯一
// 的判準 —— 退到連墊子四周的夜市都看得見的話，卡上的字就只剩色塊。
// 半徑抓的是球場的半寬（8.6 / 2 = 4.3）再多一點點，不是整張墊子 —— 墊子四周的夜市
// 本來就是背景，讓它溢出畫面，螢幕才留給球場跟卡片。
// 比剛好框得住再大一點：鏡頭會左右擺，擺到底的時候靠近鏡頭那一側會被放大，剛好框住
// 的東西就會被切掉。留多少跟擺幅成正比 —— 擺幅砍一半，這裡也跟著收回來一些。
const FIT_RADIUS = 4.5
const FIT_TARGET = new THREE.Vector3(0, 0, 0.70)
// 視線方向（從目標往相機），決定俯角。約 48° —— 還看得到卡片與骰子的厚度，但卡面
// 已經接近正對鏡頭，字不會被壓扁。再低下去（更斜）字就開始難讀，那是上一版的問題。
const VIEW_DIR = new THREE.Vector3(0, 0.64, 0.67).normalize()

// 骰子直接在這張桌上擲，不另開畫面 —— 物理世界就長在這個場景裡，桌面本身是地面。
// 規則跟 useDiceRoll3D 一致：重力 -50、四面看不見的牆、速度掉到門檻以下才算停。
const ENERGY_SIZE = 0.62
const CHARA_SIZE = 0.78
// 骰子能跑的範圍：自己那半張**桌布**。球場的白框只是桌布上印的圖案，不是牆 ——
// 滾過底線、滾到邊線外的地磚上，都算數。
//
// 唯一真正的邊界是中線（不能滾到對手那半）與桌布自己的邊。
// 擲骰區。左右兩邊退到房子那一排的內側（MAT_EDGE.inset + 骰子半徑的餘裕），不然骰子
// 會滾進牆腳、從房子中間穿出來 —— 房子是平面，沒有實體擋它。
const DICE_ZONE = {
  get minX() { return MAT_OFFSET.x - MAT.w / 2 + MAT_EDGE.side + 0.5 },
  get maxX() { return MAT_OFFSET.x + MAT.w / 2 - MAT_EDGE.side - 0.5 },
  minZ: 0.15,
  get maxZ() { return MAT_OFFSET.z + MAT.d / 2 - 0.3 }
}

// 骰子真正落在的那一層 —— 一片看不見的底板，蓋在所有卡片之上一點點。
//
// 之前是讓骰子直接跟每張卡的實體相撞，結果停在卡緣的骰子會歪一邊，而歪多少取決於
// 卡片有多厚 —— 等於卡片的厚度在影響點數讀得順不順。改成所有骰子都落在同一個平面上，
// 卡片就完全不參與物理：桌面平不平，跟桌上擺了什麼無關。
const DICE_FLOOR = 0.1

// 握在手上時骰子浮在這個高度。抬高一點點比較像真的把骰子拿起來 —— 太低會看起來像
// 在桌面上推，而且放開之後掉的距離太短，翻不了幾圈。
const HOLD_HEIGHT = 2.5
// BoxGeometry 六個面的法線，順序與材質索引相同（+X, -X, +Y, -Y, +Z, -Z）。
const FACE_NORMALS = [
  new CANNON.Vec3(1, 0, 0), new CANNON.Vec3(-1, 0, 0),
  new CANNON.Vec3(0, 1, 0), new CANNON.Vec3(0, -1, 0),
  new CANNON.Vec3(0, 0, 1), new CANNON.Vec3(0, 0, -1)
]

let world, groundMat, diceMat
let dice = []        // { mesh, body, faceByAxis, die }
let dieDefs = []
let holding = false  // 按著 = 握在手上
let settleAt = 0     // 擲出後開始檢查「停了沒」的時間
// 重擲時被釘住的那幾顆，等這一擲停了要放回去。
let unpinAfterSettle = []
const gather = new THREE.Vector3(2.55, HOLD_HEIGHT, 1.5)

let renderer, scene, camera, raf = null, ro = null
const disposables = []
let slabs = []          // { mesh, home, dragging, placed, lift, target }
// 只能看、不能拖的卡：對手的四張手牌與兩張角色卡。點一下一樣會拿到鏡頭前面。
// 跟 slabs 分開是因為 slabs 是「我可以操作的東西」，這一組不是 —— 混在一起的話
// 拖曳的程式會開始需要到處判斷「這張是不是我的」。
let viewOnly = []       // { mesh, home }
let dragging = null
// 點一下（不是拖）會把卡片拿到鏡頭前面給人看清楚。再點一下（點哪裡都算）收回去。
// 是陣列不是單張：左下角那顆「查看對方招式」會一次攤開四張。
let presented = []
// 對手那四張的參照，給那顆按鈕用。
let foeHandCards = []
const PRESENT_DIST = 4
const PRESENT_GAP = 0.35
// 卡面朝上（+Y），要讓它朝向鏡頭就得把 +Y 轉到鏡頭自己的 +Z（+Z 是鏡頭的「後方」，
// 也就是看的人那一側）。繞 X 軸轉 +90°：Y → (0, cos90, sin90) = +Z。
// 轉 -90° 會送到 -Z，那是鏡頭看出去的方向 —— 結果會看到卡背。
const FACE_CAMERA_Q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2)
const FLAT_Q = new THREE.Quaternion()
const presentPos = new THREE.Vector3()
const presentQ = new THREE.Quaternion()
const presentScale = new THREE.Vector3()

/**
 * 幾張卡要在鏡頭前排成幾欄幾列、每張多大。
 *
 * 倍率是算出來的，不是寫死：直的螢幕水平空間窄得多（可視寬度只有高度的 0.46 倍），
 * 同一個倍率在桌機剛好、在手機上四張就疊在一起。欄數也跟著螢幕方向走 —— 直的排成
 * 一直行，橫的排 2×2。
 */
function presentLayout(n) {
  const cols = n === 1 ? 1 : (camera.aspect >= 1 ? 2 : 1)
  const rows = Math.ceil(n / cols)
  const vh = PRESENT_DIST * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))
  const vw = vh * camera.aspect
  // banner 蓋住畫面上緣，所以可用的高度要扣掉它，整組也跟著往下移半個 banner ——
  // 置中在「整個畫面」的話，上排會有一截躲在 banner 後面。
  const canvasPx = renderer?.domElement?.clientHeight || 1
  const bannerWorld = (bannerPx / canvasPx) * 2 * vh
  const usableH = 2 * vh - bannerWorld
  const scale = Math.min(
    (2 * vw * 0.9 - PRESENT_GAP * (cols - 1)) / (cols * SLAB.w),
    (usableH * 0.9 - PRESENT_GAP * (rows - 1)) / (rows * SLAB.d)
  )
  return { cols, rows, scale, shiftY: -bannerWorld / 2 }
}

// 一張卡這一幀該在哪、朝哪、多大。展示中就排到鏡頭前面，否則回自己的位置躺平。
function aimCard(card, home) {
  const i = presented.indexOf(card)
  if (i === -1) {
    presentPos.copy(home)
    presentQ.copy(FLAT_Q)
    presentScale.setScalar(1)
    return
  }
  const { cols, rows, scale, shiftY } = presentLayout(presented.length)
  const col = i % cols
  const row = Math.floor(i / cols)
  presentPos.set(
    (col - (cols - 1) / 2) * (SLAB.w * scale + PRESENT_GAP),
    ((rows - 1) / 2 - row) * (SLAB.d * scale + PRESENT_GAP) + shiftY,
    -PRESENT_DIST
  ).applyQuaternion(camera.quaternion).add(camera.position)
  presentQ.copy(camera.quaternion).multiply(FACE_CAMERA_Q)
  presentScale.setScalar(scale)
}

// 按下去到放開之間手指移動了多少。小於這個距離算「點一下」，不是拖 ——
// 手指按在螢幕上本來就不可能完全不動，閾值太小會讓每次點擊都變成微幅拖曳。
const TAP_SLOP = 6
let downAt = null
let dragOffset = new THREE.Vector3()
const pointerNDC = new THREE.Vector2()
const raycaster = new THREE.Raycaster()
// 拖曳時把指標投影到這個水平面上，高度就是招式被「拿起來」的高度。
const dragPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.55)
const hit = new THREE.Vector3()

// ── 貼圖：用 canvas 畫，不是去要圖檔 ──────────────────────────────────────
// 卡面美術不進這個專案，所以立牌跟招式方塊一律是色塊加字。原型要看的是版面，不是美術。
function texture(w, h, draw) {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  draw(c.getContext('2d'), w, h)
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 4
  disposables.push(tex)
  return tex
}

// 會等圖片的貼圖：先畫沒有圖的那一版，每張圖到了就重畫一次。卡片一開始就有底色跟
// 字，不會先空一塊再跳出來。
function imageTexture(w, h, urls, draw) {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 4
  disposables.push(tex)

  const loaded = {}
  const paint = () => {
    draw(c.getContext('2d'), w, h, loaded)
    tex.needsUpdate = true
  }
  paint()
  Object.entries(urls).forEach(([key, url]) => {
    const img = new Image()
    img.onload = () => {
      loaded[key] = img
      paint()
    }
    img.src = url
  })
  return tex
}

// 等比填滿，超出的部分裁掉 —— 跟 CSS 的 background-size: cover 一樣。
function drawCover(ctx, img, w, h) {
  const k = Math.max(w / img.width, h / img.height)
  const dw = img.width * k
  const dh = img.height * k
  ctx.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh)
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}

// 招式卡面。排法照 components/MoveCard.vue 來 —— 那張卡在招式機率頁、選招畫面、
// 丟骰畫面都是同一個元件，桌上這張不該長得不一樣。
//
// 它的結構是上下各半：
//   上半 .mc-top     屬性底圖。左邊屬性圖示 + 中文名 + 原文名；右邊費用一排，底下傷害。
//                    有招式效果的話接在下面一行。
//   下半 .mc-bottom   #262420 的深色塊，一列一條角色骰效果：方位圖示 + 敘述。
//
// 白字黑描邊、傷害黑字白描邊，也是照那邊的寫法（style.css 的 .mc-name-big / .mc-dmg）——
// 底圖是照片，沒有描邊的字會被吃掉。
const CARD_DARK = '#262420'

function outlined(ctx, text, x, y, { font, fill, stroke, width, align = 'left' }) {
  ctx.font = font
  ctx.textAlign = align
  ctx.textBaseline = 'middle'
  ctx.lineJoin = 'round'
  ctx.miterLimit = 2
  ctx.strokeStyle = stroke
  ctx.lineWidth = width
  ctx.strokeText(text, x, y)
  ctx.fillStyle = fill
  ctx.fillText(text, x, y)
}

// 放不下就縮字級，不要讓名字跑到費用底下。實體卡也是這樣處理的。
function fitFont(ctx, text, maxWidth, size, weight = 900) {
  let s = size
  ctx.font = `${weight} ${s}px system-ui, sans-serif`
  while (s > 20 && ctx.measureText(text).width > maxWidth) {
    s -= 2
    ctx.font = `${weight} ${s}px system-ui, sans-serif`
  }
  return `${weight} ${s}px system-ui, sans-serif`
}

// 逐字斷行。中文與片假名本來就是一個字一個字排的，沒有空白可以斷 ——
// 用空白斷的話「フレアストーム」只會變成一整行塞不下。
function wrapText(ctx, text, maxWidth) {
  const lines = []
  let line = ''
  for (const ch of text) {
    if (line && ctx.measureText(line + ch).width > maxWidth) {
      lines.push(line)
      line = ch
    } else {
      line += ch
    }
  }
  if (line) lines.push(line)
  return lines
}

// 先換行，換行還是裝不下才縮字 —— 反過來（先縮字）會得到一行很小的字，而那正是原本
// 讀不到的原因。回傳算好的字級與每一行。
function fitWrapped(ctx, text, maxWidth, maxLines, size, minSize, weight = 900) {
  let s = size
  for (;;) {
    ctx.font = `${weight} ${s}px system-ui, sans-serif`
    const lines = wrapText(ctx, text, maxWidth)
    if (lines.length <= maxLines || s <= minSize) {
      return { font: `${weight} ${s}px system-ui, sans-serif`, lines: lines.slice(0, maxLines), size: s }
    }
    s -= 2
  }
}

function moveTexture(mv) {
  const urls = {
    back: asset(`image/BACK/back_${mv.type}.webp`),
    type: asset(`image/ICON/${mv.type}.png`)
  }
  mv.cost.forEach((ty, i) => { urls[`cost${i}`] = asset(`image/ICON/${ty}.png`) })
  const rows = (mv.chara || []).slice(0, 3)
  rows.forEach((ce, r) => {
    ce.orientations.forEach((ori, i) => { urls[`ori${r}_${i}`] = asset(`image/ICON/${ori}.png`) })
  })

  return imageTexture(660, 440, urls, (ctx, w, h, img) => {
    const split = Math.round(h * 0.52)   // 上下各半，上面多一點點給名字

    // ── 上半 ──────────────────────────────────────────────────────────
    ctx.save()
    ctx.beginPath()
    ctx.rect(0, 0, w, split)
    ctx.clip()
    ctx.fillStyle = typeBgColor(mv.type)
    ctx.fillRect(0, 0, w, split)
    if (img.back) drawCover(ctx, img.back, w, split)
    ctx.restore()

    // 右邊先排，左邊的名字才知道能用到哪裡
    const chip = 46
    const costW = mv.cost.length * chip + Math.max(0, mv.cost.length - 1) * 6
    mv.cost.forEach((ty, i) => {
      const x = w - 18 - costW + i * (chip + 6)
      const icon = img[`cost${i}`]
      if (icon) ctx.drawImage(icon, x, 16, chip, chip)
      else {
        ctx.fillStyle = typeChipColor(ty)
        roundRect(ctx, x, 16, chip, chip, 10)
        ctx.fill()
      }
    })
    // 傷害在費用正下方，黑字白描邊 —— 跟卡上一樣，它是唯一不用白字的東西。
    outlined(ctx, String(mv.baseDamage), w - 18, 16 + chip + 46, {
      font: '900 86px system-ui, sans-serif', fill: '#000', stroke: '#fff', width: 9, align: 'right'
    })

    // 左邊：屬性圖示 + 招式名 + 原文名。
    // 名字可以吃兩行 —— 長名字（フレアストーム）以前是一路縮到看不清楚才塞進一行的，
    // 現在是先換行，換行還不夠才縮。
    const icoY = 16
    const ico = 52
    if (img.type) ctx.drawImage(img.type, 16, icoY, ico, ico)
    const nameX = 16 + ico + 10
    const nameMax = w - nameX - costW - 34
    const hasJa = mv.nameJa && mv.nameJa !== mv.name
    const name = fitWrapped(ctx, mv.name, nameMax, 2, 70, 36)
    const lineH = Math.round(name.size * 1.04)
    // 整塊名字（含原文名）在上半的上方垂直置中，所以一行跟兩行都不會偏上或偏下。
    const jaSize = 34
    const blockH = name.lines.length * lineH + (hasJa ? jaSize + 4 : 0)
    let y = Math.max(icoY + ico / 2 - (name.lines.length - 1) * lineH / 2, (split - blockH) / 2 + lineH / 2)
    name.lines.forEach(line => {
      outlined(ctx, line, nameX, y, { font: name.font, fill: '#fff', stroke: '#000', width: 9 })
      y += lineH
    })
    if (hasJa) {
      outlined(ctx, mv.nameJa, nameX, y - lineH / 2 + jaSize * 0.7, {
        font: fitFont(ctx, mv.nameJa, nameMax, jaSize, 700), fill: 'rgba(255,255,255,.92)', stroke: '#000', width: 5
      })
    }
    if (mv.effect) {
      outlined(ctx, mv.effect, 18, split - 24, {
        font: fitFont(ctx, mv.effect, w - 36, 38, 800), fill: '#fff', stroke: '#000', width: 6
      })
    }

    // ── 下半：角色骰的效果 ────────────────────────────────────────────
    ctx.fillStyle = CARD_DARK
    ctx.fillRect(0, split, w, h - split)
    const rowH = (h - split) / Math.max(1, rows.length)
    rows.forEach((ce, r) => {
      const cy = split + rowH * (r + 0.5)
      let x = 18
      const ori = 40
      ce.orientations.forEach((o, i) => {
        const icon = img[`ori${r}_${i}`]
        if (icon) ctx.drawImage(icon, x, cy - ori / 2, ori, ori)
        x += ori + 4
      })
      ctx.fillStyle = '#fff'
      ctx.textAlign = 'left'
      ctx.textBaseline = 'middle'
      ctx.font = fitFont(ctx, ce.text, w - x - 18, 38, 600)
      ctx.fillText(ce.text, x + 8, cy)
    })
  })
}

function charaCardTexture(who) {
  return imageTexture(512, 342, {
    back: asset(`image/BACK/back_${who.type}.webp`),
    art: asset(who.art.replace('/CHARA/', '/CHARA-cut/').replace(/\.[a-z0-9]+$/i, '.webp'))
  }, (ctx, w, h, loaded) => {
    const img = loaded.art
    ctx.fillStyle = typeBgColor(who.type)
    ctx.fillRect(0, 0, w, h)
    if (loaded.back) drawCover(ctx, loaded.back, w, h)
    if (img) {
      // 等比塞進左邊那塊，不裁切 —— 去背圖的留白本來就是構圖的一部分。
      const box = { x: 12, y: 10, w: h * 0.95, h: h - 20 }
      const k = Math.min(box.w / img.width, box.h / img.height)
      const dw = img.width * k
      const dh = img.height * k
      ctx.drawImage(img, box.x + (box.w - dw) / 2, box.y + (box.h - dh) / 2, dw, dh)
    }
    ctx.fillStyle = '#FFFFFF'
    ctx.textBaseline = 'middle'
    ctx.textAlign = 'right'
    ctx.font = '900 54px system-ui, sans-serif'
    ctx.fillText(who.name, w - 22, 62)
    ctx.font = '900 40px system-ui, sans-serif'
    ctx.fillStyle = 'rgba(255,255,255,.8)'
    ctx.fillText(`HP ${who.hpMax}`, w - 22, h - 48)
  })
}

// 畫面最上方那條對戰 banner。自己在左、對手在右，中間 VS —— 格鬥遊戲那套版面。
// 兩條血量從外側往中間縮，所以誰正在輸是用「哪一邊的顏色退得比較多」看的，不是比數字。
//
// 顏色的門檻跟桌上那條血條共用（見 hpColor）：同一個血量在兩個地方不該是兩種顏色。
function hpColor(who) {
  const pct = Math.max(0, who.hp) / who.hpMax
  return pct > 0.5 ? '#AEFF3E' : pct > 0.25 ? '#FBC200' : '#E72148'
}
// 誰在打這一場。角色是誰跟「人」是誰是兩回事 —— banner 上少了這一行，兩邊就只剩寶可夢
// 在對打，看不出是哪兩個人。
//
// 自己這邊讀真的身分（沒登入就是訪客）；對手是寫死的假資料，這一頁沒有對戰狀態，
// 對手不存在。接上線上對戰之後，兩邊都從房間裡的玩家讀。
// 用 fallbackNameplate 組，不是自己拼一個物件：名牌的欄位（頭像、旗子、稱號、勝率、
// 獎牌、代號）是一整組，缺一欄 PlayerBanner 就少畫一塊。這裡只要「形狀對」。
const MY_PLATE = computed(() => fallbackNameplate({
  name: currentIdentity.value.name || t('battle3d.guestTrainer'),
  code: currentIdentity.value.code
}))
// live 時對手是房間裡的另一個人；同機對戰兩邊都是這支手機前的人，所以用訓練家 A/B
// 這組既有的稱呼，跟 2D 版面一致。
const FOE_PLATE = computed(() => props.live
  ? fallbackNameplate({ name: t(`player.trainer${topKey}`), code: null })
  : fallbackNameplate({ name: 'RIVAL', code: 'P000042' }))

const vsSides = computed(() => [
  { key: 'me', who: ME, bench: MY_BENCH, plate: MY_PLATE.value },
  { key: 'foe', who: FOE, bench: FOE_BENCH, plate: FOE_PLATE.value }
].map(s => ({ ...s, pct: Math.max(0, Math.min(1, s.who.hp / s.who.hpMax)) * 100, color: hpColor(s.who) })))

// live：引擎扣血之後，把數字抄到這張桌子的鏡子上，並重畫桌面那條 3D 血條。
// 不是直接綁引擎的玩家物件 —— 它沒有 hpMax、art 這些這張桌子要的欄位（見 ME / FOE）。
if (props.live) {
  watch(
    () => [livePlayer(bottomKey)?.hp, livePlayer(topKey)?.hp, livePlayer(bottomKey)?.maxHp, livePlayer(topKey)?.maxHp],
    ([myHp, foeHp, myMax, foeMax], prev) => {
      // 扣了多少就跳多少。這是畫面上唯一的傷害數字來源 —— 出招前自己先算一個來演的話，
      // 角色骰倒立讓招式失敗、對手掛著減傷、打到弱點，每一條都會讓數字跟真的對不上。
      const [pMy, pFoe] = prev || []
      if (typeof pFoe === 'number' && typeof foeHp === 'number' && foeHp < pFoe) {
        showDamage(toScreen(new THREE.Vector3(FOE_CHARA_POS.x, FX_HEIGHT, FOE_CHARA_POS.z)), pFoe - foeHp)
      }
      if (typeof pMy === 'number' && typeof myHp === 'number' && myHp < pMy) {
        showDamage(toScreen(new THREE.Vector3(MY_CHARA_POS.x, FX_HEIGHT, MY_CHARA_POS.z)), pMy - myHp)
      }
      ME.hp = myHp ?? ME.hp
      FOE.hp = foeHp ?? FOE.hp
      ME.hpMax = myMax ?? ME.hpMax
      FOE.hpMax = foeMax ?? FOE.hpMax
      hpBars.get(ME)?.()
      hpBars.get(FOE)?.()
    },
    // 同步觸發。預設的 post 時機排在這一幀的最後，而扣血跟交棒是同一拍發生的 ——
    // 換手會把整張桌子重建，watcher 還沒輪到就被收掉，傷害數字永遠跳不出來。
    { flush: 'sync' }
  )
}

// 血條會被打掉血，所以要能重畫。texture() 畫一次就完了，這裡自己留著 canvas 跟
// texture，扣血時重畫同一張。
const hpBars = new Map()
function hpTexture(who) {
  const c = document.createElement('canvas')
  c.width = 512
  c.height = 128
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 4
  disposables.push(tex)
  hpBars.set(who, () => {
    paintHp(c.getContext('2d'), c.width, c.height, who)
    tex.needsUpdate = true
  })
  hpBars.get(who)()
  return tex
}

function paintHp(ctx, w, h, who) {
  ctx.clearRect(0, 0, w, h)
  ctx.fillStyle = '#262420'
  roundRect(ctx, 0, 0, w, h, 26)
  ctx.fill()
  const pct = Math.max(0, who.hp) / who.hpMax
  ctx.fillStyle = hpColor(who)
  if (pct > 0) {
    roundRect(ctx, 12, 12, (w - 24) * pct, h - 24, 18)
    ctx.fill()
  }
  ctx.fillStyle = '#FFFFFF'
  ctx.font = '900 56px system-ui, sans-serif'
  ctx.textAlign = 'right'
  ctx.textBaseline = 'middle'
  ctx.fillText(`${Math.max(0, who.hp)} / ${who.hpMax}`, w - 28, h / 2)
}

// 出招槽。墊子上本來就印滿了東西（磚紋、球場線、中圈），只畫一圈細虛線會被吃掉 ——
// 壓一層半透明的暗底，框跟字才有東西襯著。
function slotTexture(label) {
  return texture(512, 342, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h)
    ctx.fillStyle = 'rgba(0,0,0,.32)'
    roundRect(ctx, 8, 8, w - 16, h - 16, 22)
    ctx.fill()
    ctx.strokeStyle = 'rgba(255,255,255,.9)'
    ctx.lineWidth = 9
    ctx.setLineDash([28, 20])
    roundRect(ctx, 8, 8, w - 16, h - 16, 22)
    ctx.stroke()
    ctx.setLineDash([])
    ctx.fillStyle = 'rgba(255,255,255,.92)'
    ctx.font = '900 50px system-ui, sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(label, w / 2, h / 2)
  })
}

// 骰面不自己畫 —— game/diceTextures.js 已經在產真的面（凸/凹/單晶片/雙晶片、角色骰
// 的六個方位），模擬組骰跟對戰用的都是它。這裡拿同一份，桌上躺著的骰子跟等一下擲出去
// 的就是同一顆，不會是兩種長相。
function dieMaterials(faces) {
  return faces.canvases.map(canvas => {
    const tex = new THREE.CanvasTexture(canvas)
    tex.colorSpace = THREE.SRGBColorSpace
    tex.anisotropy = 4
    disposables.push(tex)
    return new THREE.MeshStandardMaterial({ map: tex, roughness: 0.45 })
  })
}

// shadow: true 的那一張要用會受光的材質，不然影子落不上去。其餘的貼花（出招槽、血條）
// 維持 Basic —— 它們是印在墊子上的記號，不該自己有明暗。
function addFlat(tex, x, z, w, d, y = 0.012, shadow = false) {
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(w, d),
    shadow
      ? new THREE.MeshStandardMaterial({ map: tex, roughness: 0.95 })
      : new THREE.MeshBasicMaterial({ map: tex, transparent: true })
  )
  mesh.receiveShadow = shadow
  mesh.rotation.x = -Math.PI / 2
  mesh.position.set(x, y, z)
  scene.add(mesh)
  return mesh
}

function init() {
  const canvas = canvasRef.value
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFSoftShadowMap

  scene = new THREE.Scene()
  // 墊子以外的那一圈就是這個顏色，所以它等於整個畫面的底色 —— 跟首頁同一個 --bg，
  // 從首頁點進來不會換一張底。讀 CSS 變數而不是抄一組 hex，改主題時這裡會跟著動。
  scene.background = new THREE.Color(
    getComputedStyle(document.documentElement).getPropertyValue('--bg').trim() || '#FAFAF6')

  // 要先於場景裡的東西 —— 卡片一邊建一邊往物理世界裡加自己的實體。
  initPhysics()

  camera = new THREE.PerspectiveCamera(60, 1, 0.1, 100)

  scene.add(new THREE.HemisphereLight('#ffffff', '#4a4336', 1.0))
  const key = new THREE.DirectionalLight('#fff4e0', 1.5)
  key.position.set(-4, 10, 6)
  key.castShadow = true
  key.shadow.mapSize.set(1024, 1024)
  key.shadow.camera.left = -8
  key.shadow.camera.right = 8
  key.shadow.camera.top = 8
  key.shadow.camera.bottom = -8
  scene.add(key)

  // 桌面只有場地圖這一張，沒有木板底 —— 墊子以外就是背景色，讓那張圖自己撐場面。
  // 影子仍然要有東西接，所以墊子本身設成 receiveShadow（見下面 addFlat 的 shadow 參數）。

  // 場地墊。球場的線是圖上印的，不是我畫的框 —— 骰子的邊界也對齊那條線。
  // 經過 bundled()：低流量模式下這些是最大的一筆位元組（十二張共 1.7MB），
  // 不接開關的話那個模式等於對這一頁沒作用。
  const matTex = new THREE.TextureLoader().load(bundled(MAT_URL))
  matTex.colorSpace = THREE.SRGBColorSpace
  matTex.anisotropy = 8
  disposables.push(matTex)
  addFlat(matTex, MAT_OFFSET.x, MAT_OFFSET.z, MAT.w, MAT.d, 0.004, true)

  // 出招槽
  addFlat(slotTexture(t('battle3d.slotMine')), MY_SLOT.x, MY_SLOT.z, SLAB.w + 0.3, SLAB.d + 0.3)
  addFlat(slotTexture(t('battle3d.slotFoe')), FOE_SLOT.x, FOE_SLOT.z, SLAB.w + 0.3, SLAB.d + 0.3)

  // 角色卡是平躺在桌上的，跟實體玩法一樣 —— 不是立牌。
  //
  // 對手那張不轉 180°：實體桌上它是對著他自己的，但這裡只有一個人在看螢幕，照實體
  // 擺等於要人把手機轉過來才讀得到對手的卡。兩邊都朝向鏡頭，看的人才讀得完整桌。
  const charaCard = (who, at, flip) => {
    const mesh = new THREE.Mesh(
      new RoundedBoxGeometry(CHARA_CARD.w, CHARA_CARD.h, CHARA_CARD.d, 3, CARD_R),
      Object.assign(
        [0, 1, 2, 3, 4, 5].map(() => new THREE.MeshStandardMaterial({ color: '#1b1a17', roughness: 0.7 })),
        { 2: new THREE.MeshStandardMaterial({ map: charaCardTexture(who), roughness: 0.55 }) }
      )
    )
    const { x, z } = at
    mesh.position.set(x, CHARA_CARD.h / 2, z)
    mesh.rotation.y = flip ? Math.PI : 0
    mesh.castShadow = true
    scene.add(mesh)
    return mesh
  }
  // 角色卡也能點開來看 —— 上面印著血量與弱點，那是對戰中真的會想確認的東西。
  viewOnly.push({ mesh: charaCard(ME, MY_CHARA_POS, false), home: MY_CHARA_POS.clone().setY(CHARA_CARD.h / 2) })
  viewOnly.push({ mesh: charaCard(FOE, FOE_CHARA_POS, false), home: FOE_CHARA_POS.clone().setY(CHARA_CARD.h / 2) })

  // 血條貼在角色卡旁邊，離它近到不用找。
  addFlat(hpTexture(ME), MY_CHARA_POS.x, MY_CHARA_POS.z + CHARA_CARD.d / 2 + 0.28, CHARA_CARD.w, 0.42)
  addFlat(hpTexture(FOE), FOE_CHARA_POS.x, FOE_CHARA_POS.z - CHARA_CARD.d / 2 - 0.28, CHARA_CARD.w, 0.42)

  // 立在桌上的佈景（路燈、石墩）。一張去背圖豎起來，不是模型 —— 鏡頭是固定的，
  // 從這個角度看跟真的立體物件分不出來，成本卻差很多。
  // alphaTest 讓影子跟著輪廓走，不然投下去是一個方塊。
  PROPS.forEach(prop => {
    // 有 logo 的（路燈）要把兩張圖疊起來畫，所以走 canvas；沒有的直接載圖就好。
    //
    // mirrored 是給右半場那幾根用的。那幾根整個網格是 scale.x = -1 鏡像的，旗子才會朝內，
    // 但鏡像是整張貼圖一起翻 —— logo 會跟著變成反的字。所以先在 canvas 上把 logo 反著畫，
    // 網格再翻回來，logo 就是正的。旗子本身左右對稱，翻不翻都一樣。
    const lampTexture = mirrored =>
      imageTexture(prop.img.w, prop.img.h, { art: bundled(prop.url), logo: bundled(logoUrl) }, (ctx, w, h, img) => {
        ctx.clearRect(0, 0, w, h)
        if (img.art) ctx.drawImage(img.art, 0, 0, w, h)
        if (!img.logo) return
        // 等比塞進旗子那塊白底，留一點內距 —— 貼滿會蓋掉人字的斜邊，看起來像補丁。
        const box = {
          x: prop.logo.x0 * w, y: prop.logo.y0 * h,
          w: (prop.logo.x1 - prop.logo.x0) * w, h: (prop.logo.y1 - prop.logo.y0) * h
        }
        const pad = box.w * 0.06
        const k = Math.min((box.w - pad * 2) / img.logo.width, (box.h - pad * 2) / img.logo.height)
        const dw = img.logo.width * k
        const dh = img.logo.height * k
        const dx = box.x + (box.w - dw) / 2
        const dy = box.y + (box.h - dh) / 2
        if (!mirrored) { ctx.drawImage(img.logo, dx, dy, dw, dh); return }
        ctx.save()
        ctx.translate(dx + dw / 2, 0)
        ctx.scale(-1, 1)
        ctx.drawImage(img.logo, -dw / 2, dy, dw, dh)
        ctx.restore()
      })

    // DoubleSide 是因為朝內的那幾根是用 scale.x = -1 鏡像的 —— 鏡像會把正反面翻過來，
    // 單面材質會整個不見。
    const material = mirrored => new THREE.MeshStandardMaterial({
      map: prop.logo
        ? lampTexture(mirrored)
        : (() => {
          const t = new THREE.TextureLoader().load(bundled(prop.url))
          t.colorSpace = THREE.SRGBColorSpace
          disposables.push(t)
          return t
        })(),
      transparent: true, alphaTest: 0.4, roughness: 0.85, side: THREE.DoubleSide
    })
    // 沒有 logo 的（石墩）兩邊長一樣，材質共用一份就夠。
    const mats = prop.logo ? { false: material(false), true: material(true) } : (() => {
      const one = material(false)
      return { false: one, true: one }
    })()
    const w = prop.h * prop.img.w / prop.img.h
    const geo = new THREE.PlaneGeometry(w, prop.h)

    prop.at.forEach(([x, z]) => {
      // 旗子在圖的右半邊，所以右半場那幾根要鏡像，旗面才會朝向場地中央。
      const flip = x > 0
      const mesh = new THREE.Mesh(geo, mats[flip])
      // 底邊貼著桌面，所以中心抬高一半的高度。
      mesh.position.set(x, prop.h / 2, z)
      if (flip) mesh.scale.x = -1
      mesh.castShadow = true
      scene.add(mesh)

      // 骰子會撞到它們 —— 實體只取柱體那一截，不是整張圖的外框（旗子飄在空中，骰子
      // 不該撞到旗子）。
      const offset = (prop.poleX || 0) * w * (flip ? -1 : 1)
      const body = new CANNON.Body({
        mass: 0,
        shape: new CANNON.Box(new CANNON.Vec3(prop.body / 2, prop.h / 2, prop.body / 2)),
        material: groundMat
      })
      body.position.set(x + offset, prop.h / 2, z)
      world.addBody(body)
    })
  })

  // 立起來的建築物。跟路燈一樣是一張去背圖豎著，差別是位置來自墊子圖、每棟各自轉一個角度。
  //
  // 沒有物理實體 —— 擲骰區的牆退到它們內側（見 DICE_ZONE），骰子到不了這一圈。
  BUILDINGS.forEach(b => {
    const tex = new THREE.TextureLoader().load(bundled(b.url))
    tex.colorSpace = THREE.SRGBColorSpace
    // 只取圖裡有畫東西的那一塊。UV 的 y 是從下往上算，所以 offset 要用 1 - y1。
    tex.repeat.set(b.box.x1 - b.box.x0, b.box.y1 - b.box.y0)
    tex.offset.set(b.box.x0, 1 - b.box.y1)
    disposables.push(tex)

    // 寬高比只看裁過的那一塊，不是整張圖。
    const w = b.h * ((b.box.x1 - b.box.x0) * b.img.w) / ((b.box.y1 - b.box.y0) * b.img.h)
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(w, b.h),
      new THREE.MeshStandardMaterial({
        map: tex, transparent: true, alphaTest: 0.4, roughness: 0.9, side: THREE.DoubleSide
      })
    )
    const [x, z] = b.at
    mesh.position.set(x, b.h / 2, z)   // 底邊貼著桌面
    mesh.rotation.y = THREE.MathUtils.degToRad(b.yaw)
    mesh.castShadow = true
    scene.add(mesh)
  })

  // 對手的手牌。擺著給人看而已，不能拖 —— 這個原型只做自己這一邊的操作。
  // 跟角色卡同一個理由，不轉 180°：卡面朝向看螢幕的人，不是朝向桌子對面那個座位。
  FOE_HAND.forEach((mv, i) => {
    const mesh = new THREE.Mesh(
      new RoundedBoxGeometry(SLAB.w, SLAB.h, SLAB.d, 3, CARD_R),
      Object.assign(
        [0, 1, 2, 3, 4, 5].map(() => new THREE.MeshStandardMaterial({ color: '#1b1a17', roughness: 0.7 })),
        { 2: new THREE.MeshStandardMaterial({ map: moveTexture(mv), roughness: 0.55 }) }
      )
    )
    mesh.position.set(-HAND_X[i], SLAB.h / 2, -HAND_Z)
    mesh.castShadow = true
    scene.add(mesh)
    // 同一個物件進兩個陣列，不是各建一個 —— 展示用 indexOf 比對參照，兩份的話永遠對不上。
    const card = { mesh, home: mesh.position.clone() }
    viewOnly.push(card)
    foeHandCards.push(card)
  })

  // 骰子：3 顆能量骰 + 1 顆角色骰。面是非同步建的（要載入屬性圖示），這一頁其餘部分
  // 不必等它。
  buildDice()
  buildFoeProps()

  // 手上的四張招式。
  slabs = MOVES.map((mv, i) => {
    const mesh = new THREE.Mesh(
      new RoundedBoxGeometry(SLAB.w, SLAB.h, SLAB.d, 3, CARD_R),
      [0, 1, 3, 4, 5].reduce((mats, idx) => {
        mats[idx] = new THREE.MeshStandardMaterial({ color: '#1b1a17', roughness: 0.7 })
        return mats
      }, Object.assign([], { 2: new THREE.MeshStandardMaterial({ map: moveTexture(mv), roughness: 0.55 }) }))
    )
    mesh.position.set(HAND_X[i], SLAB.h / 2, HAND_Z)
    mesh.castShadow = true
    scene.add(mesh)
    const home = mesh.position.clone()
    return { mv, mesh, home, target: home.clone(), placed: false }
  })

  paintMoveStates()
  // 手牌都排好了才同步：從 2D 切過來時這一回合可能已經選好招，那張卡要直接在槽上。
  // 擺在 buildDice 旁邊不行 —— slabs 是再下面才建的，那時這裡還是空的。
  syncPlacedFromEngine()

  ro = new ResizeObserver(resize)
  ro.observe(canvas.parentElement)
  resize()
  animate()
}

function initPhysics() {
  world = new CANNON.World({ gravity: new CANNON.Vec3(0, -50, 0) })
  world.broadphase = new CANNON.SAPBroadphase(world)
  world.allowSleep = true

  groundMat = new CANNON.Material('ground')
  diceMat = new CANNON.Material('dice')
  world.addContactMaterial(new CANNON.ContactMaterial(groundMat, diceMat, { friction: 0.4, restitution: 0.55 }))
  world.addContactMaterial(new CANNON.ContactMaterial(diceMat, diceMat, { friction: 0.3, restitution: 0.7 }))

  // 桌面本身就是地面，沒有另外一個骰盤 —— 只是抬高到卡片之上，見 DICE_FLOOR。
  const ground = new CANNON.Body({ mass: 0, shape: new CANNON.Plane(), material: groundMat })
  ground.quaternion.setFromEuler(-Math.PI / 2, 0, 0)
  ground.position.y = DICE_FLOOR
  world.addBody(ground)

  const walls = [
    { pos: [DICE_ZONE.maxX, 3, 0], rot: [0, -Math.PI / 2, 0] },
    { pos: [DICE_ZONE.minX, 3, 0], rot: [0, Math.PI / 2, 0] },
    { pos: [0, 3, DICE_ZONE.maxZ], rot: [0, Math.PI, 0] },
    { pos: [0, 3, DICE_ZONE.minZ], rot: [0, 0, 0] }
  ]
  walls.forEach(({ pos, rot }) => {
    const body = new CANNON.Body({ mass: 0, shape: new CANNON.Plane(), material: groundMat })
    body.position.set(...pos)
    body.quaternion.setFromEuler(...rot)
    world.addBody(body)
  })
}

// Demo 用的純屬骰：火火火 + 雙火 + 雙火 + 一面任意，水的同理。雙火就是兩半都火，
// 擲到那一面一次拿兩顆。
//
// 這是 demo 的骰子，不是實體湊得出來的組合（凹面本來就沒有火或水，雙晶片也是兩種
// 不同屬性）—— 這裡要的是「純屬骰擲起來是什麼感覺」，不是零件表對不對得上。
function singleTypeDie(type, anyFace) {
  return {
    convexType: type,
    concaveType: anyFace,
    singleSlots: [{ kind: 'single', type }, { kind: 'single', type }],
    dualSlots: [
      { kind: 'dual', types: [type, type] },
      { kind: 'dual', types: [type, type] }
    ]
  }
}
const fireDie = () => singleTypeDie('ほのお', 'かくとう')
const waterDie = () => singleTypeDie('みず', 'ちょう')

// 把桌上現有的骰子收掉。重建之前要先清，不然換招式時會越疊越多。
function clearDice() {
  dice.forEach(({ mesh, body }) => {
    scene?.remove(mesh)
    mesh.geometry.dispose()
    mesh.material.forEach(m => { m.map?.dispose(); m.dispose() })
    if (body) world?.removeBody(body)
  })
  dice = []
}

/**
 * 這一擲桌上該有哪幾顆骰子。
 *
 * 隨出的招式而變，所以不是建一次就算了：
 *   進化招 —— 角色骰 + 進化骰，沒有能量骰。進化不用付費用，擲了也沒有人會去讀那幾顆，
 *             只是在桌上多放三顆沒有意義的骰子，還讓人以為這一招要付錢。
 *   一般招 —— 這一擲真的要丟的那幾顆能量骰（扣掉玩家指定不擲的）+ 角色骰。
 *
 * 實體骰模式整桌都不放：骰子在真的桌上，這裡再放一組擲得動的，等於請玩家擲兩次
 * 然後自己決定要信哪一次。
 */
async function buildDice() {
  const { buildEnergyDieFaces, buildCharaDieFaces, buildEvolveDieFaces } = await import('../../game/diceTextures')
  clearDice()
  if (props.live && !turn.appRollsDice.value) return

  const charaOnly = props.live && !!turn.state.charaThrowTask
  const evolving = props.live && turn.withEvolveDie.value
  // 挑「不擲哪幾顆」的時候，桌上要擺得出全部可用的那幾顆 —— 不然會變成「程式先替你
  // 挑好前幾顆擺上桌，你挑的卻是另一組」，挑到沒上桌的那顆時畫面完全不動。
  const picking = props.live && turn.choosingDice.value
  dieDefs = (evolving || charaOnly)
    ? []
    : props.live
      ? (picking ? turn.availableDice.value : turn.diceForThrow(turn.availableDice.value))
      : [fireDie(), fireDie(), fireDie()]

  const [energy, chara] = await Promise.all([
    Promise.all(dieDefs.map(buildEnergyDieFaces)),
    buildCharaDieFaces()
  ])
  // 元件在這之前被收掉就什麼都不做：面是非同步來的，回來時場景可能已經 dispose 了。
  if (!scene || !world) return

  // 排在同一列上，數量不固定所以位置是算出來的 —— 寫死 -1.5 起算的話，少擲一顆時
  // 整列會偏到桌子一邊去。
  const row = [
    ...dieDefs.map((die, i) => ({ faces: energy[i], size: ENERGY_SIZE, die, kind: 'energy' })),
    { faces: chara, size: CHARA_SIZE, die: null, kind: 'chara' }
  ]
  if (evolving) row.push({ faces: await buildEvolveDieFaces(), size: CHARA_SIZE, die: null, kind: 'evolve' })
  if (!scene || !world) return
  row.forEach((d, i) => addDie(
    d.faces, d.size,
    DICE_ORIGIN.x + (i - (row.length - 1) / 2) * 0.72, DICE_ORIGIN.z,
    d.die, d.kind
  ))

}

// 對手的骰子：擺著而已，沒有物理 —— 看不見的牆只圍住自己這半，對手那幾顆若也是
// 剛體，會被牆推回來。
//
// 只建一次，跟 buildDice 分開：它們不在 dice 裡，clearDice 收不掉，留在那邊的話
// 每換一次招式就會在對面多疊一組。
async function buildFoeProps() {
  const { buildEnergyDieFaces, buildCharaDieFaces } = await import('../../game/diceTextures')
  const foeDefs = props.live
    ? ((livePlayer(topKey)?.energyDice || []).slice(0, 3))
    : [waterDie(), waterDie(), waterDie()]
  const [foeEnergy, foeChara] = await Promise.all([
    Promise.all(foeDefs.map(buildEnergyDieFaces)),
    buildCharaDieFaces()
  ])
  if (!scene) return
  foeEnergy.forEach((faces, i) => addProp(faces, ENERGY_SIZE, -(DICE_ORIGIN.x + (i - 1.5) * 0.72), -DICE_ORIGIN.z))
  addProp(foeChara, CHARA_SIZE, -(DICE_ORIGIN.x + 1.5 * 0.72), -DICE_ORIGIN.z)
}

// 一顆骰子 = 看得見的方塊 + 物理身體，兩者在 animate() 裡每幀對齊。
function addDie(faces, size, x, z, die, kind = 'energy') {
  const mesh = new THREE.Mesh(new RoundedBoxGeometry(size, size, size, 3, size * 0.12), dieMaterials(faces))
  mesh.castShadow = true
  mesh.receiveShadow = true
  scene.add(mesh)

  const body = new CANNON.Body({
    mass: 1,
    shape: new CANNON.Box(new CANNON.Vec3(size / 2, size / 2, size / 2)),
    material: diceMat
  })
  body.position.set(x, DICE_FLOOR + size / 2, z)
  body.quaternion.setFromEuler(Math.random() * Math.PI * 2, Math.random() * Math.PI * 2, Math.random() * Math.PI * 2)
  world.addBody(body)

  dice.push({ mesh, body, faceByAxis: faces.faceByAxis, die, kind })
}

// 擺著看的骰子：有方塊沒有剛體。轉角固定在 90° 的倍數上，所以一定有一面朝上，
// 不會歪歪地卡在那裡。
function addProp(faces, size, x, z) {
  const mesh = new THREE.Mesh(new RoundedBoxGeometry(size, size, size, 3, size * 0.12), dieMaterials(faces))
  const q = i => Math.floor(Math.random() * 4) * Math.PI / 2
  mesh.rotation.set(q(), q(), q())
  mesh.position.set(x, DICE_FLOOR + size / 2, z)
  mesh.castShadow = true
  scene.add(mesh)
}

// 朝上的那一面。六個面的法線轉到世界座標，y 最大的那個就是。
function topFaceOf(body) {
  let best = 0
  let bestY = -Infinity
  FACE_NORMALS.forEach((n, i) => {
    const y = body.quaternion.vmult(n).y
    if (y > bestY) { bestY = y; best = i }
  })
  return best
}

function allSettled() {
  return dice.every(({ body }) => body.velocity.length() < 0.08 && body.angularVelocity.length() < 0.08)
}

// 讀出結果：能量骰看那一面是什麼晶片（可能兩顆），角色骰看方位。
function readResult() {
  const energy = []
  let chara = ''
  let evolve = null
  dice.forEach(({ body, faceByAxis, die, kind }) => {
    const key = faceByAxis[topFaceOf(body)]
    if (kind === 'energy') energy.push(...faceTypes(die, key))
    else if (kind === 'evolve') evolve = key
    else chara = key
  })
  return { energy, chara, evolve }
}

// 場景會慢慢地左右擺，像展示架上的東西轉給你看。
//
// 轉的是鏡頭不是場景：場景一轉，光跟影子也跟著轉，看起來會像整張桌子在歪；鏡頭繞著
// 同一個中心走，光是固定的，立起來的東西才有「繞過去看」的感覺。
const SWING = THREE.MathUtils.degToRad(7)    // 單邊 7°，來回掃過 14°
const SWING_PERIOD = 44                       // 秒。一來一回要夠慢，慢到不會有人盯著它看
const Y_AXIS = new THREE.Vector3(0, 1, 0)
const swingDir = new THREE.Vector3()
let camDist = 10
let swingT = 0

const TOP_DIR = new THREE.Vector3(0, 1, 0.0015).normalize()   // 角度，見下面說明
// ── 俯視（左下角那顆按鈕）的三個參數。斜角那組在 356～360 行，兩套各自獨立。 ──
//
// 角度。z 不要設成 0：視線跟鏡頭的 up 向量平行時 lookAt 算不出朝向，畫面會隨機翻。
// 0.0015 是「幾乎垂直但有定義」的最小值；加大會帶一點後仰（0.2 左右就看得出傾角）。
const TOP_FIT_TARGET = new THREE.Vector3(0, 0, -0.5)     // 對準哪裡：z 正→自己這邊，負→對手那邊
const TOP_FIT_RADIUS = 5.5                            // 遠近：加大→退遠、東西變小
const topDown = ref(false)
// 「查看對方招式」是個會停在狀態的開關，所以按鈕要跟著亮。展示本身存在 presented，
// 這個 ref 只負責按鈕的樣子 —— 點畫面收起來時要一起歸零（見 onPointerDown）。
const foeHandOpen = ref(false)
function toggleFoeHand() {
  foeHandOpen.value = !foeHandOpen.value
  presented = foeHandOpen.value ? [...foeHandCards] : []
}
// 現在實際用的視角，每一幀往目標靠一點 —— 直接切換會像跳接，看不出鏡頭去了哪裡。
const viewDir = VIEW_DIR.clone()

// 鏡頭的目標點與距離也跟著視角走，跟 viewDir 用同一個 lerp 的節奏 —— 三者不同步的話，
// 切換過程中會看到畫面先飄到一邊再拉回來。
const camTarget = FIT_TARGET.clone()
let camRadius = FIT_RADIUS

function placeCamera() {
  const toTop = topDown.value
  viewDir.lerp(toTop ? TOP_DIR : VIEW_DIR, 0.12).normalize()
  camTarget.lerp(toTop ? TOP_FIT_TARGET : FIT_TARGET, 0.12)
  camRadius += ((toTop ? TOP_FIT_RADIUS : FIT_RADIUS) - camRadius) * 0.12
  // 俯視時不擺動：正上方看的是版面，擺動只會讓整張桌子在轉。
  const a = toTop ? 0 : Math.sin((swingT / SWING_PERIOD) * Math.PI * 2) * SWING
  swingDir.copy(viewDir).applyAxisAngle(Y_AXIS, a)
  camera.position.copy(camTarget).addScaledVector(swingDir, camDist * (camRadius / FIT_RADIUS))
  camera.lookAt(camTarget)
}

function resize() {
  const el = canvasRef.value?.parentElement
  if (!el || !renderer) return
  const w = el.clientWidth
  const h = el.clientHeight
  if (!w || !h) return
  renderer.setSize(w, h, false)
  camera.aspect = w / h
  // 水平半視角是垂直的那個乘上比例。窄螢幕時水平才是限制的那一邊，所以取兩者裡小的。
  const vHalf = THREE.MathUtils.degToRad(camera.fov / 2)
  const hHalf = Math.atan(Math.tan(vHalf) * camera.aspect)
  camDist = FIT_RADIUS / Math.sin(Math.min(vHalf, hHalf))
  placeCamera()
  camera.updateProjectionMatrix()
}

let lastFrame = 0
function animate(now = performance.now()) {
  raf = requestAnimationFrame(animate)
  const dt = Math.min(0.05, (now - lastFrame) / 1000 || 0.016)
  lastFrame = now

  // 拖卡片的時候不轉：卡要放進出招槽那個框裡，轉動會讓目標在指標底下一直移動，變成
  // 在追一個會跑的東西。
  //
  // 搖骰子的時候照轉。骰子不用對準任何框 —— 握著只是為了甩出去，底下那一格飄一點點
  // 不影響結果，而擺動停住反而會讓「握著的那幾秒」看起來像畫面卡住了。
  //
  // 時間只在不拖卡片時累加，所以放手之後是從原本的相位接著走，不會跳一下。
  if (!dragging && !reduceMotion) swingT += dt
  placeCamera()

  // 位置一律用 lerp 追 target，所以放下去是滑過去的，不是瞬移。
  // 展示中的卡改追鏡頭前面那個格子 —— 鏡頭會擺動，所以每一幀都要重算，不能只算一次。
  const settle = card => {
    card.mesh.position.lerp(presentPos, 0.22)
    card.mesh.quaternion.slerp(presentQ, 0.22)
    card.mesh.scale.lerp(presentScale, 0.22)
  }
  slabs.forEach(s => {
    if (s === dragging) return
    aimCard(s, s.target)
    settle(s)
  })
  viewOnly.forEach(c => {
    aimCard(c, c.home)
    settle(c)
  })

  if (world) {
    // 握著的時候骰子跟著手走：直接把身體搬到手的位置附近，再給一點亂數抖動 ——
    // 看起來就是握在手心裡搖，而不是四顆方塊黏在一個點上。
    if (holding) {
      const held = diceToThrow()
      held.forEach(({ body }, i) => {
        const a = (i / held.length) * Math.PI * 2 + now * 0.004
        body.wakeUp()
        body.position.set(
          gather.x + Math.cos(a) * 0.3,
          gather.y + Math.sin(now * 0.01 + i) * 0.1,
          gather.z + Math.sin(a) * 0.3
        )
        body.velocity.setZero()
        body.angularVelocity.set((Math.random() - 0.5) * 10, (Math.random() - 0.5) * 10, (Math.random() - 0.5) * 10)
      })
    }
    world.step(1 / 60, dt, 3)
    dice.forEach(({ mesh, body }) => {
      mesh.position.copy(body.position)
      mesh.quaternion.copy(body.quaternion)
    })
    // 擲出之後等它停。settleAt 是「從這個時間點之後才開始問停了沒」—— 剛離手的那
    // 幾幀速度還沒上來，太早問會立刻判定成停住。
    if (settleAt && now > settleAt && allSettled()) {
      settleAt = 0
      const r = readResult()
      rolled.value = r
      picked.value = null
      // 新的一擲，上一次關掉的狀態不該跟著延續。
      resultClosed.value = false
      // 釘住的那幾顆放回去，不然下一擲它們也飛不動。
      unpinAfterSettle.forEach(({ body }) => { body.mass = 1; body.updateMassProperties() })
      unpinAfterSettle = []
      // live：這一擲是真的。補擲角色骰的那幾輪只回報那一面，其餘才是整擲的結果。
      if (props.live) {
        if (turn.state.charaThrowTask) {
          turn.battle.submitCharaThrowResult(r.chara, transformsOf(dice))
        } else {
          writeRollToEngine(r)
        }
      }
    }
  }

  if (fxSprites.length) {
    fxSprites.forEach(e => {
      if (e.update) e.update()
      stepFx(e, dt)
    })
    const done = fxSprites.filter(e => e.done)
    if (done.length) {
      done.forEach(removeFx)
      fxSprites = fxSprites.filter(e => !e.done)
    }
  }

  renderer.render(scene, camera)
}

// ── 指標 ──────────────────────────────────────────────────────────────────
function setNDC(e) {
  const r = canvasRef.value.getBoundingClientRect()
  pointerNDC.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1)
  raycaster.setFromCamera(pointerNDC, camera)
}

// 擲出來的能量付不付得起這一招。先扣掉有指定屬性的那幾顆，剩下的才拿去抵無色 ——
// 反過來做（先抵無色）會把唯一一顆火花在無色上，然後說火不夠。
function paysCost(cost, energy) {
  const pool = [...energy]
  for (const c of cost.filter(c => c !== '無色')) {
    const i = pool.indexOf(c)
    if (i === -1) return false
    pool.splice(i, 1)
  }
  return pool.length >= cost.filter(c => c === '無色').length
}

// live 的時候這些問題引擎已經答過了（useDiceTurn）—— 再算一次就是兩份規則。
const canPay = computed(() => {
  if (props.live) return turn.canSucceed.value
  return !!playedMove.value && !!rolled.value && paysCost(playedMove.value.cost, rolled.value.energy)
})

// 角色骰那幾條效果，哪一條的方位被擲中了。沒擲中的照樣列出來但不能選 ——
// 看得到自己差在哪一面，跟現在的出招畫面一樣。
const charaChoices = computed(() => (playedMove.value?.chara || []).map(ce => ({
  ce,
  ok: props.live ? turn.charaAvailable(ce) : (canPay.value && ce.orientations.includes(rolled.value?.chara))
})))

// 角色骰停在有效果的那一面，那條效果就一定要生效 —— 骰子已經那樣躺著了，「成功但不加成」
// 這個結果這一擲根本不存在，所以要把它關掉。真的出招畫面（DiceOverlay.vue 的
// successOnlyDisabled）也是這樣判，差別只在那邊限線上對戰才開：實體桌上角色骰是人自己讀的。
const charaForced = computed(() =>
  props.live ? turn.successOnlyDisabled.value : charaChoices.value.some(c => c.ok))

// 把 #RRGGBB 轉成帶透明度的 rgba。對整個元素下 opacity 會連裡面的字跟圖示一起淡掉，
// 這裡要淡的只有底色。
function withAlpha(hex, a) {
  const h = String(hex).replace('#', '')
  const full = h.length === 3 ? h.split('').map(c => c + c).join('') : h
  const n = parseInt(full, 16)
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`
}

// ── 招式特效 ──────────────────────────────────────────────────────────────
//
// 素材是 PVFX Foundry（CC0），放在 public/image/vfx/<家族>/<名稱>/。每個特效是一張
// 橫向等寬的 sprite sheet 加一份 manifest（每一格的位置與停留毫秒）。播放就是照時間
// 換 UV offset —— 不需要動畫庫。
//
// 哪一招配哪個特效由 game/moveVfx.js 決定，這裡只管怎麼播。
const fxCache = new Map()
async function loadFx(path) {
  if (!fxCache.has(path)) {
    fxCache.set(path, (async () => {
      const base = asset(`image/vfx/${path}`)
      const manifest = await (await fetch(`${base}/manifest.json`)).json()
      const tex = await new THREE.TextureLoader().loadAsync(`${base}/sprite-sheet.png`)
      tex.colorSpace = THREE.SRGBColorSpace
      // 像素圖：放大要用最近鄰，不然會糊成一團。
      tex.magFilter = THREE.NearestFilter
      tex.minFilter = THREE.NearestFilter
      const [fw, fh] = manifest.source_size
      const cols = Math.max(1, Math.round(tex.image.width / fw))
      return { manifest, tex, fw, fh, cols, total: manifest.frames.reduce((a, f) => a + f.ms, 0) }
    })())
  }
  return fxCache.get(path)
}

// 播放中的特效。每一幀在 animate() 裡推進。
let fxSprites = []

// 特效一律面向鏡頭 —— 它們是 2D 圖，從側面看會變成一條線。roll 是繞著視線轉，
// 用來讓飛行物的頭朝著飛行方向。
function faceCamera(mesh, roll = 0) {
  mesh.quaternion.copy(camera.quaternion)
  if (roll) mesh.rotateZ(roll)
}

const FX_SCALE = 2.6   // 一個 sprite 像素換算成多少 world unit 的倒數（數字越大特效越小）
// 播放速度倍率。1 是素材原本的節奏；調慢可以看清楚每一格在幹嘛。
const FX_SPEED = 1

function spawnFx(fx, pos, { roll = 0, scale = 1 } = {}) {
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(fx.fw / (FX_SCALE * 16) * scale, fx.fh / (FX_SCALE * 16) * scale),
    new THREE.MeshBasicMaterial({
      map: fx.tex.clone(), transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending
    })
  )
  // clone() 之後每個實體有自己的 offset，同一個特效可以同時播好幾個。
  mesh.material.map.needsUpdate = true
  mesh.material.map.repeat.set(fx.fw / fx.tex.image.width, fx.fh / fx.tex.image.height)
  mesh.position.copy(pos)
  mesh.renderOrder = 10
  faceCamera(mesh, roll)
  scene.add(mesh)
  const entry = { mesh, fx, t: 0, roll, done: false }
  fxSprites.push(entry)
  return entry
}

function stepFx(entry, dt) {
  entry.t += dt * 1000 * FX_SPEED
  const frames = entry.fx.manifest.frames
  let acc = 0
  let i = frames.length - 1
  for (let k = 0; k < frames.length; k += 1) {
    acc += frames[k].ms
    if (entry.t < acc) { i = k; break }
  }
  if (entry.t >= entry.fx.total) {
    // loop 的（飛行中的那一段）要一直播到被收走為止；一次性的播完就結束。
    if (entry.fx.manifest.loop_mode === 'loop' && entry.keepLooping) entry.t %= entry.fx.total
    else entry.done = true
  }
  const f = frames[i]
  const map = entry.mesh.material.map
  map.offset.set(f.x / entry.fx.tex.image.width, 1 - (f.y + f.h) / entry.fx.tex.image.height)
  faceCamera(entry.mesh, entry.roll)
}

function removeFx(entry) {
  scene.remove(entry.mesh)
  entry.mesh.geometry.dispose()
  entry.mesh.material.map.dispose()
  entry.mesh.material.dispose()
}

const wait = ms => new Promise(r => setTimeout(r, ms))

// 把世界座標投影到畫面上，給傷害數字定位用。
const projected = new THREE.Vector3()
function toScreen(pos) {
  const el = canvasRef.value
  if (!el) return { x: 0, y: 0 }
  projected.copy(pos).project(camera)
  const r = el.getBoundingClientRect()
  return {
    x: r.left + (projected.x * 0.5 + 0.5) * r.width,
    y: r.top + (-projected.y * 0.5 + 0.5) * r.height
  }
}

// 飛行物從出手的卡飛到被打的卡，中間那段要知道在畫面上是往哪個方向飛 ——
// 圖是朝右畫的，所以要繞視線轉到那個角度。
function screenRoll(from, to) {
  const a = toScreen(from)
  const b = toScreen(to)
  return -Math.atan2(b.y - a.y, b.x - a.x)
}

const FX_HEIGHT = 0.45   // 特效浮在卡面上方多少，不然會被卡片蓋住

/**
 * 演出這一招。
 *
 * damage 給 null 表示「數字不由這裡跳」—— live 模式下由血量 watcher 看引擎真的扣了
 * 多少才跳，演出跟數字分開。
 */
async function playMoveVfx(mv, damage) {
  const spec = moveVfx(mv)
  const self = new THREE.Vector3(MY_CHARA_POS.x, FX_HEIGHT, MY_CHARA_POS.z)
  const foe = new THREE.Vector3(FOE_CHARA_POS.x, FX_HEIGHT, FOE_CHARA_POS.z)
  const target = spec.shape === 'self' ? self : foe

  if (spec.shape === 'bolt' && spec.flight) {
    const flight = await loadFx(spec.flight)
    const roll = screenRoll(self, foe)
    const e = spawnFx(flight, self, { roll })
    e.keepLooping = true
    const FLY_MS = 480 / FX_SPEED
    const t0 = performance.now()
    // 飛行途中位置自己插值 —— 不接物理，這是演出不是模擬。
    e.update = () => {
      const k = Math.min(1, (performance.now() - t0) / FLY_MS)
      e.mesh.position.lerpVectors(self, foe, k)
      if (k >= 1) e.done = true
    }
    await wait(FLY_MS)
  }

  if (spec.shape === 'beam') {
    // 光線拉成一條從自己連到對方：長度就是兩張卡的距離。
    const beam = await loadFx(spec.impact)
    const mid = self.clone().lerp(foe, 0.5)
    const e = spawnFx(beam, mid, { roll: screenRoll(self, foe), scale: 1 })
    e.mesh.scale.x = self.distanceTo(foe) / (beam.fw / (FX_SCALE * 16))
    await wait(beam.total / FX_SPEED)
  } else {
    const hit = await loadFx(spec.impact)
    spawnFx(hit, target, { scale: spec.shape === 'aoe' ? 1.6 : 1.1 })
    await wait(Math.min(700, hit.total) / FX_SPEED)
  }

  if (damage > 0) showDamage(toScreen(foe), damage)
}

// 傷害數字用 DOM 畫，不是 3D —— 字要銳利，而且它屬於介面不屬於桌面。
const damageHits = ref([])
let damageId = 0
function showDamage(at, amount) {
  const id = ++damageId
  damageHits.value = [...damageHits.value, { id, x: at.x, y: at.y, amount }]
  setTimeout(() => {
    damageHits.value = damageHits.value.filter(d => d.id !== id)
  }, 1100)
}

// 這一擲算出來打幾點。角色骰的加成讀的是效果型別，不是文字 —— 文字會翻譯，型別不會。
function damageOf(result) {
  if (!playedMove.value || result.kind === 'fail') return 0
  const base = playedMove.value.baseDamage || 0
  if (result.kind !== 'chara' || !result.ce) return base
  const type = String(result.ce.type || '')
  if (type.includes('MOVE_FAILS')) return 0
  if (type.startsWith('DAMAGE_EXTRA')) return base + (result.ce.value || 0)
  return base
}

// live：把桌上停下來的骰子寫進引擎。
//
// 每顆骰子擲出什麼屬性（energyDieTypes）也要一起帶 —— 結算時有效果會問「第幾顆骰子
// 是什麼」，只給攤平的總表答不出來。
/** 骰子停下來的位置與姿勢。連線對戰的另一邊用它重播同一擲。 */
function transformsOf(list) {
  return list.map(d => ({
    p: [d.body.position.x, d.body.position.y, d.body.position.z],
    q: [d.body.quaternion.x, d.body.quaternion.y, d.body.quaternion.z, d.body.quaternion.w]
  }))
}

async function writeRollToEngine(r) {
  const { canPayCost } = await import('../../game/energyPayment')
  const perDie = dice.filter(d => d.kind === 'energy').map(d => faceTypes(d.die, d.faceByAxis[topFaceOf(d.body)]))
  const transforms = transformsOf(dice)
  // 進化招不用能量，所以它永遠付得起 —— canPayCost 對空費用本來就回 true，但寫明
  // 比較不會有人以為少擲了什麼。進化骰那一面要一起帶，SPECIAL_EVOLVE 讀的就是它。
  const wasReroll = turn.state.phase === 'rerollThrow'
  turn.battle.setDiceRollResult(
    r.chara, r.energy, canPayCost(r.energy, turn.mv.value.cost),
    transforms, perDie, r.evolve
  )
  // 重擲擲完了就把請求收掉 —— 不收的話回合停在 rerollThrow，誰都不能再動。
  if (wasReroll) turn.battle.clearDiceRerollRequest()
}

// 什麼時候問「這一擲算什麼」。
//
// 虛擬骰：等桌上的骰子停下來 —— 結果已經擲出來了，面板只是讓人確認讀到的是哪一條。
// 實體骰：招式一放上槽就問 —— 骰子在真的桌上，app 永遠等不到它停，再等下去就是
//         卡在空桌子前面。
// 這一擲要擱著不擲的那幾顆。效果把能量骰拿走時（diceCount 為負）由玩家自己挑 ——
// 三顆通常組得不一樣，「少一顆」是個真的選擇，替他挑等於替他決定這一擲打不打得成。
//
// 只有 live 有這回事：預覽沒有效果，也就沒有被拿走的骰子。
// 桌上該有哪幾顆骰子的簽章。招式換了（一般招 ↔ 進化招）、要擲幾顆變了、玩家挑了
// 不同的骰子，桌面都要跟著換 —— 盯著這個字串比各自 watch 三件事少漏一件。
const diceSignature = computed(() => {
  if (!props.live) return 'preview'
  if (!turn.appRollsDice.value) return 'physical'
  if (!turn.mv.value) return 'none'
  // 補擲角色骰的那幾輪：桌上只留那一顆，其餘收起來 —— 這一擲讀的只有它。
  if (turn.state.charaThrowTask) return 'charaTask'
  if (turn.withEvolveDie.value) return 'evolve'
  // 還在挑哪幾顆不擲：桌上擺全部（看得到自己在挑什麼）。挑完才收成這一擲要丟的那幾顆。
  if (turn.choosingDice.value) return `all:${turn.availableDice.value.length}`
  return `e:${turn.energyCount.value}:${[...turn.dropped.value].sort().join(',')}`
})

// 桌上該有哪幾顆變了就重建。第一次在 init 裡建（那時 scene 才存在），
// 所以這裡不用 immediate。
watch(diceSignature, () => { buildDice() })

/**
 * live：出招槽上擺的是哪一張，由引擎說了算。
 *
 * 不只是拖曳的結果 —— 從 2D 版面切過來時，這一回合可能已經選好招了（引擎在 diceRoll
 * 了），桌上卻沒有任何一張卡在槽上。看起來像還沒出招，骰子也擲不了（擲骰的前提是
 * 槽上有卡）。
 *
 * 反過來也要：引擎回到 moveSelect（換下一回合、或對手的回合）時，卡要回手上。
 */
/** 現在可以選招嗎。預覽模式沒有回合，一律可以。 */
function canPickMove() {
  return !props.live || turn.canPickMove.value
}

/** 這張招式這一回合能不能用。預覽模式沒有規則，一律可用。 */
function blockedMove(mv) {
  if (!props.live || !mv) return null
  return turn.moveBlockOf(mv.id)
}

// 不能用的卡畫暗一點。做在貼圖的顏色上而不是透明度：桌上那張卡是立體的，
// 整張透明會看到桌面透出來，像是卡片破了一個洞。
function paintMoveStates() {
  if (!props.live) return
  slabs.forEach(sl => {
    const face = sl.mesh.material[2]
    if (!face) return
    const want = blockedMove(sl.mv) ? 0x6a6a6a : 0xffffff
    if (face.color.getHex() !== want) face.color.setHex(want)
  })
}

function syncPlacedFromEngine() {
  if (!props.live || !slabs.length) return
  const want = turn.state.selectedMove
  slabs.forEach(sl => {
    const on = !!want && String(sl.mv.id) === String(want)
    if (on === sl.placed) return
    sl.placed = on
    sl.target = on ? new THREE.Vector3(MY_SLOT.x, SLAB.h / 2, MY_SLOT.z) : sl.home.clone()
  })
  playedMove.value = want ? slabs.find(sl => String(sl.mv.id) === String(want))?.mv || null : null
}
if (props.live) watch(() => turn.state.selectedMove, syncPlacedFromEngine)

/*
 * 引擎回到「等這一擲的判定」→ 桌上的選擇要重設。
 *
 * 連打（エレキラッシュ、サンダーチェイン）是唯一會在同一個回合內走回來的流程：
 * 結算完不換招、不換人，phase 走 diceRoll → resolve → diceRoll。selectedMove 沒變、
 * 實體骰模式下 charaDieFace 從頭到尾是 null，所以那兩個都不是能用的訊號 —— 只有
 * phase 真的動了。
 *
 * 不重設的話 picked 還留著上一擲的選擇，判定面板就再也打不開，整個回合卡在那裡。
 */
if (props.live) {
  watch(() => turn.state.phase, phase => {
    if (phase !== 'diceRoll') return
    picked.value = null
    resultClosed.value = false
    // 桌上那一排骰子圖只在引擎真的沒有結果時才清 —— 重擲擲完也會回到 diceRoll，
    // 那一次的結果是要留著的。
    if (!turn.state.charaDieFace) rolled.value = null
  })
}
// 能不能用會隨回合變（上一招用過的那張、效果封鎖到期），所以不是畫一次就算了。
if (props.live) watch(() => [turn.state.turnCount, turn.state.phase, turn.p.value?.mods?.length], paintMoveStates)

// 這一回合開頭要玩家自己做的事（重擲、換晶片、招式由對手選）。跟 2D 版面同一組資料。
const notices = computed(() => {
  if (!props.live) return []
  return (turn.p.value.mods || []).filter(m => m.notice).map(m => ({
    key: m.notice,
    text: t(`moveSelect.notice.${m.notice}`, { n: m.n, from: m.from })
  }))
})

// 進化卡這一擲的結果：看進化骰停在哪一面，跟能量無關（進化卡不用能量）。
const withEvolveDie = computed(() => (props.live ? turn.withEvolveDie.value : false))
const evolveLabel = computed(() => (props.live ? turn.evolveLabel.value : ''))
const evolveHit = computed(() => props.live && turn.evolveFace.value === EVOLVE_FACE.hit)
const evolveFaceNow = computed(() => (props.live ? turn.evolveFace.value : null))

// 收回這一招。桌上的骰子也要歸零 —— 不清的話退回去再出一次，面板會拿上一擲的
// 結果來判這一招。
function goBackToMoveSelect() {
  if (!props.live || turn.state.repeatActive) return
  rolled.value = null
  picked.value = null
  resultClosed.value = false
  turn.goBack()
}
const canReportEvolve = computed(() => props.live && turn.canReportEvolve.value)
const EVOLVE_FACES = [EVOLVE_FACE.hit, EVOLVE_FACE.miss]

// 這一招算出來打幾點。live 用引擎那份（含弱點、減傷、跨回合的 mod），
// 預覽用卡面上的基礎值。
const liveDamage = computed(() => {
  if (!playedMove.value) return 0
  if (!props.live) return playedMove.value.baseDamage
  return turn.dmgInfo.value?.display ?? playedMove.value.baseDamage
})

const droppedIdx = computed(() => (props.live ? turn.dropped.value : []))
const mustDrop = computed(() => (props.live ? turn.mustDrop.value : 0))
const choosingDice = computed(() => (props.live ? turn.choosingDice.value : false))

// ── 重擲（ほりかえす／ジュエルフラッシュ）────────────────────────────────
//
// 擲完之後對手可以指定我其中幾顆重擲。流程中途換人做決定：下指令的人挑哪幾顆，
// 骰子的主人重擲 —— 這是全遊戲唯一一個回合中途換 actor 的地方，所以 phase 自己就
// 分成 rerollPick / rerollThrow 兩段，這裡照著讀就好，不用自己推。
/*
 * 同一招要再擲的角色骰（合計 N 擲、重複型、對手擲的那幾種）。
 *
 * 用桌上這顆去擲，而不是另外疊一層 2D 的擲骰介面：那顆骰子就在眼前，再開一個視窗
 * 擲一顆長得一樣的，等於告訴玩家「剛剛那顆不算」。畫面上只多一行「第幾擲、目前
 * 成功幾次」。
 */
const charaTask = computed(() => (props.live ? turn.state.charaThrowTask : null))
const charaTaskMine = computed(() => {
  const t = charaTask.value
  if (!t) return false
  return !turn.online.myKey.value || turn.online.myKey.value === t.rollerKey
})

const rerollReq = computed(() => (props.live ? turn.state.diceRerollRequest : null))
const rerollPicking = computed(() => props.live && turn.state.phase === 'rerollPick')
const rerollThrowing = computed(() => props.live && turn.state.phase === 'rerollThrow')
// 指定重擲的人挑到哪幾顆了。
const rerollPick = ref([])
watch(rerollPicking, on => { if (on) rerollPick.value = [] })
function toggleRerollPick(i) {
  const at = rerollPick.value.indexOf(i)
  if (at >= 0) rerollPick.value.splice(at, 1)
  else if (rerollPick.value.length < (rerollReq.value?.n || 0)) rerollPick.value.push(i)
}
const rerollPickDone = computed(() => rerollPick.value.length === (rerollReq.value?.n || 0))
function confirmRerollPick() {
  if (!rerollPickDone.value) return
  turn.battle.submitDiceReroll(rerollPick.value)
}
/** 這一擲只丟被指定的那幾顆（重擲）；平常是全部。 */
function diceToThrow() {
  if (!rerollThrowing.value) return dice
  const want = rerollReq.value?.indices || []
  let n = -1
  return dice.filter(d => (d.kind === 'energy' ? want.includes(++n) : false))
}

const sheetOpen = computed(() => {
  if (picked.value) return false
  // 重擲還沒處理完就不問結果 —— 桌上的骰子還會再動一次。
  if (rerollReq.value) return false
  // 槽上沒有招式就沒有東西可結算。這一條以前由「骰子停了」隱含保證（擲骰的前提是
  // 槽上有卡），改成問引擎之後就不成立了：進化重建桌面的那一瞬間引擎還留著上一擲的
  // 結果，而新桌子的卡還沒擺上去。
  if (!playedMove.value) return false
  if (!props.live) return !!rolled.value
  // 引擎說這一步不是我的、或根本不在擲骰那一段，就不該問我結果。
  if (!turn.canResolveRoll.value) return false
  // 還在補擲角色骰，這一招的結果還沒定 —— 面板這時候開會疊在補擲上面。
  if (charaTask.value) return false
  // 實體骰：招式一放上槽就問，桌上沒有骰子可等。
  if (!turn.appRollsDice.value) return !!playedMove.value
  // 虛擬骰：問引擎有沒有這一擲的結果，而不是問桌上的骰子停了沒 ——
  // 從 2D 擲完再切過來時，桌面沒擲過但結果早就定下來了。
  return !!turn.state.charaDieFace
})

// 能不能選「出招失敗」。live 問引擎（實體骰永遠可以，虛擬骰看付不付得起）；
// 預覽沒有引擎，就看它自己那份 canPay。
const canFail = computed(() => (props.live ? turn.canFail.value : !canPay.value))

const resolving = ref(false)

async function pickResult(kind, ce = null) {
  if (resolving.value) return
  // 規則擋在這裡而不是只擋在按鈕上：三個選項的可選條件各自寫在 template 裡，漏掉一個
  // 就等於讓人謊報這一擲的結果。
  if (kind === 'success' && (!canPay.value || charaForced.value)) return
  if (kind === 'fail' && !canFail.value) return
  if (kind === 'chara' && !charaChoices.value.some(c => c.ok && c.ce === ce)) return
  const result = { kind, ce }
  picked.value = result
  resolving.value = true
  try {
    if (props.live) {
      // 傷害、效果、扣血全部由引擎算 —— 這裡只負責演。
      //
      // 飄起來的那個數字也交給引擎：由血量的 watcher 看真的扣了多少才跳（見下面的
      // syncLiveHp）。自己先算一個數字來演不行 —— 角色骰倒立讓這一招失敗、對手掛著
      // 減傷、打到弱點，每一條都會讓演出來的數字跟真的扣掉的對不上，而玩家只看得到
      // 演出來的那個。
      if (kind !== 'fail') await playMoveVfx(playedMove.value, null)
      if (kind === 'success') turn.pickSuccessOnly()
      else if (kind === 'chara') turn.pickChara(ce)
      else turn.pickFail()
    } else {
      const damage = damageOf(result)
      if (kind !== 'fail') await playMoveVfx(playedMove.value, damage)
      if (damage > 0) {
        FOE.hp = Math.max(0, FOE.hp - damage)
        hpBars.get(FOE)?.()
      }
    }
  } finally {
    resolving.value = false
  }
}

function onPointerDown(e) {
  // 展示中：點哪裡都是收回去，不開始任何拖曳。
  if (presented.length) {
    presented = []
    foeHandOpen.value = false
    return
  }
  downAt = { x: e.clientX, y: e.clientY }
  setNDC(e)
  const onDice = raycaster.intersectObjects(dice.map(d => d.mesh), false)
  if (onDice.length > 0) {
    // 招式還沒放上去就不給擲 —— 現在的流程也是先選招再丟骰。
    if (!slabs.some(s => s.placed)) return
    // 還沒挑完哪幾顆不擲就不給擲 —— 擲了等於由程式替他決定少掉的是哪一顆。
    if (choosingDice.value) return
    // 對手還在指定要重擲哪幾顆，這時候不能動骰子。
    if (rerollPicking.value) return
    holding = true
    settleAt = 0
    rolled.value = null
    canvasRef.value.setPointerCapture(e.pointerId)
    trackPointer(e, true)
    moveGather(e)
    return
  }
  // 對手的牌與角色卡只能看。先問它們 —— 它們不進拖曳流程，點到就直接展示。
  const look = raycaster.intersectObjects(viewOnly.map(c => c.mesh), false)
  if (look.length > 0) {
    const card = viewOnly.find(c => c.mesh === look[0].object)
    if (card) presented = [card]
    return
  }
  const hits = raycaster.intersectObjects(slabs.map(s => s.mesh), false)
  if (hits.length === 0) return
  const slab = slabs.find(s => s.mesh === hits[0].object)
  if (!slab) return
  // 現在不是選招的時候（結算中、對手的回合、そそのかす 把選擇權交給了對手），
  // 或這一回合不能用的卡（上回合用過、被效果封住、剛用過進化）—— 都只能看不能拖。
  // 點一下照樣拿到鏡頭前看，看得到為什麼不能用，比直接拿不起來有用。
  if (!canPickMove() || blockedMove(slab.mv)) {
    presented = [slab]
    return
  }
  dragging = slab
  canvasRef.value.setPointerCapture(e.pointerId)
  raycaster.ray.intersectPlane(dragPlane, hit)
  dragOffset.subVectors(slab.mesh.position, hit).setY(0)
  slab.mesh.position.y = 0.55
}

function onPointerMove(e) {
  if (holding) {
    trackPointer(e, false)
    setNDC(e)
    moveGather(e)
    return
  }
  if (!dragging) return
  setNDC(e)
  if (!raycaster.ray.intersectPlane(dragPlane, hit)) return
  dragging.mesh.position.set(hit.x + dragOffset.x, 0.55, hit.z + dragOffset.z)
}

function onPointerUp(e) {
  if (holding) {
    holding = false
    throwDice()
    return
  }
  if (!dragging) return
  const slab = dragging
  dragging = null
  // 幾乎沒移動 → 這是點一下，不是拖。把卡拿到鏡頭前面，位置維持原狀。
  if (downAt && Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) < TAP_SLOP) {
    downAt = null
    presented = [slab]
    return
  }
  downAt = null
  const flat = new THREE.Vector3(slab.mesh.position.x, 0, slab.mesh.position.z)
  if (flat.distanceTo(MY_SLOT) <= SNAP_RADIUS) {
    // 一次只有一張在槽上，所以先把原本那張趕回手上。
    slabs.forEach(s => {
      if (s !== slab && s.placed) {
        s.placed = false
        s.target = s.home.clone()
      }
    })
    slab.placed = true
    slab.target = new THREE.Vector3(MY_SLOT.x, SLAB.h / 2, MY_SLOT.z)
    playedMove.value = slab.mv
    // 放上槽 = 選了這一招。引擎從 moveSelect 進 diceRoll，這一回合要擲幾顆、
    // 角色骰能不能擲，都是從這一刻開始算的。
    if (props.live) turn.battle.pickMove(slab.mv.id)
  } else {
    slab.placed = false
    slab.target = slab.home.clone()
    if (!slabs.some(s => s.placed)) {
      playedMove.value = null
      // 拿回手上 = 收回選招。擲到一半收回不給 —— 骰子已經擲出去了。
      if (props.live && !rolled.value) turn.battle.backToMoveSelect()
    }
  }
}

// 放開時的甩動速度（螢幕 px/ms）。取指數移動平均，而不是只看放手那一刻的那一下 ——
// 真正放開的前一瞬間往往已經停了，只讀那一下會變成「怎麼甩都沒力」。
let velX = 0
let velY = 0
let lastX = 0
let lastY = 0
let lastT = 0
function trackPointer(e, reset) {
  if (reset) {
    velX = 0
    velY = 0
  } else {
    const dt = Math.max(1, e.timeStamp - lastT)
    velX = velX * 0.4 + ((e.clientX - lastX) / dt) * 0.6
    velY = velY * 0.4 + ((e.clientY - lastY) / dt) * 0.6
  }
  lastX = e.clientX
  lastY = e.clientY
  lastT = e.timeStamp
}

// 手的位置取的是「指標指到桌面上的哪一點」，再把骰子抬到手的高度 ——
// 不是直接拿指標在手的高度那個平面上的交點。
//
// 差別在視覺：骰子浮在 2.5 的高度，透視會把它畫得比實際位置更靠近鏡頭，所以用手的
// 平面取座標時，明明已經拖到底線外了，看起來卻還在場內 —— 人會以為被擋住。改成貼著
// 桌面取點之後，骰子就懸在你指的那一格正上方，放開也是直直落在那裡。
const tablePlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -DICE_FLOOR)
const EDGE_MARGIN = 0.5   // 不要讓手停在牆裡面，骰子有一點散開的半徑
function moveGather() {
  if (!raycaster.ray.intersectPlane(tablePlane, hit)) return
  gather.x = Math.min(DICE_ZONE.maxX - EDGE_MARGIN, Math.max(DICE_ZONE.minX + EDGE_MARGIN, hit.x))
  gather.z = Math.min(DICE_ZONE.maxZ - EDGE_MARGIN, Math.max(DICE_ZONE.minZ + EDGE_MARGIN, hit.z))
}

const THROW_SCALE = 3.5
const MAX_THROW_SPEED = 18
const camRight = new THREE.Vector3()
const camForward = new THREE.Vector3()
// 擲出去：把螢幕上的甩動方向換算成桌面上的方向（用相機自己的左右／前後軸），
// 所以往哪邊甩骰子就往哪邊飛，不是隨機亂噴。
function throwDice() {
  camRight.setFromMatrixColumn(camera.matrixWorld, 0).setY(0).normalize()
  camForward.setFromMatrixColumn(camera.matrixWorld, 2).negate().setY(0).normalize()

  let vx = (camRight.x * velX + camForward.x * velY) * THROW_SCALE
  let vz = (camRight.z * velX + camForward.z * velY) * THROW_SCALE
  const speed = Math.hypot(vx, vz)
  if (speed > MAX_THROW_SPEED) {
    vx *= MAX_THROW_SPEED / speed
    vz *= MAX_THROW_SPEED / speed
  }
  // 沒甩就只是輕輕放掉：小小一個拋物線，不是硬給一記上拋。
  const lift = 2 + Math.random() * 1.5 + speed * 0.5

  // 重擲時，沒被指定的那幾顆要釘死。不釘的話飛過去的骰子會把它們撞開 ——
  // 撞到翻面就等於偷偷改掉了一個已經定下來的結果（readResult 讀的是桌上所有骰子）。
  const flying = diceToThrow()
  const pinned = dice.filter(d => !flying.includes(d))
  pinned.forEach(({ body }) => {
    body.mass = 0
    body.updateMassProperties()
    body.velocity.setZero()
    body.angularVelocity.setZero()
  })
  unpinAfterSettle = pinned

  flying.forEach(({ body }, i) => {
    body.wakeUp()
    // 出手前先把朝向打亂。只給角速度是不夠的 —— 握著的時候每顆的姿勢都差不多，
    // 飛行距離又短，翻不了幾圈，結果會一直落在同幾個面上（useDiceRoll3D 也踩過這個）。
    body.quaternion.setFromEuler(
      Math.random() * Math.PI * 2,
      Math.random() * Math.PI * 2,
      Math.random() * Math.PI * 2
    )
    body.velocity.set(vx + (Math.random() - 0.5) * 1.5, lift, vz + (Math.random() - 0.5) * 1.5)
    body.angularVelocity.set(
      (Math.random() - 0.5) * 18,
      (Math.random() - 0.5) * 18,
      (Math.random() - 0.5) * 18
    )
    body.position.y = HOLD_HEIGHT + i * 0.05
  })
  settleAt = performance.now() + 500
}


// 對戰 banner 佔掉畫面最上緣，所以返回鍵與 App 右上角那一列（音量、語言）都要讓開。
//
// 讓多少是量出來的，不是寫死一個 rem —— banner 的內容會變（玩家名牌、三隻角色、
// 血條），寫死的數字遲早跟實際高度對不上，而對不上的徵兆是兩顆按鈕被壓在名牌底下。
const vsRef = ref(null)
let vsRo = null
// banner 實際佔掉的高度（px）。除了推開右上角那一列，展示卡片時也要讓開它 ——
// 不讓的話，攤開的卡會有一截躲在 banner 後面。
let bannerPx = 0
function syncTopbarOffset() {
  const h = vsRef.value?.offsetHeight
  if (!h) return
  bannerPx = h
  document.documentElement.style.setProperty('--topbar-offset', `${h + 6}px`)
}
onMounted(() => {
  syncTopbarOffset()
  if (vsRef.value && typeof ResizeObserver !== 'undefined') {
    vsRo = new ResizeObserver(syncTopbarOffset)
    vsRo.observe(vsRef.value)
  }
  init()
})
onBeforeUnmount(() => {
  vsRo?.disconnect()
  document.documentElement.style.removeProperty('--topbar-offset')
  if (raf) cancelAnimationFrame(raf)
  if (ro) ro.disconnect()
  // three 不會自己回收 GPU 資源，而這一頁每進出一次就會再建一整組。
  scene?.traverse(o => {
    if (o.geometry) o.geometry.dispose()
    const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : []
    mats.forEach(m => m.dispose())
  })
  disposables.forEach(d => d.dispose())
  renderer?.dispose()
})
</script>

<template>
  <div class="b3d">
    <canvas
      ref="canvasRef"
      class="b3d-canvas"
      @pointerdown="onPointerDown"
      @pointermove="onPointerMove"
      @pointerup="onPointerUp"
      @pointercancel="onPointerUp"
    ></canvas>

<!-- 右上角是 App 的音量與語言（GlobalTopBar），所以這一列只佔左半邊，
         重置鍵放左下角。標籤改排在返回鍵底下而不是旁邊 —— 中間那塊讓給血量狀態列，
         並排的話在手機寬度下會被蓋住。 -->
    <div class="b3d-top">
      <button class="b3d-btn" @click="emit('back')">← {{ t('common.back') }}</button>
    </div>

    <!-- 俯視切換。點了鏡頭升到正上方，看得到整個版面；再點一次回到原本的斜角。 -->
    <button
      class="b3d-btn b3d-view"
      :class="{ on: topDown }"
      :aria-pressed="topDown"
      :title="t('battle3d.topDown')"
      @click="topDown = !topDown"
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
           stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z" />
        <circle cx="12" cy="12" r="3" />
      </svg>
    </button>

    <!-- 一次攤開對手的四張招式。擺在俯視鍵旁邊：兩顆都是「我想看清楚一點」的操作。 -->
    <button
      class="b3d-btn b3d-foehand"
      :class="{ on: foeHandOpen }"
      :aria-pressed="foeHandOpen"
      :title="t('battle3d.foeHand')"
      @click="toggleFoeHand"
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
           stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <rect x="3" y="5" width="7" height="14" rx="1.5" />
        <rect x="14" y="5" width="7" height="14" rx="1.5" />
      </svg>
    </button>

    <!-- 補擲角色骰：桌上那顆就是要擲的那顆，這裡只講還要擲幾次。 -->
    <div v-if="charaTask" class="b3d-notices">
      <span class="b3d-notice">
        {{ charaTaskMine ? t('diceTask.charaYourTurn') : t('diceTask.charaWaiting') }}
      </span>
      <span class="b3d-notice">
        {{ t('diceTask.charaOrientationHint') }}
        <img
          v-for="ori in charaTask.orientations"
          :key="ori"
          :src="asset(`image/ICON/${ori}.png`)"
          class="b3d-notice-icon"
          :alt="ori"
        >
      </span>
      <span v-if="charaTask.progress" class="b3d-notice">
        {{ t('diceTask.charaProgressStep', charaTask.progress) }}
      </span>
    </div>

    <!-- 這一回合開頭要先做的事：對手指定我出哪一招、我有幾顆骰子要重擲。
         跟 2D 版面讀的是同一組 notice，文案也同一份 —— app 擋得住的只有「指定招式」，
         其餘兩件靠桌上的人照著做，所以更要講出來。 -->
    <div v-if="notices.length" class="b3d-notices">
      <span v-for="n in notices" :key="n.key" class="b3d-notice">{{ n.text }}</span>
    </div>

    <!-- 重擲：對手指定我哪幾顆要再丟一次。 -->
    <div v-if="rerollPicking" class="b3d-modal">
      <div class="b3d-sheet b3d-droppick">
        <div class="b3d-droppick-title">{{ t('dice.rerollPickTitle', { from: rerollReq.from, n: rerollReq.n }) }}</div>
        <div class="b3d-droppick-row">
          <button
            v-for="(types, i) in (turn.state.energyDieTypes || [])"
            :key="i"
            class="b3d-droppick-die"
            :class="{ off: rerollPick.includes(i) }"
            @click="toggleRerollPick(i)"
          >
            <span class="b3d-droppick-name">{{ t('diceBuilder.die', { n: i + 1 }) }}</span>
            <span class="b3d-droppick-faces">
              <ChipIcon :types="types" :size="1.25" />
            </span>
          </button>
        </div>
        <button class="b3d-choice" :disabled="!rerollPickDone" @click="confirmRerollPick">
          <span class="b3d-choice-text">{{ t('common.confirm') }}</span>
        </button>
      </div>
    </div>

    <!-- 效果把能量骰拿走了，要玩家挑哪幾顆不擲。做成面板而不是點桌上的骰子：
         要比較的是三顆骰子的「面」長什麼樣，桌上那幾顆只看得到朝上的那一面。
         文案借 2D 版面同一句（dice.dropPickTitle），兩邊問的是同一件事。 -->
    <div v-if="choosingDice" class="b3d-modal">
      <div class="b3d-sheet b3d-droppick">
        <!-- 只列這一階用得到的那幾顆。進化後才解鎖的（骰 4、骰 5）還沒上桌，
             擺進來選等於讓人「放棄一顆本來就不會擲的骰子」。 -->
        <div class="b3d-droppick-title">{{ t('dice.dropPickTitle', { n: mustDrop }) }}</div>
        <div class="b3d-droppick-row">
          <button
            v-for="(die, i) in turn.availableDice.value"
            :key="i"
            class="b3d-droppick-die"
            :class="{ off: droppedIdx.includes(i) }"
            @click="turn.toggleDropped(i)"
          >
            <span class="b3d-droppick-name">
              {{ t('diceBuilder.die', { n: i + 1 }) }}
              <span v-if="droppedIdx.includes(i)">{{ t('dice.dropMark') }}</span>
            </span>
            <span class="b3d-droppick-faces">
              <span v-for="key in FACE_KEYS" :key="key" class="b3d-droppick-face">
                <ChipIcon :types="faceTypes(die, key)" :size="1.1" />
              </span>
            </span>
          </button>
        </div>
      </div>
    </div>

    <!-- 切回 2D 版面。排在那兩顆旁邊同一條基準線上 —— 三顆都是「我想換個方式看」。
         預覽模式沒有對戰可切，所以不出場。 -->
    <BoardModeToggle v-if="live" class="b3d-btn b3d-mode" />

    <!-- 對戰 banner。自己在左、對手在右，中間 VS —— 格鬥遊戲那套版面，兩條血量對沖著
         畫，一眼看得出誰正在輸。左上角是返回、右上角是 App 的音量與語言，所以這一條
         貼著畫面最上緣橫跨整個寬度，從那兩塊下面穿過去。 -->
    <div ref="vsRef" class="b3d-vs">
      <div v-for="side in vsSides" :key="side.key" class="b3d-vs-side" :class="side.key">
        <!-- 外側一半：玩家名牌，賽事那邊同一個元件（tournament/PlayerBanner）。 -->
        <div class="b3d-vs-plate"><PlayerBanner :nameplate="side.plate" /></div>

        <!-- 內側一半：上面一排角色，下面一條血量。 -->
        <div class="b3d-vs-col">
          <!-- 上場的那隻先圖後名，備戰的兩隻縮小排在後面 —— 誰在場上要第一眼看到，
               後面那兩隻是「還有誰」。對手還沒派出來的畫問號，畫了圖等於洩底牌。 -->
          <div class="b3d-vs-chars">
            <img :src="asset(side.who.art)" class="b3d-vs-face" :alt="side.who.name">
            <span class="b3d-vs-name">{{ side.who.name }}</span>
            <span v-for="(b, i) in side.bench" :key="i" class="b3d-vs-bench" :class="{ hidden: !b.revealed }">
              <img v-if="b.revealed" :src="asset(b.art)" class="b3d-vs-bench-img" :alt="b.name">
              <template v-else>?</template>
            </span>
          </div>
          <div class="b3d-vs-hp">
            <div class="b3d-vs-track">
              <div class="b3d-vs-fill" :style="{ width: side.pct + '%', background: side.color }"></div>
            </div>
            <span class="b3d-vs-num">{{ Math.max(0, side.who.hp) }}<span class="b3d-vs-max">/{{ side.who.hpMax }}</span></span>
          </div>
        </div>
      </div>
      <div class="b3d-vs-badge">VS</div>
    </div>

    <!-- 擲完要選這一擲算什麼。照現有出招畫面那套（components/DiceOverlay.vue）：
         成功（無加成）、各條角色骰效果、或能量不足出招失敗。沒擲中的效果照樣列出來但
         按不下去 —— 看得到自己差在哪一面，比直接藏起來有用。 -->
    <div v-if="sheetOpen" class="b3d-modal">
      <div class="b3d-sheet">
        <!-- 實體骰：進化骰在真的桌上，app 看不到，要玩家自己回報停在哪一面。
             沒回報就不給結算 —— 效果佇列讀的就是那一面（SPECIAL_EVOLVE）。 -->
        <div v-if="canReportEvolve" class="b3d-evolve-ask">
          <span class="b3d-evolve-ask-label">{{ t('dice.evolveAsk') }}</span>
          <button
            v-for="face in EVOLVE_FACES"
            :key="face"
            class="b3d-evolve-face"
            :class="{ on: evolveFaceNow === face }"
            @click="turn.reportEvolve(face)"
          >
            <EvolveFaceIcon :face="face" />
            <span>{{ t(face === EVOLVE_FACE.hit ? 'dice.evolveHit' : 'dice.evolveMiss') }}</span>
          </button>
        </div>
        <div class="b3d-sheet-head" :style="{ background: withAlpha(typeBgColor(playedMove.type), 0.72) }">
          <span>{{ playedMove.name }}</span>
          <!-- 實體骰沒有 rolled：骰子在真的桌上，這一排沒有東西可印。 -->
          <span v-if="rolled" class="b3d-sheet-roll">
            <img v-for="(ty, i) in rolled.energy" :key="i" :src="asset(`image/ICON/${ty}.png`)" class="b3d-chip" :alt="ty">
            <img v-if="rolled.chara" :src="asset(`image/ICON/${rolled.chara}.png`)" class="b3d-chip big" :alt="rolled.chara">
          </span>
        </div>

        <button class="b3d-choice" :disabled="!canPay || charaForced" @click="pickResult('success')">
          <img :src="asset(`image/ICON/${playedMove.type}.png`)" class="b3d-chip" :alt="playedMove.type">
          <span class="b3d-choice-text">{{ t('battle3d.success') }}</span>
          <!-- 進化卡沒有傷害，印 0 是沒有意義的 —— 這一擲真正的結果是進化成功還是失敗，
               而那是進化骰決定的，不是能量。那個數字的位置改印結果（跟 2D 版面一致）。 -->
          <span v-if="withEvolveDie" class="b3d-evolve-outcome" :class="{ hit: evolveHit }">{{ evolveLabel || '—' }}</span>
          <span v-else class="b3d-choice-dmg">{{ liveDamage }}</span>
        </button>

        <button
          v-for="(c, i) in charaChoices"
          :key="i"
          class="b3d-choice"
          :disabled="!c.ok"
          @click="pickResult('chara', c.ce)"
        >
          <img v-for="(ori, j) in c.ce.orientations" :key="j" :src="asset(`image/ICON/${ori}.png`)" class="b3d-chip" :alt="ori">
          <span class="b3d-choice-text">{{ c.ce.text }}</span>
        </button>

        <!-- 虛擬骰：付得出費用就不該能選失敗 —— 骰子是程式讀的，結果已經確定，
             再讓人選就是允許謊報。
             實體骰：骰子在真的桌上，app 看不到，成功還是失敗只能由人自己判讀，兩邊都開。 -->
        <button class="b3d-choice fail" :disabled="!canFail" @click="pickResult('fail')">
          <span class="b3d-choice-text">{{ t('battle3d.fail') }}</span>
        </button>

        <!-- 收回這一招，退回選招。
             實體骰尤其需要：那個模式下招式一放上槽就問結果，但桌上的骰子不見得已經
             擲好了 —— 沒有這顆按鈕的話，面板一跳出來就只剩「回報一個還沒發生的結果」
             這條路。連打（repeatActive）時收不回來，那一招是上一回合指定要再打一次的。 -->
        <button
          v-if="live"
          class="b3d-choice back"
          :disabled="turn.state.repeatActive"
          @click="goBackToMoveSelect"
        >
          <span class="b3d-choice-text">{{ t('common.back') }}</span>
        </button>
      </div>
    </div>

    <!-- 傷害數字。跳在被打的那張卡上方，往上飄一段再消失。 -->
    <div
      v-for="d in damageHits"
      :key="d.id"
      class="b3d-damage"
      :style="{ left: d.x + 'px', top: d.y + 'px' }"
    >-{{ d.amount }}</div>

    <!-- 選完之後把結果留在畫面上，骰子維持在桌上原地。 -->
    <div v-if="rolled && !resultClosed" class="b3d-result">
      <img v-for="(ty, i) in rolled.energy" :key="i" :src="asset(`image/ICON/${ty}.png`)" class="b3d-chip" :alt="ty">
      <img v-if="rolled.chara" :src="asset(`image/ICON/${rolled.chara}.png`)" class="b3d-chip big" :alt="rolled.chara">
      <span v-if="picked" class="b3d-result-text">
        {{ picked.kind === 'fail' ? t('battle3d.fail')
          : picked.kind === 'success' ? t('battle3d.success')
          : picked.ce.text }}
      </span>
      <button class="b3d-result-close" :aria-label="t('common.confirm')" @click="resultClosed = true">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"
             stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M20 6 9 17l-5-5" />
        </svg>
      </button>
    </div>

  </div>
</template>

<style scoped>
/* canvas 載好之前看到的也是這一張底，所以要跟 scene.background 同色，不然會先閃一下。 */
.b3d {
  position: absolute; inset: 0; overflow: hidden; background: var(--bg);
  /* 浮在 3D 上的面板共用這一張底：血量狀態列、判定選單、擲骰結果。三個地方各自寫一組
     rgba 的話，調深淺就得記得三個地方都改，而漏掉的那一個會看起來像另一個東西。 */
  --b3d-panel: rgba(38, 36, 32, .55);
  --b3d-panel-blur: blur(0.125rem);
}
.b3d-canvas { width: 100%; height: 100%; display: block; touch-action: none; }
.b3d-top {
  position: absolute; z-index: 2;
  /* 跟 App 右上角那一列讓開同樣的距離（見 syncTopbarOffset），兩邊不會各自算。 */
  top: calc(var(--topbar-offset, 0.375rem) + env(safe-area-inset-top, 0px)); left: 0.5rem;
  display: flex; flex-direction: column; align-items: flex-start; gap: 0.25rem;
}
/* ── 對戰 banner ──────────────────────────────────────────────────────────
   格鬥遊戲那套：兩條血量貼著畫面上緣對沖，中間一個 VS。

   佔住畫面最上緣整條，返回鍵與音量／語言鍵都排到它底下 —— 賽況是這一頁最該先看到的
   東西，不該讓給兩顆工具鍵。那兩塊各自讓開的方式見 .b3d-top 與 --topbar-offset。 */
.b3d-vs {
  position: absolute; z-index: 3;
  top: env(safe-area-inset-top, 0px); left: 0; right: 0;
  /* 名牌貼齊畫面外框，左右與上緣都不留空 —— 它是整條 banner 的兩個端點，留了邊就
     變成「擺在 banner 裡的一張圖」，而不是 banner 本身的兩端。內縮由中間那半自己留
     （見 .b3d-vs-col 與 .b3d-vs-badge）。 */
  display: flex; align-items: flex-start; gap: 0.25rem;
  padding: 0 0 0.5rem;
  /* 底色要蓋到最後一行（血量數字）為止才淡出 —— 淡太早的話數字會直接落在 3D 場景上，
     遇到淺色的石磚地就讀不出來。 */
  background: linear-gradient(to bottom, rgba(26, 26, 24, .8), rgba(26, 26, 24, .66) 88%, transparent);
  pointer-events: none;
}
/* VS 要在兩邊中間，但它在 DOM 裡排最後（兩側是 v-for 出來的）—— 用 order 排，
   不是為了版面去拆那個迴圈。 */
.b3d-vs-side.me { order: 1; }
.b3d-vs-badge { order: 2; }
.b3d-vs-side.foe { order: 3; }

/* 一邊分兩半：外側是玩家名牌，內側是角色與血量。對手整半鏡像，名牌才會貼在最外緣。 */
.b3d-vs-side { flex: 1; display: flex; align-items: center; gap: 0.25rem; min-width: 0; }
.b3d-vs-side.foe { flex-direction: row-reverse; }
.b3d-vs-col {
  flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 0.1875rem;
}

/*
 * 玩家名牌。PlayerBanner 原本是 3.75rem 高、約 10rem 寬的長方條，這裡只有半邊可用，
 * 所以整個縮小。
 *
 * 用 transform 縮而不是改它的 --h：那個元件裡面的字級是寫死的，只改高度會讓名字與戰績
 * 撐破框。transform 是等比縮，縮多少都不會動到它自己的版面。
 *
 * 外層的寬高要自己補回來：transform 不影響版面，不補的話旁邊那半會疊上來。
 */
.b3d-vs-plate {
  /* 名牌的大小是寫死的，不跟著旁邊的東西縮 —— 它是這條 banner 的兩個端點，兩邊一樣
     大、每一場都一樣大，才看得出那是同一個東西。縮放比例從它自己的原尺寸算
     （10rem × 3.75rem），改一個數字兩邊一起變。
     名牌是這條 banner 的主角，所以用原尺寸（1），不縮。角色與血條排在它內側，拿
     剩下的寬度 —— 螢幕窄的時候先被擠的是它們，不是名牌。 */
  --plate-scale: 1;
  flex: none;
  width: calc(10rem * var(--plate-scale));
  height: calc(3.75rem * var(--plate-scale));
}
.b3d-vs-plate > * { transform: scale(var(--plate-scale)); transform-origin: left top; }
/*
 * 手機直向才縮。rem 是用視窗寬度算的但有上限，所以螢幕愈窄，名牌相對半邊就愈大：
 * 1400px 寬時名牌佔半邊的 41%，500px 寬時佔到 91% —— 血條會被擠到只剩 18px。
 *
 * 寬螢幕維持原尺寸，窄的縮到剛好留得下血條與角色名。斷點取 700px：再寬就不會擠了。
 */
@media (max-width: 700px) {
  .b3d-vs-plate { --plate-scale: 0.6; }
}
.b3d-vs-side.foe .b3d-vs-plate { display: flex; justify-content: flex-end; }
.b3d-vs-side.foe .b3d-vs-plate > * { transform-origin: right top; }

/* 這一排由內往外是：出戰角色 → 名字 → 兩隻備戰。
   出戰的那隻貼著中間的 VS，備戰的靠名牌那一側 —— 正在打的擺在兩人對上的那條線上，
   還沒上場的退到自己人那邊。所以自己這側要反向排（預設是由外往內），對手那側維持
   正向（它整個半邊已經鏡像過一次，再反一次就轉回來了）。 */
.b3d-vs-chars { display: flex; align-items: center; gap: 0.25rem; min-width: 0; flex-direction: row-reverse; }
.b3d-vs-side.foe .b3d-vs-chars { flex-direction: row; }
.b3d-vs-face {
  width: 1.75rem; height: 1.75rem; flex: none;
  border-radius: 50%; object-fit: cover;
  background: #FFFFFF; border: 0.09375rem solid rgba(255, 255, 255, .6);
}
.b3d-vs-name {
  font-size: 0.8125rem; font-weight: 900; color: #FFFFFF; letter-spacing: 0.02em;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0;
}
/* 備戰的兩隻排在名字後面，比上場的那隻小一圈 —— 大小本身就說明了誰在場上。 */
/* 備戰的兩隻明顯比上場的那隻小 —— 大小本身就說明了誰在場上，不用另外加標記。 */
.b3d-vs-bench {
  width: 1rem; height: 1rem; flex: none;
  display: flex; align-items: center; justify-content: center;
  border-radius: 50%; overflow: hidden;
  background: rgba(0, 0, 0, .45); border: 0.0625rem solid rgba(255, 255, 255, .3);
  font-size: 0.5rem; font-weight: 900; color: rgba(255, 255, 255, .7);
}
.b3d-vs-bench-img { width: 100%; height: 100%; object-fit: cover; background: #FFFFFF; }

/* 數字排在血條底下，不是旁邊 —— 擺旁邊會從角色那一排借走寬度，而那一排已經要塞
   一個頭像、一個名字跟兩隻備戰。 */
/* stretch 而不是 flex-end：對手那側只有數字要靠外，血條兩邊都要滿版。靠 align-items
   對齊的話，血條會縮成內容寬度（實測只剩 2px）。 */
/* 血條把這一欄剩下的寬度全部吃掉（stretch），只有數字靠中間那側 —— 固定寬度會在外側
   留一塊沒人用的空白，而那塊空白沒有任何意義，給血條就是給讀數更多解析度。
   自己這側的內側是右邊、對手那側是左邊。 */
.b3d-vs-hp {
  display: flex; flex-direction: column; align-items: stretch;
  gap: 0.0625rem; min-width: 0;
}
.b3d-vs-num { align-self: flex-end; }
.b3d-vs-side.foe .b3d-vs-num { align-self: flex-start; }
/* 斜的，像格鬥遊戲的血條。裡面的填充跟著斜，所以不用另外處理。 */
/* 直排裡 flex: 1 是往「垂直」長的，所以寬度交給 stretch，高度要自己鎖。 */
.b3d-vs-track {
  flex: none; width: auto;
  height: 0.4375rem; border-radius: 0.125rem; overflow: hidden;
  background: rgba(0, 0, 0, .55);
  border: 0.0625rem solid rgba(255, 255, 255, .5);
  transform: skewX(-14deg);
}
.b3d-vs-fill {
  height: 100%;
  /* 上緣一道亮邊：純色填充在斜框裡看起來是平的，加了反光才像一條會發亮的血條。 */
  box-shadow: inset 0 0.0625rem 0 rgba(255, 255, 255, .55), inset 0 -0.125rem 0 rgba(0, 0, 0, .22);
  transition: width .28s ease-out;
}
/* 對手那條靠外側長，所以從外側往中間縮。 */
.b3d-vs-side.foe .b3d-vs-fill { margin-left: auto; }
/* 等寬數字，扣血時位置不會左右跳。 */
.b3d-vs-num {
  flex: none; font-size: 0.75rem; font-weight: 900; color: #FFFFFF;
  font-variant-numeric: tabular-nums;
  text-shadow: 0 0.0625rem 0.125rem rgba(0, 0, 0, .6);
}
.b3d-vs-max { opacity: .5; }
.b3d-vs-badge {
  flex: none; align-self: center; margin-top: 0.75rem;
  font-size: 0.75rem; font-weight: 900; font-style: italic; letter-spacing: 0.02em;
  color: #FFE58A;
  text-shadow: 0 0.0625rem 0 #8A5A00, 0 0 0.375rem rgba(255, 200, 60, .6);
}
.b3d-btn {
  flex: none;
  padding: 0.25rem 0.625rem;
  border: 0.0625rem solid rgba(255, 255, 255, .28); border-radius: 0.75rem;
  background: rgba(0, 0, 0, .45); color: #FFFFFF;
  font-size: 0.625rem; font-weight: 800; font-family: inherit; cursor: pointer;
}
/* 俯視切換擺左下角：那一角沒有任何東西（手牌在下面中間、返回在左上），而且拇指搆得到。 */
.b3d-view {
  position: absolute; z-index: 3;
  left: 0.5rem; bottom: calc(0.75rem + env(safe-area-inset-bottom, 0px));
  display: flex; align-items: center; justify-content: center;
  width: 2.125rem; height: 2.125rem; padding: 0;
  border-radius: 50%;
}
.b3d-view svg, .b3d-foehand svg { width: 1.125rem; height: 1.125rem; }
/* 排在俯視鍵右邊，同一條基準線上。 */
.b3d-foehand {
  position: absolute; z-index: 3;
  left: 3.125rem; bottom: calc(0.75rem + env(safe-area-inset-bottom, 0px));
  display: flex; align-items: center; justify-content: center;
  width: 2.125rem; height: 2.125rem; padding: 0;
  border-radius: 50%;
}
.b3d-foehand.on { background: #AEFF3E; color: #2A2A2A; border-color: #AEFF3E; }
/* 這一回合開頭的提醒。貼在 banner 底下，不擋桌面。 */
.b3d-notices {
  position: absolute; z-index: 4;
  left: 50%; transform: translateX(-50%);
  top: calc(var(--topbar-offset, 3rem) + 0.5rem);
  display: flex; flex-direction: column; gap: 0.25rem; align-items: center;
  pointer-events: none;
}
.b3d-notice {
  display: flex; align-items: center; gap: 0.25rem;
  padding: 0.3rem 0.75rem;
  border-radius: 999px;
  font-size: 0.75rem; font-weight: 700;
  background: var(--b3d-panel); backdrop-filter: var(--b3d-panel-blur);
  color: #F2F0E9;
}

/* 返回鍵。排在最後、低調一點 —— 它不是這一擲的結果之一。 */
.b3d-choice.back {
  justify-content: center;
  background: rgba(255, 255, 255, 0.06);
  color: #C9C6BD;
  font-size: 0.8125rem;
}

/* 實體骰的進化回報：兩顆大一點的按鈕，點了才算數。 */
.b3d-evolve-ask {
  display: flex; align-items: center; gap: 0.5rem;
  padding: 0.5rem 0.625rem;
  flex-wrap: wrap;
}
.b3d-evolve-ask-label { font-size: 0.75rem; font-weight: 700; color: #F2F0E9; }
.b3d-evolve-face {
  display: flex; align-items: center; gap: 0.375rem;
  padding: 0.375rem 0.625rem;
  border-radius: 0.5rem;
  border: 2px solid transparent;
  background: rgba(255, 255, 255, 0.1);
  color: #F2F0E9;
  font-size: 0.75rem; font-weight: 800;
}
.b3d-evolve-face.on { border-color: #AEFF3E; background: rgba(174, 255, 62, 0.18); }

/* 進化這一擲的結果，印在原本放傷害數字的位置。 */
.b3d-evolve-outcome {
  font-size: 0.875rem; font-weight: 800;
  padding: 0.125rem 0.5rem;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.14);
  color: #F2F0E9;
  white-space: nowrap;
}
.b3d-evolve-outcome.hit { background: #AEFF3E; color: #2A2A2A; }

.b3d-notice-icon { width: 1rem; height: 1rem; object-fit: contain; }

/* 挑哪幾顆不擲的面板。 */
.b3d-droppick { padding: 0.75rem; }
.b3d-droppick-title { font-size: 0.8125rem; font-weight: 700; color: #F2F0E9; margin-bottom: 0.625rem; }
.b3d-droppick-row { display: flex; gap: 0.5rem; justify-content: center; flex-wrap: wrap; }
.b3d-droppick-die {
  display: flex; flex-direction: column; gap: 0.375rem;
  padding: 0.5rem; border-radius: 0.5rem;
  background: rgba(255, 255, 255, 0.08);
  border: 2px solid transparent;
  color: #F2F0E9;
}
/* 選中的是「不擲的那一顆」，所以標記畫成淡掉＋框起來，不是亮起來 ——
   亮起來會讀成「這顆要擲」。 */
.b3d-droppick-die.off { opacity: 0.45; border-color: #F2F0E9; }
.b3d-droppick-name { font-size: 0.6875rem; font-weight: 700; display: flex; gap: 0.25rem; justify-content: center; }
.b3d-droppick-faces { display: flex; gap: 0.1875rem; }
.b3d-droppick-face { display: flex; }
/* 第三顆，接在查看對方招式右邊。尺寸要在這裡再寫一次：.b3d-btn 的 padding 會蓋過
   元件自己那份，不重寫的話只有這一顆是圓角方塊。 */
.b3d-mode {
  position: absolute; z-index: 3;
  left: 5.75rem; bottom: calc(0.75rem + env(safe-area-inset-bottom, 0px));
  display: flex; align-items: center; justify-content: center;
  width: 2.125rem; height: 2.125rem; padding: 0;
  border-radius: 50%;
}
/* 開著的時候換成亮底深字 —— 這是個會停在某個狀態的開關，不是按一下就結束的動作。 */
.b3d-view.on { background: #AEFF3E; color: #2A2A2A; border-color: #AEFF3E; }

/* 擲骰結果貼在畫面下緣中間。上緣整條已經被對戰 banner 佔走，而且讀數本來就是「剛剛
   發生的事」—— 擺在手邊那一側，視線不用來回跑。左下角是俯視鍵，置中不會撞到。 */
.b3d-result {
  position: absolute; z-index: 2;
  bottom: calc(0.75rem + env(safe-area-inset-bottom, 0px)); left: 50%; transform: translateX(-50%);
  display: flex; align-items: center; gap: 0.25rem;
  padding: 0.3125rem 0.625rem;
  border-radius: 1rem;
  background: var(--b3d-panel);
  backdrop-filter: var(--b3d-panel-blur);
}
.b3d-chip { width: 1.125rem; height: 1.125rem; object-fit: contain; flex: none; }
.b3d-chip.big { width: 1.5rem; height: 1.5rem; }
.b3d-result-text { font-size: 0.625rem; font-weight: 900; color: #AEFF3E; margin-left: 0.25rem; }
/* 關閉鍵做成打勾而不是叉：這一步是「我看完了」，不是「取消剛剛那一擲」。 */
.b3d-result-close {
  flex: none; margin-left: 0.25rem;
  display: flex; align-items: center; justify-content: center;
  width: 1.375rem; height: 1.375rem; padding: 0;
  border: 0; border-radius: 50%;
  background: #AEFF3E; color: #2A2A2A; cursor: pointer;
}
.b3d-result-close svg { width: 0.8125rem; height: 0.8125rem; }

/* 傷害數字。position: fixed 是因為座標是從 getBoundingClientRect 算的視窗座標。 */
.b3d-damage {
  position: fixed; z-index: 6;
  transform: translate(-50%, -50%);
  font-size: 1.75rem; font-weight: 900; color: #FFFFFF;
  text-shadow:
    -0.125rem 0 0 #000, 0.125rem 0 0 #000, 0 -0.125rem 0 #000, 0 0.125rem 0 #000,
    0 0 0.5rem rgba(231, 33, 72, .9);
  pointer-events: none;
  animation: b3d-damage-pop 1.1s ease-out forwards;
}
@keyframes b3d-damage-pop {
  0% { opacity: 0; transform: translate(-50%, -20%) scale(0.6); }
  18% { opacity: 1; transform: translate(-50%, -60%) scale(1.15); }
  32% { transform: translate(-50%, -50%) scale(1); }
  100% { opacity: 0; transform: translate(-50%, -180%) scale(1); }
}

/* 選單浮在桌面上，沒有遮罩 —— 要選哪一條效果，眼睛得能同時看到骰子停成什麼樣。
   蓋一層黑等於把剛擲出來的結果藏起來，那正是這一步要看的東西。
   沒有遮罩就不能靠它擋點擊，所以外層不吃指標事件，只有選單自己吃。 */
.b3d-modal {
  position: absolute; inset: 0; z-index: 4;
  display: flex; align-items: center; justify-content: center;
  padding: 1rem;
  pointer-events: none;
}
/* 除了選項本身，其餘一律半透明：底下的桌面要透得出來。 */
.b3d-sheet {
  pointer-events: auto;
  width: 100%; max-width: 20rem;
  display: flex; flex-direction: column; gap: 0.25rem;
  padding: 0.5rem;
  border-radius: 0.875rem;
  background: var(--b3d-panel);
  backdrop-filter: var(--b3d-panel-blur);
  box-shadow: 0 0.5rem 1.5rem rgba(0, 0, 0, .35);
}
.b3d-sheet-head {
  display: flex; align-items: center; gap: 0.375rem;
  padding: 0.375rem 0.5rem;
  border-radius: 0.625rem;
  color: #FFFFFF; font-size: 0.75rem; font-weight: 900;
}
.b3d-sheet-roll { margin-left: auto; display: flex; align-items: center; gap: 0.125rem; }
.b3d-choice {
  display: flex; align-items: center; gap: 0.3125rem;
  padding: 0.4375rem 0.5rem;
  border: 0.0625rem solid var(--line); border-radius: 0.625rem;
  background: var(--card); color: var(--ink);
  font-family: inherit; text-align: left; cursor: pointer;
}
/* 按不下去的那幾條只淡掉字與圖示，底還是白的 —— 整塊淡掉的話，桌面會從選項裡透出來，
   一排選項就變得很難掃。 */
.b3d-choice:disabled { cursor: default; }
.b3d-choice:disabled > * { opacity: 0.35; }
.b3d-choice-text { font-size: 0.625rem; font-weight: 800; line-height: 1.3; }
.b3d-choice-dmg { margin-left: auto; font-size: 0.875rem; font-weight: 900; }
.b3d-choice.fail { border-color: #E8302A; color: #E8302A; }
</style>
