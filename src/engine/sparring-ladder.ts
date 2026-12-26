import { AISparringLevel, BoardSize, BoardState, Color, Point } from '../types/go';
import { GoCore } from './go-core';

export interface LadderStage {
  index: number;
  id: string;
  title: string;
  shortLabel: string;
  aiLevel: AISparringLevel;
  opponentName: string;
  rankLabel: string;
  avatar: string;
  handicap: number;
  boardSize: BoardSize;
  winsToAdvance: number;
  goalHint: string;
}

export const SPARRING_LADDER_STAGES: LadderStage[] = [
  {
    index: 0,
    id: 'stage-20k-h4',
    title: '第 1 关 · 20K 启蒙机（让 4 子）',
    shortLabel: '第1关 · 20K 让4子',
    aiLevel: '23k',
    opponentName: '20K 启蒙机',
    rankLabel: '20K',
    avatar: '🐣',
    handicap: 4,
    boardSize: 13,
    winsToAdvance: 2,
    goalHint: '用 4 颗星位黑子往四边角落扩张地盘，赢 2 盘解锁 18K！',
  },
  {
    index: 1,
    id: 'stage-18k-h4',
    title: '第 2 关 · 18K 小智机（让 4 子·柔和过渡）',
    shortLabel: '第2关 · 18K 让4子',
    aiLevel: '18k',
    opponentName: '18K 小智机',
    rankLabel: '18K',
    avatar: '🤖',
    handicap: 4,
    boardSize: 13,
    winsToAdvance: 2,
    goalHint: '稳守角地、别把棋子全堆在中间，赢 2 盘进入让 3 子！',
  },
  {
    index: 2,
    id: 'stage-18k-h3',
    title: '第 3 关 · 18K 小智机（让 3 子）',
    shortLabel: '第3关 · 18K 让3子',
    aiLevel: 'novice',
    opponentName: '18K 小智机',
    rankLabel: '18K',
    avatar: '🤖',
    handicap: 3,
    boardSize: 13,
    winsToAdvance: 2,
    goalHint: '主动去占第 4 个空角，不自填自家空，赢 2 盘进入让 2 子！',
  },
  {
    index: 3,
    id: 'stage-18k-h2',
    title: '第 4 关 · 18K 小智机（让 2 子）',
    shortLabel: '第4关 · 18K 让2子',
    aiLevel: 'novice',
    opponentName: '18K 小智机',
    rankLabel: '18K',
    avatar: '🤖',
    handicap: 2,
    boardSize: 13,
    winsToAdvance: 2,
    goalHint: '先占大角再拆边，看见红圈危险警报先救子，赢 2 盘冲分先！',
  },
  {
    index: 4,
    id: 'stage-18k-h0',
    title: '第 5 关 · 18K 小智机（分先）',
    shortLabel: '第5关 · 18K 分先',
    aiLevel: 'novice',
    opponentName: '18K 小智机',
    rankLabel: '18K',
    avatar: '🤖',
    handicap: 0,
    boardSize: 13,
    winsToAdvance: 2,
    goalHint: '堂堂正正分先对决！赢 2 盘正式解锁 17K 巡逻机！',
  },
  {
    index: 5,
    id: 'stage-17k-h2',
    title: '第 6 关 · 17K 巡逻机（让 2 子）',
    shortLabel: '第6关 · 17K 让2子',
    aiLevel: 'club',
    opponentName: '17K 巡逻机',
    rankLabel: '17K',
    avatar: '🚁',
    handicap: 2,
    boardSize: 13,
    winsToAdvance: 2,
    goalHint: '巡逻机会主动打入和叫吃，守好角地并稳稳反击！',
  },
  {
    index: 6,
    id: 'stage-17k-h0',
    title: '第 7 关 · 17K 巡逻机（分先）',
    shortLabel: '第7关 · 17K 分先',
    aiLevel: 'club',
    opponentName: '17K 巡逻机',
    rankLabel: '17K',
    avatar: '🚁',
    handicap: 0,
    boardSize: 13,
    winsToAdvance: 2,
    goalHint: '分先稳吃 17K，赢 2 盘解锁 16K 哨兵机！',
  },
  {
    index: 7,
    id: 'stage-16k-h2',
    title: '第 8 关 · 16K 哨兵机（让 2 子）',
    shortLabel: '第8关 · 16K 让2子',
    aiLevel: 'master',
    opponentName: '16K 哨兵机',
    rankLabel: '16K',
    avatar: '🛡️',
    handicap: 2,
    boardSize: 13,
    winsToAdvance: 2,
    goalHint: '哨兵机算气更稳，注意每块棋及时做出两只真眼！',
  },
  {
    index: 8,
    id: 'stage-16k-h0',
    title: '第 9 关 · 16K 哨兵机（分先）',
    shortLabel: '第9关 · 16K 分先',
    aiLevel: 'master',
    opponentName: '16K 哨兵机',
    rankLabel: '16K',
    avatar: '🛡️',
    handicap: 0,
    boardSize: 13,
    winsToAdvance: 2,
    goalHint: '距离寒假 15K 目标只差一步，稳住节奏！',
  },
  {
    index: 9,
    id: 'stage-15k-h2',
    title: '第 10 关 · 15K 冲锋机（让 2 子）',
    shortLabel: '第10关 · 15K 让2子',
    aiLevel: 'grandmaster',
    opponentName: '15K 冲锋机',
    rankLabel: '15K',
    avatar: '⚔️',
    handicap: 2,
    boardSize: 13,
    winsToAdvance: 2,
    goalHint: '寒假冲段决战！守住金角银边，拿下 2 胜！',
  },
  {
    index: 10,
    id: 'stage-15k-h0',
    title: '第 11 关 · 15K 冲锋机（分先巅峰）',
    shortLabel: '第11关 · 15K 分先',
    aiLevel: 'grandmaster',
    opponentName: '15K 冲锋机',
    rankLabel: '15K',
    avatar: '🏆',
    handicap: 0,
    boardSize: 13,
    winsToAdvance: 99,
    goalHint: '你已站上 15K 巅峰关！尽情享受高质量实战吧！',
  },
];

