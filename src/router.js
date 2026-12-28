import { createRouter, createWebHashHistory } from 'vue-router'
import { isAdminMode } from './data/adminSession'

/**
 * 網址與畫面的對應。
 *
 * 在這之前這個站沒有路由：App.vue 有一個 `mode` ref，點什麼就設什麼。結果是網址永遠
 * 停在首頁 —— 分享不出去、上一頁會直接離開整個站、而綠界付款頁那顆「返回商店」寫了
 * 一個 `#/handbook` 卻沒有任何東西在讀它（那個 hash 從上線以來就沒有作用過）。
 *
 * **hash 模式**：這個站發布在 GitHub Pages 上，history 模式要一份 404.html 當 fallback，
 * 而 hash 不用任何伺服器設定。SEO 不是這個站的目標（它是工具，不是內容）。
 *
 * 第一階段：路由決定 `mode`，App.vue 的模板原封不動。真正的 <RouterView> 與
 * lazy loading 留到之後 —— 對戰那一段是四十行內聯的戰鬥 UI，抽它需要能實際打一局
 * 來驗，而那不是看畫面有沒有出來就算數的。
 */

/** 網址 → mode。網址用 kebab-case，mode 維持原本的 camelCase。 */
export const ROUTE_MODES = {
  'duel': 'duel',
  'solo': 'solo',
  'online': 'online',
  'hp-counter': 'hpCounter',
  'dice-builder': 'diceBuilder',
  'battle-3d': 'battle3d',
  'handbook': 'handbook',
  'leaderboard': 'leaderboard',
  'tournament': 'tournament',
  'tier-list': 'tierList',
  'tier-maker': 'tierMaker',
  'type-chart': 'typeChart',
  'trait-chart': 'traitChart',
  'theme-cards': 'themeCards',
  'store-info': 'storeInfo',
  'product-info': 'productInfo',
  'price-log': 'priceLog',
  'profile': 'profile',
  'gifts': 'gifts',
  'login': 'login',
  'admin': 'adminSwitch',
  'admin/rewards': 'adminRewards',
  'admin/season': 'adminSeason',
  'admin/handbook': 'adminHandbook',
  'admin/sales': 'adminSales',
  'admin/coupons': 'adminCoupons',
  'admin/notice': 'adminNotice',
  'admin/ticker': 'adminTicker'
}

/** mode → 網址。反查用，給 openMode 推導要導去哪。 */
export const MODE_PATHS = Object.fromEntries(
  Object.entries(ROUTE_MODES).map(([path, mode]) => [mode, '/' + path])
)

/**
 * 畫面本身什麼都不是 —— App.vue 照著 route.meta.mode 決定要畫什麼。
 *
 * 這個空元件存在的理由只有一個：vue-router 的每一條路由都要有 component。之後改成
 * 真正的 <RouterView> 時，這裡會被換成各自的畫面。
 */
const Shell = { render: () => null }

const routes = [
  { path: '/', name: 'home', component: Shell, meta: { mode: null } },
  ...Object.entries(ROUTE_MODES).map(([path, mode]) => ({
    path: '/' + path,
    name: mode,
    component: Shell,
    meta: { mode, admin: path === 'admin' || path.startsWith('admin/') }
  })),
  // 打錯的網址回首頁，不要停在一個空白畫面上。
  { path: '/:rest(.*)*', redirect: '/' }
]

export const router = createRouter({
  history: createWebHashHistory(),
  routes
})

/**
 * 管理畫面要擋。
 *
 * 在這之前它們進不去不是因為有守衛，是因為**沒有網址可以打** —— 選單上
 * adminOnly 的項目不渲染，所以非管理員碰不到。有了路由之後 #/admin 就打得出來了。
 *
 * 資料本來就安全（每一支 admin 端點都有 requireAdminSession），所以這裡擋的是畫面：
 * 不是管理員卻看到一個管理介面，只會讓人以為自己有權限。
 */
router.beforeEach(to => {
  // 跟 ModeSelect 同一條判斷（isAdminMode）：是主辦的帳號**而且**管理模式開著。
  // 只看帳號的話，關掉管理模式之後網址還是進得去。
  if (to.meta?.admin && !isAdminMode.value) return { path: '/' }
  return true
})
