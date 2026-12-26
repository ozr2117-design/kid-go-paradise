import { AISparringLevel, BoardState, Color, Point } from '../types/go';
import { GoCore } from './go-core';
import { KataGoCandidateMove, KataGoRichMoveResult } from './pc-katago-client';

export type KidMoveMood =
  | 'opening'
  | 'dragon_rescue'
  | 'capture'
  | 'double_atari'
  | 'atari'
  | 'cut'
  | 'follow_fight'
  | 'normal';

export interface KidMoveSelection {
  move: Point | null;
  mood: KidMoveMood;
  /** Debug metadata for logging / testing */
  debugReason?: string;
}

interface RankKidTuning {
  followWeight: number;
  tenukiPenalty: number;
  greedyWeight: number;
  cutWeight: number;
  thinOverplayBonus: number;
  temperature: number;
  minHumanPrior: number;
  maxScoreDropFromBest: number;
}

const DIRS: readonly Point[] = [
  { x: 1, y: 0 },
  { x: -1, y: 0 },
  { x: 0, y: 1 },
  { x: 0, y: -1 },
];

const DIAGS: readonly Point[] = [
  { x: 1, y: 1 },
  { x: 1, y: -1 },
  { x: -1, y: 1 },
  { x: -1, y: -1 },
];

function inBounds(size: number, x: number, y: number): boolean {
  return x >= 0 && x < size && y >= 0 && y < size;
}

function getRankTuning(level: AISparringLevel): RankKidTuning {
  switch (level) {
    case '23k':
      // 第 1 关 20K 启蒙机（纯人类策略柔和版）：保持同龄感但不狂杀，目标 45% - 55% 有来有回
      return {
        followWeight: 0.95,
        tenukiPenalty: 1.0,
        greedyWeight: 0.72,
        cutWeight: 0.72,
        thinOverplayBonus: 0.65,
        temperature: 1.25,
        minHumanPrior: 0.002,
        maxScoreDropFromBest: 7.5,
      };
    case '18k':
      // 第 2 关 18K 柔和过渡版：衔接 20K 到标准 18K，不跳崖
      return {
        followWeight: 1.2,
        tenukiPenalty: 1.65,
        greedyWeight: 1.05,
        cutWeight: 1.05,
        thinOverplayBonus: 0.55,
        temperature: 1.05,
        minHumanPrior: 0.003,
        maxScoreDropFromBest: 5.5,
      };
    case '15k':
    case 'grandmaster':
      return {
        followWeight: 1.05,
        tenukiPenalty: 1.45,
        greedyWeight: 1.1,
        cutWeight: 1.15,
        thinOverplayBonus: 0.15,
        temperature: 0.52,
        minHumanPrior: 0.006,
        maxScoreDropFromBest: 2.2,
      };
    case '16k':
    case 'master':
      return {
        followWeight: 1.2,
        tenukiPenalty: 1.75,
        greedyWeight: 1.25,
        cutWeight: 1.25,
        thinOverplayBonus: 0.25,
        temperature: 0.65,
        minHumanPrior: 0.005,
        maxScoreDropFromBest: 2.6,
      };
    case '17k':
    case 'club':
      return {
        followWeight: 1.35,
        tenukiPenalty: 2.05,
        greedyWeight: 1.38,
        cutWeight: 1.35,
        thinOverplayBonus: 0.35,
        temperature: 0.78,
        minHumanPrior: 0.004,
        maxScoreDropFromBest: 3.1,
      };
    default:
      // 18K / novice: strongest kid-like greed & tunnel-vision while keeping real technique
      return {
        followWeight: 1.5,
        tenukiPenalty: 2.35,
        greedyWeight: 1.5,
        cutWeight: 1.45,
        thinOverplayBonus: 0.45,
        temperature: 0.92,
        minHumanPrior: 0.0035,
        maxScoreDropFromBest: 3.6,
      };
  }
}

/**
 * Checks if `pt` is a true 1-point eye of `color` (must not self-fill unless capturing).
 */