export interface LadderProgressState {
  stageIndex: number;
  stageWins: number;
  consecutiveLosses: number;
  highestStageIndex: number;
  parentFreeSelect: boolean;
}

export interface LadderUpdateResult {
  state: LadderProgressState;
  event: 'promoted' | 'demoted' | 'win_progress' | 'stay' | 'ignored_short_game';
  bannerText: string;
  previousStage: LadderStage;
  currentStage: LadderStage;
  suggestBreak: boolean;
  breakMessage?: string;
}

export interface CoachDiagnosisResult {
  summary: string;
  parentPraise: string;
  tipForNextGame: string;
  selfFillCount: number;
  firstLineWasteCount: number;
  centerBrickRatio: number;
}

const LADDER_STORAGE_KEY = 'weiqi_sparring_ladder_v1';
export const LADDER_CHANGE_EVENT = 'weiqi-ladder-changed';
export const MIN_MOVES_FOR_LADDER_COUNT = 20;

export function getStageByIndex(index: number): LadderStage {
  const clamped = Math.max(0, Math.min(SPARRING_LADDER_STAGES.length - 1, Math.floor(index)));
  return SPARRING_LADDER_STAGES[clamped];
}

export function loadLadderState(): LadderProgressState {
  const fallback: LadderProgressState = {
    stageIndex: 0,
    stageWins: 0,
    consecutiveLosses: 0,
    highestStageIndex: 0,
    parentFreeSelect: false,
  };
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = localStorage.getItem(LADDER_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<LadderProgressState>;
    const stageIndex =
      typeof parsed.stageIndex === 'number'
        ? Math.max(0, Math.min(SPARRING_LADDER_STAGES.length - 1, Math.floor(parsed.stageIndex)))
        : 0;
    const highestStageIndex =
      typeof parsed.highestStageIndex === 'number'
        ? Math.max(stageIndex, Math.min(SPARRING_LADDER_STAGES.length - 1, Math.floor(parsed.highestStageIndex)))
        : stageIndex;
    return {
      stageIndex,
      stageWins: typeof parsed.stageWins === 'number' && parsed.stageWins >= 0 ? Math.floor(parsed.stageWins) : 0,
      consecutiveLosses:
        typeof parsed.consecutiveLosses === 'number' && parsed.consecutiveLosses >= 0
          ? Math.floor(parsed.consecutiveLosses)
          : 0,
      highestStageIndex,
      parentFreeSelect: Boolean(parsed.parentFreeSelect),
    };
  } catch {
    return fallback;
  }
}

export function saveLadderState(state: LadderProgressState, notify = true): LadderProgressState {
  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(LADDER_STORAGE_KEY, JSON.stringify(state));
    } catch {
      // ignore storage errors
    }
    if (notify) {
      window.dispatchEvent(new CustomEvent(LADDER_CHANGE_EVENT, { detail: state }));
    }
  }
  return state;
}

