import { BoardSize, BoardState, Color, Point, StoneGroup, Move } from '../types/go';

export class GoCore {
  /**
   * Create an initial empty board state
   */
  static createEmptyBoard(size: BoardSize = 9): BoardState {
    const grid: (Color | null)[][] = Array.from({ length: size }, () =>
      Array.from({ length: size }, () => null)
    );

    return {
      size,
      grid,
      turn: 'black',
      captures: { black: 0, white: 0 },
      lastMove: null,
      koPoint: null,
      moveHistory: [],
      consecutivePasses: 0,
      isGameOver: false,
      winner: null,
    };
  }

  /**
   * Clone a board state deeply
   */
  static cloneState(state: BoardState): BoardState {
    return {
      size: state.size,
      grid: state.grid.map((row) => [...row]),
      turn: state.turn,
      captures: { ...state.captures },
      lastMove: state.lastMove ? { ...state.lastMove } : null,
      koPoint: state.koPoint ? { ...state.koPoint } : null,
      moveHistory: state.moveHistory.map((m) => ({ ...m })),
      handicapStones: state.handicapStones ? state.handicapStones.map((p) => ({ ...p })) : undefined,
      consecutivePasses: state.consecutivePasses,
      isGameOver: state.isGameOver,
      winner: state.winner,
      winReason: state.winReason,
    };
  }

  /**
   * Check if a point is within board boundaries
   */
  static isInside(p: Point, size: BoardSize): boolean {
    return p.x >= 0 && p.x < size && p.y >= 0 && p.y < size;
  }

  /**
   * Get 4 orthogonal neighbors
   */
  static getNeighbors(p: Point, size: BoardSize): Point[] {
    const deltas = [
      { x: 0, y: -1 },
      { x: 0, y: 1 },
      { x: -1, y: 0 },
      { x: 1, y: 0 },
    ];
    const neighbors: Point[] = [];
    for (const d of deltas) {
      const np = { x: p.x + d.x, y: p.y + d.y };
      if (this.isInside(np, size)) {
        neighbors.push(np);
      }
    }
    return neighbors;
  }

  /**
   * Point equality helper
   */
  static pointsEqual(a: Point | null, b: Point | null): boolean {
    if (!a || !b) return false;
    return a.x === b.x && a.y === b.y;
  }

  /**
   * Find connected stone group starting from a point, including its liberties
   */
  static findGroup(grid: (Color | null)[][], start: Point): StoneGroup | null {
    const size = grid.length as BoardSize;
    if (!this.isInside(start, size)) return null;
    const color = grid[start.y][start.x];
    if (!color) return null;

    const visitedStones = new Set<string>();
    const stonePoints: Point[] = [];
    const libertyPoints = new Map<string, Point>();
    const queue: Point[] = [start];
    visitedStones.add(`${start.x},${start.y}`);

    while (queue.length > 0) {
      const curr = queue.shift()!;
      stonePoints.push(curr);

      for (const neighbor of this.getNeighbors(curr, size)) {
        const neighborColor = grid[neighbor.y][neighbor.x];
        const key = `${neighbor.x},${neighbor.y}`;

        if (neighborColor === null) {
          // It's a liberty!
          libertyPoints.set(key, neighbor);
        } else if (neighborColor === color && !visitedStones.has(key)) {
          visitedStones.add(key);
          queue.push(neighbor);
        }
      }
    }

    return {
      color,
      points: stonePoints,
      liberties: Array.from(libertyPoints.values()),
    };
  }

