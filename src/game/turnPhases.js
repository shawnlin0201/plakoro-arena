/*
 * 對戰的階段機 —— 這一局現在停在哪裡、在等誰做什麼、做完之後能去哪裡。
 *
 * 為什麼要有這一份
 * ================
 * 原本只有「有哪些階段」（turnSteps.js），沒有「每個階段在等什麼」。結果是每一張畫面
 * 自己去猜：2D 猜對了（它跟引擎一起長大），3D 對戰桌接上來的時候猜錯了五次 ——
 * 出招槽、判定面板、傷害數字、連打、選招時機，每一次都是畫面自己記了一份狀態，
 * 然後在引擎改變狀態時沒跟上。
 *
 * 那五個錯有同一個形狀：畫面問自己，不是問引擎。所以把「引擎在等什麼」寫成資料，
 * 一份，誰要用誰讀。
 *
 * 這一份也是線上對戰的規格
 * ========================
 * 伺服器要擋住「不是你的回合卻送上來的動作」，靠的就是 actor + waitingOn：這一步是
 * 誰的決定、只接受哪一個動作。斷線重連要回到原狀，靠的是 needs：那個階段要繼續下去，
 * 快照裡非有不可的欄位。
 *
 * 所以這裡每一欄都不是註解，是規格：
 *   actor     誰的決定。不等於「誰的回合」—— そそのかす 把選招交給對手，重擲則是
 *             「下指令的人挑、骰子的主人擲」，流程中途換人。
 *   waitingOn 要收到哪個動作才會離開這個階段。伺服器只該接受這一個。
 *   next      合法的下一站。不在名單上的轉移就是錯的。
 *   needs     要從快照把這一局接回這個階段，非有不可的欄位。
 *
 * 進化在哪裡
 * ==========
 * 進化沒有自己的階段 —— 它發生在 resolve 裡面，由效果佇列的 SPECIAL_EVOLVE 觸發
 * （見 game/evolution.js 的 advanceStage）。但它會改掉後面每個階段都要讀的東西，
 * 所以單獨列在 EVOLUTION_MUTATES：那是重連時一定要帶回來的，少一樣就會變成
 * 「進化過的角色用著進化前的手牌」這種只有現場才看得出來的錯。
 */

/** 這一步是誰的決定。 */
export const ACTOR = {
  /** 回合的主人。 */
  TURN_PLAYER: 'turnPlayer',
  /** 引擎在 state.actorKey 指名的人 —— 跟回合主人不一定是同一個。 */
  NAMED: 'actorKey',
  /** 雙方各自做自己的，做完才一起往下。 */
  BOTH: 'both',
  /** 沒有人要做決定：動畫、結算、勝負揭曉。 */
  NONE: 'none'
}

/**
 * 每個階段的規格。鍵就是 state.phase 的值。
 *
 * needs 列的是「接回這個階段」要的欄位，不是「這個階段會動到」的欄位 ——
 * 重連要的是前者。
 */
