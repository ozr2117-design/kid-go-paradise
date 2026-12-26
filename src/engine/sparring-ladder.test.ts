import { describe, it, expect, beforeEach } from 'vitest';
import { GoCore } from './go-core';
import {
  SPARRING_LADDER_STAGES,
  getEffectiveKomi,
  isPureSelfTerritoryFill,
  detectCenterWallHabit,
  recordLadderGameResult,
  generateCoachDiagnosis,
  shouldSuggestEndgamePass,
  LadderProgressState,
} from './sparring-ladder';
import {
  DAILY_TARGET_COUNT,
  TERRITORY_DRILL_PUZZLES,
  getDailyTrainingPuzzles,
} from '../data/daily-challenges';

describe('Sparring Ladder, Handicap Fixes, Smart Diagnostics & 6 Territory Drills (v9.71)', () => {
  beforeEach(() => {
    if (typeof localStorage !== 'undefined') {
      localStorage.clear();
    }
  });

  it('starts at Stage 0 (20K 让 4 子), promotes after 2 valid wins, ignores <20-move games, and triggers gentle demote/break after 2 losses', () => {
    expect(SPARRING_LADDER_STAGES[0].aiLevel).toBe('23k');
    expect(SPARRING_LADDER_STAGES[0].handicap).toBe(4);
    expect(SPARRING_LADDER_STAGES[1].aiLevel).toBe('18k');
    expect(SPARRING_LADDER_STAGES[1].handicap).toBe(4);
    expect(SPARRING_LADDER_STAGES[2].aiLevel).toBe('novice');
    expect(SPARRING_LADDER_STAGES[2].handicap).toBe(3);

    let state: LadderProgressState = {
      stageIndex: 0,
      stageWins: 0,
      consecutiveLosses: 0,
      highestStageIndex: 0,
      parentFreeSelect: false,
    };

    // Short game (< 20 moves) must NOT advance stage
    const shortRes = recordLadderGameResult('player', 10, state);
    expect(shortRes.event).toBe('ignored_short_game');
    expect(shortRes.state.stageWins).toBe(0);
    expect(shortRes.suggestBreak).toBe(false);

    // Win 1 on Stage 0
    const w1 = recordLadderGameResult('player', 48, state);
    expect(w1.event).toBe('win_progress');
    expect(w1.state.stageIndex).toBe(0);
    expect(w1.state.stageWins).toBe(1);
    state = w1.state;

    // Win 2 on Stage 0 -> Promote to Stage 1 (18K 让 4 子·柔和过渡)
    const w2 = recordLadderGameResult('player', 60, state);
    expect(w2.event).toBe('promoted');
    expect(w2.state.stageIndex).toBe(1);
    expect(w2.state.stageWins).toBe(0);
    expect(w2.state.highestStageIndex).toBe(1);
    state = w2.state;

    // 2 consecutive losses on Stage 1 -> Gentle demote back to Stage 0 + suggestBreak
    const l1 = recordLadderGameResult('ai', 55, state);
    expect(l1.event).toBe('stay');
    expect(l1.suggestBreak).toBe(false);
    const l2 = recordLadderGameResult('ai', 55, l1.state);
    expect(l2.event).toBe('demoted');
    expect(l2.suggestBreak).toBe(true);
    expect(l2.breakMessage).toBeTruthy();
    expect(l2.state.stageIndex).toBe(0);
    expect(l2.state.consecutiveLosses).toBe(0);

    // 2 consecutive losses on Stage 0 -> Stays at Stage 0 but still suggests gentle break
    const s0l1 = recordLadderGameResult('ai', 55, l2.state);
    expect(s0l1.suggestBreak).toBe(false);
    const s0l2 = recordLadderGameResult('ai', 55, s0l1.state);
    expect(s0l2.event).toBe('stay');
    expect(s0l2.suggestBreak).toBe(true);
    expect(s0l2.state.stageIndex).toBe(0);
  });

  it('uses Chinese area scoring (子空皆地) and rescues territory from isolated 1-liberty dead invaders', () => {
    const h4 = GoCore.createHandicapBoard(13, 4);
    const areaStart = GoCore.estimateChineseArea(h4);
    // 4 handicap black stones must count toward black area under Chinese rules
    expect(areaStart.blackStones).toBe(4);
    expect(areaStart.black).toBeGreaterThanOrEqual(4);

    // Build a 9x9 board where Black encloses top-left 4x4 corner, with 1 doomed white invader in atari at (0,0)
    const b = GoCore.createEmptyBoard(9);
    for (let i = 0; i <= 4; i++) {
      b.grid[4][i] = 'black';
      b.grid[i][4] = 'black';
    }
    b.grid[0][0] = 'white';
    b.grid[0][1] = 'black'; // leaves white (0,0) with only 1 liberty at (0,1) -> wait (1,0) is empty -> actually (0,1) is y=0,x=1 so liberty is (0,1)? Let's put black at (1,0) so (0,0) has 1 liberty at (0,1)
    // Add distant white stones on bottom-right so board has both colors
    b.grid[8][8] = 'white';
    b.grid[7][8] = 'white';
    b.grid[8][7] = 'white';

    const chinese = GoCore.estimateChineseArea(b);
    const legacy = GoCore.estimateTerritory(b);
    // Legacy Japanese flood-fill turns the whole top-left corner neutral because of the single dead white stone
    expect(legacy.black).toBe(0);
    // Chinese area scoring + dead-invader rescue preserves Black's entire corner!
    expect(chinese.black).toBeGreaterThan(20);
  });

  it('suggests endgame pass on 13x13 only when late game and borders are mostly closed', () => {
    const early = GoCore.createEmptyBoard(13);
    expect(shouldSuggestEndgamePass(early)).toBe(false);

    // Construct a late-game 13x13 board split cleanly down column 6 with 66 recorded moves
    const late = GoCore.createEmptyBoard(13);
    for (let y = 0; y < 13; y++) {
      late.grid[y][5] = 'black';
      late.grid[y][7] = 'white';
    }
    late.moveHistory = Array.from({ length: 66 }, (_, i) => ({
      x: i % 13,
      y: Math.floor(i / 13) % 13,
      color: i % 2 === 0 ? 'black' : 'white',
    }));
    expect(shouldSuggestEndgamePass(late)).toBe(true);
  });

  it('uses 0.5 komi for all handicap games and standard komi for even games', () => {
    expect(getEffectiveKomi(13, 4)).toBe(0.5);
    expect(getEffectiveKomi(13, 2)).toBe(0.5);
    expect(getEffectiveKomi(19, 4)).toBe(0.5);
    expect(getEffectiveKomi(13, 0)).toBe(5.5);
    expect(getEffectiveKomi(19, 0)).toBe(7.5);
    expect(getEffectiveKomi(9, 0)).toBe(3.5);
  });

  it('preserves handicap stones when replaying moves on a handicap board (undo safety)', () => {
    const start = GoCore.createHandicapBoard(13, 4);
    expect(start.handicapStones?.length).toBe(4);
    expect(start.turn).toBe('white');
    const r1 = GoCore.playMove(start, { x: 2, y: 2 }, 'white').nextState;
    const r2 = GoCore.playMove(r1, { x: 2, y: 3 }, 'black').nextState;
    const r3 = GoCore.playMove(r2, { x: 10, y: 10 }, 'white').nextState;

    // Undo last 2 moves starting from createHandicapBoard(13, 4)
    let reverted = GoCore.createHandicapBoard(13, 4);
    for (const m of r3.moveHistory.slice(0, -2)) {
      reverted = GoCore.playMove(reverted, { x: m.x, y: m.y }, m.color).nextState;
    }
    expect(reverted.grid[3][3]).toBe('black');
    expect(reverted.grid[9][9]).toBe('black');
    expect(reverted.grid[2][2]).toBe('white');
    expect(reverted.turn).toBe('black');
  });

  it('detects pure self-territory fills without false positives on open corners or saves', () => {
    const b = GoCore.createEmptyBoard(9);
    // Fully enclosed top-left black pocket: (0,0), (1,0), (0,1), (1,1)
    for (const pt of [
      { x: 0, y: 2 },
      { x: 1, y: 2 },
      { x: 2, y: 2 },
      { x: 2, y: 1 },
      { x: 2, y: 0 },
    ]) {
      b.grid[pt.y][pt.x] = 'black';
    }
    // Playing inside (1, 1) is a pure self-territory fill
    expect(isPureSelfTerritoryFill(b, { x: 1, y: 1 }, 'black')).toBe(true);
    // Playing outside at (6, 6) is NOT a self-territory fill
    expect(isPureSelfTerritoryFill(b, { x: 6, y: 6 }, 'black')).toBe(false);
    // Playing at (3, 1) adjacent to black wall facing open board is NOT a self-territory fill
    expect(isPureSelfTerritoryFill(b, { x: 3, y: 1 }, 'black')).toBe(false);
  });

  it('generates targeted plain-language coach diagnosis for center-brick & self-fill losses', () => {
    const b = GoCore.createEmptyBoard(13);
    // Build a center brick (x,y in 4..8)
    for (let y = 4; y <= 8; y++) {
      for (let x = 4; x <= 8; x++) {
        b.grid[y][x] = 'black';
      }
    }
    const diagBrick = generateCoachDiagnosis({
      finalState: b,
      playerColor: 'black',
      winner: 'ai',
      playerCaptures: 29,
      aiCaptures: 0,
      selfFillCount: 1,
      avgThinkSec: 2.0,
    });
    expect(diagBrick.summary).toContain('砖头');
    expect(diagBrick.parentPraise.length).toBeGreaterThan(10);

    const diagSelfFill = generateCoachDiagnosis({
      finalState: GoCore.createEmptyBoard(13),
      playerColor: 'black',
      winner: 'ai',
      playerCaptures: 5,
      aiCaptures: 6,
      selfFillCount: 12,
      avgThinkSec: 1.8,
    });
    expect(diagSelfFill.summary).toContain('12');

    // Center-wall loss even with low captures (like real Game #152)
    const diagWallLowCap = generateCoachDiagnosis({
      finalState: b,
      playerColor: 'black',
      winner: 'ai',
      playerCaptures: 0,
      aiCaptures: 3,
      selfFillCount: 0,
      avgThinkSec: 1.4,
    });
    expect(diagWallLowCap.summary).toContain('砌围墙');
  });

  it('detects center-wall straight-line habit on 13x13 without false positives on corner/edge moves or rescues', () => {
    // Mimics real Game #152: Black connects D5 -> D6 -> D7 in the center interior
    let s = GoCore.createHandicapBoard(13, 4);
    s = GoCore.playMove(s, { x: 2, y: 7 }, 'white').nextState;
    s = GoCore.playMove(s, { x: 3, y: 8 }, 'black').nextState;
    s = GoCore.playMove(s, { x: 10, y: 10 }, 'white').nextState;
    s = GoCore.playMove(s, { x: 3, y: 7 }, 'black').nextState;
    s = GoCore.playMove(s, { x: 2, y: 8 }, 'white').nextState;
    s = GoCore.playMove(s, { x: 3, y: 6 }, 'black').nextState;

    expect(detectCenterWallHabit(s, 'black', { capturedCount: 0, wasRescuingAtari: false })).toBe(true);
    // Must NOT nag when rescuing an atari or capturing
    expect(detectCenterWallHabit(s, 'black', { capturedCount: 1, wasRescuingAtari: false })).toBe(false);
    expect(detectCenterWallHabit(s, 'black', { capturedCount: 0, wasRescuingAtari: true })).toBe(false);

    // Expanding toward the 2nd/3rd line edge/corner must NOT trigger center-wall alert
    let edgeGame = GoCore.createHandicapBoard(13, 4);
    edgeGame = GoCore.playMove(edgeGame, { x: 9, y: 2 }, 'white').nextState;
    edgeGame = GoCore.playMove(edgeGame, { x: 3, y: 2 }, 'black').nextState;
    edgeGame = GoCore.playMove(edgeGame, { x: 10, y: 4 }, 'white').nextState;
    edgeGame = GoCore.playMove(edgeGame, { x: 2, y: 3 }, 'black').nextState;
    edgeGame = GoCore.playMove(edgeGame, { x: 10, y: 5 }, 'white').nextState;
    edgeGame = GoCore.playMove(edgeGame, { x: 1, y: 3 }, 'black').nextState;
    expect(detectCenterWallHabit(edgeGame, 'black', { capturedCount: 0, wasRescuingAtari: false })).toBe(false);
  });

  it('validates all 10 territory drill puzzles are legal and daily training serves 6 focused drills without retired hard puzzles', () => {
    expect(DAILY_TARGET_COUNT).toBe(6);
    expect(TERRITORY_DRILL_PUZZLES.length).toBe(10);

    for (const p of TERRITORY_DRILL_PUZZLES) {
      const b = GoCore.createEmptyBoard(p.boardSize);
      const occupied = new Set<string>();
      for (const pt of p.initialBoard.black) {
        const k = `${pt.x},${pt.y}`;
        expect(occupied.has(k), `${p.id} overlap at ${k}`).toBe(false);
        occupied.add(k);
        b.grid[pt.y][pt.x] = 'black';
      }
      for (const pt of p.initialBoard.white) {
        const k = `${pt.x},${pt.y}`;
        expect(occupied.has(k), `${p.id} overlap at ${k}`).toBe(false);
        occupied.add(k);
        b.grid[pt.y][pt.x] = 'white';
      }
      // Every initial stone group must have >= 1 liberty
      for (let y = 0; y < p.boardSize; y++) {
        for (let x = 0; x < p.boardSize; x++) {
          if (b.grid[y][x] !== null) {
            const grp = GoCore.findGroup(b.grid, { x, y });
            expect(grp && grp.liberties.length >= 1, `${p.id} zero-liberty stone at (${x},${y})`).toBe(true);
          }
        }
      }
      const sol = p.solutionTree.move!;
      const res = GoCore.playMove(b, sol, p.initialTurn);
      expect(res.error, `${p.id} solution illegal: ${res.error}`).toBeUndefined();
    }

    const daily = getDailyTrainingPuzzles('2026-12-25');
    expect(daily.puzzles.length).toBe(6);
    const terrCount = daily.puzzles.filter((p) => p.id.startsWith('terr-')).length;
    expect(terrCount).toBe(4);
    const retired = new Set(['daily-c2', 'daily-c4', 'daily-c8', 'daily-c11']);
    for (const p of daily.puzzles) {
      expect(retired.has(p.id)).toBe(false);
    }
  });
});