export function setParentLadderStage(stageIndex: number): LadderProgressState {
  const cur = loadLadderState();
  const clamped = Math.max(0, Math.min(SPARRING_LADDER_STAGES.length - 1, Math.floor(stageIndex)));
  const next: LadderProgressState = {
    ...cur,
    stageIndex: clamped,
    stageWins: 0,
    consecutiveLosses: 0,
    highestStageIndex: Math.max(cur.highestStageIndex, clamped),
  };
  return saveLadderState(next, true);
}

export function setParentFreeSelectMode(enabled: boolean): LadderProgressState {
  const cur = loadLadderState();
  const next: LadderProgressState = {
    ...cur,
    parentFreeSelect: enabled,
  };
  return saveLadderState(next, true);
}

export function recordLadderGameResult(
  winner: 'player' | 'ai' | 'draw',
  totalMoves: number,
  currentState?: LadderProgressState
): LadderUpdateResult {
  const cur = currentState ? { ...currentState } : loadLadderState();
  const prevStage = getStageByIndex(cur.stageIndex);

  if (totalMoves < MIN_MOVES_FOR_LADDER_COUNT) {
    return {
      state: cur,
      event: 'ignored_short_game',
      bannerText: `本局手数少于 ${MIN_MOVES_FOR_LADDER_COUNT} 手，不计入闯关进度，认真下完一盘就能攒星星啦！`,
      previousStage: prevStage,
      currentStage: prevStage,
      suggestBreak: false,
    };
  }

  if (winner === 'player') {
    const nextWins = cur.stageWins + 1;
    const isTopStage = cur.stageIndex >= SPARRING_LADDER_STAGES.length - 1;

    if (!isTopStage && nextWins >= prevStage.winsToAdvance) {
      const nextStageIdx = cur.stageIndex + 1;
      const nextStage = getStageByIndex(nextStageIdx);
      const nextState: LadderProgressState = {
        ...cur,
        stageIndex: nextStageIdx,
        stageWins: 0,
        consecutiveLosses: 0,
        highestStageIndex: Math.max(cur.highestStageIndex, nextStageIdx),
      };
      saveLadderState(nextState, true);
      return {
        state: nextState,
        event: 'promoted',
        bannerText: `通关升级！成功击败【${prevStage.shortLabel}】，解锁新关卡【${nextStage.shortLabel}】！`,
        previousStage: prevStage,
        currentStage: nextStage,
        suggestBreak: false,
      };
    }

    const nextState: LadderProgressState = {
      ...cur,
      stageWins: nextWins,
      consecutiveLosses: 0,
    };
    saveLadderState(nextState, true);
    const remain = Math.max(1, prevStage.winsToAdvance - nextWins);
    return {
      state: nextState,
      event: 'win_progress',
      bannerText: isTopStage
        ? `巅峰连胜！已在【${prevStage.shortLabel}】拿下第 ${nextWins} 场胜利！`
        : `闯关星星 +1（${nextWins}/${prevStage.winsToAdvance}）！再赢 ${remain} 盘就能解锁下一关！`,
      previousStage: prevStage,
      currentStage: prevStage,
      suggestBreak: false,
    };
  }

  if (winner === 'ai') {
    const nextLosses = cur.consecutiveLosses + 1;
    // 连输 2 盘即启动防上头温柔台阶：若非第 1 关则自动退半关缓冲，同时温和提醒休息（不硬锁屏）
    if (nextLosses >= 2 && cur.stageIndex > 0) {
      const nextStageIdx = cur.stageIndex - 1;
      const nextStage = getStageByIndex(nextStageIdx);
      const nextState: LadderProgressState = {
        ...cur,
        stageIndex: nextStageIdx,
        stageWins: 0,
        consecutiveLosses: 0,
      };
      saveLadderState(nextState, true);
      return {
        state: nextState,
        event: 'demoted',
        bannerText: `温柔缓冲启动：已先调回【${nextStage.shortLabel}】找回赢棋手感，赢 2 盘立刻杀回来！`,
        previousStage: prevStage,
        currentStage: nextStage,
        suggestBreak: true,
        breakMessage: '小脑瓜连下两盘有点累啦！已经帮你把对手调柔和了一小格，可以休息喝口水，明天上来更好赢～',
      };
    }

    const nextState: LadderProgressState = {
      ...cur,
      consecutiveLosses: nextLosses,
    };
    saveLadderState(nextState, true);
    const hitBreakThreshold = nextLosses >= 2;
    return {
      state: nextState,
      event: 'stay',
      bannerText: hitBreakThreshold
        ? `已经认真拼了 2 盘啦！当前【${prevStage.shortLabel}】进度 ${cur.stageWins}/${prevStage.winsToAdvance}，先歇一歇明天精力满满必胜！`
        : `当前关卡【${prevStage.shortLabel}】进度 ${cur.stageWins}/${prevStage.winsToAdvance}，总结一处小细节，下盘翻盘！`,
      previousStage: prevStage,
      currentStage: prevStage,
      suggestBreak: hitBreakThreshold,
      breakMessage: hitBreakThreshold
        ? '小脑瓜连下两盘有点累啦！休息一下、看看刚才的彩色地毯，明天上来肯定赢！'
        : undefined,
    };
  }

  // Draw
  const nextState: LadderProgressState = {
    ...cur,
    consecutiveLosses: 0,
  };
  saveLadderState(nextState, true);
  return {
    state: nextState,
    event: 'stay',
    bannerText: `平局握手言和！继续守住【${prevStage.shortLabel}】（当前 ${cur.stageWins}/${prevStage.winsToAdvance} 胜）！`,
    previousStage: prevStage,
    currentStage: prevStage,
    suggestBreak: false,
  };
}