  /**
   * Validate if a move is legal without mutating state
   */
  static isLegalMove(
    state: BoardState,
    move: Point,
    color: Color = state.turn
  ): { legal: boolean; reason?: string } {
    if (state.isGameOver) {
      return { legal: false, reason: '对局已结束' };
    }

    if (!this.isInside(move, state.size)) {
      return { legal: false, reason: '超出棋盘范围' };
    }

    if (state.grid[move.y][move.x] !== null) {
      return { legal: false, reason: '此处已有棋子' };
    }

    // Check simple Ko
    if (state.koPoint && this.pointsEqual(state.koPoint, move)) {
      return { legal: false, reason: '打劫禁着点（同形不能立即回提）' };
    }

    // Simulate move to check captures and suicide
    const opponentColor: Color = color === 'black' ? 'white' : 'black';
    const tempGrid = state.grid.map((row) => [...row]);
    tempGrid[move.y][move.x] = color;

    // Check if any opponent group would be captured
    let capturedStonesCount = 0;
    const neighbors = this.getNeighbors(move, state.size);
    const checkedGroups = new Set<string>();

    for (const n of neighbors) {
      if (tempGrid[n.y][n.x] === opponentColor) {
        const groupKey = `${n.x},${n.y}`;
        if (!checkedGroups.has(groupKey)) {
          const group = this.findGroup(tempGrid, n);
          if (group) {
            for (const p of group.points) {
              checkedGroups.add(`${p.x},${p.y}`);
            }
            if (group.liberties.length === 0) {
              capturedStonesCount += group.points.length;
            }
          }
        }
      }
    }

    if (capturedStonesCount > 0) {
      // Capturing opponent is always legal!
      return { legal: true };
    }

    // If no opponent captured, check if the placed stone's group has at least 1 liberty
    const myGroup = this.findGroup(tempGrid, move);
    if (!myGroup || myGroup.liberties.length === 0) {
      return { legal: false, reason: '禁着点（自杀无气）' };
    }

    return { legal: true };
  }

  /**
   * Play a move on the board state
   */
  static playMove(
    state: BoardState,
    move: Point,
    color: Color = state.turn,
    captureTarget?: number
  ): { nextState: BoardState; captured: Point[]; error?: string } {
    const check = this.isLegalMove(state, move, color);
    if (!check.legal) {
      return { nextState: state, captured: [], error: check.reason };
    }

    const nextState = this.cloneState(state);
    const opponentColor: Color = color === 'black' ? 'white' : 'black';

    // Place the stone
    nextState.grid[move.y][move.x] = color;

    // Detect and remove captured opponent stones
    const captured: Point[] = [];
    const checkedOpponentPoints = new Set<string>();
    const neighbors = this.getNeighbors(move, nextState.size);

    for (const n of neighbors) {
      if (nextState.grid[n.y][n.x] === opponentColor) {
        const nKey = `${n.x},${n.y}`;
        if (!checkedOpponentPoints.has(nKey)) {
          const group = this.findGroup(nextState.grid, n);
          if (group) {
            for (const p of group.points) {
              checkedOpponentPoints.add(`${p.x},${p.y}`);
            }
            if (group.liberties.length === 0) {
              for (const p of group.points) {
                captured.push(p);
                nextState.grid[p.y][p.x] = null; // remove captured stone
              }
            }
          }
        }
      }
    }

    // Update capture counts
    if (color === 'black') {
      nextState.captures.black += captured.length;
    } else {
      nextState.captures.white += captured.length;
    }

    // Simple Ko Rule check
    // If exactly 1 stone placed, captures exactly 1 stone, and the placed stone's group now has exactly 1 liberty
    if (captured.length === 1) {
      const placedGroup = this.findGroup(nextState.grid, move);
      if (
        placedGroup &&
        placedGroup.points.length === 1 &&
        placedGroup.liberties.length === 1 &&
        this.pointsEqual(placedGroup.liberties[0], captured[0])
      ) {
        nextState.koPoint = { ...captured[0] };
      } else {
        nextState.koPoint = null;
      }
    } else {
      nextState.koPoint = null;
    }

    // Record move history
    const moveRecord: Move = { x: move.x, y: move.y, color };
    nextState.lastMove = moveRecord;
    nextState.moveHistory.push(moveRecord);
    nextState.consecutivePasses = 0;
    nextState.turn = opponentColor;

    // Check Capture Go win condition (吃子战)
    if (captureTarget && captureTarget > 0) {
      if (color === 'black' && nextState.captures.black >= captureTarget) {
        nextState.isGameOver = true;
        nextState.winner = 'black';
        nextState.winReason = `黑棋率先吃满 ${captureTarget} 颗棋子获胜！`;
      } else if (color === 'white' && nextState.captures.white >= captureTarget) {
        nextState.isGameOver = true;
        nextState.winner = 'white';
        nextState.winReason = `白棋率先吃满 ${captureTarget} 颗棋子获胜！`;
      }
    }

    return { nextState, captured };
  }