function isOwnTrueEye(state: BoardState, pt: Point, color: Color): boolean {
  const { size, grid } = state;
  if (grid[pt.y][pt.x] !== null) return false;

  // All orthogonal neighbors must belong to `color`
  for (const d of DIRS) {
    const nx = pt.x + d.x;
    const ny = pt.y + d.y;
    if (!inBounds(size, nx, ny)) continue;
    if (grid[ny][nx] !== color) return false;
  }

  // Diagonal control: at most 1 enemy diagonal in center, 0 on edge/corner
  const isEdge = pt.x === 0 || pt.x === size - 1 || pt.y === 0 || pt.y === size - 1;
  let oppDiags = 0;
  let totalDiags = 0;
  for (const d of DIAGS) {
    const nx = pt.x + d.x;
    const ny = pt.y + d.y;
    if (!inBounds(size, nx, ny)) continue;
    totalDiags++;
    if (grid[ny][nx] !== null && grid[ny][nx] !== color) {
      oppDiags++;
    }
  }
  if (totalDiags === 0) return false;
  return isEdge ? oppDiags === 0 : oppDiags <= 1;
}

/**
 * Collects all distinct groups of `targetColor` currently in 1-liberty atari.
 */
function findAtariGroups(
  state: BoardState,
  targetColor: Color
): Array<{ key: string; points: Point[]; liberty: Point }> {
  const visited = new Set<string>();
  const result: Array<{ key: string; points: Point[]; liberty: Point }> = [];

  for (let y = 0; y < state.size; y++) {
    for (let x = 0; x < state.size; x++) {
      if (state.grid[y][x] !== targetColor) continue;
      const k = `${x},${y}`;
      if (visited.has(k)) continue;
      const grp = GoCore.findGroup(state.grid, { x, y });
      if (!grp) continue;
      for (const p of grp.points) {
        visited.add(`${p.x},${p.y}`);
      }
      if (grp.liberties.length === 1) {
        result.push({
          key: k,
          points: grp.points,
          liberty: grp.liberties[0],
        });
      }
    }
  }

  return result;
}

/**
 * Finds emergency rescue/counter-capture points for big friendly dragons (>= 3 stones in 1-liberty atari).
 */
function findBigDragonRescueMoves(state: BoardState, color: Color): Point[] {
  const oppColor: Color = color === 'black' ? 'white' : 'black';
  const bigAtariGroups = findAtariGroups(state, color).filter((g) => g.points.length >= 3);
  if (bigAtariGroups.length === 0) return [];

  const rescueCandidates = new Map<string, Point>();
  for (const grp of bigAtariGroups) {
    // 1. Extending from the dragon's single remaining liberty
    rescueCandidates.set(`${grp.liberty.x},${grp.liberty.y}`, grp.liberty);

    // 2. Counter-capturing any adjacent 1-liberty enemy group
    const seenEnemy = new Set<string>();
    for (const s of grp.points) {
      for (const d of DIRS) {
        const nx = s.x + d.x;
        const ny = s.y + d.y;
        if (!inBounds(state.size, nx, ny)) continue;
        if (state.grid[ny][nx] !== oppColor) continue;
        const ek = `${nx},${ny}`;
        if (seenEnemy.has(ek)) continue;
        const eGrp = GoCore.findGroup(state.grid, { x: nx, y: ny });
        if (!eGrp) continue;
        for (const ep of eGrp.points) seenEnemy.add(`${ep.x},${ep.y}`);
        if (eGrp.liberties.length === 1) {
          const lib = eGrp.liberties[0];
          rescueCandidates.set(`${lib.x},${lib.y}`, lib);
        }
      }
    }
  }

  // Keep only moves that genuinely save at least one big dragon (liberties >= 2 after move)
  const viable: Point[] = [];
  for (const pt of rescueCandidates.values()) {
    const sim = GoCore.playMove(state, pt, color);
    if (sim.error) continue;
    const saved = bigAtariGroups.some((grp) => {
      const anchor = grp.points[0];
      if (sim.nextState.grid[anchor.y][anchor.x] !== color) return false;
      const afterGrp = GoCore.findGroup(sim.nextState.grid, anchor);
      return Boolean(afterGrp && afterGrp.liberties.length >= 2);
    });
    if (saved) {
      viable.push(pt);
    }
  }

  return viable;
}

/**
 * Checks whether a move is a dumb 1-liberty self-atari gift.
 * Allows genuine snapback / throw-in (if it simultaneously captures or puts an enemy group into 1 liberty).
 */