/**
 * Determine whether a 13x13 (or 9x9) game has reached the endgame where borders are mostly closed
 * and a 5-7 year old should be gently reminded to click "停一手" to count territory instead of self-filling.
 */
export function shouldSuggestEndgamePass(state: BoardState): boolean {
  if (state.isGameOver) return false;
  const moveCount = state.moveHistory.length;
  const area = GoCore.estimateChineseArea(state);

  if (state.size === 9) {
    return (moveCount >= 32 && area.neutral <= 8) || (moveCount >= 42 && area.neutral <= 14);
  }
  if (state.size === 13) {
    return (moveCount >= 65 && area.neutral <= 16) || (moveCount >= 78 && area.neutral <= 24);
  }
  if (state.size === 19) {
    return moveCount >= 165 && area.neutral <= 32;
  }
  return false;
}

/**
 * Effective komi rule: handicap games always use 0.5 komi (no 5.5/7.5 penalty on Black).
 */
export function getEffectiveKomi(boardSize: BoardSize, handicapCount: number): number {
  if (handicapCount > 0) return 0.5;
  return boardSize === 19 ? 7.5 : boardSize === 13 ? 5.5 : 3.5;
}

/**
 * Detect if playing `point` is filling inside a 100% self-enclosed safe territory
 * (no enemy neighbor, no capture, region strictly bounded by playerColor, and all
 * adjacent player groups already have >= 3 liberties so it's not saving/connecting an atari).
 */
export function isPureSelfTerritoryFill(
  prevState: BoardState,
  point: Point,
  playerColor: Color
): boolean {
  const size = prevState.size;
  if (
    point.x < 0 ||
    point.x >= size ||
    point.y < 0 ||
    point.y >= size ||
    prevState.grid[point.y][point.x] !== null
  ) {
    return false;
  }

  const oppColor: Color = playerColor === 'black' ? 'white' : 'black';
  const dirs = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ];

  // Must have at least 2 orthogonal player stones or edges around, and zero enemy stones adjacent
  let adjPlayerGroupsSafe = true;
  let hasAdjPlayer = false;
  for (const [dx, dy] of dirs) {
    const nx = point.x + dx;
    const ny = point.y + dy;
    if (nx < 0 || nx >= size || ny < 0 || ny >= size) continue;
    const cell = prevState.grid[ny][nx];
    if (cell === oppColor) return false;
    if (cell === playerColor) {
      hasAdjPlayer = true;
      const grp = GoCore.findGroup(prevState.grid, { x: nx, y: ny });
      if (!grp || grp.liberties.length <= 2) {
        adjPlayerGroupsSafe = false;
      }
    }
  }
  if (!hasAdjPlayer || !adjPlayerGroupsSafe) return false;

  // Flood-fill the empty region containing `point`
  const visited = new Set<string>();
  const queue: Point[] = [point];
  visited.add(`${point.x},${point.y}`);
  let touchesPlayer = false;
  let touchesOpp = false;
  let regionSize = 0;

  while (queue.length > 0) {
    const cur = queue.shift()!;
    regionSize++;
    // Very large open board (>35% of board) is not a closed pocket
    if (regionSize > Math.floor(size * size * 0.35)) {
      return false;
    }
    for (const [dx, dy] of dirs) {
      const nx = cur.x + dx;
      const ny = cur.y + dy;
      if (nx < 0 || nx >= size || ny < 0 || ny >= size) continue;
      const cell = prevState.grid[ny][nx];
      if (cell === null) {
        const key = `${nx},${ny}`;
        if (!visited.has(key)) {
          visited.add(key);
          queue.push({ x: nx, y: ny });
        }
      } else if (cell === playerColor) {
        touchesPlayer = true;
      } else {
        touchesOpp = true;
      }
    }
  }

  return touchesPlayer && !touchesOpp && regionSize >= 1;
}

