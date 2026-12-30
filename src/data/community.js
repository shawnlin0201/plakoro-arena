// 官方 LINE 社群的邀請網址。
//
// 單獨一個檔案，是因為它同時被三種不同性質的東西用到：主畫面的入口按鈕、登入畫面
// 「忘記 PIN 找誰」的那一行，以及隱私權政策第八條（個資法第 3 條那些權利的行使管道）。
// 抄成三份的話，改群的那天會有一份沒改到，而最後被發現的那一份通常是條款裡的那個。
export const LINE_COMMUNITY_URL = 'https://line.me/ti/g2/nX4Wb5UHJR9vy573jqGe_Q_q2Rd6JsruabTKVw'

// 社群官方網站。
//
// 相對路徑而不是寫死 https://plakoro.tw/：對戰工具是從官網底下代理出去的
// （plakoro.tw/plakoro-arena/），所以 '/' 解析出來就是官網的根。
//
// 寫死網域的壞處是本機測不了 —— 在 localhost:3000/plakoro-arena/ 按下去會跳到正式
// 站，而那正是最需要確認連結對不對的時候。
//
// 代價：直接開 GitHub Pages 的來源網址（shawnlin0201.github.io/plakoro-arena/）時，
// '/' 會連到那個網域的根。那是部署用的位址，不會給玩家。
export const SITE_URL = '/'