  /**
   * Pass move
   */
  static pass(state: BoardState): BoardState {
    const nextState = this.cloneState(state);
    nextState.consecutivePasses += 1;
    nextState.koPoint = null;
    nextState.lastMove = null;
    nextState.turn = state.turn === 'black' ? 'white' : 'black';

    if (nextState.consecutivePasses >= 2) {
      nextState.isGameOver = true;
      const score = this.estimateTerritory(nextState);
      if (score.black > score.white) {
        nextState.winner = 'black';
        nextState.winReason = `对局结束，黑棋以 ${score.black} 目领先！`;
      } else if (score.white > score.black) {
        nextState.winner = 'white';
        nextState.winReason = `对局结束，白棋以 ${score.white} 目领先！`;
      } else {
        nextState.winner = 'draw';
        nextState.winReason = '对局结束，双方握手言和！';
      }
    }

    return nextState;
  }

  /**
   * Fast flood-fill territory estimation for beginner/kid game
   */
  static estimateTerritory(state: BoardState): { black: number; white: number; neutral: number } {
    const size = state.size;
    const visited = Array.from({ length: size }, () => Array(size).fill(false));
    let blackTerritory = state.captures.black;
    let whiteTerritory = state.captures.white;
    let neutralTerritory = 0;

    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        if (state.grid[y][x] === null && !visited[y][x]) {
          // BFS empty region
          const region: Point[] = [];
          const queue: Point[] = [{ x, y }];
          visited[y][x] = true;
          let touchesBlack = false;
          let touchesWhite = false;

          while (queue.length > 0) {
            const curr = queue.shift()!;
            region.push(curr);

            for (const n of this.getNeighbors(curr, size)) {
              const stone = state.grid[n.y][n.x];
              if (stone === 'black') touchesBlack = true;
              else if (stone === 'white') touchesWhite = true;
              else if (!visited[n.y][n.x]) {
                visited[n.y][n.x] = true;
                queue.push(n);
              }
            }
          }

          if (touchesBlack && !touchesWhite) {
            blackTerritory += region.length;
          } else if (touchesWhite && !touchesBlack) {
            whiteTerritory += region.length;
          } else {
            neutralTerritory += region.length;
          }
        }
      }
    }

    return { black: blackTerritory, white: whiteTerritory, neutral: neutralTerritory };
  }

  /**
   * Standard Chinese area scoring (中国规则「子空皆地」):
   * living stones + enclosed empty intersections, plus conservative rescue for
   * obvious 1-liberty isolated dead invaders (<= 2 stones) sitting inside an
   * otherwise purely opponent-controlled territory.
   */
  static estimateChineseArea(state: BoardState): {
    black: number;
    white: number;
    neutral: number;
    blackStones: number;
    whiteStones: number;
  } {
    const size = state.size;
    // Clone grid to virtually remove obvious 1-liberty isolated dead invaders (<=2 stones)
    // that are surrounded exclusively by opponent stones and empty points touching only opponent.
    const effectiveGrid: (Color | null)[][] = state.grid.map((row) => [...row]);
    const checkedDead = new Set<string>();

    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const c = effectiveGrid[y][x];
        if (!c) continue;
        const key = `${x},${y}`;
        if (checkedDead.has(key)) continue;
        const grp = this.findGroup(effectiveGrid, { x, y });
        if (!grp) continue;
        for (const p of grp.points) checkedDead.add(`${p.x},${p.y}`);

        // Conservative dead-invader check: <=2 stones, in 1-liberty atari, and the empty region
        // reachable from its sole liberty touches ONLY opponent stones (no other friendly stones)
        // and no friendly stone exists within Chebyshev distance 2.
        if (grp.points.length <= 2 && grp.liberties.length === 1) {
          const lib = grp.liberties[0];
          const grpSet = new Set(grp.points.map((p) => `${p.x},${p.y}`));
          const opp: Color = c === 'black' ? 'white' : 'black';

          // BFS the empty region connected to the sole liberty
          const seenEmpty = new Set<string>([`${lib.x},${lib.y}`]);
          const q: Point[] = [lib];
          let touchesOtherFriendly = false;
          let touchesOpp = false;
          while (q.length > 0 && !touchesOtherFriendly) {
            const cur = q.shift()!;
            for (const n of this.getNeighbors(cur, size)) {
              const nk = `${n.x},${n.y}`;
              if (grpSet.has(nk)) continue;
              const nc = effectiveGrid[n.y][n.x];
              if (nc === c) {
                touchesOtherFriendly = true;
                break;
              } else if (nc === opp) {
                touchesOpp = true;
              } else if (!seenEmpty.has(nk)) {
                seenEmpty.add(nk);
                q.push(n);
              }
            }
          }

          if (!touchesOtherFriendly && touchesOpp) {
            let nearbyFriendly = false;
            for (const p of grp.points) {
              for (let dy = -2; dy <= 2 && !nearbyFriendly; dy++) {
                for (let dx = -2; dx <= 2; dx++) {
                  const nx = p.x + dx;
                  const ny = p.y + dy;
                  if (nx >= 0 && nx < size && ny >= 0 && ny < size) {
                    if (!grpSet.has(`${nx},${ny}`) && effectiveGrid[ny][nx] === c) {
                      nearbyFriendly = true;
                      break;
                    }
                  }
                }
              }
            }
            if (!nearbyFriendly) {
              for (const p of grp.points) {
                effectiveGrid[p.y][p.x] = null;
              }
            }
          }
        }
      }
    }

    let blackStones = 0;
    let whiteStones = 0;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        if (effectiveGrid[y][x] === 'black') blackStones++;
        else if (effectiveGrid[y][x] === 'white') whiteStones++;
      }
    }

    const visited = Array.from({ length: size }, () => Array(size).fill(false));
    let blackEmpty = 0;
    let whiteEmpty = 0;
    let neutral = 0;

    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        if (effectiveGrid[y][x] === null && !visited[y][x]) {
          const region: Point[] = [];
          const queue: Point[] = [{ x, y }];
          visited[y][x] = true;
          let touchesBlack = false;
          let touchesWhite = false;

          while (queue.length > 0) {
            const curr = queue.shift()!;
            region.push(curr);
            for (const n of this.getNeighbors(curr, size)) {
              const stone = effectiveGrid[n.y][n.x];
              if (stone === 'black') touchesBlack = true;
              else if (stone === 'white') touchesWhite = true;
              else if (!visited[n.y][n.x]) {
                visited[n.y][n.x] = true;
                queue.push(n);
              }
            }
          }

          if (touchesBlack && !touchesWhite) {
            blackEmpty += region.length;
          } else if (touchesWhite && !touchesBlack) {
            whiteEmpty += region.length;
          } else {
            neutral += region.length;
          }
        }
      }
    }

    return {
      black: blackStones + blackEmpty,
      white: whiteStones + whiteEmpty,
      neutral,
      blackStones,
      whiteStones,
    };
  }

  /**
   * Detailed territory mapping for visual influence/territory heatmap
   */
  static getTerritoryMap(state: BoardState): {
    blackPoints: Point[];
    whitePoints: Point[];
    neutralPoints: Point[];
  } {
    const size = state.size;
    const visited = Array.from({ length: size }, () => Array(size).fill(false));
    const blackPoints: Point[] = [];
    const whitePoints: Point[] = [];
    const neutralPoints: Point[] = [];

    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        if (state.grid[y][x] === null && !visited[y][x]) {
          const region: Point[] = [];
          const queue: Point[] = [{ x, y }];
          visited[y][x] = true;
          let touchesBlack = false;
          let touchesWhite = false;

          while (queue.length > 0) {
            const curr = queue.shift()!;
            region.push(curr);

            for (const n of this.getNeighbors(curr, size)) {
              const stone = state.grid[n.y][n.x];
              if (stone === 'black') touchesBlack = true;
              else if (stone === 'white') touchesWhite = true;
              else if (!visited[n.y][n.x]) {
                visited[n.y][n.x] = true;
                queue.push(n);
              }
            }
          }

          if (touchesBlack && !touchesWhite) {
            blackPoints.push(...region);
          } else if (touchesWhite && !touchesBlack) {
            whitePoints.push(...region);
          } else {
            neutralPoints.push(...region);
          }
        }
      }
    }

    return { blackPoints, whitePoints, neutralPoints };
  }

  /**
   * Standard handicap star points for 13x13 and 19x19 boards
   */
  static getHandicapPoints(size: BoardSize, count: number): Point[] {
    if (size === 13) {
      const p = [
        { x: 9, y: 3 }, // 0: top-right
        { x: 3, y: 9 }, // 1: bottom-left
        { x: 9, y: 9 }, // 2: bottom-right
        { x: 3, y: 3 }, // 3: top-left
        { x: 6, y: 6 }, // 4: tengen
      ];
      if (count === 2) return [p[0], p[1]];
      if (count === 3) return [p[0], p[1], p[2]];
      if (count === 4) return [p[3], p[0], p[1], p[2]];
      if (count >= 5) return [p[3], p[0], p[1], p[2], p[4]];
      return [];
    } else if (size === 19) {
      const p = [
        { x: 15, y: 3 },  // 0: top-right
        { x: 3, y: 15 },  // 1: bottom-left
        { x: 15, y: 15 }, // 2: bottom-right
        { x: 3, y: 3 },   // 3: top-left
        { x: 9, y: 9 },   // 4: tengen
        { x: 3, y: 9 },   // 5: left side
        { x: 15, y: 9 },  // 6: right side
        { x: 9, y: 3 },   // 7: top side
        { x: 9, y: 15 },  // 8: bottom side
      ];
      if (count === 2) return [p[0], p[1]];
      if (count === 3) return [p[0], p[1], p[2]];
      if (count === 4) return [p[3], p[0], p[1], p[2]];
      if (count === 5) return [p[3], p[0], p[1], p[2], p[4]];
      if (count === 6) return [p[3], p[0], p[1], p[2], p[5], p[6]];
      if (count === 7) return [p[3], p[0], p[1], p[2], p[4], p[5], p[6]];
      if (count === 8) return [p[3], p[0], p[1], p[2], p[5], p[6], p[7], p[8]];
      if (count >= 9) return [p[3], p[0], p[1], p[2], p[4], p[5], p[6], p[7], p[8]];
      return [];
    }
    return [];
  }

  /**
   * Initialize a handicap board state with pre-placed Black stones
   */
  static createHandicapBoard(size: BoardSize, handicapCount: number): BoardState {
    const state = this.createEmptyBoard(size);
    if (handicapCount <= 0) return state;
    const pts = this.getHandicapPoints(size, handicapCount);
    for (const pt of pts) {
      state.grid[pt.y][pt.x] = 'black';
    }
    state.handicapStones = pts.map((p) => ({ ...p }));
    // In handicap Go, White makes the first move
    state.turn = 'white';
    return state;
  }

  /**
   * Helper: Detects if a point is a true eye for friendly stones (自填真眼判定)
   */
  static isTrueEye(
    grid: (Color | null)[][],
    move: Point,
    color: Color,
    size: BoardSize = grid.length as BoardSize
  ): boolean {
    const neighbors = this.getNeighbors(move, size);

    // All orthogonal neighbors must be friendly stones
    for (const n of neighbors) {
      if (grid[n.y][n.x] !== color) return false;
    }

    // Check diagonal intersections
    const diagonals = [
      { x: move.x - 1, y: move.y - 1 },
      { x: move.x + 1, y: move.y - 1 },
      { x: move.x - 1, y: move.y + 1 },
      { x: move.x + 1, y: move.y + 1 },
    ];

    let controlledDiagonals = 0;
    for (const d of diagonals) {
      if (!this.isInside(d, size)) {
        controlledDiagonals++;
      } else if (grid[d.y][d.x] === color) {
        controlledDiagonals++;
      }
    }

    const isEdge = move.x === 0 || move.x === size - 1 || move.y === 0 || move.y === size - 1;
    return isEdge ? controlledDiagonals >= 2 : controlledDiagonals >= 3;
  }
}