/**
 * Detects the classic 5-to-7-year-old "building a wall/box in the center" habit
 * (e.g., connecting the 4 star points in a straight middle line while ignoring
 * the 4 corners and edges).
 * Triggers ONLY in the opening/early-midgame (<= 40 moves) on >= 13x13 boards,
 * when the player's last 3 consecutive moves are ALL inside the interior box
 * (4th line and inward, away from 1-to-3 edge/corner walls) and tightly clumped,
 * without capturing or rescuing an atari.
 */
export function detectCenterWallHabit(
  state: BoardState,
  playerColor: Color,
  opts?: { capturedCount?: number; wasRescuingAtari?: boolean }
): boolean {
  if (state.size < 13) return false;
  if (state.moveHistory.length > 40) return false;
  if (opts?.capturedCount && opts.capturedCount > 0) return false;
  if (opts?.wasRescuingAtari) return false;

  const playerMoves = state.moveHistory.filter((m) => m.color === playerColor);
  if (playerMoves.length < 3) return false;

  const recent3 = playerMoves.slice(-3);
  const minC = 3;
  const maxC = state.size - 4; // 3..9 on 13x13 (4-line and inward)

  // All 3 recent moves must stay strictly inside the interior (never touching 1-to-3 edge/corner)
  for (const m of recent3) {
    if (m.x < minC || m.x > maxC || m.y < minC || m.y > maxC) {
      return false;
    }
  }

  // Must be tightly clumped like drawing a line/wall (Manhattan <= 2 between consecutive moves)
  // OR at least 2 of the 3 stones already have >= 2 orthogonal friendly neighbors (thick brick)
  const d12 = Math.abs(recent3[0].x - recent3[1].x) + Math.abs(recent3[0].y - recent3[1].y);
  const d23 = Math.abs(recent3[1].x - recent3[2].x) + Math.abs(recent3[1].y - recent3[2].y);
  if (d12 <= 2 && d23 <= 2) {
    return true;
  }

  const dirs = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ];
  let thickCount = 0;
  for (const m of recent3) {
    let adjFriendly = 0;
    for (const [dx, dy] of dirs) {
      const nx = m.x + dx;
      const ny = m.y + dy;
      if (nx >= 0 && nx < state.size && ny >= 0 && ny < state.size) {
        if (state.grid[ny][nx] === playerColor) adjFriendly++;
      }
    }
    if (adjFriendly >= 2) thickCount++;
  }
  return thickCount >= 2;
}

/**
 * Generate a plain-language 1-sentence coach diagnosis + 1-sentence parent praise
 * tailored to 5-7 year olds transitioning from capture-brain to territory-brain.
 */