function isDumbSelfAtariGift(
  sim: ReturnType<typeof GoCore.playMove>,
  pt: Point,
  color: Color
): boolean {
  if (sim.captured.length > 0) return false;
  const myGrp = GoCore.findGroup(sim.nextState.grid, pt);
  if (!myGrp || myGrp.liberties.length > 1) return false;

  // Allow throw-in / snapback only if it puts an adjacent enemy group into 1 liberty AND our sacrificed group is 1 stone
  const oppColor: Color = color === 'black' ? 'white' : 'black';
  if (myGrp.points.length === 1) {
    for (const d of DIRS) {
      const nx = pt.x + d.x;
      const ny = pt.y + d.y;
      if (!inBounds(sim.nextState.size, nx, ny)) continue;
      if (sim.nextState.grid[ny][nx] !== oppColor) continue;
      const eGrp = GoCore.findGroup(sim.nextState.grid, { x: nx, y: ny });
      if (eGrp && eGrp.liberties.length === 1 && eGrp.points.length >= 2) {
        return false; // legitimate throw-in / nakade / snapback
      }
    }
  }
  return true;
}

function getAdjacentEnemyGroupsBefore(
  state: BoardState,
  pt: Point,
  oppColor: Color
): Array<{ id: string; stones: number; liberties: number }> {
  const seen = new Set<string>();
  const groups: Array<{ id: string; stones: number; liberties: number }> = [];
  for (const d of DIRS) {
    const nx = pt.x + d.x;
    const ny = pt.y + d.y;
    if (!inBounds(state.size, nx, ny)) continue;
    if (state.grid[ny][nx] !== oppColor) continue;
    const k = `${nx},${ny}`;
    if (seen.has(k)) continue;
    const grp = GoCore.findGroup(state.grid, { x: nx, y: ny });
    if (!grp) continue;
    const canonical = `${grp.points[0].x},${grp.points[0].y}`;
    for (const p of grp.points) seen.add(`${p.x},${p.y}`);
    groups.push({ id: canonical, stones: grp.points.length, liberties: grp.liberties.length });
  }
  return groups;
}

function getAdjacentEnemyGroupsAfter(
  nextState: BoardState,
  pt: Point,
  oppColor: Color
): Array<{ id: string; stones: number; liberties: number }> {
  const seen = new Set<string>();
  const groups: Array<{ id: string; stones: number; liberties: number }> = [];
  for (const d of DIRS) {
    const nx = pt.x + d.x;
    const ny = pt.y + d.y;
    if (!inBounds(nextState.size, nx, ny)) continue;
    if (nextState.grid[ny][nx] !== oppColor) continue;
    const k = `${nx},${ny}`;
    if (seen.has(k)) continue;
    const grp = GoCore.findGroup(nextState.grid, { x: nx, y: ny });
    if (!grp) continue;
    const canonical = `${grp.points[0].x},${grp.points[0].y}`;
    for (const p of grp.points) seen.add(`${p.x},${p.y}`);
    groups.push({ id: canonical, stones: grp.points.length, liberties: grp.liberties.length });
  }
  return groups;
}

function hasAnyContactWithOwnStones(state: BoardState, pt: Point, ownColor: Color): boolean {
  for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      if (dx === 0 && dy === 0) continue;
      const nx = pt.x + dx;
      const ny = pt.y + dy;
      if (inBounds(state.size, nx, ny) && state.grid[ny][nx] === ownColor) {
        return true;
      }
    }
  }
  return false;
}

interface ScoredCandidate {
  point: Point;
  prior: number;
  score: number;
  mood: KidMoveMood;
  chebDist: number;
  reason: string;
}

function sampleWithTemperature(
  items: ScoredCandidate[],
  temperature: number,
  rng: () => number
): ScoredCandidate {
  if (items.length === 1 || temperature <= 0.05) {
    return items[0];
  }
  const top = items.slice(0, 6);
  const maxScore = top[0].score;
  const weights = top.map((it) => Math.exp((it.score - maxScore) / temperature));
  const sum = weights.reduce((a, b) => a + b, 0);
  if (sum <= 0 || !Number.isFinite(sum)) {
    return top[0];
  }
  let r = rng() * sum;
  for (let i = 0; i < top.length; i++) {
    r -= weights[i];
    if (r <= 0) return top[i];
  }
  return top[0];
}

/**
 * Core "同龄小朋友 (拟真好战型)" move selector over KataGo Human-SL candidates.
 *
 * Design pillars:
 * 1. Real technique foundation: every candidate comes from KataGo Human-SL neural policy.
 * 2. Opening grace: takes 1-2 normal corners in early opening before locking into fighting mode.
 * 3. Kid tunnel-vision & greed: strongly gravitates toward opponent's last move, loves captures,
 *    ataris, cuts, and contact fights; resists calm global tenuki when local fighting exists.
 * 4. Hard safety floor: never plays dumb 1-liberty self-atari gifts, never fills own true eyes,
 *    and always fights to save big friendly dragons (>= 3 stones) in 1-liberty atari.
 */
