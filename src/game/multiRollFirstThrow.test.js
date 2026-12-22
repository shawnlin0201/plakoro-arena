/*
 * 合計 N 擲的招式，第一擲有沒有被算進去。
 *
 * 第一擲不是另外擲的 —— 它就是這一回合本來就擲了的那一次（見 multiRollStart 的
 * 註解）。中不中由玩家選到的那一列決定，而「選到的是不是這一列」目前是用物件
 * 參照比的。畫面若拿到的是另一份招式資料，參照就對不上，第一擲會一律算成沒中。
 */
import { describe, expect, it } from 'vitest'
import { multiRollStart } from './effectQueue'

const ce = { orientations: ['立', '上', '下'], type: 'DAMAGE_EXTRA_2CHARADICE', value: 50 }
const mv = { id: 'ESW03-008', name: '雙重發射器', chara: [ce] }

describe('第一擲的計數', () => {
  it('選到那一列（同一個物件）→ 第一擲算中', () => {
    const r = multiRollStart(mv, { kind: 'chara', ce })
    expect(r.multi).toEqual({ thrown: 1, hits: 1 })
  })

  it('選的是「成功但無加成」→ 第一擲算沒中，但剩下的還是要擲', () => {
    const r = multiRollStart(mv, { kind: 'success' })
    expect(r.multi).toEqual({ thrown: 1, hits: 0 })
  })

  it('出招失敗 → 整招不進多擲流程', () => {
    expect(multiRollStart(mv, { kind: 'fail' })).toBeNull()
  })

  it('內容一樣但不是同一個物件的那一列，也要算中', () => {
    // 這是真正會咬人的一條：畫面拿到的招式資料若是另一份拷貝（例如另一個
    // useCharacterData 實例、或經過一次 JSON 來回），參照比不出來，第一擲就被
    // 當成沒中 —— 玩家明明選了加成那一列，傷害卻少一次。
    const copy = JSON.parse(JSON.stringify(ce))
    const r = multiRollStart(mv, { kind: 'chara', ce: copy })
    expect(r.multi).toEqual({ thrown: 1, hits: 1 })
  })
})