export function generateCoachDiagnosis(params: {
  finalState: BoardState;
  playerColor: Color;
  winner: 'player' | 'ai' | 'draw';
  playerCaptures: number;
  aiCaptures: number;
  selfFillCount: number;
  avgThinkSec: number;
}): CoachDiagnosisResult {
  const { finalState, playerColor, winner, playerCaptures, aiCaptures, selfFillCount, avgThinkSec } = params;
  const size = finalState.size;

  let playerStonesOnBoard = 0;
  let centerStones = 0;
  let cornerEdgeStones = 0;
  const centerMin = size >= 13 ? 3 : 2;
  const centerMax = size - 1 - centerMin;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (finalState.grid[y][x] === playerColor) {
        playerStonesOnBoard++;
        if (x >= centerMin && x <= centerMax && y >= centerMin && y <= centerMax) {
          centerStones++;
        } else {
          cornerEdgeStones++;
        }
      }
    }
  }

  let firstLineWasteCount = 0;
  for (const m of finalState.moveHistory) {
    if (m.color !== playerColor) continue;
    if (m.x === 0 || m.x === size - 1 || m.y === 0 || m.y === size - 1) {
      firstLineWasteCount++;
    }
  }

  const centerBrickRatio = playerStonesOnBoard > 0 ? centerStones / playerStonesOnBoard : 0;

  let summary = '';
  let tipForNextGame = '';

  if (winner === 'player') {
    if (selfFillCount >= 4) {
      summary = `这盘赢得很棒！如果少往自己已经围好的绿地毯里多填 ${selfFillCount} 颗棋子，你还能再多赢一大片地盘！`;
      tipForNextGame = '下盘记住：自家安全空里不放子，多往外面大空跑！';
    } else if (cornerEdgeStones > centerStones) {
      summary = '这盘太漂亮了！你把角和边都稳稳圈进自己地毯里，这就是真正会围地盘的小棋手！';
      tipForNextGame = '继续保持“先占角、再围边、看清气”的节奏！';
    } else {
      summary = `这盘打得真解气！吃掉对手 ${playerCaptures} 颗子还守住了地盘，稳稳拿下胜利！`;
      tipForNextGame = '下盘开局继续先抢四个大角，赢棋会更轻松！';
    }
  } else {
    if (playerCaptures >= 12 && playerCaptures > aiCaptures * 2 && centerBrickRatio >= 0.52) {
      summary = `你吃子其实超厉害（吃了 ${playerCaptures} 颗），这盘输只是因为棋子太集中在中间“筑砖头”，把外面大边大角让给白棋了！`;
      tipForNextGame = '下盘前 15 手先往四条边和四个角占绿地毯，别只在中间抱团！';
    } else if (selfFillCount >= 5) {
      summary = `这盘你在自家已经围死的空里多填了 ${selfFillCount} 颗“自己人的棋”，白白少了好多目，把这几步省下来去外面抢角就能赢！`;
      tipForNextGame = '看见绿色安全地毯就别往里放子啦，转身去抢还没圈住的大地盘！';
    } else if (aiCaptures >= 18 && avgThinkSec > 0 && avgThinkSec < 1.5) {
      summary = `这盘落子太快（平均 ${avgThinkSec.toFixed(1)} 秒一手），没来得及救红圈里快没气的棋块，被对手吃了一大串！`;
      tipForNextGame = '看见棋盘红圈警报就先停 2 秒，救出只剩 1 口气的大哥再进攻！';
    } else if (firstLineWasteCount >= 12) {
      summary = `这盘在最边上的一路线爬了 ${firstLineWasteCount} 手，一路线围不到地盘；往里面挪到三路线、四路线，一下子就能圈出双倍大空！`;
      tipForNextGame = '口诀：三路围地最划算，尽量少走一路线！';
    } else if (centerBrickRatio >= 0.58) {
      summary = '这盘棋子大部分都堆在正中间“砌围墙”啦，把四个大角和四条边全让给白棋了！';
      tipForNextGame = '口诀：靠墙占角最省子！下盘别在中间画方框，先往四个角落靠墙围地！';
    } else {
      summary = '这盘拼得很认真！中盘再多留意绿色和橙色地毯的边界，先守住自己的大角，下盘就能反超！';
      tipForNextGame = '先占大角、挡住白棋往角里钻，边角守住就稳赢！';
    }
  }

  let parentPraise = '';
  if (winner === 'player') {
    parentPraise = '宝贝这盘太稳了，你不仅会吃子，还会占大角围自己的地毯，刚才那几步看得妈妈/爸爸都佩服！';
  } else if (playerCaptures >= 10) {
    parentPraise = `宝贝你吃子功夫真厉害，一口气吃了对手 ${playerCaptures} 颗！下盘咱们把力气用在抢四个大角上，肯定把电脑赢回来！`;
  } else if (avgThinkSec >= 2.2) {
    parentPraise = `虽然这盘差一点点，但你每步都肯停下来动脑筋（平均想了 ${avgThinkSec.toFixed(1)} 秒），这个好习惯比赢一盘棋还值钱！`;
  } else {
    parentPraise = '宝贝能认真坚持下完一整盘就特别棒！刚才绿地毯和红圈警报我们都看到了，下盘专心先抢角，一定能赢回来！';
  }

  return {
    summary,
    parentPraise,
    tipForNextGame,
    selfFillCount,
    firstLineWasteCount,
    centerBrickRatio,
  };
}