export function selectKidPlaystyleMove(
  state: BoardState,
  color: Color,
  level: AISparringLevel,
  richResult: KataGoRichMoveResult,
  rng: () => number = Math.random
): KidMoveSelection {
  const oppColor: Color = color === 'black' ? 'white' : 'black';
  const tuning = getRankTuning(level);

  // 0. Preserve clean endgame pass when KataGo decides game is over
  if (richResult.move === null && richResult.passPrior >= 0.45) {
    return { move: null, mood: 'normal', debugReason: 'endgame-pass' };
  }

  // Merge rich candidates + default move into deduplicated map
  const candMap = new Map<string, KataGoCandidateMove>();
  for (const c of richResult.candidates || []) {
    if (inBounds(state.size, c.x, c.y)) {
      candMap.set(`${c.x},${c.y}`, c);
    }
  }
  if (richResult.move && inBounds(state.size, richResult.move.x, richResult.move.y)) {
    const dk = `${richResult.move.x},${richResult.move.y}`;
    if (!candMap.has(dk)) {
      candMap.set(dk, { x: richResult.move.x, y: richResult.move.y, prior: 0.12 });
    }
  }

  // Backward compatibility: older APK/server without `candidates`
  if (candMap.size === 0) {
    return { move: richResult.move, mood: 'normal', debugReason: 'legacy-fallback' };
  }

  // 1. Hard Safety Floor: Big dragon (>= 3 stones) in 1-liberty atari MUST be rescued if possible
  const bigDragonRescues = findBigDragonRescueMoves(state, color);
  if (bigDragonRescues.length > 0) {
    const scoredRescues: ScoredCandidate[] = bigDragonRescues.map((pt) => {
      const c = candMap.get(`${pt.x},${pt.y}`);
      const sim = GoCore.playMove(state, pt, color);
      const capBonus = sim.captured.length * 1.5;
      const myGrp = GoCore.findGroup(sim.nextState.grid, pt);
      const libBonus = myGrp ? Math.min(myGrp.liberties.length, 5) * 0.45 : 0;
      const priorBonus = c ? Math.log(Math.max(c.prior, 0.005)) * 0.4 : -1.5;
      return {
        point: pt,
        prior: c?.prior ?? 0.05,
        score: 10 + capBonus + libBonus + priorBonus,
        mood: sim.captured.length > 0 ? 'capture' : 'dragon_rescue',
        chebDist: 0,
        reason: `big-dragon-rescue(cap=${sim.captured.length})`,
      };
    });
    scoredRescues.sort((a, b) => b.score - a.score);
    return {
      move: scoredRescues[0].point,
      mood: scoredRescues[0].mood,
      debugReason: scoredRescues[0].reason,
    };
  }

  // Determine whether we are in the opening grace period (first 1-2 corners in even games)
  const hasHandicap = Boolean(state.handicapStones && state.handicapStones.length > 0);
  const oppLastMove =
    state.lastMove && state.lastMove.color === oppColor ? state.lastMove : null;
  const contactAlreadyStarted = oppLastMove
    ? hasAnyContactWithOwnStones(state, oppLastMove, color)
    : false;
  const isOpeningGrace = !hasHandicap && state.moveHistory.length < 4 && !contactAlreadyStarted;

  // Evaluate candidate pool & apply hard safety filters
  const rawList = Array.from(candMap.values());
  const topPrior = rawList.reduce((m, c) => Math.max(m, c.prior), 0.01);

  // Check if there exists at least one plausible local fighting candidate near oppLastMove
  let hasLocalFightingCandidate = false;
  if (!isOpeningGrace && oppLastMove) {
    for (const c of rawList) {
      if (c.prior < Math.max(tuning.minHumanPrior, 0.012)) continue;
      const cheb = Math.max(Math.abs(c.x - oppLastMove.x), Math.abs(c.y - oppLastMove.y));
      if (cheb <= 2) {
        const sim = GoCore.playMove(state, c, color);
        if (!sim.error && !isOwnTrueEye(state, c, color) && !isDumbSelfAtariGift(sim, c, color)) {
          hasLocalFightingCandidate = true;
          break;
        }
      }
    }
  }

  // Also check if any small friendly group (1-2 stones) is currently in atari
  const smallAtariLiberties = new Set<string>();
  for (const grp of findAtariGroups(state, color)) {
    if (grp.points.length <= 2) {
      smallAtariLiberties.add(`${grp.liberty.x},${grp.liberty.y}`);
    }
  }

  const scored: ScoredCandidate[] = [];

  for (const c of rawList) {
    // Prune extremely low-probability noise unless it's KataGo's own chosen move
    const isDefaultMove =
      richResult.move !== null && c.x === richResult.move.x && c.y === richResult.move.y;
    if (!isDefaultMove && c.prior < tuning.minHumanPrior && c.prior < topPrior * 0.03) {
      continue;
    }

    const pt: Point = { x: c.x, y: c.y };
    const sim = GoCore.playMove(state, pt, color);
    if (sim.error) continue;

    // Hard safety filters: no true eye self-fill, no dumb 1-liberty self-atari
    if (sim.captured.length === 0 && isOwnTrueEye(state, pt, color)) continue;
    if (isDumbSelfAtariGift(sim, pt, color)) continue;

    const myGrp = GoCore.findGroup(sim.nextState.grid, pt);
    const myLiberties = myGrp ? myGrp.liberties.length : 0;

    // Base score: genuine KataGo Human-SL neural shape quality
    let score = Math.log(Math.max(c.prior, 0.001));
    let mood: KidMoveMood = isOpeningGrace ? 'opening' : 'normal';
    const tags: string[] = [];

    const chebDist = oppLastMove
      ? Math.max(Math.abs(c.x - oppLastMove.x), Math.abs(c.y - oppLastMove.y))
      : 99;
    const manhDist = oppLastMove
      ? Math.abs(c.x - oppLastMove.x) + Math.abs(c.y - oppLastMove.y)
      : 99;

    if (isOpeningGrace) {
      // Early opening: stay natural, just gently prefer solid corner/star moves (Human-SL prior already does this)
      tags.push('opening');
    } else {
      // 2. Follow-magnet toward opponent's last move (爱跟着下，恋战不爱脱先)
      if (oppLastMove) {
        if (manhDist === 1) {
          score += tuning.followWeight * 2.05;
          tags.push('follow-adj');
          mood = 'follow_fight';
        } else if (chebDist === 1) {
          score += tuning.followWeight * 1.7;
          tags.push('follow-diag');
          mood = 'follow_fight';
        } else if (chebDist === 2) {
          score += tuning.followWeight * 1.1;
          tags.push('follow-near');
          mood = 'follow_fight';
        } else if (chebDist === 3) {
          score += tuning.followWeight * 0.4;
        } else if (chebDist >= 5 && hasLocalFightingCandidate) {
          // Kids hate calmly tenuki-ing away while a fight is right in front of them!
          score -= tuning.tenukiPenalty;
          tags.push('anti-tenuki');
        }
      }

      // 3. Tactical greed & fighting instincts
      const beforeAdjEnemies = getAdjacentEnemyGroupsBefore(state, pt, oppColor);
      const afterAdjEnemies = getAdjacentEnemyGroupsAfter(sim.nextState, pt, oppColor);

      // 3a. Direct capture (贪吃提子)
      if (sim.captured.length > 0) {
        score += tuning.greedyWeight * (1.55 + Math.min(sim.captured.length, 5) * 0.3);
        mood = 'capture';
        tags.push(`cap=${sim.captured.length}`);
      }

      // 3b. Putting opponent groups into 1-liberty atari / double atari (爱叫吃/双打吃)
      let atariCount = 0;
      let atariStoneSum = 0;
      let squeezeToTwoCount = 0;
      for (const eg of afterAdjEnemies) {
        if (eg.liberties === 1) {
          atariCount++;
          atariStoneSum += eg.stones;
        } else if (eg.liberties === 2) {
          const prev = beforeAdjEnemies.find((b) => b.id === eg.id);
          if (prev && prev.liberties >= 3) {
            squeezeToTwoCount++;
          }
        }
      }

      if (atariCount >= 2) {
        score += tuning.greedyWeight * 2.25;
        if (mood !== 'capture') mood = 'double_atari';
        tags.push('double-atari');
      } else if (atariCount === 1) {
        score += tuning.greedyWeight * (1.25 + Math.min(atariStoneSum, 4) * 0.15);
        if (mood !== 'capture') mood = 'atari';
        tags.push('atari');
      } else if (squeezeToTwoCount > 0 && myLiberties >= 2) {
        score += tuning.greedyWeight * 0.55;
        tags.push('squeeze-2lib');
      }

      // 3c. Cutting move: touching >= 2 distinct enemy groups orthogonally (爱切断)
      if (beforeAdjEnemies.length >= 2 && myLiberties >= 2) {
        score += tuning.cutWeight * 1.2;
        if (mood === 'normal' || mood === 'follow_fight') mood = 'cut';
        tags.push('cut');
      } else if (beforeAdjEnemies.length >= 1 && myLiberties >= 2) {
        // Direct contact fighting
        score += 0.38;
        tags.push('contact');
      }

      // 3d. Mild kid-style overplay: feisty 2-liberty cut/atari leaves punishable thinness for the child to counter!
      if ((atariCount >= 1 || beforeAdjEnemies.length >= 2) && myLiberties === 2) {
        score += tuning.thinOverplayBonus;
        tags.push('feisty-2lib');
      }

      // 3e. Small group rescue gets a modest bump (NOT forced lock, so tunnel-vision can happen!)
      if (smallAtariLiberties.has(`${pt.x},${pt.y}`) && myLiberties >= 2) {
        score += 0.65;
        tags.push('small-rescue');
      }
    }

    // Light guard against severe searched blunders if KataGo actually searched multiple moves
    if (typeof c.winrate === 'number' && c.winrate < 0.08 && richResult.move) {
      score -= 0.8;
    }

    scored.push({
      point: pt,
      prior: c.prior,
      score,
      mood,
      chebDist,
      reason: `${tags.join('+') || 'shape'}|p=${c.prior.toFixed(3)}|s=${score.toFixed(2)}`,
    });
  }

  // Safety fallback if every candidate got filtered out
  if (scored.length === 0) {
    if (richResult.move) {
      const sim = GoCore.playMove(state, richResult.move, color);
      if (!sim.error) {
        return { move: richResult.move, mood: 'normal', debugReason: 'default-after-filter' };
      }
    }
    return { move: null, mood: 'normal', debugReason: 'no-safe-candidate' };
  }

  scored.sort((a, b) => b.score - a.score);

  // Filter out candidates too far below the best re-ranked option before softmax sampling
  const bestScore = scored[0].score;
  const pool = scored.filter((item) => bestScore - item.score <= tuning.maxScoreDropFromBest);

  const chosen = sampleWithTemperature(
    pool.length > 0 ? pool : [scored[0]],
    isOpeningGrace ? Math.min(tuning.temperature, 0.55) : tuning.temperature,
    rng
  );

  return {
    move: chosen.point,
    mood: chosen.mood,
    debugReason: chosen.reason,
  };
}

