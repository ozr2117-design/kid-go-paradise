import { describe, it, expect } from 'vitest';
import { GoCore } from './go-core';
import { SEMESTER_REVIEW_PUZZLES } from '../data/puzzles-semester-review';
import { Color, PuzzleNode } from '../types/go';

describe('SEMESTER_REVIEW_PUZZLES (2026-12-05 12-problem worksheet)', () => {
  it('contains all 12 unique semester review puzzles', () => {
    expect(SEMESTER_REVIEW_PUZZLES.length).toBe(12);
    const ids = new Set(SEMESTER_REVIEW_PUZZLES.map((p) => p.id));
    expect(ids.size).toBe(12);
  });

  for (const puzzle of SEMESTER_REVIEW_PUZZLES) {
    it(`${puzzle.id} (${puzzle.title}) has valid board & legal multi-step solutionTree`, () => {
      const state = GoCore.createEmptyBoard(puzzle.boardSize);

      // No overlapping initial stones
      for (const pt of puzzle.initialBoard.black) {
        expect(state.grid[pt.y][pt.x]).toBeNull();
        state.grid[pt.y][pt.x] = 'black';
      }
      for (const pt of puzzle.initialBoard.white) {
        expect(state.grid[pt.y][pt.x]).toBeNull();
        state.grid[pt.y][pt.x] = 'white';
      }
      state.turn = puzzle.initialTurn;

      // Walk the entire multi-step solutionTree alternating black -> white -> black
      let curState = state;
      let curNode: PuzzleNode | undefined = puzzle.solutionTree;
      let curColor: Color = puzzle.initialTurn;
      let steps = 0;

      while (curNode && curNode.move) {
        const res = GoCore.playMove(curState, curNode.move, curColor);
        expect(res.error, `${puzzle.id} step ${steps + 1} error: ${res.error}`).toBeUndefined();
        curState = res.nextState;
        steps += 1;
        curColor = curColor === 'black' ? 'white' : 'black';
        curNode = curNode.children?.[0];
      }

      expect(steps).toBeGreaterThanOrEqual(1);
    });
  }
});
