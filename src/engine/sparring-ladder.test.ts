import { describe, it, expect, beforeEach } from 'vitest';
import { GoCore } from './go-core';
import {
  SPARRING_LADDER_STAGES,
  getEffectiveKomi,
  isPureSelfTerritoryFill,
  recordLadderGameResult,
  generateCoachDiagnosis,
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

  it('starts at Stage 0 (20K 让 4 子), promotes after 2 valid wins, ignores <20-move games, and demotes after 3 losses', () => {
    expect(SPARRING_LADDER_STAGES[0].aiLevel).toBe('23k');
    expect(SPARRING_LADDER_STAGES[0].handicap).toBe(4);
    expect(SPARRING_LADDER_STAGES[1].aiLevel).toBe('novice');
    expect(SPARRING_LADDER_STAGES[1].handicap).toBe(4);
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

    // Win 1 on Stage 0
    const w1 = recordLadderGameResult('player', 48, state);
    expect(w1.event).toBe('win_progress');
    expect(w1.state.stageIndex).toBe(0);
    expect(w1.state.stageWins).toBe(1);
    state = w1.state;

    // Win 2 on Stage 0 -> Promote to Stage 1 (18K 让 4 子)
    const w2 = recordLadderGameResult('player', 60, state);
    expect(w2.event).toBe('promoted');
    expect(w2.state.stageIndex).toBe(1);
    expect(w2.state.stageWins).toBe(0);
    expect(w2.state.highestStageIndex).toBe(1);
    state = w2.state;

    // 3 consecutive losses on Stage 1 -> Auto-demote half-step back to Stage 0
    const l1 = recordLadderGameResult('ai', 55, state);
    expect(l1.event).toBe('stay');
    const l2 = recordLadderGameResult('ai', 55, l1.state);
    expect(l2.event).toBe('stay');
    const l3 = recordLadderGameResult('ai', 55, l2.state);
    expect(l3.event).toBe('demoted');
    expect(l3.state.stageIndex).toBe(0);
    expect(l3.state.consecutiveLosses).toBe(0);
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