const KID_DIALOGUES: Record<KidMoveMood, string[]> = {
  opening: [
    '我先占个大角角，等会儿我们来切磋！',
    '角上归我啦，看看你准备往哪儿走！',
    '哈哈，先稳稳占好角，马上开战！',
  ],
  dragon_rescue: [
    '哇差点被你围住了，我的大龙快跑！',
    '好险好险，差点被吃，赶紧连回家！',
    '才不给你吃呢，我要冲出去！',
  ],
  capture: [
    '耶！吃到棋子啦，好开心！',
    '哈哈，这几颗子被我抓住咯！',
    '嘿嘿，我提掉你的子啦，换你反击！',
  ],
  double_atari: [
    '哇哈哈，发现双打吃啦！看你救哪边！',
    '嘿嘿，两边一起叫吃，小心哦！',
  ],
  atari: [
    '叫吃！你的棋子只剩一口气啦！',
    '抓住机会啦，我要紧气打吃你！',
    '看招！这步叫吃你挡得住吗？',
  ],
  cut: [
    '嘿嘿，我要从这里切断你！',
    '别想连在一起，看我把你分开！',
    '冲进去分断！我们就在这儿比一比！',
  ],
  follow_fight: [
    '你下这儿我也跟过来，贴身比一比！',
    '别跑呀，就在这里硬碰硬！',
    '我要紧跟着你，不让你轻松围地盘！',
    '哈哈，看我贴过来和你打一架！',
  ],
  normal: [
    '嗯……我走这里，轮到你啦！',
    '这步棋怎么样，换你出招咯！',
  ],
};

/**
 * Picks a lively, friendly peer-kid dialogue line matching the tactical mood,
 * avoiding repeating the previous line verbatim.
 */
export function getKidMoodDialogue(mood: KidMoveMood, lastDialogue?: string): string {
  const pool = KID_DIALOGUES[mood] || KID_DIALOGUES.normal;
  const filtered = lastDialogue && pool.length > 1 ? pool.filter((s) => s !== lastDialogue) : pool;
  return filtered[Math.floor(Math.random() * filtered.length)] || pool[0];
}