export const PHASES = {
  select: {
    step: null,
    actor: ACTOR.BOTH,
    waitingOn: ['confirmCharacterMoves', 'setEnergyDice', 'setDiceMode', 'startBattle'],
    next: ['drawingFirst', 'moveSelect'],
    needs: ['diceMode', 'players.character', 'players.moveIds', 'players.loadout', 'players.energyDice']
  },
  drawingFirst: {
    step: null,
    actor: ACTOR.NONE,
    // 結果在進這個階段之前就決定好了，兩邊只是播同一段動畫。
    waitingOn: ['startBattle'],
    next: ['moveSelect'],
    needs: ['pendingFirstPick']
  },

  moveSelect: {
    step: 'moveSelect',
    // 平常是回合主人，そそのかす（SPECIAL_PICK_ENEMY_WAZA）時是對手 —— 引擎用
    // moveActorKey() 算出來寫進 actorKey。
    actor: ACTOR.NAMED,
    waitingOn: ['pickMove'],
    next: ['diceRoll'],
    needs: ['turnPlayer', 'actorKey', 'turnCount', 'players.moveIds', 'players.mods', 'players.committedLastMoveId']
  },

  diceRoll: {
    step: 'diceRoll',
    actor: ACTOR.TURN_PLAYER,
    // 虛擬骰：擲出來的結果寫進 setDiceRollResult。
    // 實體骰：骰子在真的桌上，app 看不到，玩家自己回報（setEvolveDieFace 之類）後直接 resolveTurn。
    waitingOn: ['setDiceRollResult', 'resolveTurn', 'backToMoveSelect'],
    // 回 moveSelect 是玩家按返回；重擲效果會岔出去 rerollPick。
    next: ['rerollPick', 'resolve', 'moveSelect'],
    needs: [
      'turnPlayer', 'selectedMove', 'repeatActive',
      'charaDieFace', 'evolveDieFace', 'energyRolledTypes', 'energyDieTypes', 'energySuccess',
      'players.mods', 'players.energyDice', 'players.stageIndex'
    ]
  },
  rerollPick: {
    step: 'diceRoll',
    // 下指令的那一方挑哪幾顆重擲（ほりかえす／ジュエルフラッシュ）。
    actor: ACTOR.NAMED,
    waitingOn: ['submitDiceReroll'],
    next: ['rerollThrow'],
    needs: ['diceRerollRequest', 'energyDieTypes']
  },
  rerollThrow: {
    step: 'diceRoll',
    // 換人：骰子的主人重擲被指定的那幾顆。全遊戲唯一一個回合中途換 actor 的地方。
    actor: ACTOR.NAMED,
    waitingOn: ['setDiceRollResult', 'clearDiceRerollRequest'],
    next: ['diceRoll'],
    needs: ['diceRerollRequest', 'energyDieTypes']
  },

  resolve: {
    step: 'resolve',
    actor: ACTOR.NONE,
    // 效果佇列自己往下跑；要問玩家的時候才岔到下面三個階段。
    waitingOn: [],
    // 回 diceRoll 是連打（SPECIAL_REPEAT）：同一招再來一次，不換人。
    next: ['effectPrompt', 'charaThrowTask', 'energyThrowTask', 'turnResultConfirm', 'moveSelect', 'diceRoll', 'win'],
    needs: ['effectCtx', 'selectedMove', 'turnPlayer']
  },
  effectPrompt: {
    step: 'resolve',
    actor: ACTOR.NAMED,
    waitingOn: ['submitEffectPrompt', 'pickBindWazaMove'],
    next: ['resolve'],
    needs: ['effectCtx', 'effectAsk']
  },
  charaThrowTask: {
    step: 'resolve',
    actor: ACTOR.NAMED,
    waitingOn: ['finishCharaThrowTask'],
    next: ['resolve'],
    needs: ['effectCtx', 'throwTask']
  },
  energyThrowTask: {
    step: 'resolve',
    actor: ACTOR.NAMED,
    waitingOn: ['submitEnergyThrowResult'],
    next: ['resolve'],
    needs: ['effectCtx', 'throwTask']
  },

  turnResultConfirm: {
    step: 'damage',
    // 連線對戰才會停在這裡：等對手也看過這一擲的結果再交棒。
    actor: ACTOR.NAMED,
    waitingOn: ['confirmTurnResult'],
    next: ['moveSelect'],
    needs: ['turnResult']
  },

  win: {
    step: null,
    actor: ACTOR.NONE,
    waitingOn: ['resetGame'],
    next: ['select'],
    needs: ['winner']
  }
}

/** 所有階段的名字。 */
export const ALL_PHASES = Object.keys(PHASES)

/**
 * 進化會改掉的欄位（發生在 resolve 裡，見 evolution.js 的 advanceStage）。
 *
 * 進化沒有自己的階段，但它改的每一樣都是後面階段要讀的：手牌決定選招、stageIndex
 * 決定這一階擲幾顆能量骰、character 決定弱點與立牌。重連時少帶其中一樣，就會變成
 * 「進化過的角色用著進化前的手牌」—— 不會報錯，只會算錯。
 */
export const EVOLUTION_MUTATES = ['stageIndex', 'character', 'moveIds', 'maxHp', 'hp']

/** 這個階段在等的動作裡，有沒有這一個。伺服器用來擋不該收的指令。 */
export function phaseAccepts(phase, action) {
  return (PHASES[phase]?.waitingOn || []).includes(action)
}

/** 從 from 走到 to 是合法的轉移嗎。 */
export function isLegalTransition(from, to) {
  return (PHASES[from]?.next || []).includes(to)
}
