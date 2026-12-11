import { describe, it, expect, afterEach } from 'vitest'
import { shouldMark, exportSerial, canExport } from './exportImage'
import { setCurrentPlayer } from './currentPlayer'
import { ADMIN_PLAYER_CODE, setAdminMode } from './adminSession'

afterEach(() => {
  setCurrentPlayer(null)
  setAdminMode(false)
})

describe('匯出圖片的身分與編號', () => {
  it('訪客不能匯出', () => {
    setCurrentPlayer(null)
    expect(canExport.value).toBe(false)
  })

  it('登入之後才能匯出', () => {
    setCurrentPlayer({ code: 'P000123', name: '測試' })
    expect(canExport.value).toBe(true)
  })

  // 編號是匯出圖唯一能追溯到人的東西（寫在 PNG metadata 裡）。它要是空的，那張圖就
  // 只剩網域，跟沒有編號一樣。
  it('編號就是匯出者的玩家代號', () => {
    setCurrentPlayer({ code: 'P000123', name: '測試' })
    expect(exportSerial()).toBe('P000123')
  })

  it('一般玩家一律記編號，連管理員模式開著也一樣', () => {
    setCurrentPlayer({ code: 'P000123', name: '測試' })
    expect(shouldMark()).toBe(true)
    // 管理員模式的勾只有管理員帳號按得到，但就算狀態被設起來，一般帳號還是要記
    setAdminMode(true)
    expect(shouldMark(), '非管理員帳號不該因為這個旗標就不記').toBe(true)
  })

  // 不記是一個要刻意做的動作：管理員模式每次重新載入都是關的，所以預設狀態下管理員
  // 匯出的圖跟一般會員完全一樣 —— 既不會忘了自己關著，也讓管理員測得到會員看到的結果。
  it('只有管理員帳號而且勾了管理員模式才不記', () => {
    setCurrentPlayer({ code: ADMIN_PLAYER_CODE, name: '管理員' })
    expect(shouldMark(), '沒勾的時候要比照一般會員').toBe(true)
    setAdminMode(true)
    expect(shouldMark(), '勾了才不記').toBe(false)
  })
})
