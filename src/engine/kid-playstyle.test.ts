import { describe, it, expect } from 'vitest';
import { GoCore } from './go-core';
import { selectKidPlaystyleMove, getKidMoodDialogue } from './kid-playstyle';
import { BoardState, Color, Point } from '../types/go';
import { KataGoRichMoveResult } from './pc-katago-client';

function buildBoard(size: 9 | 13, moves: Array<{ x: number; y: number; color: Color }>): BoardState {
  let state = GoCore.createEmptyBoard(size);
  for (const m of moves) {
    const res = GoCore.playMove(state, { x: m.x, y: m.y }, m.color);
    if (res.error) throw new Error(`Illegal test move (${m.x},${m.y}): ${res.error}`);
    state = res.nextState;
  }
  return state;
}

describe('kid-playstyle (同龄小朋友拟真好战重排引擎)', () => {
  it('开局前 4 手（无接触）保持正常占角，不胡乱贴身', () => {
    const state = buildBoard(13, [
      { x: 3, y: 3, color: 'black' },
      { x: 9, y: 9, color: 'white' },
      { x: 9, y: 3, color: 'black' },
    ]);
    const rich: KataGoRichMoveResult = {
      move: { x: 3, y: 9 },
      passPrior: 0.0001,
      durationMs: 400,
      candidates: [
        { x: 3, y: 9, prior: 0.35 }, // 正常占左下角
        { x: 8, y: 3, prior: 0.04 }, // 急着贴靠右上黑子
      ],
    };

    const res = selectKidPlaystyleMove(state, 'white', 'novice', rich, () => 0.01);
    expect(res.move).toEqual({ x: 3, y: 9 });
    expect(res.mood).toBe('opening');
  });

  it('进入中盘接触战后：即使远方脱先占大场 prior 更高，同龄娃仍强磁吸跟着上一手硬刚', () => {
    const state = buildBoard(13, [
      { x: 3, y: 3, color: 'black' },
      { x: 9, y: 9, color: 'white' },
      { x: 9, y: 3, color: 'black' },
      { x: 3, y: 9, color: 'white' },
      { x: 8, y: 9, color: 'black' }, // 黑棋主动贴靠白棋右下星位！
    ]);
    const rich: KataGoRichMoveResult = {
      move: { x: 6, y: 3 }, // 假设冷静 AI 想脱先去上边抢大场
      passPrior: 0.0001,
      durationMs: 400,
      candidates: [
        { x: 6, y: 3, prior: 0.32 }, // 远方大场（距离上一手 >= 5）
        { x: 8, y: 8, prior: 0.14 }, // 紧贴上一手扳起反击（cheb=1, manh=1）
        { x: 8, y: 10, prior: 0.11 }, // 另一侧扳起
      ],
    };

    const res = selectKidPlaystyleMove(state, 'white', 'novice', rich, () => 0.01);
    expect(res.move).toBeTruthy();
    const dist = Math.max(Math.abs(res.move!.x - 8), Math.abs(res.move!.y - 9));
    expect(dist).toBeLessThanOrEqual(1);
    expect(res.move).not.toEqual({ x: 6, y: 3 });
  });

  it('贪吃好战：能直接叫吃或切断对手时，优先于保守脱先', () => {
    const state = buildBoard(13, [
      { x: 3, y: 3, color: 'black' },
      { x: 9, y: 9, color: 'white' },
      { x: 5, y: 5, color: 'black' },
      { x: 6, y: 5, color: 'white' },
      { x: 6, y: 6, color: 'black' }, // 黑白虎口交错，(5,6) 是强力切断/叫吃点
    ]);
    const rich: KataGoRichMoveResult = {
      move: { x: 3, y: 9 },
      passPrior: 0.0001,
      durationMs: 400,
      candidates: [
        { x: 3, y: 9, prior: 0.28 }, // 冷静占角
        { x: 5, y: 6, prior: 0.12 }, // 切断两块黑子
        { x: 7, y: 6, prior: 0.06 }, // 普通长气
      ],
    };

    const res = selectKidPlaystyleMove(state, 'white', 'novice', rich, () => 0.01);
    expect(res.move).toEqual({ x: 5, y: 6 });
    expect(['cut', 'atari', 'double_atari']).toContain(res.mood);
  });

  it('下限红线 1：己方 3 子大龙只剩 1 口气时，100% 奋力救出或反提，绝不脱先白送大龙', () => {
    // 构造 3 颗白子 (5,5),(5,6),(5,7) 被黑棋团团围住，仅剩 (5,4) 一口气
    const state = buildBoard(13, [
      { x: 4, y: 5, color: 'black' },
      { x: 5, y: 5, color: 'white' },
      { x: 4, y: 6, color: 'black' },
      { x: 5, y: 6, color: 'white' },
      { x: 4, y: 7, color: 'black' },
      { x: 5, y: 7, color: 'white' },
      { x: 6, y: 5, color: 'black' },
      { x: 2, y: 2, color: 'white' },
      { x: 6, y: 6, color: 'black' },
      { x: 2, y: 10, color: 'white' },
      { x: 6, y: 7, color: 'black' },
      { x: 10, y: 2, color: 'white' },
      { x: 5, y: 8, color: 'black' }, // 叫吃白棋 3 子大龙，仅剩 (5,4) 一口气！
    ]);

    // 故意让 KataGo 候选列表里漏掉 (5,4) 或给极低 prior，测试大龙红线保底
    const rich: KataGoRichMoveResult = {
      move: { x: 10, y: 10 },
      passPrior: 0.0001,
      durationMs: 400,
      candidates: [
        { x: 10, y: 10, prior: 0.6 },
        { x: 9, y: 9, prior: 0.3 },
      ],
    };

    const res = selectKidPlaystyleMove(state, 'white', 'novice', rich, () => 0.5);
    expect(res.move).toEqual({ x: 5, y: 4 });
    expect(res.mood).toBe('dragon_rescue');
  });

  it('下限红线 2：绝不选择 1 气自叫吃白送着法，也不自填真眼', () => {
    // 黑子围住 (1,0),(0,1) 形成角上 1 气禁区 (0,0) -> 下 (0,0) 合法与否看气，这里构造 (2,0) 黑、(1,1) 黑、(0,0) 空、(1,0) 白空 -> 改构造纯自叫吃：
    // 黑在 (4,3),(6,3),(5,2)，白下 (5,3) 后只剩 (5,4) 一口气，且不打吃任何黑棋（标准送吃点）
    const state = buildBoard(13, [
      { x: 4, y: 3, color: 'black' },
      { x: 9, y: 9, color: 'white' },
      { x: 6, y: 3, color: 'black' },
      { x: 9, y: 10, color: 'white' },
      { x: 5, y: 2, color: 'black' }, // (5,3) 三面黑子，白落 (5,3) 自叫吃！
    ]);

    const rich: KataGoRichMoveResult = {
      move: { x: 8, y: 9 },
      passPrior: 0.0001,
      durationMs: 400,
      candidates: [
        { x: 5, y: 3, prior: 0.5 }, // 紧贴上一手但属于 1 气送吃
        { x: 5, y: 4, prior: 0.15 }, // 安全健康的好棋
      ],
    };

    const res = selectKidPlaystyleMove(state, 'white', 'novice', rich, () => 0.01);
    expect(res.move).toEqual({ x: 5, y: 4 });
  });

  it('终局 KataGo 判 Pass 且 passPrior 足够高时平滑停一手', () => {
    const state = GoCore.createEmptyBoard(13);
    const rich: KataGoRichMoveResult = {
      move: null,
      passPrior: 0.72,
      durationMs: 300,
      candidates: [],
    };
    const res = selectKidPlaystyleMove(state, 'white', 'novice', rich);
    expect(res.move).toBeNull();
  });

  it('旧版 APK 未返回 candidates 时平滑降级返回原 move', () => {
    const state = GoCore.createEmptyBoard(13);
    const rich: KataGoRichMoveResult = {
      move: { x: 3, y: 3 },
      passPrior: 0,
      durationMs: 300,
      candidates: [],
    };
    const res = selectKidPlaystyleMove(state, 'black', 'novice', rich);
    expect(res.move).toEqual({ x: 3, y: 3 });
  });

  it('同龄小朋友台词生成器返回友善非空台词且尽量不与上一句重复', () => {
    const line1 = getKidMoodDialogue('cut');
    expect(line1.length).toBeGreaterThan(4);
    const line2 = getKidMoodDialogue('cut', line1);
    expect(line2).not.toBe(line1);
  });
});
