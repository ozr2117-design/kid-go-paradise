import { AIPlayStyle, BoardSize, BoardState, Color, Point } from '../types/go';
import { GoCore } from './go-core';
import { KataGoONNXEngine, RobotTier } from './neural/katago-onnx-engine';
import { PcKataGoClient } from './pc-katago-client';
import { KidMoveMood, selectKidPlaystyleMove } from './kid-playstyle';

export type AIDifficulty = 'beginner' | 'intermediate' | 'advanced' | 'master' | 'grandmaster';
export type AISparringLevel = '23k' | '18k' | '17k' | '16k' | '15k' | 'novice' | 'club' | 'master' | 'grandmaster';

export interface AIMoveOptions {
  difficulty?: AIDifficulty;
  sparringLevel?: AISparringLevel;
  playStyle?: AIPlayStyle;
  captureTarget?: number;
  isFullGame?: boolean;
}

export interface AIMoveDecision {
  move: Point | null;
  kidMood?: KidMoveMood;
  debugReason?: string;
}

/**
 * Monte Carlo Tree Search Node
 */
class MCTSNode {
  move: Point | null; // null for root or pass
  color: Color;
  parent: MCTSNode | null;
  children: MCTSNode[] = [];
  untriedMoves: Point[];
  visits = 0;
  wins = 0;

  constructor(
    move: Point | null,
    color: Color,
    parent: MCTSNode | null,
    untriedMoves: Point[]
  ) {
    this.move = move;
    this.color = color;
    this.parent = parent;
    this.untriedMoves = untriedMoves;
  }

  get uctValue(): number {
    if (this.visits === 0) return Infinity;
    const parentVisits = this.parent ? this.parent.visits : 1;
    const exploitation = this.wins / this.visits;
    const exploration = 1.414 * Math.sqrt(Math.log(parentVisits) / this.visits);
    return exploitation + exploration;
  }
}

export class GoAI {
  /**
   * Main Entry: Choose best move based on mode (Capture Battle vs Full Game Sparring)
   */
  /**
   * Main Entry: Choose best move based on mode (Capture Battle vs Full Game Sparring)
   */
  static getBestMove(
    state: BoardState,
    color: Color = state.turn,
    options: AIMoveOptions = { difficulty: 'beginner' }
  ): Point | null {
    if (state.isGameOver) return null;

    const opponentColor: Color = color === 'black' ? 'white' : 'black';

    // 1. Gather all legal moves
    const legalMoves = this.getFastLegalMoves(state, color);
    if (legalMoves.length === 0) return null;

    // ========================================================
    // A. CAPTURE BATTLE SPECIALIZED TACTICAL ROUTING (吃子对战体系)
    // Strictly calibrated: Rabbit (Gentle) < Bear (Solid) < Fox (Sharp) < Eagle (Master) < Dragon (Grandmaster)
    // ========================================================
    if (options.captureTarget) {
      return this.getCaptureBattleMove(state, color, opponentColor, legalMoves, options);
    }

    // ========================================================
    // B. FULL GAME SPARRING ROUTING (全盘对弈体系)
    // ========================================================
    return this.getFullGameSparringMove(state, color, opponentColor, legalMoves, options);
  }

  /**
   * Asynchronous Entry returning both the chosen move and optional playstyle mood metadata.
   */
  static async getBestMoveDecisionAsync(
    state: BoardState,
    color: Color = state.turn,
    options: AIMoveOptions = { difficulty: 'beginner' }
  ): Promise<AIMoveDecision> {
    if (state.isGameOver) return { move: null };

    // Full-game sparring with "同龄小朋友" playstyle: request multi-candidates from KataGo and re-rank
    if ((options.isFullGame || !options.captureTarget) && options.playStyle === 'kid') {
      try {
        const targetLevel = options.sparringLevel || (options.difficulty === 'grandmaster' ? '15k' : '18k');
        const rich = await PcKataGoClient.requestMoveWithCandidates(state, color, targetLevel, true);
        if (rich) {
          const picked = selectKidPlaystyleMove(state, color, targetLevel, rich);
          return {
            move: picked.move,
            kidMood: picked.mood,
            debugReason: picked.debugReason,
          };
        }
      } catch (e) {
        // eslint-disable-next-line no-console
        console.warn('[GoAI.getBestMoveDecisionAsync] Kid playstyle KataGo fallback:', e);
      }
    }

    const move = await this.getBestMoveAsync(state, color, options);
    return { move };
  }

  /**
   * Asynchronous Entry: Runs 1-Pass KataGo Human-SL ONNX inference directly,
   * with seamless fallback to synchronous tactical routing if model is loading.
   */
  static async getBestMoveAsync(
    state: BoardState,
    color: Color = state.turn,
    options: AIMoveOptions = { difficulty: 'beginner' }
  ): Promise<Point | null> {
    if (state.isGameOver) return null;

    // 0. 吃子大赛双核融合引擎（16K 哨兵机 / 15K 冲锋机）：
    // 第一层：本地生死战术护盾（提吃、被叫吃逃跑/反打、2气大龙延气、双打吃攻防）100% 接管，杜绝 KataGo 脱先送子；
    // 第二层：常规缠斗行棋交由 PC 端 KataGo Human-SL (20K/18K) 走真实人类棋形；若 PC 引擎离线则自动无缝降级纯本地恶狼引擎。
    if (options.captureTarget && !options.isFullGame) {
      const is16k =
        options.sparringLevel === '16k' ||
        options.sparringLevel === 'master' ||
        options.difficulty === 'advanced' ||
        options.difficulty === 'master';
      const is15k =
        options.sparringLevel === '15k' ||
        options.sparringLevel === 'grandmaster' ||
        options.difficulty === 'grandmaster';

      if (is16k || is15k) {
        const oppColor: Color = color === 'black' ? 'white' : 'black';
        const legalMoves = this.getFastLegalMoves(state, color);
        if (legalMoves.length === 0) return null;

        // Layer 1: 生死战术护盾（0 延时）
        const emergencyMove = this.findCaptureEmergencyShieldMove(state, color, oppColor, legalMoves);
        if (emergencyMove) {
          return emergencyMove;
        }

        // Layer 2: PC 满血 KataGo Human-SL 拟人棋形大脑
        // 16K 哨兵机 -> PC rank_20k ('23k')；15K 冲锋机 -> PC rank_18k ('17k')
        try {
          const pcTier: AISparringLevel = is15k ? '17k' : '23k';
          const pcMove = await PcKataGoClient.requestMove(state, color, pcTier);
          if (pcMove) {
            const sim = GoCore.playMove(state, pcMove, color, options.captureTarget);
            if (!sim.error && !this.isTrueEye(state, pcMove, color)) {
              const myGrp = GoCore.findGroup(sim.nextState.grid, pcMove);
              if (sim.captured.length > 0 || (myGrp && myGrp.liberties.length >= 2)) {
                return pcMove;
              }
            }
          }
        } catch (e) {
          // eslint-disable-next-line no-console
          console.warn('[GoAI.getBestMoveAsync] Hybrid capture PC KataGo fallback:', e);
        }
      }

      // 降级或低级别（23K / 18K / 17K）直通本地精准阶梯战术引擎
      return this.getBestMove(state, color, options);
    }

    // 1. 全盘对弈：优先检测局域网 PC 满血 KataGo Human-SL 算力服务 (192.168.10.135:8765)
    // 毫秒级即时响应，原汁原味真实人类棋风，支持 18K 至 15K 等各级段位
    if (options.isFullGame || !options.captureTarget) {
      try {
        const targetLevel = options.sparringLevel || (options.difficulty === 'grandmaster' ? '15k' : '18k');
        const pcMove = await PcKataGoClient.requestMove(state, color, targetLevel);
        if (pcMove) {
          return pcMove;
        }
      } catch (e) {
        // eslint-disable-next-line no-console
        console.warn('[GoAI.getBestMoveAsync] PC KataGo fallback:', e);
      }
    }

    // 1. 若本地 KataGo ONNX 神经网络已就绪，优先采用直觉预测（仅用于全盘对弈；吃子大赛必须直通战术恶狼引擎）
    if ((options.isFullGame || !options.captureTarget) && KataGoONNXEngine.isReady()) {
      try {
        const tier: RobotTier =
          options.sparringLevel === '15k' || options.sparringLevel === 'grandmaster'
            ? '15k'
            : options.sparringLevel === '16k' || options.sparringLevel === 'master'
            ? '16k'
            : options.sparringLevel === '17k' || options.sparringLevel === 'club'
            ? '17k'
            : '18k';

        const engine = KataGoONNXEngine.getInstance();
        const res = await engine.predict(state, color, tier);
        if (res && res.bestMove) {
          return res.bestMove;
        }
      } catch (e) {
        // eslint-disable-next-line no-console
        console.warn('[GoAI.getBestMoveAsync] ONNX inference fallback:', e);
      }
    } else if (options.isFullGame || !options.captureTarget) {
      // 在后台静默预热初始化，不阻塞当前对局
      KataGoONNXEngine.getInstance().init().catch(() => {});
    }

    // 2. 核心保障：本地瞬时战术引擎（0延时，100%可靠，大龙2气死守）
    return this.getBestMove(state, color, options);
  }

  /**
   * 吃子大赛双核融合 · 第一层生死战术护盾 (0 延时)
   * 只要盘面存在：立刻提吃、反提解围、被叫吃有效逃跑、大龙 2 气绝境、反叫吃、双打吃攻防，
   * 立即拦截并由本地恶狼引擎接管，彻底杜绝 KataGo 神经网络在吃子赛中脱先弃子。
   */
  public static findCaptureEmergencyShieldMove(
    state: BoardState,
    color: Color,
    oppColor: Color,
    legalMoves: Point[]
  ): Point | null {
    // 1. 见吃必提，提子数最多者优先
    const instantCaptures = this.findImmediateCaptures(state, color, legalMoves);
    if (instantCaptures.length > 0) {
      return this.pickBestCapture(state, instantCaptures, color);
    }

    // 2. 若反打能直接提吃对方进攻子解围，100% 优先反提
    const counterAtaris = this.findCounterAtariMoves(state, color, legalMoves);
    if (counterAtaris.length > 0) {
      const safeCounter = this.pickSafePoint(state, color, counterAtaris);
      if (safeCounter) {
        const simC = GoCore.playMove(state, safeCounter, color);
        if (simC.captured.length > 0) {
          return safeCounter;
        }
      }
    }

    // 3. 被叫吃（1 气）且非必死征子，优先向开阔处逃跑自救
    const rescues = this.findEscapeAtariMoves(state, color, legalMoves);
    const viableRescues = rescues.filter((r) => !this.isDeadEscapeMove(state, r, color));
    if (viableRescues.length > 0) {
      viableRescues.sort(
        (a, b) => this.getEscapeDirectionScore(state, b, color) - this.getEscapeDirectionScore(state, a, color)
      );
      return viableRescues[0];
    }

    // 4. 大龙（>= 2 子）仅剩 2 气生死存亡绝境，必须立即延气
    const urgentTwoLibRescues = this.findUrgentTwoLibertyRescueMoves(state, color, legalMoves);
    if (urgentTwoLibRescues.length > 0) {
      return urgentTwoLibRescues[0];
    }

    // 5. 若无法逃跑（死征子）但可反叫吃以攻代守
    if (counterAtaris.length > 0) {
      const safeCounter = this.pickSafePoint(state, color, counterAtaris);
      if (safeCounter) {
        return safeCounter;
      }
    }

    // 6. 敏锐发起双打吃手筋
    const doubleAtaris = this.findDoubleAtariMoves(state, color, legalMoves);
    const safeDouble = this.pickSafePoint(state, color, doubleAtaris);
    if (safeDouble) {
      return safeDouble;
    }

    // 7. 提前化解对手的双打吃威胁
    const oppLegal = this.getFastLegalMoves(state, oppColor);
    const oppDoubleAtaris = this.findDoubleAtariMoves(state, oppColor, oppLegal);
    for (const threatPoint of oppDoubleAtaris) {
      if (legalMoves.some((m) => GoCore.pointsEqual(m, threatPoint))) {
        if (!this.pickSafePoint(state, color, [threatPoint])) continue;
        return threatPoint;
      }
    }

    return null;
  }

  /**
   * ==========================================
   * CAPTURE BATTLE TACTICAL ENGINE
   * ==========================================
   */
  private static getCaptureBattleMove(
    state: BoardState,
    color: Color,
    opponentColor: Color,
    legalMoves: Point[],
    options: AIMoveOptions
  ): Point | null {
    // Map full-game sparring levels onto the capture-engine difficulty ladder.
    // sparringLevel uses novice/club/master/grandmaster, which are NOT valid
    // AIDifficulty values — so previously novice (老鸟) and club (战灵狐) fell
    // through to the default dragon tier (the strongest), making them as strong
    // as 龙尊 and collapsing the whole difficulty ladder.
        const sparringToDifficulty: Record<AISparringLevel, AIDifficulty> = {
      '23k': 'beginner',          // 23K 萌萌机 (启蒙吃子大赛伴读：温和留破绽，多送吃)
      '18k': 'beginner',          // 18K 呆萌机 (对标 101 小智 18K：温和稳健，留容错)
      '17k': 'intermediate',      // 17K 巡逻机 (争夺角地，适度接触战)
      '16k': 'advanced',          // 16K 哨兵机 (棋形紧凑，严防断点)
      '15k': 'grandmaster',       // 15K 冲锋机 (对标 101 冲锋机：龙尊杀神，大龙死守，主动绝杀)
      novice: 'beginner',         // 兼容旧 ID 18K 呆萌机
      club: 'intermediate',       // 兼容旧 ID 17K 巡逻机
      master: 'advanced',         // 兼容旧 ID 16K 哨兵机
      grandmaster: 'grandmaster', // 兼容旧 ID 15K 冲锋机 (龙尊杀力)
    };
    const diff =
      options.difficulty ||
      (options.sparringLevel ? sparringToDifficulty[options.sparringLevel] : undefined) ||
      'beginner';

    // 1. 萌萌兔 (15K 练习练手 - 温和可爱，适度留破绽)
    if (diff === 'beginner') {
      return this.getRabbitCaptureMove(state, color, opponentColor, legalMoves, options);
    }

    // 2. 憨憨熊 (10K 警觉小将 - 基础扎实会逃跑，不主动双打偷袭)
    if (diff === 'intermediate') {
      return this.getBearCaptureMove(state, color, opponentColor, legalMoves, options);
    }

    // 3. 聪聪狐 (5K~1D 战术老手 - 真正老鸟！100%绝杀与主动双打吃)
    if (diff === 'advanced') {
      return this.getFoxCaptureMove(state, color, opponentColor, legalMoves, options);
    }

    // 4. 傲天鹰 (1D~2D 强力鹰王 - 征子追杀、大龙做活防死、分断要害)
    if (diff === 'master') {
      return this.getEagleCaptureMove(state, color, opponentColor, legalMoves, options);
    }

    // 5. 棋道龙 (3D~5D 终极龙神 - 深度战术搜索，攻防一体，终极考验)
    return this.getDragonCaptureMove(state, color, opponentColor, legalMoves, options);
  }

  /**
   * Level 1: 萌萌兔 🐰 (15K 练手伴读 - 真正适合孩子的初级对手)
   */
  private static getRabbitCaptureMove(
    state: BoardState,
    color: Color,
    oppColor: Color,
    legalMoves: Point[],
    options: AIMoveOptions
  ): Point | null {
    const is23k = options.sparringLevel === '23k';

    // 遇到孩子落单被叫吃：
    // 23K 萌萌机：仅 25% 几率抓吃，75% 几率走闲步，给孩子留出极其充裕的自救逃跑空间！
    // 18K 呆萌机：50% 几率抓吃，50% 几率走闲步，适度考查孩子的逃子反应。
    const captureChance = is23k ? 0.25 : 0.50;
    const instantCaptures = this.findImmediateCaptures(state, color, legalMoves);
    if (instantCaptures.length > 0 && Math.random() < captureChance) {
      return instantCaptures[0];
    }

    // 自己被叫吃（1气）时：
    // 23K 萌萌机：仅 20% 几率逃跑，80% 几率故意留破绽给孩子提吃，建立满满成就感！
    // 18K 呆萌机：50% 几率逃跑，50% 几率留破绽。
    const rescueChance = is23k ? 0.20 : 0.50;
    const rescues = this.findEscapeAtariMoves(state, color, legalMoves);
    if (rescues.length > 0 && Math.random() < rescueChance) {
      return rescues[0];
    }

    // 温和走子：围绕已有棋子下在安全位置，不主动下双打吃
    return this.getGentlePlayMove(state, color, oppColor, legalMoves);
  }

  /**
   * Level 2: 憨憨熊 🐻 (10K 警觉小将 - 扎实基础对决)
   */
  private static getBearCaptureMove(
    state: BoardState,
    color: Color,
    oppColor: Color,
    legalMoves: Point[],
    options: AIMoveOptions
  ): Point | null {
    // 85% 几率吃掉眼前的落单子
    const instantCaptures = this.findImmediateCaptures(state, color, legalMoves);
    if (instantCaptures.length > 0 && Math.random() < 0.85) {
      return instantCaptures[0];
    }

    // 80% 几率自救逃跑
    const rescues = this.findEscapeAtariMoves(state, color, legalMoves);
    if (rescues.length > 0 && Math.random() < 0.8) {
      return rescues[0];
    }

    // 基础战术走子，不主动组织双打吃偷袭（但不再白送子）
    const safeMoves = this.selectCandidateMoves(state, color, legalMoves);
    if (!safeMoves) return null;
    let bestMove: Point | null = null;
    let maxScore = -Infinity;
    for (const move of safeMoves) {
      const score = this.evaluateDeepTactics(state, move, color, oppColor, options);
      if (score > maxScore) {
        maxScore = score;
        bestMove = move;
      }
    }
    return bestMove ?? safeMoves[0];
  }

  /**
   * Level 3: 聪聪狐 🦊 / 老鸟 🦅 (5K~1D 老鸟业1 守门名宿 - 稳健防守，不白送子，见单打即吃，死逃剪枝)
   */
  private static getFoxCaptureMove(
    state: BoardState,
    color: Color,
    oppColor: Color,
    legalMoves: Point[],
    options: AIMoveOptions
  ): Point | null {
    return this.getAdvancedClubTacticalMove(state, color, oppColor, legalMoves, options);
  }

  /**
   * Level 4: 傲天鹰 🦅 / 战灵狐 🦊 (1D~2D 业2-3 赛场恶狼 - 绝杀提吃、反叫吃以攻代守、死逃剪枝开阔突围、主动双叫吃)
   */
  private static getEagleCaptureMove(
    state: BoardState,
    color: Color,
    oppColor: Color,
    legalMoves: Point[],
    options: AIMoveOptions
  ): Point | null {
    // 1. 100% 优先提吃，提子数最多者优先
    const instantCaptures = this.findImmediateCaptures(state, color, legalMoves);
    if (instantCaptures.length > 0) {
      return this.pickBestCapture(state, instantCaptures, color);
    }

    // 2. 自救与反打决策：
    // 若反打能直接提吃解围，100% 优先反提！
    const counterAtaris = this.findCounterAtariMoves(state, color, legalMoves);
    if (counterAtaris.length > 0) {
      const safeCounter = this.pickSafePoint(state, color, counterAtaris);
      if (safeCounter) {
        const simC = GoCore.playMove(state, safeCounter, color);
        if (simC.captured.length > 0) {
          return safeCounter; // 直接反提对方叫吃子解围！
        }
      }
    }

    // 3. 自救时识别死征子与死逃：多子大块在被打吃时必须优先自救
    const rescues = this.findEscapeAtariMoves(state, color, legalMoves);
    const viableRescues = rescues.filter((r) => !this.isDeadEscapeMove(state, r, color));
    if (viableRescues.length > 0) {
      viableRescues.sort(
        (a, b) => this.getEscapeDirectionScore(state, b, color) - this.getEscapeDirectionScore(state, a, color)
      );
      return viableRescues[0];
    }

    // 3.5 紧急自救：大龙（>= 2子）仅剩 2 气生死存亡绝境！必须立即延气
    const urgentEagleRescues = this.findUrgentTwoLibertyRescueMoves(state, color, legalMoves);
    if (urgentEagleRescues.length > 0) {
      return urgentEagleRescues[0];
    }

    // 4. 若无法逃跑（死征子）或单子被叫吃，执行反叫吃以攻代守
    if (counterAtaris.length > 0) {
      const safeCounter = this.pickSafePoint(state, color, counterAtaris);
      if (safeCounter) {
        return safeCounter;
      }
    }

    // 4. 积极发起双打吃（撕裂对方棋形，专咬双弱棋断点）
    const doubleAtaris = this.findDoubleAtariMoves(state, color, legalMoves);
    const safeDouble = this.pickSafePoint(state, color, doubleAtaris);
    if (safeDouble) {
      return safeDouble;
    }

    // 5. 消除对手的双打吃威胁
    const oppLegal = this.getFastLegalMoves(state, oppColor);
    const oppDoubleAtaris = this.findDoubleAtariMoves(state, oppColor, oppLegal);
    for (const threatPoint of oppDoubleAtaris) {
      if (legalMoves.some((m) => GoCore.pointsEqual(m, threatPoint))) {
        if (!this.pickSafePoint(state, color, [threatPoint])) continue;
        return threatPoint;
      }
    }

    // 5.5 恶狼主动猎杀：绝不被动挨打，主动扑杀 2 气弱棋（叫吃）、强行切断与紧气肉搏
    const huntMove = this.findFerociousHuntingMove(state, color, oppColor, legalMoves, options);
    if (huntMove) {
      return huntMove;
    }

    // 6. 主力搜索：局部 2-ply 杀气与紧气前瞻（宽度 6）
    return this.runMinimaxTacticalSearch(state, color, oppColor, legalMoves, options, 6);
  }

  /**
   * Level 5: 棋道龙 🐉 / 踏浪麒麟 🦄 & 极·龙尊 🐲 (3D~5D 业4-5 终极统帅 - 恶狼手筋 + 局部 4 至 6 步杀气深搜)
   */
  private static getDragonCaptureMove(
    state: BoardState,
    color: Color,
    oppColor: Color,
    legalMoves: Point[],
    options: AIMoveOptions
  ): Point | null {
    // 1. 优先提吃，提子数最多者优先
    const instantCaptures = this.findImmediateCaptures(state, color, legalMoves);
    if (instantCaptures.length > 0) {
      return this.pickBestCapture(state, instantCaptures, color);
    }

    // 2. 自救与反打决策：
    // 若反打能直接提吃解围，100% 优先反提！
    const counterAtaris = this.findCounterAtariMoves(state, color, legalMoves);
    if (counterAtaris.length > 0) {
      const safeCounter = this.pickSafePoint(state, color, counterAtaris);
      if (safeCounter) {
        const simC = GoCore.playMove(state, safeCounter, color);
        if (simC.captured.length > 0) {
          return safeCounter; // 直接反提对方叫吃子解围！
        }
      }
    }

    // 3. 自救与死逃剪枝 + 开阔突围（多子大块优先自救）
    const rescues = this.findEscapeAtariMoves(state, color, legalMoves);
    const viableRescues = rescues.filter((r) => !this.isDeadEscapeMove(state, r, color));
    if (viableRescues.length > 0) {
      viableRescues.sort(
        (a, b) => this.getEscapeDirectionScore(state, b, color) - this.getEscapeDirectionScore(state, a, color)
      );
      return viableRescues[0];
    }

    // 3.5 紧急自救：大龙（>= 2子）仅剩 2 气生死存亡绝境！必须立即延气
    const urgentTwoLibRescues = this.findUrgentTwoLibertyRescueMoves(state, color, legalMoves);
    if (urgentTwoLibRescues.length > 0) {
      return urgentTwoLibRescues[0];
    }

    // 4. 若无法逃跑（死征子）或单子被叫吃，执行反叫吃以攻代守
    if (counterAtaris.length > 0) {
      const safeCounter = this.pickSafePoint(state, color, counterAtaris);
      if (safeCounter) {
        return safeCounter;
      }
    }

    // 4. 积极发起双打吃
    const doubleAtaris = this.findDoubleAtariMoves(state, color, legalMoves);
    const safeDouble = this.pickSafePoint(state, color, doubleAtaris);
    if (safeDouble) {
      return safeDouble;
    }

    // 5. 消除对手的双打吃威胁
    const oppLegal = this.getFastLegalMoves(state, oppColor);
    const oppDoubleAtaris = this.findDoubleAtariMoves(state, oppColor, oppLegal);
    for (const threatPoint of oppDoubleAtaris) {
      if (legalMoves.some((m) => GoCore.pointsEqual(m, threatPoint))) {
        if (!this.pickSafePoint(state, color, [threatPoint])) continue;
        return threatPoint;
      }
    }

    // 5.5 恶狼主动猎杀：绝不被动挨打，主动扑杀 2 气弱棋（叫吃）、强行切断、紧气压迫与开局贴身肉搏
    const huntMove = this.findFerociousHuntingMove(state, color, oppColor, legalMoves, options);
    if (huntMove) {
      return huntMove;
    }

    // 6. 局部 4 至 6 步杀气深搜 (Deep Tactical Combat Search)
    // 麒麟（master 业4）：深度 4 步，候选 8 个；龙尊（grandmaster 业5）：深度 6 步，候选 12 个
    const isKylin = options.sparringLevel === 'master';
    const depth = isKylin ? 4 : 6;
    const width = isKylin ? 6 : 5;

    const deepMove = this.runDeepTacticalCombatSearch(state, color, oppColor, legalMoves, options, depth, width);
    if (deepMove) return deepMove;

    return this.runMinimaxTacticalSearch(state, color, oppColor, legalMoves, options, width);
  }

  /**
   * 赛场恶狼主动猎杀算子 (Ferocious Hunting Strike)
   * 针对 15K 冲锋机与 16K 哨兵机：
   * 拒绝被动挨打，在无防守险情时主动发起：
   * 1. 致命叫吃猎杀 (Atari Strike): 对手凡是有 2 气的弱棋，直接扑杀紧气至 1 气（叫吃）！
   * 2. 强行切断分断 (Cross-cut & Sever): 寻找对手两块不同棋子间的关键断点，强行分断制造双弱！
   * 3. 紧气包围猎杀 (3-Liberty Squeeze): 将对手 3 气棋紧为 2 气，同时确保己方安全；
   * 4. 早期贴身缠斗磁吸 (Contact Engagement): 开局直接紧贴对手单子展开肉搏，绝不和平脱先！
   */
  public static findFerociousHuntingMove(
    state: BoardState,
    color: Color,
    oppColor: Color,
    legalMoves: Point[],
    options: AIMoveOptions
  ): Point | null {
    const size = state.size;
    // 19路辽阔大盘要求自身至少留存 3 气才发起猎杀，坚决防范贴入厚势后沦为 2 气反送死；
    // 9路/13路小盘接触战空间紧凑，允许 2 气近身缠斗搏杀。
    const minSelfLibs = size === 19 ? 3 : 2;
    const candidates: { point: Point; score: number }[] = [];

    // 收集全盘对手的所有棋块信息
    const oppGroups: { points: Point[]; liberties: Point[] }[] = [];
    const checked = new Set<string>();
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        if (state.grid[y][x] === oppColor) {
          const key = `${x},${y}`;
          if (checked.has(key)) continue;
          const grp = GoCore.findGroup(state.grid, { x, y });
          if (grp) {
            for (const p of grp.points) checked.add(`${p.x},${p.y}`);
            oppGroups.push(grp);
          }
        }
      }
    }

    if (oppGroups.length === 0) return null;

    // 1. 致命叫吃猎杀：对手凡是有 2 气的弱棋，直接下在其中一口气上叫吃！
    const twoLibGroups = oppGroups.filter((g) => g.liberties.length === 2);
    for (const grp of twoLibGroups) {
      for (const lib of grp.liberties) {
        if (!legalMoves.some((m) => GoCore.pointsEqual(m, lib))) continue;
        const sim = GoCore.playMove(state, lib, color, options.captureTarget);
        if (sim.error) continue;
        const myGrp = GoCore.findGroup(sim.nextState.grid, lib);
        if (!myGrp || myGrp.liberties.length < minSelfLibs) continue; // 自身必须有足够气数，杜绝送死

        // 验证对手此块是否确实被叫吃（剩 1 气）
        const oppAfter = GoCore.findGroup(sim.nextState.grid, grp.points[0]);
        if (oppAfter && oppAfter.liberties.length === 1) {
          // 基础分 5000 + 棋子数加分 + 自身气数安全度
          let strikeScore = 5000 + grp.points.length * 1500 + myGrp.liberties.length * 200;
          const dEdge = Math.min(lib.x, size - 1 - lib.x, lib.y, size - 1 - lib.y);
          if (dEdge <= 1) strikeScore += 800;
          candidates.push({ point: lib, score: strikeScore });
        }
      }
    }

    // 2. 切断猎杀：寻找对手两块不同棋子之间的分割断点
    if (oppGroups.length >= 2) {
      for (const move of legalMoves) {
        const neighborsOpp = GoCore.getNeighbors(move, size).filter(
          (n) => state.grid[n.y][n.x] === oppColor
        );
        if (neighborsOpp.length >= 2) {
          const cutGroupRoots = new Set<string>();
          for (const on of neighborsOpp) {
            const g = GoCore.findGroup(state.grid, on);
            if (g) cutGroupRoots.add(`${g.points[0].x},${g.points[0].y}`);
          }
          if (cutGroupRoots.size >= 2) {
            const sim = GoCore.playMove(state, move, color, options.captureTarget);
            if (!sim.error) {
              const myG = GoCore.findGroup(sim.nextState.grid, move);
              if (myG && myG.liberties.length >= minSelfLibs) {
                candidates.push({ point: move, score: 3800 + myG.liberties.length * 150 });
              }
            }
          }
        }
      }
    }

    // 3. 紧气包围猎杀：对手 3 气的棋，紧气至 2 气
    const threeLibGroups = oppGroups.filter((g) => g.liberties.length === 3);
    for (const grp of threeLibGroups) {
      for (const lib of grp.liberties) {
        if (!legalMoves.some((m) => GoCore.pointsEqual(m, lib))) continue;
        const sim = GoCore.playMove(state, lib, color, options.captureTarget);
        if (sim.error) continue;
        const myGrp = GoCore.findGroup(sim.nextState.grid, lib);
        if (!myGrp || myGrp.liberties.length < minSelfLibs) continue; // 进攻必须自身留足安全气数

        const oppAfter = GoCore.findGroup(sim.nextState.grid, grp.points[0]);
        if (oppAfter && oppAfter.liberties.length === 2) {
          candidates.push({ point: lib, score: 2200 + grp.points.length * 600 });
        }
      }
    }

    // 4. 开局贴身缠斗磁吸（前 16 手，对手单子无接触时直接贴身靠断）
    if (state.moveHistory.length < 16 && candidates.length === 0) {
      for (const grp of oppGroups) {
        for (const lib of grp.liberties) {
          if (!legalMoves.some((m) => GoCore.pointsEqual(m, lib))) continue;
          const sim = GoCore.playMove(state, lib, color, options.captureTarget);
          if (sim.error) continue;
          const myG = GoCore.findGroup(sim.nextState.grid, lib);
          if (myG && myG.liberties.length >= minSelfLibs) {
            candidates.push({ point: lib, score: 1800 + myG.liberties.length * 100 });
          }
        }
      }
    }

    if (candidates.length === 0) return null;
    candidates.sort((a, b) => b.score - a.score);
    return candidates[0].point;
  }

  /**
   * Helper: 萌萌兔的温和落子
   */
  private static getGentlePlayMove(
    state: BoardState,
    color: Color,
    oppColor: Color,
    legalMoves: Point[]
  ): Point | null {
    // 排除自杀手
    const safeMoves = legalMoves.filter((m) => {
      const sim = GoCore.playMove(state, m, color);
      if (sim.error) return false;
      const grp = GoCore.findGroup(sim.nextState.grid, m);
      return grp && grp.liberties.length >= 2;
    });

    const pool = safeMoves.length > 0 ? safeMoves : legalMoves;
    let best = pool[0];
    let maxSc = -Infinity;
    for (const m of pool) {
      let sc = 0;
      for (const n of GoCore.getNeighbors(m, state.size)) {
        if (state.grid[n.y][n.x] !== null) sc += 40;
      }
      const dEdge = Math.min(m.x, state.size - 1 - m.x, m.y, state.size - 1 - m.y);
      if (dEdge === 2 || dEdge === 3) sc += 30;
      if (sc > maxSc) {
        maxSc = sc;
        best = m;
      }
    }
    return best;
  }

  /**
   * Helper: 提吃最多子
   */
  private static pickBestCapture(state: BoardState, instantCaptures: Point[], color: Color): Point {
    if (instantCaptures.length <= 1) return instantCaptures[0];
    let bestCap = instantCaptures[0];
    let maxCount = 0;
    for (const cap of instantCaptures) {
      const sim = GoCore.playMove(state, cap, color);
      if (sim.captured.length > maxCount) {
        maxCount = sim.captured.length;
        bestCap = cap;
      }
    }
    return bestCap;
  }

  /**
   * Helper: 傲天鹰分断与眼形战术评估
   */
  private static evaluateEagleTactics(
    state: BoardState,
    color: Color,
    oppColor: Color,
    legalMoves: Point[],
    options: AIMoveOptions
  ): Point | null {
    let bestMove: Point | null = null;
    let maxScore = -Infinity;

    // 硬性过滤送子手：优先安全点，无安全点时退到非眼位（只有真终局才停手）
    const validMoves = this.selectCandidateMoves(state, color, legalMoves);
    if (!validMoves) return null;

    for (const move of validMoves) {
      let score = this.evaluateDeepTactics(state, move, color, oppColor, options);

      // 分断加分：如果这步棋切断了对方两块不同棋子
      const oppNbs = GoCore.getNeighbors(move, state.size).filter(
        (n) => state.grid[n.y][n.x] === oppColor
      );
      if (oppNbs.length >= 2) {
        score += 350;
      }

      // 2-ply 反击推演：对方下一手能立刻提我 → 这一步明显亏
      // （自叫吃已经在 selectCandidateMoves 里硬过滤过，这里只做排序惩罚，
      //  旧值 -4000 过重，导致它不敢主动进攻、只会一味回避而被慢慢围死）
      const sim = GoCore.playMove(state, move, color, options.captureTarget);
      if (!sim.error) {
        const nextOppLegal = this.getFastLegalMoves(sim.nextState, oppColor);
        const oppImmediateCaps = this.findImmediateCaptures(sim.nextState, oppColor, nextOppLegal);
        if (oppImmediateCaps.length > 0) {
          score -= 1500;
        }

        // 主动叫吃：下一手就能提掉对方（尤其是大块），远比守空有价值
        for (const n of GoCore.getNeighbors(move, state.size)) {
          if (sim.nextState.grid[n.y][n.x] !== oppColor) continue;
          const oppGrp = GoCore.findGroup(sim.nextState.grid, n);
          if (!oppGrp) continue;
          if (oppGrp.liberties.length === 1) {
            score += oppGrp.points.length * 900;
          } else if (oppGrp.liberties.length === 2) {
            score += 150;
          }
        }
      }

      if (score > maxScore) {
        maxScore = score;
        bestMove = move;
      }
    }

    return bestMove ?? validMoves[0];
  }

  /**
   * Helper: 2-ply 深度对抗搜索（龙档 / 鹰档共用）
   * maxCandidates 控制搜索宽度：鹰档用 4（弱化版），龙档用 12（满血版）。
   */
  private static runMinimaxTacticalSearch(
    state: BoardState,
    color: Color,
    oppColor: Color,
    legalMoves: Point[],
    options: AIMoveOptions,
    maxCandidates = 12
  ): Point | null {
    const instantCaps = this.findImmediateCaptures(state, color, legalMoves);
    if (instantCaps.length > 0) {
      return this.pickBestCapture(state, instantCaps, color);
    }

    // 硬性过滤：自填真眼 + 自叫吃（送子手）。无安全点时退到非眼位，只有真终局才停手。
    const validMoves = this.selectCandidateMoves(state, color, legalMoves);
    if (!validMoves) {
      return null; // 只剩自己的眼位 → 真正无棋可下，停一手
    }

    // 候选着法初筛打分
    const scoredCandidates = validMoves.map((m) => ({
      move: m,
      score: this.evaluateDeepTactics(state, m, color, oppColor, options),
    }));
    scoredCandidates.sort((a, b) => b.score - a.score);
    const topCandidates = scoredCandidates.slice(0, maxCandidates).map((c) => c.move);

    let bestMove: Point | null = null;
    let bestValue = -Infinity;

    for (const move of topCandidates) {
      const sim1 = GoCore.playMove(state, move, color, options.captureTarget);
      if (sim1.error) continue;

      if (sim1.captured.length > 0 && options.captureTarget && sim1.nextState.captures[color] >= options.captureTarget) {
        return move; // 一击绝杀！
      }

      const oppLegal = this.getFastLegalMoves(sim1.nextState, oppColor);
      const oppInstantCaps = this.findImmediateCaptures(sim1.nextState, oppColor, oppLegal);
      let oppWorstDamage = 0;
      for (const oCap of oppInstantCaps) {
        const sim2 = GoCore.playMove(sim1.nextState, oCap, oppColor, options.captureTarget);
        if (sim2.captured.length > oppWorstDamage) {
          oppWorstDamage = sim2.captured.length;
        }
      }

      // 主动进攻：叫吃对方（尤其是大龙）比守着一块空地有价值得多。
      // 旧版只算"提子/被提"，没有提子机会时所有候选同分，AI 于是变成被动挨打。
      let threat = 0;
      for (const n of GoCore.getNeighbors(move, state.size)) {
        if (sim1.nextState.grid[n.y][n.x] !== oppColor) continue;
        const oppGrp = GoCore.findGroup(sim1.nextState.grid, n);
        if (!oppGrp) continue;
        if (oppGrp.liberties.length === 1) {
          threat += oppGrp.points.length * 1200; // 叫吃！具备先手强迫性
        } else if (oppGrp.liberties.length === 2) {
          const myG = GoCore.findGroup(sim1.nextState.grid, move);
          if (myG && myG.liberties.length >= 3) {
            threat += 300; // 紧气到 2 气：自身留足 3 气才算安全进攻
          } else {
            threat += 50;
          }
        }
      }

      const netValue = (sim1.captured.length * 1500) - (oppWorstDamage * 3500) + threat;
      const candidateObj = scoredCandidates.find((c) => GoCore.pointsEqual(c.move, move));
      const baseScore = candidateObj ? candidateObj.score : 0;
      const totalScore = netValue + baseScore;

      if (totalScore > bestValue) {
        bestValue = totalScore;
        bestMove = move;
      }
    }

    return bestMove ?? validMoves[0];
  }

  /**
   * ==========================================
   * FULL GAME SPARRING ROUTING
   * ==========================================
   */
  private static getFullGameSparringMove(
    state: BoardState,
    color: Color,
    opponentColor: Color,
    legalMoves: Point[],
    options: AIMoveOptions
  ): Point | null {
    const size = state.size;
    const isGrandmaster =
      options.difficulty === 'grandmaster' ||
      options.sparringLevel === 'grandmaster' ||
      options.sparringLevel === '15k';

    let chosen: Point | null = null;

    // 1. ⚔️ 15K 冲锋机 (15K 冲段先锋 / Grandmaster: KataGo Human-SL 策略先验 + 战术直觉)
    if (isGrandmaster) {
      chosen = this.getDragonSovereignFullGameMove(state, color, opponentColor, legalMoves, options);
    } else if (options.sparringLevel === 'master' || options.sparringLevel === '16k') {
      // 2. 🛡️ 16K 哨兵机 (16K 防线铁哨兵 / Master: 神经网络策略引导 + 扎实防守)
      chosen = this.getKylinFullGameMove(state, color, opponentColor, legalMoves, options);
    } else if (
      options.sparringLevel === 'club' ||
      options.sparringLevel === '17k' ||
      options.difficulty === 'intermediate'
    ) {
      // 3. 🚁 17K 巡逻机 (17K 巡逻侦察兵 / Club: 敏锐盯紧断点 + 贴身缠斗)
      chosen = this.getWarFoxFullGameMove(state, color, opponentColor, legalMoves, options);
    } else {
      // 4. 🤖 18K 小智机 (对标 101 围棋网 18K 小智：叫吃必逃、见吃必吃、占角围空、保留实战断点)
      chosen = this.getNovice18kFullGameMove(state, color, opponentColor, legalMoves, options);
    }

    // ========================================================
    // 🛡️ 核心铁律：反摆烂与绝境胜负手安全拦截 (Anti-Pass & Swindle Safeguard)
    // 无论是龙尊还是老鸟，只要落后或对手主动 Pass，绝不被动虚手！
    // ========================================================
    const est = GoCore.estimateTerritory(state);
    const komi = size === 19 ? 7.5 : size === 13 ? 5.5 : 3.5;
    const myScore = color === 'black' ? est.black : est.white + komi;
    const oppScore = color === 'black' ? est.white + komi : est.black;
    const isLosing = myScore < oppScore;
    const isOpponentPass = state.consecutivePasses > 0;

    if (isLosing || isOpponentPass) {
      if (!chosen || this.isTrueEye(state, chosen, color)) {
        const desperateMove = this.findDesperateInvasionMove(state, color, opponentColor, legalMoves);
        if (desperateMove) {
          return desperateMove;
        }
      }
    }

    return chosen;
  }

  /**
   * 绝境胜负手与破空打入 (Anti-Pass Desperate Swindle & Deep Invasion)
   * 当 AI 处于劣势或对手试图通过连续停一手锁定胜局时被触发
   */
  public static findDesperateInvasionMove(
    state: BoardState,
    color: Color,
    oppColor: Color,
    legalMoves: Point[]
  ): Point | null {
    const size = state.size;
    if (legalMoves.length === 0) return null;

    // 1. 过滤掉自填真眼
    const validMoves = legalMoves.filter((m) => !this.isTrueEye(state, m, color));
    if (validMoves.length === 0) return null;

    // 2. 紧急打吃/解救优先
    const escapes = this.findEscapeAtariMoves(state, color, validMoves);
    if (escapes.length > 0) return escapes[0];

    const captures = this.findImmediateCaptures(state, color, validMoves);
    if (captures.length > 0) return captures[0];

    // 3. 空角三三打入 (San-San Points)
    const sanSanList: Point[] = [
      { x: 2, y: 2 },
      { x: size - 3, y: 2 },
      { x: 2, y: size - 3 },
      { x: size - 3, y: size - 3 },
    ];
    for (const ss of sanSanList) {
      if (validMoves.some((m) => m.x === ss.x && m.y === ss.y)) {
        const sim = GoCore.playMove(state, ss, color);
        if (!sim.error) {
          const grp = GoCore.findGroup(sim.nextState.grid, ss);
          if (grp && grp.liberties.length >= 2) {
            return ss;
          }
        }
      }
    }

    // 4. 打入对手空腹、断开对手连接、或者抢占未收净的官子
    const scoredMoves = validMoves
      .map((m) => {
        let score = 0;
        const sim = GoCore.playMove(state, m, color);
        if (sim.error) return { move: m, score: -99999 };

        const myGroup = GoCore.findGroup(sim.nextState.grid, m);
        const myLibs = myGroup ? myGroup.liberties.length : 0;

        // 绝不白送 1 气死肉
        if (myLibs <= 1 && sim.captured.length === 0) {
          score -= 2000;
        } else {
          score += myLibs * 60;
        }

        if (sim.captured.length > 0) {
          score += sim.captured.length * 600;
        }

        // 贴靠对手棋子寻找破绽
        const oppNeighbors = GoCore.getNeighbors(m, size).filter(
          (n) => state.grid[n.y][n.x] === oppColor
        );
        score += oppNeighbors.length * 90;

        // 冲断奖励
        const cutBonus = this.evaluateCutsAndPunish(state, sim, m, color, oppColor);
        score += cutBonus * 1.6;

        return { move: m, score };
      })
      .sort((a, b) => b.score - a.score);

    if (scoredMoves.length > 0 && scoredMoves[0].score > -1500) {
      return scoredMoves[0].move;
    }

    // 5. 兜底挑选气数 >= 2 的合法步
    for (const vm of validMoves) {
      const sim = GoCore.playMove(state, vm, color);
      if (!sim.error) {
        const grp = GoCore.findGroup(sim.nextState.grid, vm);
        if (grp && grp.liberties.length >= 2) {
          return vm;
        }
      }
    }

    return validMoves[0] || null;
  }

  /**
   * Helper: Detects if a point is a true eye for friendly stones (自填真眼自杀判定)
   * True eye: All 4 orthogonal neighbors are friendly stones,
   * and at least 3 diagonal corners (or 2 for corners/edges) are friendly or board edge.
   */
  private static isTrueEye(state: BoardState, move: Point, color: Color): boolean {
    return GoCore.isTrueEye(state.grid, move, color, state.size);
  }

  /**
   * 判定一手棋是不是「送吃手」：下完之后自己这块棋只剩 1 口气，且没有提到对方任何子。
   * 这种棋对手下一手直接提掉，等于白送一颗（甚至一串）子。
   * 这是吃子模式「AI 一颗一颗送子、孩子秒下连吃几十子」的根因——必须硬性禁止，
   * 而不是只在打分里扣分（扣完分候选里全是送吃手时，AI 照样会挑一个最不烂的送出去）。
   */
  private static isSelfAtariGift(state: BoardState, move: Point, color: Color): boolean {
    const sim = GoCore.playMove(state, move, color);
    if (sim.error) return true;
    if (sim.captured.length > 0) return false; // 能提子，不算送吃
    const grp = GoCore.findGroup(sim.nextState.grid, move);
    if (!grp) return true;
    if (grp.liberties.length <= 1) {
      // 倒扑 (Snapback) 识别：下入 1 气但对方提吃后自己也成 1 气且为多子大块
      const oppColor: Color = color === 'black' ? 'white' : 'black';
      if (grp.points.length === 1 && grp.liberties.length === 1) {
        const snapAtari = grp.liberties[0];
        const simOpp = GoCore.playMove(sim.nextState, snapAtari, oppColor);
        if (!simOpp.error && simOpp.captured.length === 1) {
          const oppGrp = GoCore.findGroup(simOpp.nextState.grid, snapAtari);
          if (oppGrp && oppGrp.liberties.length === 1 && oppGrp.points.length >= 2) {
            return false; // 倒扑手筋！不算白送
          }
        }
      }
      return true;
    }
    return false;
  }

  /**
   * 过滤掉「纯送子」的候选点：自填真眼 + 自叫吃。
   * 返回空数组表示这一手没有不亏的下法，调用方应选择停一手。
   */
  private static filterGiftMoves(state: BoardState, color: Color, legalMoves: Point[]): Point[] {
    return legalMoves.filter((m) => {
      if (this.isTrueEye(state, m, color)) return false;
      return !this.isSelfAtariGift(state, m, color);
    });
  }

  /**
   * 选出本轮候选落点。
   * 1) 优先「安全点」：非自填真眼、非自叫吃；
   * 2) 没有安全点时，先找「远离一切棋子」的空点脱先；
   * 3) 连脱先都没有（全盘可下点都是自叫吃）→ 返回 null 让调用方停一手。
   *    注意：这里**不能**退化成「随便找个非眼位点硬下」——那会让 AI 在残局一颗一颗送子，
   *    实测被小选手在 19 路打出 48:5、13 路 71:17。
   */
  private static selectCandidateMoves(
    state: BoardState,
    color: Color,
    legalMoves: Point[]
  ): Point[] | null {
    const safe = this.filterGiftMoves(state, color, legalMoves);
    if (safe.length > 0) return safe;

    // ① 没有安全点，但盘上还有「远离一切棋子」的空点：脱先，别往对方厚势里填子。
    //    这一档专门解决 19 路中后盘「在对方大块里反复填 1 气的子」的送子循环。
    const distant = legalMoves.filter(
      (m) => !this.isTrueEye(state, m, color) && this.isDistantPoint(state, m)
    );
    if (distant.length > 0) return distant;

    // ② 连脱先的空点都没有：说明全盘可下点都是「下了就被提」——
    //    宁可停手，也绝不一颗一颗喂子。
    //    吃子赛里送一颗 = 对方直接 +1 分；停手只丢先手，不丢分。
    return null;
  }

  /**
   * 判断一个空点是否「远离所有棋子」（曼哈顿距离 ≥ 2），用于无安全点时的脱先。
   */
  private static isDistantPoint(state: BoardState, move: Point): boolean {
    const size = state.size;
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        if (dx === 0 && dy === 0) continue;
        if (Math.abs(dx) + Math.abs(dy) > 2) continue;
        const nx = move.x + dx;
        const ny = move.y + dy;
        if (nx < 0 || ny < 0 || nx >= size || ny >= size) continue;
        if (state.grid[ny][nx] !== null) return false;
      }
    }
    return true;
  }

  /**
   * 从一批战术候选里挑第一个「安全点」（非真眼、非自叫吃）。
   * 用于自救 / 双打吃 / 破双打吃这些"提前返回"分支，
   * 避免它们绕过送子过滤把棋子白送出去。全部不安全时返回 null。
   */
  private static pickSafePoint(state: BoardState, color: Color, candidates: Point[]): Point | null {
    for (const m of candidates) {
      if (this.isTrueEye(state, m, color)) continue;
      if (this.isSelfAtariGift(state, m, color)) continue;
      return m;
    }
    return null;
  }

  /**
   * Helper: Checks if move is an unprovoked second-line crawl extending an existing line-2 stone
   */
  private static isSecondLineCrawl(state: BoardState, move: Point, color: Color): boolean {
    const size = state.size;
    const distToEdgeX = Math.min(move.x, size - 1 - move.x);
    const distToEdgeY = Math.min(move.y, size - 1 - move.y);
    const line = Math.min(distToEdgeX, distToEdgeY) + 1;
    if (line !== 2) return false;

    // Corner 2-2 point (distToEdgeX === 1 && distToEdgeY === 1) is a corner invasion/defense, not a flat crawl
    if (distToEdgeX === 1 && distToEdgeY === 1) return false;

    // 若落点紧挨着对方棋子（贴身缠斗/阻拦），或者连接的己方棋子仅剩 <= 2 气（紧急连根固子），属于正常近身作战，绝非无端爬行
    const oppColor: Color = color === 'black' ? 'white' : 'black';
    const hasAdjOpp = GoCore.getNeighbors(move, size).some((n) => state.grid[n.y][n.x] === oppColor);
    if (hasAdjOpp) return false;

    // Check if it extends an adjacent friendly stone along the SAME flat edge
    // Top or bottom edge (y is 1 or size-2)
    if (distToEdgeY === 1) {
      for (const dx of [-1, 1]) {
        const nx = move.x + dx;
        if (nx >= 0 && nx < size && state.grid[move.y][nx] === color) {
          const grp = GoCore.findGroup(state.grid, { x: nx, y: move.y });
          if (grp && grp.liberties.length <= 2) return false; // 救护弱块
          const nDistX = Math.min(nx, size - 1 - nx);
          if (nDistX >= 1) return true;
        }
      }
    }
    // Left or right edge (x is 1 or size-2)
    if (distToEdgeX === 1) {
      for (const dy of [-1, 1]) {
        const ny = move.y + dy;
        if (ny >= 0 && ny < size && state.grid[ny][move.x] === color) {
          const grp = GoCore.findGroup(state.grid, { x: move.x, y: ny });
          if (grp && grp.liberties.length <= 2) return false; // 救护弱块
          const nDistY = Math.min(ny, size - 1 - ny);
          if (nDistY >= 1) return true;
        }
      }
    }
    return false;
  }

  /**
   * Helper: Checks if placing a stone creates a solid 2x2 clump (4-stone dumpling)
   */
  private static isSolidSquareClump(
    grid: (Color | null)[][],
    move: Point,
    color: Color,
    size: number
  ): boolean {
    const offsets = [
      [{ dx: 0, dy: 0 }, { dx: 1, dy: 0 }, { dx: 0, dy: 1 }, { dx: 1, dy: 1 }],
      [{ dx: -1, dy: 0 }, { dx: 0, dy: 0 }, { dx: -1, dy: 1 }, { dx: 0, dy: 1 }],
      [{ dx: 0, dy: -1 }, { dx: 1, dy: -1 }, { dx: 0, dy: 0 }, { dx: 1, dy: 0 }],
      [{ dx: -1, dy: -1 }, { dx: 0, dy: -1 }, { dx: -1, dy: 0 }, { dx: 0, dy: 0 }]
    ];

    for (const sq of offsets) {
      let isSquare = true;
      for (const o of sq) {
        const x = move.x + o.dx;
        const y = move.y + o.dy;
        if (x < 0 || x >= size || y < 0 || y >= size || grid[y][x] !== color) {
          isSquare = false;
          break;
        }
      }
      if (isSquare) return true;
    }
    return false;
  }

  /**
   * Helper: Evaluates cutting and separating opponent groups, cross-cuts, and double ataris
   */
  private static evaluateCutsAndPunish(
    state: BoardState,
    sim: { nextState: BoardState; captured: Point[] },
    move: Point,
    color: Color,
    oppColor: Color
  ): number {
    const size = state.size;
    let bonus = 0;

    // 1. Splitting distinct opponent groups
    const oppNeighbors = GoCore.getNeighbors(move, size).filter(
      (n) => state.grid[n.y][n.x] === oppColor
    );
    const splitOppGroups = new Map<string, { size: number; liberties: number }>();
    for (const on of oppNeighbors) {
      const g = GoCore.findGroup(state.grid, on);
      if (g && g.points.length > 0) {
        const sortedPoints = [...g.points].sort((a, b) => a.x - b.x || a.y - b.y);
        const key = `${sortedPoints[0].x},${sortedPoints[0].y}`;
        if (!splitOppGroups.has(key)) {
          splitOppGroups.set(key, { size: g.points.length, liberties: g.liberties.length });
        }
      }
    }

    if (splitOppGroups.size >= 2) {
      const groups = Array.from(splitOppGroups.values());
      const minLibs = Math.min(...groups.map((g) => g.liberties));
      if (minLibs <= 2) {
        bonus += 420; // Critical cut: separating groups where at least one is in immediate peril
      } else if (minLibs <= 3) {
        bonus += 340; // Severe cut splitting two weak groups
      } else {
        bonus += 220; // Standard cut splitting two groups
      }
    }

    // 2. Cross-cut / diagonal cutting through enemy stones
    const diagonals = [
      { d1: { x: -1, y: 0 }, d2: { x: 0, y: -1 } },
      { d1: { x: 1, y: 0 }, d2: { x: 0, y: -1 } },
      { d1: { x: -1, y: 0 }, d2: { x: 0, y: 1 } },
      { d1: { x: 1, y: 0 }, d2: { x: 0, y: 1 } }
    ];

    for (const pair of diagonals) {
      const p1 = { x: move.x + pair.d1.x, y: move.y + pair.d1.y };
      const p2 = { x: move.x + pair.d2.x, y: move.y + pair.d2.y };
      if (GoCore.isInside(p1, size) && GoCore.isInside(p2, size)) {
        if (state.grid[p1.y][p1.x] === oppColor && state.grid[p2.y][p2.x] === oppColor) {
          const diagCorner = { x: move.x + pair.d1.x, y: move.y + pair.d2.y };
          if (GoCore.isInside(diagCorner, size) && state.grid[diagCorner.y][diagCorner.x] !== oppColor) {
            bonus += 180;
          }
        }
      }
    }

    // 3. Double Atari creation
    let atariCount = 0;
    const checkedAtari = new Set<string>();
    for (const on of oppNeighbors) {
      const simGroup = GoCore.findGroup(sim.nextState.grid, on);
      if (simGroup && simGroup.liberties.length === 1) {
        const key = `${simGroup.points[0].x},${simGroup.points[0].y}`;
        if (!checkedAtari.has(key)) {
          checkedAtari.add(key);
          atariCount++;
        }
      }
    }
    if (atariCount >= 2) {
      bonus += 380;
    }

    return bonus;
  }

  /**
   * Comprehensive Board Control & Influence for MCTS Rollout Evaluation
   */
  private static evaluateBoardControl(state: BoardState, aiColor: Color): number {
    const oppColor: Color = aiColor === 'black' ? 'white' : 'black';
    const size = state.size;

    // 1. Captures differential (weight 3.0 per stone)
    const captureDiff = state.captures[aiColor] - state.captures[oppColor];
    let scoreDiff = captureDiff * 3.0;

    // 2. Komi
    const komi = size === 19 ? 7.5 : size === 13 ? 5.5 : 3.5;
    scoreDiff += (aiColor === 'white' ? komi : -komi);

    // 3. Enclosed territory
    //    estimateTerritory() 内部已按 1.0x 计入提子，故此处减去 captureDiff，
    //    避免提子被重复计分（上面已按 3.0x 加权过一次）。
    const est = GoCore.estimateTerritory(state);
    scoreDiff += (est[aiColor] - est[oppColor]) - captureDiff;

    // 4. Group health & presence
    const visited = new Set<string>();
    let aiAliveStones = 0;
    let oppAliveStones = 0;
    let aiLibBonus = 0;
    let oppLibBonus = 0;

    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const c = state.grid[y][x];
        if (c !== null) {
          const key = `${x},${y}`;
          if (!visited.has(key)) {
            const grp = GoCore.findGroup(state.grid, { x, y });
            if (grp) {
              for (const p of grp.points) visited.add(`${p.x},${p.y}`);
              const libs = grp.liberties.length;
              if (c === aiColor) {
                if (libs === 1) {
                  scoreDiff -= grp.points.length * 2.0;
                } else {
                  aiAliveStones += grp.points.length;
                  aiLibBonus += Math.min(libs, 5) * 0.4;
                }
              } else {
                if (libs === 1) {
                  scoreDiff += grp.points.length * 2.0;
                } else {
                  oppAliveStones += grp.points.length;
                  oppLibBonus += Math.min(libs, 5) * 0.4;
                }
              }
            }
          }
        }
      }
    }

    scoreDiff += (aiAliveStones - oppAliveStones) * 1.2;
    scoreDiff += (aiLibBonus - oppLibBonus);

    // 5. Corner control bonus
    const cornerOffset = size >= 19 ? 3 : size >= 13 ? 3 : size >= 9 ? 2 : 1;
    const cornerChecks = [
      { x: cornerOffset, y: cornerOffset },
      { x: size - 1 - cornerOffset, y: cornerOffset },
      { x: cornerOffset, y: size - 1 - cornerOffset },
      { x: size - 1 - cornerOffset, y: size - 1 - cornerOffset },
    ];

    for (const cp of cornerChecks) {
      if (cp.y < size && cp.x < size && state.grid[cp.y]) {
        const stone = state.grid[cp.y][cp.x];
        if (stone === aiColor) scoreDiff += 3.5;
        else if (stone === oppColor) scoreDiff -= 3.5;
      }
    }

    return scoreDiff;
  }

  /**
   * Deep Neural-Style Policy Evaluation for 龙尊 (Dragon Sovereign)
   * Evaluates shapes, empty corners, 3-3 invasions, sharp cuts, tenuki, and anti-crawling
   */
  private static evaluateDragonPolicy(
    state: BoardState,
    move: Point,
    color: Color,
    oppColor: Color,
    cachedTerritory?: { black: number; white: number; neutral: number }
  ): number {
    const size = state.size;
    let score = 0;

    // 1. Quick simulation check
    const sim = GoCore.playMove(state, move, color);
    if (sim.error) return -99999;

    // 2. Immediate capture reward (scales with captured stones)
    if (sim.captured.length > 0) {
      score += sim.captured.length * 350;
    }

    // 3. Self-Atari / shortage of liberties / True Eye safety penalty
    if (this.isTrueEye(state, move, color) && sim.captured.length === 0) {
      return -80000; // Strictly forbid self-filling own true eyes!
    }
    const grp = GoCore.findGroup(sim.nextState.grid, move);
    if (grp) {
      if (grp.liberties.length === 1 && sim.captured.length === 0) {
        return -50000;
      }
      score += Math.min(grp.liberties.length, 5) * 25;
    }

    // 4. Line position evaluation (金角银边草肚皮)
    const distToEdgeX = Math.min(move.x, size - 1 - move.x);
    const distToEdgeY = Math.min(move.y, size - 1 - move.y);
    const line = Math.min(distToEdgeX, distToEdgeY) + 1; // 1 to 5+

    // Line 1 (一路 - 死亡线)
    if (line === 1) {
      if (sim.captured.length === 0 && state.moveHistory.length < size * 3) {
        score -= 260;
      }
    } else if (line === 3) {
      // 3rd line: Territory line (实地线)
      score += 75;
    } else if (line === 4) {
      // 4th line: Influence line (势力线)
      score += 70;
    } else if (line === 2) {
      // 2nd line: Check for unprovoked crawl along the edge!
      const isCrawl = this.isSecondLineCrawl(state, move, color);
      if (isCrawl && sim.captured.length === 0) {
        const adjFriendly = GoCore.getNeighbors(move, size).filter(
          (n) => state.grid[n.y][n.x] === color
        );
        let maxExistingLibs = 0;
        for (const fn of adjFriendly) {
          const g = GoCore.findGroup(state.grid, fn);
          if (g && g.liberties.length > maxExistingLibs) maxExistingLibs = g.liberties.length;
        }
        if (maxExistingLibs >= 3) {
          score -= 280; // Severe crawl penalty! Tenuki to open big points!
        } else {
          score -= 160; // Crawl penalty
        }
      } else {
        score += 20;
      }
    }

    // 5. Macro Corner Prior (金角银边): Empty corners, approach & 3-3 invasion
    // 🛡️ 局部接触战防御铁律：若我方弱子正遭受对手上一手贴身紧逼（<=3气），
    // 严禁大局观空角加分诱导脱先，必须集中火力进行局部作战！
    const isUnderPressure = this.isFriendlyStoneUnderContactPressure(state, color, oppColor);

    const cornerSpan = size === 19 ? 6 : size === 13 ? 5 : 4;
    const cornerStartX = move.x < size / 2 ? 0 : size - cornerSpan;
    const cornerEndX = move.x < size / 2 ? cornerSpan - 1 : size - 1;
    const cornerStartY = move.y < size / 2 ? 0 : size - cornerSpan;
    const cornerEndY = move.y < size / 2 ? cornerSpan - 1 : size - 1;

    let stonesInCornerSector = 0;
    let oppStonesInSector = 0;
    for (let cy = cornerStartY; cy <= cornerEndY; cy++) {
      for (let cx = cornerStartX; cx <= cornerEndX; cx++) {
        const sc = state.grid[cy][cx];
        if (sc !== null) {
          stonesInCornerSector++;
          if (sc === oppColor) oppStonesInSector++;
        }
      }
    }

    const isCornerPoint =
      (distToEdgeX === 2 || distToEdgeX === 3) && (distToEdgeY === 2 || distToEdgeY === 3);

    if (stonesInCornerSector === 0) {
      if (!isUnderPressure) {
        if (isCornerPoint) {
          score += 480; // 抢占空角星位/小目 (金角大局观)
        } else if (line === 3 || line === 4) {
          score += 260;
        }
      }
    } else if (stonesInCornerSector === 1 && oppStonesInSector === 1) {
      if (!isUnderPressure) {
        const is33 = distToEdgeX === 2 && distToEdgeY === 2;
        if (is33) {
          score += 380; // 点三三直捣黄龙破空 (101 15K 经典战术)
        } else if (isCornerPoint) {
          score += 310; // 挂角紧逼
        }
      }
    }

    // 5.5 贴身肉搏局部应手强行提升（若敌紧逼，应在局部就地做活或长气缠斗）
    if (isUnderPressure && state.lastMove) {
      const distToLast = Math.abs(move.x - state.lastMove.x) + Math.abs(move.y - state.lastMove.y);
      if (distToLast <= 2) {
        const afterGrp = GoCore.findGroup(sim.nextState.grid, move);
        if (afterGrp && afterGrp.liberties.length >= 3) {
          score += 520; // 局部作战防守反击最高优先级！
        } else {
          score += 320;
        }
      }
    }

    // 6. Turning Head towards Center (二路拐头出头 / 一间跳)
    if (line === 3 || line === 4) {
      const neighbors = GoCore.getNeighbors(move, size);
      const connectsToLine2Friendly = neighbors.some((n) => {
        if (state.grid[n.y][n.x] !== color) return false;
        const ndX = Math.min(n.x, size - 1 - n.x);
        const ndY = Math.min(n.y, size - 1 - n.y);
        return Math.min(ndX, ndY) + 1 === 2;
      });
      if (connectsToLine2Friendly) {
        score += 150; // Turning head to center instead of crawling along edge!
      }
    }

    // 7. Sabaki & Invasion into opponent's giant territory (破空打入与消势腾挪)
    const territoryEst = cachedTerritory || GoCore.estimateTerritory(state);
    const oppTerritory = oppColor === 'black' ? territoryEst.black : territoryEst.white;
    if (oppTerritory > (size * size) * 0.25) {
      // 对手大模样形成（例如占了半盘）！15K 绝不旁观，敏锐打入三三与三四路生根！
      const is33Invasion = distToEdgeX === 2 && distToEdgeY === 2;
      if (is33Invasion && state.grid[move.y][move.x] === null) {
        score += 420; // 强力点三三破坏大空！
      } else if (line === 3 && distToEdgeX >= 2 && distToEdgeY >= 2) {
        score += 280; // 三路拆二扎根做活
      } else if (line === 4 && distToEdgeX >= 3 && distToEdgeY >= 3) {
        score += 220; // 四路肩冲削减大模样
      }
    }

    // 8. Shape Quality & Anti-Dumpling (好形识别与拒绝实心愚形)
    if (this.isSolidSquareClump(sim.nextState.grid, move, color, size) && sim.captured.length === 0) {
      score -= 240; // Heavy dumpling shape!
    }

    const neighbors = GoCore.getNeighbors(move, size);
    let friendlyNeighbors = 0;
    let enemyNeighbors = 0;
    for (const n of neighbors) {
      if (state.grid[n.y][n.x] === color) friendlyNeighbors++;
      else if (state.grid[n.y][n.x] === oppColor) enemyNeighbors++;
    }

    // Tiger's mouth formation (surrounded by 3 friendly stones, making an eye)
    if (friendlyNeighbors === 3 && enemyNeighbors === 0) {
      score += 110; // Beautiful eye formation!
    }

    // Empty triangle penalty (愚形空心三角)
    if (friendlyNeighbors === 2) {
      for (const dx of [-1, 1]) {
        for (const dy of [-1, 1]) {
          const nx = move.x + dx;
          const ny = move.y + dy;
          if (nx >= 0 && nx < size && ny >= 0 && ny < size) {
            if (
              state.grid[move.y][nx] === color &&
              state.grid[ny][move.x] === color &&
              state.grid[ny][nx] === null
            ) {
              score -= 80; // Empty triangle penalty!
            }
          }
        }
      }
    }

    // 9. Cutting & Connecting with Punish (严厉切断与分割弱棋)
    score += this.evaluateCutsAndPunish(state, sim, move, color, oppColor);

    // 10. Putting opponent into Atari (叫吃)
    for (const n of neighbors) {
      if (sim.nextState.grid[n.y][n.x] === oppColor) {
        const g = GoCore.findGroup(sim.nextState.grid, n);
        if (g && g.liberties.length === 1) {
          score += 130;
        }
      }
    }

    // 11. Tenuki / Wide Side Bonus (开辟大场)
    let stonesNearby = 0;
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        const cx = move.x + dx;
        const cy = move.y + dy;
        if (cx >= 0 && cx < size && cy >= 0 && cy < size && (dx !== 0 || dy !== 0)) {
          if (state.grid[cy][cx] !== null) stonesNearby++;
        }
      }
    }
    if (stonesNearby === 0 && line === 3 && state.moveHistory.length < size * 2) {
      score += 120;
    }

    return score;
  }

  /**
   * Level 1: 🤖 18K 小智机 (对标 101 围棋网 18K 小智机器人)
   * 特点与人设：
   * 1. 叫吃必逃 (Atari Escape - 85%): 己方棋子剩 1 气时，只要有生路，绝不白送！
   * 2. 见吃必吃 (Immediate Capture - 85%): 对方棋子露出 1 气死穴，果断提子！
   * 3. 序盘占角占边 (Opening Book - 前20手): 走星位、小目、三三、大飞拆边。
   * 4. 2气警觉补强 (2-Liberty Defend - 60%): 接触战中防叫吃。
   * 5. 杜绝自杀撞气: 不走送死点（自紧气至0或1气且无提子）。
   * 6. 人类 18K 实战弱点: 不防双打吃、不防门吃倒扑，给孩子留下用手筋制胜的空间！
   */
  /**
   * 🛡️ 战术警戒检测：对手上一手是否贴身紧逼我方气数不足（<=3气）的棋子？
   * 仅局部扫描对手落子周围曼哈顿距离 <= 2 的邻域，若存在 <= 3 气友军，
   * 序盘坚决禁止脱先占空角，必须强制进入局部作战应手！
   */
  private static isFriendlyStoneUnderContactPressure(
    state: BoardState,
    color: Color,
    oppColor: Color
  ): boolean {
    const lastMove = state.lastMove;
    if (!lastMove || lastMove.color !== oppColor) return false;

    const size = state.size;
    const checked = new Set<string>();
    for (let dx = -2; dx <= 2; dx++) {
      for (let dy = -2; dy <= 2; dy++) {
        if (Math.abs(dx) + Math.abs(dy) > 2) continue;
        const x = lastMove.x + dx;
        const y = lastMove.y + dy;
        if (x < 0 || x >= size || y < 0 || y >= size) continue;
        if (state.grid[y][x] === color) {
          const key = `${x},${y}`;
          if (!checked.has(key)) {
            const grp = GoCore.findGroup(state.grid, { x, y });
            if (grp) {
              for (const p of grp.points) checked.add(`${p.x},${p.y}`);
              if (grp.liberties.length <= 3) {
                return true;
              }
            }
          }
        }
      }
    }
    return false;
  }

  private static getNovice18kFullGameMove(
    state: BoardState,
    color: Color,
    oppColor: Color,
    legalMoves: Point[],
    options: AIMoveOptions
  ): Point | null {
    const size = state.size;

    // 1. 叫吃紧急逃跑（对标 101 小智 18K：见叫吃必跑）
    const escapes = this.findEscapeAtariMoves(state, color, legalMoves);
    const viableEscapes = escapes.filter((r) => !this.isDeadEscapeMove(state, r, color));
    if (viableEscapes.length > 0) {
      return viableEscapes[0];
    }

    // 2. 见吃必提（对标 101 小智 18K：见 1 气必提）
    const captures = this.findImmediateCaptures(state, color, legalMoves);
    if (captures.length > 0) {
      captures.sort((a, b) => {
        const ca = GoCore.playMove(state, a, color).captured.length;
        const cb = GoCore.playMove(state, b, color).captured.length;
        return cb - ca;
      });
      return captures[0];
    }

    // 3. 2 气危险大龙补强（60% 概率）
    const twoLibRescues = this.findUrgentTwoLibertyRescueMoves(state, color, legalMoves);
    if (twoLibRescues.length > 0 && Math.random() < 0.6) {
      return twoLibRescues[0];
    }

    // 4. 布局定式库优先（序盘）
    const moveNumber = state.moveHistory.length;
    const maxBookMoves = size === 9 ? 8 : size === 13 ? 16 : 28;
    if (moveNumber < maxBookMoves) {
      const bookMove = this.getOpeningBookMove(state, legalMoves);
      if (bookMove) return bookMove;
    }

    // 5. 过滤掉直接送吃的愚蠢招法（绝不自己往虎口送吃）
    const safeMoves = legalMoves.filter((m) => {
      if (this.isTrueEye(state, m, color)) return false;
      const sim = GoCore.playMove(state, m, color);
      if (sim.error) return false;
      const grp = GoCore.findGroup(sim.nextState.grid, m);
      if (grp && grp.liberties.length <= 1 && sim.captured.length === 0) {
        return false;
      }
      return true;
    });

    const candidates = safeMoves.length > 0 ? safeMoves : legalMoves;

    // 6. 核心赋能：全面加载 Dragon Policy 大师大局观骨架（金角银边、三四路实地势力、严惩爬二路、大场优先）
    const territoryEst = GoCore.estimateTerritory(state);
    const scored = candidates
      .map((m) => ({
        move: m,
        score: this.evaluateDragonPolicy(state, m, color, oppColor, territoryEst),
      }))
      .sort((a, b) => b.score - a.score);

    // 7. 序盘大局观（前 20 至 32 手）：优先抢占大师大场（星位、小目、空角、拆边）
    // 🛡️ 贴身接触战防御铁律：若我方弱子正遭受贴身紧逼，绝不脱先，坚决进入局部缠斗！
    const isContactPressure = this.isFriendlyStoneUnderContactPressure(state, color, oppColor);
    const openingLimit = size === 9 ? 8 : size === 13 ? 20 : 32;
    if (!isContactPressure && moveNumber < openingLimit && scored.length > 0) {
      const topScore = scored[0].score;
      if (topScore >= 180) {
        const topPool = scored.filter((c) => c.score >= topScore - 50);
        if (topPool.length > 0) {
          return topPool[Math.floor(Math.random() * topPool.length)].move;
        }
      }
    }

    // 8. 中盘与官子：从前 3 佳具备大师风范的厚重选点中挑选（兼具沉稳与 18K 的适度灵动）
    const topChoices = scored.slice(0, Math.min(3, scored.length));
    if (topChoices.length > 0) {
      const pickIdx = Math.floor(Math.random() * topChoices.length * 0.7);
      return topChoices[pickIdx].move;
    }

    return scored[0]?.move || candidates[0] || null;
  }

  /**
   * Level 3: 🦄 踏浪麒麟 (Kylin - 业余 4 段 · 大局宗师)
   * High-budget MCTS + Neural Policy Guidance, plays thick, solid, and makes almost no opening blunders.
   */
  private static getKylinFullGameMove(
    state: BoardState,
    color: Color,
    oppColor: Color,
    legalMoves: Point[],
    options: AIMoveOptions
  ): Point | null {
    const size = state.size;

    // 1. Immediate high-value tactical emergencies
    const escapes = this.findEscapeAtariMoves(state, color, legalMoves);
    if (escapes.length > 0) {
      return escapes[0];
    }

    const captures = this.findImmediateCaptures(state, color, legalMoves);
    if (captures.length > 0) {
      return captures[0];
    }

    // 1.5 紧急自救：2 气多子大龙绝境抢救
    const urgentKylinRescues = this.findUrgentTwoLibertyRescueMoves(state, color, legalMoves);
    if (urgentKylinRescues.length > 0) {
      return urgentKylinRescues[0];
    }

    // 2. Opening book priority on empty or early board
    const moveNumber = state.moveHistory.length;
    const hasEmergency = this.hasUrgentAtari(state, color, oppColor);
    if (!hasEmergency && !options.captureTarget && moveNumber < (size === 9 ? 8 : size === 13 ? 20 : 36)) {
      const opening = this.getOpeningBookMove(state, legalMoves);
      if (opening) return opening;
    }

    // 3. Pre-evaluate candidates using Dragon Policy (macro shape, corner/side balance, anti-clump)
    const scoredCandidates = legalMoves
      .map((m) => ({
        move: m,
        score: this.evaluateDragonPolicy(state, m, color, oppColor),
      }))
      .sort((a, b) => b.score - a.score);

    const sortedMoves = scoredCandidates.map((c) => c.move);

    // 4. Run High-budget MCTS (19x19: 320, 13x13: 420, 9x9: 550)
    const mctsIterations = size === 9 ? 550 : size === 13 ? 420 : 320;
    return this.runMCTS(state, color, oppColor, sortedMoves, mctsIterations, options);
  }

  /**
   * Level 2: 🦊 战灵狐 (War Fox - 业余 2 至 3 段 · 中盘刺客)
   * Focused on cutting opponent groups, double-atari, hunting weak shapes, and medium MCTS search.
   */
  private static getWarFoxFullGameMove(
    state: BoardState,
    color: Color,
    oppColor: Color,
    legalMoves: Point[],
    options: AIMoveOptions
  ): Point | null {
    const size = state.size;

    // 1. Tactical emergencies: escape atari
    const escapes = this.findEscapeAtariMoves(state, color, legalMoves);
    if (escapes.length > 0) {
      return escapes[0];
    }

    // 2. High-value captures
    const captures = this.findImmediateCaptures(state, color, legalMoves);
    if (captures.length > 0) {
      return captures[0];
    }

    // 3. Prioritize sharp cuts & double-ataris (战灵狐的核心杀招)
    const tacticalCandidates = legalMoves
      .map((m) => {
        const sim = GoCore.playMove(state, m, color);
        const cutBonus = sim.error ? -9999 : this.evaluateCutsAndPunish(state, sim, m, color, oppColor);
        const baseScore = this.evaluateDragonPolicy(state, m, color, oppColor);
        return {
          move: m,
          score: baseScore + cutBonus * 1.5,
        };
      })
      .sort((a, b) => b.score - a.score);

    // If an exceptional cut or double atari exists, execute directly
    if (tacticalCandidates.length > 0 && tacticalCandidates[0].score >= 380) {
      return tacticalCandidates[0].move;
    }

    // 4. Opening book if early
    const moveNumber = state.moveHistory.length;
    if (!options.captureTarget && moveNumber < (size === 9 ? 6 : size === 13 ? 16 : 28)) {
      const opening = this.getOpeningBookMove(state, legalMoves);
      if (opening) return opening;
    }

    // 5. MCTS with tactical candidate priors (19x19: 220, 13x13: 320, 9x9: 480)
    const sortedMoves = tacticalCandidates.map((c) => c.move);
    const mctsIterations = size === 9 ? 480 : size === 13 ? 320 : 220;
    return this.runMCTS(state, color, oppColor, sortedMoves, mctsIterations, options);
  }

  /**
   * 🐲 神级龙尊 (Dragon Sovereign) Full Game Sparring AI
   * Combines Neural-Style Policy Priors + Deep MCTS + Sabaki Tenuki + Stochastic Variety
   */
  private static getDragonSovereignFullGameMove(
    state: BoardState,
    color: Color,
    oppColor: Color,
    legalMoves: Point[],
    options: AIMoveOptions
  ): Point | null {
    const size = state.size;

    // 0. Precompute whole-board territory flood-fill ONCE for all candidate evaluations
    const territoryEst = GoCore.estimateTerritory(state);

    // Evaluate all legal moves once with O(N) single-pass scoring
    const scoredCandidates = legalMoves
      .map((m) => ({
        move: m,
        score: this.evaluateDragonPolicy(state, m, color, oppColor, territoryEst),
      }))
      .sort((a, b) => b.score - a.score);

    // 1. Immediate high-value tactical emergencies
    const escapes = this.findEscapeAtariMoves(state, color, legalMoves);
    if (escapes.length > 0) {
      const bestEscape = escapes
        .map((m) => ({
          move: m,
          score: this.evaluateDragonPolicy(state, m, color, oppColor, territoryEst),
        }))
        .sort((a, b) => b.score - a.score)[0];
      if (bestEscape && bestEscape.score > 0) {
        return bestEscape.move;
      }
    }

    const captures = this.findImmediateCaptures(state, color, legalMoves);
    if (captures.length > 0) {
      const bestCap = captures.sort((a, b) => {
        const simA = GoCore.playMove(state, a, color).captured.length;
        const simB = GoCore.playMove(state, b, color).captured.length;
        return simB - simA;
      })[0];
      const capCount = GoCore.playMove(state, bestCap, color).captured.length;
      if (capCount >= 2) {
        return bestCap;
      }
    }

    // 1.5 紧急自救：2 气多子大龙绝境抢救
    const urgentFullGameRescues = this.findUrgentTwoLibertyRescueMoves(state, color, legalMoves);
    if (urgentFullGameRescues.length > 0) {
      return urgentFullGameRescues[0];
    }

    // 2. Opening variety: In the opening phase, pick from top high-macro moves
    // 🛡️ 贴身肉搏防御铁律：若我方弱子正遭受对手贴身紧逼，绝不脱先，交由 MCTS 深入搜索局部最优战斗手！
    const isContactPressure = this.isFriendlyStoneUnderContactPressure(state, color, oppColor);
    const openingLimit = size === 9 ? 8 : size === 13 ? 24 : 40;
    if (!isContactPressure && state.moveHistory.length < openingLimit && scoredCandidates.length > 0) {
      const topScore = scoredCandidates[0].score;
      if (topScore >= 180) {
        const topPool = scoredCandidates.filter((c) => c.score >= topScore - 40);
        if (topPool.length > 0) {
          return topPool[Math.floor(Math.random() * topPool.length)].move;
        }
      }
    }

    // 3. Deep MCTS guided by Dragon Policy Prior
    // Prune untried moves on large boards (19x19 / 13x13) to concentrate search budget
    const maxRootCandidates = size === 19 ? 42 : size === 13 ? 30 : scoredCandidates.length;
    const sortedUntried = scoredCandidates.slice(0, maxRootCandidates).map((c) => c.move);

    // Calibrated search budget for Xiaomi Pad 6 Pro (Snapdragon 8+ Gen 1):
    // 19x19: 240 visits within ~380ms window, blazing fast and tactically deep
    const mctsIterations = size === 9 ? 450 : size === 13 ? 300 : 240;
    const maxTimeMs = size === 19 ? 380 : size === 13 ? 320 : 380;
    const startTime = Date.now();
    const root = new MCTSNode(null, oppColor, null, sortedUntried);

    for (let iter = 0; iter < mctsIterations; iter++) {
      if (Date.now() - startTime > maxTimeMs) break;

      let node = root;
      let simState = GoCore.cloneState(state);

      while (node.untriedMoves.length === 0 && node.children.length > 0) {
        node = this.selectBestUCTChild(node);
        if (node.move) {
          const res = GoCore.playMove(simState, node.move, node.color, options.captureTarget);
          simState = res.nextState;
        }
      }

      if (node.untriedMoves.length > 0) {
        const move = node.untriedMoves.shift()!;
        const nextColor = node.color === 'black' ? 'white' : 'black';
        const res = GoCore.playMove(simState, move, nextColor, options.captureTarget);
        simState = res.nextState;

        const childLegal = this.getFastLegalMoves(simState, simState.turn);
        const childNode = new MCTSNode(move, nextColor, node, childLegal);
        node.children.push(childNode);
        node = childNode;
      }

      const winResult = this.fastRollout(simState, simState.turn, color, options);

      let curr: MCTSNode | null = node;
      while (curr !== null) {
        curr.visits++;
        if (winResult) {
          curr.wins += 1;
        }
        curr = curr.parent;
      }
    }

    // Strict safeguard against premature mid-game pass/surrender:
    // Only pass if true late endgame (moves >= size * 8) AND no productive moves exist AND not losing
    const minEndgameMoves = size === 19 ? 150 : size === 13 ? 75 : 35;
    const isLateEndgame = state.moveHistory.length >= minEndgameMoves;

    const komi = size === 19 ? 7.5 : size === 13 ? 5.5 : 3.5;
    const myScore = color === 'black' ? territoryEst.black : territoryEst.white + komi;
    const oppScore = color === 'black' ? territoryEst.white + komi : territoryEst.black;
    const isLosing = myScore < oppScore;
    const isOpponentPass = state.consecutivePasses > 0;

    if (root.children.length === 0) {
      const nonSuicide = legalMoves.find((m) => !this.isTrueEye(state, m, color));
      if (!isLateEndgame && nonSuicide) {
        return nonSuicide;
      }
      if (isLosing || isOpponentPass) {
        return this.findDesperateInvasionMove(state, color, oppColor, legalMoves);
      }
      return null;
    }

    root.children.sort((a, b) => b.visits - a.visits);

    // Among top moves with close visits (within 12%), pick with subtle temperature
    const topVisits = root.children[0].visits;
    const topTier = root.children.filter((c) => c.visits >= topVisits * 0.88);
    const chosenMove =
      topTier.length > 1 && Math.random() < 0.2
        ? topTier[Math.floor(Math.random() * topTier.length)].move
        : root.children[0].move;

    // Never fill true eye; in midgame or losing game, fight persistently instead of passing!
    if (chosenMove && this.isTrueEye(state, chosenMove, color)) {
      const alt = legalMoves.find((m) => !this.isTrueEye(state, m, color));
      if (alt) return alt;
      if (isLosing || isOpponentPass) {
        return this.findDesperateInvasionMove(state, color, oppColor, legalMoves);
      }
      return null;
    }

    if (!chosenMove && (isLosing || isOpponentPass)) {
      return this.findDesperateInvasionMove(state, color, oppColor, legalMoves);
    }

    return chosenMove;
  }

  /**
   * ==========================================
   * 1. MONTE CARLO TREE SEARCH (MCTS) ENGINE
   * ==========================================
   */
  private static runMCTS(
    rootState: BoardState,
    aiColor: Color,
    oppColor: Color,
    legalMoves: Point[],
    iterations: number,
    options: AIMoveOptions
  ): Point | null {
    const startTime = Date.now();
    const maxTimeMs = rootState.size === 19 ? 260 : rootState.size === 13 ? 320 : 380;

    // Prioritize high-value opening book if early in the game on standard board
    const moveNumber = rootState.moveHistory.length;
    const hasEmergency = this.hasUrgentAtari(rootState, aiColor, oppColor);
    if (!hasEmergency && !options.captureTarget && moveNumber < (rootState.size === 9 ? 8 : rootState.size === 13 ? 20 : 36)) {
      const opening = this.getOpeningBookMove(rootState, legalMoves);
      if (opening) return opening;
    }

    // Evaluate candidates once and prune root moves on large boards
    const scoredMoves = legalMoves
      .map((m) => ({
        move: m,
        score: this.quickEval(rootState, m, aiColor, oppColor),
      }))
      .sort((a, b) => b.score - a.score);

    const maxRootCandidates = rootState.size === 19 ? 32 : rootState.size === 13 ? 24 : scoredMoves.length;
    const sortedUntried = scoredMoves.slice(0, maxRootCandidates).map((item) => item.move);

    const root = new MCTSNode(null, oppColor, null, sortedUntried);

    for (let iter = 0; iter < iterations; iter++) {
      if (Date.now() - startTime > maxTimeMs) break;

      // 1. Selection
      let node = root;
      let simState = GoCore.cloneState(rootState);

      while (node.untriedMoves.length === 0 && node.children.length > 0) {
        node = this.selectBestUCTChild(node);
        if (node.move) {
          const res = GoCore.playMove(simState, node.move, node.color, options.captureTarget);
          simState = res.nextState;
        }
      }

      // 2. Expansion
      if (node.untriedMoves.length > 0) {
        const move = node.untriedMoves.shift()!;
        const nextColor = node.color === 'black' ? 'white' : 'black';
        const res = GoCore.playMove(simState, move, nextColor, options.captureTarget);
        simState = res.nextState;

        const childLegal = this.getFastLegalMoves(simState, simState.turn);
        const childNode = new MCTSNode(move, nextColor, node, childLegal);
        node.children.push(childNode);
        node = childNode;
      }

      // 3. Rollout / Simulation
      const winResult = this.fastRollout(simState, simState.turn, aiColor, options);

      // 4. Backpropagation
      let curr: MCTSNode | null = node;
      while (curr !== null) {
        curr.visits++;
        if (winResult) {
          curr.wins += 1;
        }
        curr = curr.parent;
      }
    }

    if (root.children.length === 0) {
      const fallback = sortedUntried[0] || legalMoves[0];
      if (fallback && this.quickEval(rootState, fallback, aiColor, oppColor) > -5000) {
        return fallback;
      }
      return null;
    }

    // Pick child with highest visit count (most battle-tested move)
    root.children.sort((a, b) => b.visits - a.visits);
    const bestMove = root.children[0].move;
    if (bestMove && this.quickEval(rootState, bestMove, aiColor, oppColor) <= -5000) {
      return null;
    }
    return bestMove;
  }

  private static selectBestUCTChild(node: MCTSNode): MCTSNode {
    let best = node.children[0];
    let maxUCT = -Infinity;
    for (const child of node.children) {
      const val = child.uctValue;
      if (val > maxUCT) {
        maxUCT = val;
        best = child;
      }
    }
    return best;
  }

  /**
   * Helper: Selects distinct random candidate moves for rollout
   */
  private static getRandomCandidates(legal: Point[], count: number): Point[] {
    if (legal.length <= count) return [...legal];
    const result: Point[] = [];
    const used = new Set<string>();
    while (result.length < count && used.size < legal.length) {
      const idx = Math.floor(Math.random() * legal.length);
      const p = legal[idx];
      const key = `${p.x},${p.y}`;
      if (!used.has(key)) {
        used.add(key);
        result.push(p);
      }
    }
    return result;
  }

  /**
   * Fast Heuristic-Guided Rollout
   */
  private static fastRollout(
    startState: BoardState,
    currentColor: Color,
    aiColor: Color,
    options: AIMoveOptions
  ): boolean {
    let state = startState;
    let turn: Color = currentColor;
    const maxPlayoutSteps = 16;
    let consecutiveKoFights = 0;
    let lastKoPoint: Point | null = null;

    for (let step = 0; step < maxPlayoutSteps; step++) {
      if (state.isGameOver) break;

      // Guard against potential Ko fight loops in rollout
      if (state.koPoint && lastKoPoint && GoCore.pointsEqual(state.koPoint, lastKoPoint)) {
        consecutiveKoFights++;
        if (consecutiveKoFights >= 3) break;
      } else {
        consecutiveKoFights = 0;
      }
      lastKoPoint = state.koPoint ? { ...state.koPoint } : null;

      const opp: Color = turn === 'black' ? 'white' : 'black';
      const legal = this.getFastLegalMoves(state, turn);
      if (legal.length === 0) break;

      // Heuristic pick: instant capture or save
      let chosen: Point = legal[0];
      const captures = this.findImmediateCaptures(state, turn, legal);
      if (captures.length > 0) {
        chosen = captures[0];
      } else {
        // Pick best of 3 distinct random moves
        let bestVal = -Infinity;
        const candidates = this.getRandomCandidates(legal, 3);

        for (const cand of candidates) {
          const val = this.quickEval(state, cand, turn, opp);
          if (val > bestVal) {
            bestVal = val;
            chosen = cand;
          }
        }
      }

      const res = GoCore.playMove(state, chosen, turn, options.captureTarget);
      state = res.nextState;
      turn = opp;
    }

    // Score evaluation
    if (options.captureTarget) {
      const myCaps = state.captures[aiColor];
      const oppColor: Color = aiColor === 'black' ? 'white' : 'black';
      const oppCaps = state.captures[oppColor];
      return myCaps >= options.captureTarget || myCaps > oppCaps;
    }

    return this.evaluateBoardControl(state, aiColor) > 0;
  }

  /**
   * ==========================================
   * 2. ADVANCED CLUB TACTICAL ENGINE (NEW 中鸟 ~10K)
   * ==========================================
   */
  private static getAdvancedClubTacticalMove(
    state: BoardState,
    color: Color,
    opponentColor: Color,
    legalMoves: Point[],
    options: AIMoveOptions
  ): Point | null {
    const size = state.size;

    // 1. Immediate Win or Capture
    const instantCaptures = this.findImmediateCaptures(state, color, legalMoves);
    if (instantCaptures.length > 0) {
      if (options.captureTarget) {
        return instantCaptures[0];
      }
      let bestCap = instantCaptures[0];
      let maxCapCount = 0;
      for (const cap of instantCaptures) {
        const sim = GoCore.playMove(state, cap, color);
        if (sim.captured.length > maxCapCount) {
          maxCapCount = sim.captured.length;
          bestCap = cap;
        }
      }
      return bestCap;
    }

    // 2. Urgent rescue: Save friendly groups in Atari (1 liberty) with dead escape pruning
    const rescues = this.findEscapeAtariMoves(state, color, legalMoves);
    const viableRescues = rescues.filter((r) => !this.isDeadEscapeMove(state, r, color));
    if (viableRescues.length > 0) {
      // 老鸟档特有：稳健防守下保留 10 至 15% 容错让孩子练主动进攻
      const isNovice = options.sparringLevel === 'novice' || options.difficulty === 'advanced';
      if (isNovice && options.captureTarget && Math.random() < 0.12) {
        // 容错放水：此回合不自救，留给孩子主动收割的练习机会，但后续候选依然不白送子
      } else {
        viableRescues.sort(
          (a, b) => this.getEscapeDirectionScore(state, b, color) - this.getEscapeDirectionScore(state, a, color)
        );
        return viableRescues[0];
      }
    }

    // 3. Double Atari offense (must be self-safe, or the opponent just captures it)
    const doubleAtaris = this.findDoubleAtariMoves(state, color, legalMoves);
    const safeDouble = this.pickSafePoint(state, color, doubleAtaris);
    if (safeDouble) {
      return safeDouble;
    }

    // 4. Proactive Defense: Neutralize Opponent's Double-Atari threats!
    const oppLegal = this.getFastLegalMoves(state, opponentColor);
    const oppDoubleAtaris = this.findDoubleAtariMoves(state, opponentColor, oppLegal);
    if (oppDoubleAtaris.length > 0) {
      for (const threatPoint of oppDoubleAtaris) {
        if (legalMoves.some((m) => GoCore.pointsEqual(m, threatPoint))) {
          const sim = GoCore.playMove(state, threatPoint, color);
          if (!sim.error) {
            const grp = GoCore.findGroup(sim.nextState.grid, threatPoint);
            if (grp && grp.liberties.length >= 2) {
              return threatPoint; // Defuse the double atari before it happens!
            }
          }
        }
      }
    }

    // 5. Score all legal moves with 2-ply counter-attack penalty
    // 先剔除「纯送子」的候选点（自填真眼 + 自叫吃），避免无好点时一颗一颗喂给对手。
    // 老鸟档只做「不送子」，不做主动叫吃加权 —— 保持它在战灵狐之下。
    const validMoves = this.selectCandidateMoves(state, color, legalMoves);
    if (!validMoves) {
      return null; // 只剩自己的眼位 → 真正无棋可下，停一手
    }

    let bestMove: Point | null = null;
    let maxScore = -Infinity;

    for (const move of validMoves) {
      let score = this.evaluateDeepTactics(state, move, color, opponentColor, options);

      // 2-ply lookahead check: If I play this move, does opponent have an immediate capture against me?
      const sim = GoCore.playMove(state, move, color, options.captureTarget);
      if (!sim.error) {
        const nextOppLegal = this.getFastLegalMoves(sim.nextState, opponentColor);
        const oppImmediateCaps = this.findImmediateCaptures(sim.nextState, opponentColor, nextOppLegal);
        if (oppImmediateCaps.length > 0) {
          score -= 3000; // Walking directly into opponent's counter-capture!
        }

        // 2-liberty group protection near enemy
        const grp = GoCore.findGroup(sim.nextState.grid, move);
        if (grp && grp.liberties.length === 2) {
          const hasAdjOpp = GoCore.getNeighbors(move, size).some(
            (n) => sim.nextState.grid[n.y][n.x] === opponentColor
          );
          if (hasAdjOpp) {
            score -= 150;
          }
        }
      }

      if (score > maxScore) {
        maxScore = score;
        bestMove = move;
      }
    }

    if (maxScore <= -5000) {
      return null; // Pass
    }

    return bestMove ?? validMoves[0];
  }

  /**
   * ==========================================
   * 3. BASELINE TACTICAL COMBAT ENGINE (NEW 菜鸟 ~15K)
   * ==========================================
   */
  private static getTacticalHeuristicMove(
    state: BoardState,
    color: Color,
    opponentColor: Color,
    legalMoves: Point[],
    options: AIMoveOptions
  ): Point | null {
    const size = state.size;

    // 1. Immediate Double Atari (双打吃 - One stone threatens two separate groups)
    const doubleAtaris = this.findDoubleAtariMoves(state, color, legalMoves);
    if (doubleAtaris.length > 0) {
      return doubleAtaris[0];
    }

    // 2. Urgent rescue: Save friendly groups in Atari
    const rescues = this.findEscapeAtariMoves(state, color, legalMoves);
    if (rescues.length > 0) {
      return rescues[0];
    }

    // 3. Opening Book if early game and no emergency
    const hasEmergency = this.hasUrgentAtari(state, color, opponentColor);
    if (!hasEmergency && !options.captureTarget && state.moveHistory.length < (size === 9 ? 6 : 14)) {
      const opening = this.getOpeningBookMove(state, legalMoves);
      if (opening) return opening;
    }

    // 4. Score all legal moves with rich tactical weights
    let bestMove: Point | null = null;
    let maxScore = -Infinity;

    for (const move of legalMoves) {
      const score = this.evaluateDeepTactics(state, move, color, opponentColor, options);
      if (score > maxScore) {
        maxScore = score;
        bestMove = move;
      }
    }

    if (maxScore <= -5000) {
      return null; // Pass
    }

    return bestMove ?? legalMoves[0];
  }

  /**
   * 距离感知信号：主动进攻 + 护子连接（v9.14 重写，修 v9.10 送子、v9.11 太保守两个极端）。
   *
   * 目标：AI 既会「贴对方弱块进攻」（练小选手防守）、又会「连自己弱块护子」（练小选手进攻要动脑），
   * 同时绝不贴对方厚势送死（v9.10 的 193:11 根因）。
   *
   * 三条铁律：
   *   1) 进攻只挑「对方气少的弱块」：叫吃(1气)>紧气(2气)>轻攻(3气)，对方 4 气以上是厚势，不贴；
   *   2) 护子无条件优先：自己的块气越少，越要连上去（1气救命 > 2气加固）；
   *   3) 贴上去必须给自己留气：紧气要自己>=2气、轻攻要自己>=3气，否则收手防反吃。
   */
  private static proximitySignal(
    state: BoardState,
    move: Point,
    color: Color,
    oppColor: Color
  ): number {
    const size = state.size;
    const radius = size >= 19 ? 2 : 1; // 大盘允许隔一格接近，小盘只贴一格

    // 落点后自己的块气：气不足就不贴厚势，否则贴上去被连紧气吃光（193:11 的根因）
    const sim = GoCore.playMove(state, move, color);
    const myGroup = sim.error ? null : GoCore.findGroup(sim.nextState.grid, move);
    const myLibs = myGroup ? myGroup.liberties.length : 0;

    let sig = 0;
    let connectsOwn = 0;
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        if (dx === 0 && dy === 0) continue;
        const d = Math.abs(dx) + Math.abs(dy);
        if (d > radius) continue;
        const nx = move.x + dx;
        const ny = move.y + dy;
        if (nx < 0 || ny < 0 || nx >= size || ny >= size) continue;
        const cell = state.grid[ny][nx];
        if (cell === oppColor) {
          const g = GoCore.findGroup(state.grid, { x: nx, y: ny });
          const libs = g ? g.liberties.length : 4;
          const stones = g ? g.points.length : 0;
          // 进攻：贴「孤子/气少的弱块」才值得；贴大块厚势（4+气）等于送死，不给分。
          if (stones <= 2) {
            // 孤子 / 小弱块（1~2 颗）：贴上去围它，气越少越值得（孤军无援，安全）
            sig += 120 + Math.max(0, 5 - libs) * 45;
          } else if (libs === 1) {
            sig += 400;                   // 叫吃大块 / 提子前一步
          } else if (libs === 2) {
            if (myLibs >= 2) sig += 170;  // 紧气：把对方压到 1 气，自己留 2 气防反吃
          } else if (libs === 3) {
            if (myLibs >= 3) sig += 60;   // 轻攻：对方 3 气，自己留足 3 气才贴
          }
          // 大块且 libs >= 4：厚势，不贴（防送死）
        } else if (cell === color) {
          const g = GoCore.findGroup(state.grid, { x: nx, y: ny });
          const libs = g ? g.liberties.length : 4;
          connectsOwn++;
          // 护子：自己的弱块（1~2气）优先连接，避免落单被围吃
          if (libs === 1) sig += 430;     // 救命连接
          else if (libs === 2) sig += 200; // 弱块加固
          else if (libs === 3) sig += 80;
          else sig += 25;
        }
      }
    }
    // 落点既贴着对方弱块、又连着自己的子 → 「有支撑的进攻」，额外鼓励
    if (connectsOwn > 0 && sig > 0) sig += 40;
    return sig;
  }

  /**
   * Deep Tactical Evaluation
   */
  private static evaluateDeepTactics(
    state: BoardState,
    move: Point,
    color: Color,
    oppColor: Color,
    options: AIMoveOptions
  ): number {
    let score = 0;
    const size = state.size;

    const sim = GoCore.playMove(state, move, color, options.captureTarget);
    if (sim.error) return -99999;

    const captured = sim.captured.length;
    if (captured > 0) {
      score += captured * 700;
      if (options.captureTarget && sim.nextState.captures[color] >= options.captureTarget) {
        return 1000000; // Immediate win in capture mode
      }
    }

    const myGroup = GoCore.findGroup(sim.nextState.grid, move);
    if (!myGroup) return -99999;
    const myLibs = myGroup.liberties.length;

    // Self-filling true eye strictly forbidden
    if (this.isTrueEye(state, move, color) && captured === 0) {
      return -80000;
    }

    // Self-Atari penalty
    if (myLibs === 1 && captured === 0) {
      return -12000;
    } else if (myLibs === 2) {
      score += 40;
    } else if (myLibs >= 3) {
      score += Math.min(myLibs, 5) * 60;
    }

    // Rescuing stones in Atari (死逃剪枝与开阔出头)
    const neighborsFriendly = GoCore.getNeighbors(move, size).filter(
      (n) => state.grid[n.y][n.x] === color
    );
    let myAtariBefore = false;
    for (const fn of neighborsFriendly) {
      const orig = GoCore.findGroup(state.grid, fn);
      if (orig && orig.liberties.length === 1) {
        myAtariBefore = true;
        if (this.isDeadEscapeMove(state, move, color)) {
          // 死逃 / 死征子：绝不奖励，扣大分引导弃子换先手！
          score -= 5000;
        } else {
          score += orig.points.length * 1000 + this.getEscapeDirectionScore(state, move, color);
        }
      }
    }

    // Threatening opponent stones (Atari & Semiai tightening + 双叫吃嗅探 + 反叫吃奖励)
    const neighborsOpp = GoCore.getNeighbors(move, size).filter(
      (n) => sim.nextState.grid[n.y][n.x] === oppColor
    );
    let atariGroupsCount = 0;
    for (const on of neighborsOpp) {
      const oppGrp = GoCore.findGroup(sim.nextState.grid, on);
      if (oppGrp) {
        if (oppGrp.liberties.length === 1) {
          score += oppGrp.points.length * (options.captureTarget ? 1200 : 600);
          atariGroupsCount++;
        } else if (oppGrp.liberties.length === 2) {
          score += options.captureTarget ? 400 : 180;
        }
      }
    }

    // 双叫吃加分：一子撕裂对方两块弱棋
    if (atariGroupsCount >= 2 && myLibs >= 2) {
      score += 2500;
    }

    // 反叫吃加分：己方被打吃时，以攻代守反咬对方进攻棋子
    if (myAtariBefore && atariGroupsCount >= 1 && myLibs >= 2) {
      score += 2800;
    }

    // Cutting and connecting
    if (neighborsFriendly.length >= 2) {
      score += myLibs <= 3 ? 220 : 60;
    }
    const oppGroupIds = new Set<string>();
    for (const on of neighborsOpp) {
      const g = GoCore.findGroup(state.grid, on);
      if (g) oppGroupIds.add(`${g.points[0].x},${g.points[0].y}`);
    }
    if (oppGroupIds.size >= 2) {
      // 核心手筋：切断对方两块不同棋子！
      // 若自身已有 >=3 气，或成功叫吃对方弱棋，大幅加分鼓励分断；
      // 若自身落点后仅剩 <=2 气，则防范被反打自毙，适度加分。
      if (myLibs >= 3 || atariGroupsCount > 0) {
        score += 800;
      } else {
        score += 200;
      }
    } else if (neighborsOpp.length >= 2) {
      score += 150;
    }

    // Line 3 (Territory) & Line 4 (Influence) - 全盘对弈围空加分，吃子战不围空
    const dEdge = Math.min(move.x, size - 1 - move.x, move.y, size - 1 - move.y);
    if (!options.captureTarget && (dEdge === 2 || dEdge === 3)) {
      score += 100;
    } else if (dEdge === 0 && captured === 0) {
      score -= 2000; // 严禁在无提吃时下 1 路死亡线
    } else if (dEdge === 1 && this.isSecondLineCrawl(state, move, color) && captured === 0) {
      score -= 350; // 2nd line crawl penalty
    }

    if (this.isSolidSquareClump(sim.nextState.grid, move, color, size) && captured === 0) {
      score -= 200; // 2x2 clump penalty
    }

    // Eye shape creation (两眼活棋)
    const diagonals = [
      { x: move.x - 1, y: move.y - 1 },
      { x: move.x + 1, y: move.y - 1 },
      { x: move.x - 1, y: move.y + 1 },
      { x: move.x + 1, y: move.y + 1 },
    ].filter((p) => GoCore.isInside(p, size));

    let diagFriendly = 0;
    for (const d of diagonals) {
      if (sim.nextState.grid[d.y][d.x] === color) diagFriendly++;
    }
    if (diagFriendly >= 2) score += 80;

    // 主动进攻 + 护子连接（19 路不主动缠斗的根因修复）
    score += this.proximitySignal(state, move, color, oppColor);

    // ========================================================
    // 吃子对战开局贴身缠斗磁吸 (Contact Opening / Engagement Drive)
    // 在吃子战（options.captureTarget 存在）开局阶段压低拆边围空，
    // 强力引导对手棋子 1 至 2 格内贴身靠断、小飞挂靠、点三三碰贴，
    // 彻底消灭前 70 手互不接触提 0 子的假和平！
    // ========================================================
    if (options.captureTarget) {
      const oppStones: Point[] = [];
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          if (state.grid[y][x] === oppColor) {
            oppStones.push({ x, y });
          }
        }
      }

      if (oppStones.length > 0) {
        let minOppDist = Infinity;
        for (const s of oppStones) {
          const d = Math.abs(s.x - move.x) + Math.abs(s.y - move.y);
          if (d < minOppDist) minOppDist = d;
        }

        const isEarly = state.moveHistory.length < 12;
        const minLibsNeeded = 3;
        if (isEarly) {
          if (myLibs >= minLibsNeeded && (dEdge >= 2 || (dEdge >= 1 && myLibs >= 4) || captured > 0)) {
            if (minOppDist === 1) {
              score += 850; // 贴身靠断、碰贴
            } else if (minOppDist === 2) {
              score += 700; // 小飞挂靠、点三三碰贴
            } else if (minOppDist === 3) {
              score += 250;
            }
          } else if (minOppDist <= 2 && captured === 0) {
            // 只有当对方贴近的棋子是厚势（>=2子且>=3气）时，自己气不足才严厉惩罚送死；
            // 若对方本身是单子或弱棋，靠贴缠斗正是战术进攻，不予以惩罚
            let oppIsThick = false;
            for (const s of oppStones) {
              if (Math.abs(s.x - move.x) + Math.abs(s.y - move.y) <= 2) {
                const og = GoCore.findGroup(state.grid, s);
                if (og && og.points.length >= 2 && og.liberties.length >= 3) {
                  oppIsThick = true;
                  break;
                }
              }
            }
            if (oppIsThick) {
              score -= 800;
            }
          }

          if (minOppDist >= 4) {
            // 开局远离对手棋子的散漫拆边围空坚决压低
            score -= 1000;
          }
        } else {
          // 中后盘阶段：若脱离主战场超过 3 格去空旷地拆边，也进行压低
          if (minOppDist >= 4) {
            score -= 300;
          }
        }
      } else {
        // 盘面尚无任何对手棋子（黑棋开局第 1 手）：占据标准角星位或稳健点
        const dEdge = Math.min(move.x, size - 1 - move.x, move.y, size - 1 - move.y);
        if (dEdge === 2 || dEdge === 3) {
          score += 200;
        }
      }
    }

    return score;
  }

  /**
   * Fast evaluation for rollout selection
   */
  private static quickEval(state: BoardState, move: Point, color: Color, oppColor: Color): number {
    let score = 0;
    const sim = GoCore.playMove(state, move, color);
    if (sim.error) return -9999;
    if (sim.captured.length > 0) score += sim.captured.length * 450;

    // True Eye safety
    if (this.isTrueEye(state, move, color) && sim.captured.length === 0) {
      return -80000;
    }

    const grp = GoCore.findGroup(sim.nextState.grid, move);
    if (grp) {
      if (grp.liberties.length === 1 && sim.captured.length === 0) return -8000;
      score += Math.min(grp.liberties.length, 5) * 20;
    }

    const size = state.size;
    const distToEdgeX = Math.min(move.x, size - 1 - move.x);
    const distToEdgeY = Math.min(move.y, size - 1 - move.y);
    const line = Math.min(distToEdgeX, distToEdgeY) + 1;

    // Line 1 penalty
    if (line === 1 && sim.captured.length === 0) score -= 200;

    // Line 2 crawl penalty
    if (line === 2 && this.isSecondLineCrawl(state, move, color) && sim.captured.length === 0) {
      score -= 220;
    }

    // 2x2 clump penalty
    if (this.isSolidSquareClump(sim.nextState.grid, move, color, size) && sim.captured.length === 0) {
      score -= 200;
    }

    // 3rd & 4th line efficiency
    if (line === 3 || line === 4) score += 60;

    // Empty corner bonus
    const isCornerPoint =
      (distToEdgeX === 2 || distToEdgeX === 3) && (distToEdgeY === 2 || distToEdgeY === 3);
    if (isCornerPoint && state.moveHistory.length < (size === 9 ? 12 : 28)) {
      score += 160;
    }

    // Cut bonus: touching 2 opponent groups
    const oppNbs = GoCore.getNeighbors(move, size).filter(
      (n) => state.grid[n.y][n.x] === oppColor
    );
    if (oppNbs.length >= 2) {
      score += 220;
    }

    return score;
  }

  /**
   * Helper: Find immediate captures of 1-liberty groups
   */
  public static findImmediateCaptures(
    state: BoardState,
    color: Color,
    legalMoves: Point[]
  ): Point[] {
    const list: Point[] = [];
    const oppColor: Color = color === 'black' ? 'white' : 'black';

    for (const move of legalMoves) {
      for (const n of GoCore.getNeighbors(move, state.size)) {
        if (state.grid[n.y][n.x] === oppColor) {
          const group = GoCore.findGroup(state.grid, n);
          if (group && group.liberties.length === 1 && GoCore.pointsEqual(group.liberties[0], move)) {
            list.push(move);
            break;
          }
        }
      }
    }
    return list;
  }

  /**
   * 1. 双叫吃嗅探 (findDoubleAtariMoves)
   * 识别断点与两块同时叫吃手筋，赋予最高战术权重。
   * 铁律：自身落子后气数必须 >= 2（或落子直接提子），严禁「自叫吃式的假双打」。
   */
  public static findDoubleAtariMoves(
    state: BoardState,
    color: Color,
    legalMoves: Point[]
  ): Point[] {
    const oppColor: Color = color === 'black' ? 'white' : 'black';
    const list: { move: Point; score: number }[] = [];

    for (const move of legalMoves) {
      if (this.isTrueEye(state, move, color)) continue;
      const sim = GoCore.playMove(state, move, color);
      if (sim.error) continue;

      const myGrp = GoCore.findGroup(sim.nextState.grid, move);
      if (!myGrp || myGrp.liberties.length < 2) {
        // 自叫吃假双打：落子自己只有 1 气，对手下一手先提掉你，双打吃失败！
        continue;
      }

      let atariCount = 0;
      let totalThreatStones = 0;
      const checked = new Set<string>();

      for (const n of GoCore.getNeighbors(move, state.size)) {
        if (sim.nextState.grid[n.y][n.x] === oppColor) {
          const grp = GoCore.findGroup(sim.nextState.grid, n);
          if (grp && grp.liberties.length === 1) {
            const key = `${grp.points[0].x},${grp.points[0].y}`;
            if (!checked.has(key)) {
              checked.add(key);
              atariCount++;
              totalThreatStones += grp.points.length;
            }
          }
        }
      }

      if (atariCount >= 2) {
        list.push({
          move,
          score: atariCount * 500 + totalThreatStones * 200 + myGrp.liberties.length * 20,
        });
      }
    }

    list.sort((a, b) => b.score - a.score);
    return list.map((item) => item.move);
  }

  /**
   * 2. 反叫吃机制 (findCounterAtariMoves)
   * 当己方棋子被打吃（1气）时，优先反击对方气紧的进攻子，以攻代守。
   */
  public static findCounterAtariMoves(
    state: BoardState,
    color: Color,
    legalMoves: Point[]
  ): Point[] {
    const oppColor: Color = color === 'black' ? 'white' : 'black';
    const size = state.size;

    // 1. 找出所有正处于 1 气（被打吃）的己方棋块
    const myAtariGroups: { points: Point[]; liberties: Point[] }[] = [];
    const visited = new Set<string>();

    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        if (state.grid[y][x] === color) {
          const key = `${x},${y}`;
          if (!visited.has(key)) {
            const grp = GoCore.findGroup(state.grid, { x, y });
            if (grp) {
              for (const p of grp.points) visited.add(`${p.x},${p.y}`);
              if (grp.liberties.length === 1) {
                myAtariGroups.push(grp);
              }
            }
          }
        }
      }
    }

    if (myAtariGroups.length === 0) return [];

    // 2. 收集与这些被打吃己方棋块相邻的敌方棋子/棋块
    const oppAdjacentGroups = new Map<string, { points: Point[]; liberties: Point[] }>();
    for (const myGrp of myAtariGroups) {
      for (const p of myGrp.points) {
        for (const n of GoCore.getNeighbors(p, size)) {
          if (state.grid[n.y][n.x] === oppColor) {
            const oppGrp = GoCore.findGroup(state.grid, n);
            if (oppGrp) {
              const rootKey = `${oppGrp.points[0].x},${oppGrp.points[0].y}`;
              if (!oppAdjacentGroups.has(rootKey)) {
                oppAdjacentGroups.set(rootKey, oppGrp);
              }
            }
          }
        }
      }
    }

    const counterMoves: { move: Point; score: number }[] = [];

    for (const move of legalMoves) {
      if (this.isTrueEye(state, move, color)) continue;
      const sim = GoCore.playMove(state, move, color);
      if (sim.error) continue;

      // a) 贴身反提：如果这一步直接提吃了相邻的进攻敌群
      if (sim.captured.length > 0) {
        let isCounterCapture = false;
        for (const cap of sim.captured) {
          for (const oppGrp of oppAdjacentGroups.values()) {
            if (oppGrp.points.some((p) => GoCore.pointsEqual(p, cap))) {
              isCounterCapture = true;
              break;
            }
          }
        }
        if (isCounterCapture) {
          counterMoves.push({
            move,
            score: 5000 + sim.captured.length * 300,
          });
          continue;
        }
      }

      // b) 贴身反打吃：让相邻的敌方进攻块从 2 气变成 1 气（叫吃）
      // 必须保证自身落子后安全（liberties >= 2）
      const mySimGrp = GoCore.findGroup(sim.nextState.grid, move);
      if (!mySimGrp || mySimGrp.liberties.length < 2) continue;

      let counterAtariStones = 0;
      for (const oppGrp of oppAdjacentGroups.values()) {
        const root = oppGrp.points[0];
        const nextOppGrp = GoCore.findGroup(sim.nextState.grid, root);
        if (nextOppGrp && nextOppGrp.liberties.length === 1) {
          counterAtariStones += nextOppGrp.points.length;
        }
      }

      if (counterAtariStones > 0) {
        counterMoves.push({
          move,
          score: 3000 + counterAtariStones * 200 + mySimGrp.liberties.length * 20,
        });
      }
    }

    counterMoves.sort((a, b) => b.score - a.score);
    return counterMoves.map((item) => item.move);
  }

  /**
   * 3. 征子与死逃剪枝 (isDeadEscapeMove)
   * 预判逃跑后气数不增且陷入敌阵的必死走法。
   * 返回 true 表示这是无脑送成糖葫芦的必死逃跑，必须果断弃子！
   */
  public static isDeadEscapeMove(
    state: BoardState,
    escapeMove: Point,
    color: Color
  ): boolean {
    const oppColor: Color = color === 'black' ? 'white' : 'black';
    const size = state.size;

    // 模拟己方走 escapeMove
    const sim1 = GoCore.playMove(state, escapeMove, color);
    if (sim1.error) return true;
    if (sim1.captured.length > 0) return false; // 提子解围，绝对不是死逃！

    const grp1 = GoCore.findGroup(sim1.nextState.grid, escapeMove);
    if (!grp1) return true;

    // 围棋铁律：凡是 3 子及以上的大块/大龙，绝境中必须全力自救出头，严禁因逃后暂为 1 气而将整条大龙白送给对手！
    if (grp1.points.length >= 3) {
      return false;
    }

    // 若气数 >= 3，说明逃出重围或者接上了己方大部队，安全！
    if (grp1.liberties.length >= 3) {
      return false;
    }

    // 2. 仅对 1 至 2 颗孤卒的一路死爬进行剪枝：在边线一线且逃完后依然 <= 1 气
    const distEdgeX = Math.min(escapeMove.x, size - 1 - escapeMove.x);
    const distEdgeY = Math.min(escapeMove.y, size - 1 - escapeMove.y);
    const line = Math.min(distEdgeX, distEdgeY) + 1;

    if (line === 1 && grp1.liberties.length <= 1) {
      return true;
    }

    return false;
  }

  /**
   * 4. 开阔突围寻路 (getEscapeDirectionScore)
   * 逃跑与出头优先大跳至中央开阔空旷区域，逃离边线与敌方厚势。
   */
  public static getEscapeDirectionScore(
    state: BoardState,
    move: Point,
    color: Color
  ): number {
    const oppColor: Color = color === 'black' ? 'white' : 'black';
    const size = state.size;
    let score = 0;

    const distEdgeX = Math.min(move.x, size - 1 - move.x);
    const distEdgeY = Math.min(move.y, size - 1 - move.y);
    const line = Math.min(distEdgeX, distEdgeY) + 1;

    if (line === 1) {
      score -= 800;
    } else if (line === 2) {
      score -= 300;
    } else if (line >= 3 && line <= 6) {
      score += 350;
    } else {
      score += 450;
    }

    let emptyCount = 0;
    let enemyCount = 0;
    let friendCount = 0;

    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        if (dx === 0 && dy === 0) continue;
        const nx = move.x + dx;
        const ny = move.y + dy;
        if (nx >= 0 && nx < size && ny >= 0 && ny < size) {
          const stone = state.grid[ny][nx];
          if (stone === null) {
            emptyCount++;
          } else if (stone === oppColor) {
            enemyCount++;
          } else if (stone === color) {
            friendCount++;
          }
        }
      }
    }

    score += emptyCount * 30;
    score -= enemyCount * 60;
    score += friendCount * 40;

    return score;
  }

  /**
   * Helper: Find moves that rescue friendly groups in Atari
   */
  public static findEscapeAtariMoves(
    state: BoardState,
    color: Color,
    legalMoves: Point[]
  ): Point[] {
    const list: Point[] = [];
    const size = state.size;

    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        if (state.grid[y][x] === color) {
          const group = GoCore.findGroup(state.grid, { x, y });
          if (group && group.liberties.length === 1) {
            const escapePoint = group.liberties[0];
            // Check if playing escape point gives at least 2 liberties or captures opponent
            if (legalMoves.some((m) => GoCore.pointsEqual(m, escapePoint))) {
              const sim = GoCore.playMove(state, escapePoint, color);
              if (!sim.error) {
                const escapedGroup = GoCore.findGroup(sim.nextState.grid, escapePoint);
                if (escapedGroup && (escapedGroup.liberties.length >= 2 || sim.captured.length > 0 || group.points.length >= 2)) {
                  list.push(escapePoint);
                }
              }
            }
          }
        }
      }
    }
    return list;
  }

  /**
   * 紧急自救：挽救只有 2 气的己方多子大龙（>= 2 子，尤其是 >= 3 子的核心棋块）
   * 当大龙仅剩 2 气时，处于极度危险的准叫吃状态。若不长气，对方下一手紧气叫吃必死。
   */
  public static findUrgentTwoLibertyRescueMoves(
    state: BoardState,
    color: Color,
    legalMoves: Point[]
  ): Point[] {
    const list: { move: Point; groupSize: number; newLiberties: number }[] = [];
    const size = state.size;
    const checked = new Set<string>();

    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        if (state.grid[y][x] === color) {
          const key = `${x},${y}`;
          if (checked.has(key)) continue;
          const group = GoCore.findGroup(state.grid, { x, y });
          if (!group) continue;
          for (const p of group.points) {
            checked.add(`${p.x},${p.y}`);
          }

          // 仅关注 >= 2 子且 liberties === 2 的危险大龙/棋块
          if (group.points.length >= 2 && group.liberties.length === 2) {
            for (const lib of group.liberties) {
              if (legalMoves.some((m) => GoCore.pointsEqual(m, lib))) {
                const sim = GoCore.playMove(state, lib, color);
                if (!sim.error) {
                  const newGrp = GoCore.findGroup(sim.nextState.grid, lib);
                  if (newGrp && (newGrp.liberties.length >= 3 || sim.captured.length > 0)) {
                    list.push({
                      move: lib,
                      groupSize: group.points.length,
                      newLiberties: newGrp.liberties.length,
                    });
                  } else if (newGrp && newGrp.liberties.length === 2 && sim.captured.length === 0) {
                    list.push({
                      move: lib,
                      groupSize: group.points.length,
                      newLiberties: 2,
                    });
                  }
                }
              }
            }
          }
        }
      }
    }

    list.sort((a, b) => {
      if (b.groupSize !== a.groupSize) return b.groupSize - a.groupSize;
      return b.newLiberties - a.newLiberties;
    });

    return list.map((item) => item.move);
  }

  /**
   * 局部 4 至 6 步杀气深搜 (Deep Tactical Combat Search)
   * 聚焦弱棋接触区（气数 <= 3 的所有邻域与切断点），运行微观 Alpha-Beta 对抗搜索。
   */
  private static runDeepTacticalCombatSearch(
    state: BoardState,
    color: Color,
    oppColor: Color,
    legalMoves: Point[],
    options: AIMoveOptions,
    maxDepth: number,
    maxCandidates: number
  ): Point | null {
    const validMoves = this.selectCandidateMoves(state, color, legalMoves);
    if (!validMoves || validMoves.length === 0) return null;

    // 收集战术焦点（气数 <= 3 的所有弱棋周边）
    const tacticalPoints = new Set<string>();
    const checkedTactical = new Set<string>();
    const size = state.size;

    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const c = state.grid[y][x];
        if (c !== null) {
          const key = `${x},${y}`;
          if (checkedTactical.has(key)) continue;
          const grp = GoCore.findGroup(state.grid, { x, y });
          if (grp) {
            for (const p of grp.points) checkedTactical.add(`${p.x},${p.y}`);
            if (grp.liberties.length <= 3) {
              for (const lib of grp.liberties) {
                tacticalPoints.add(`${lib.x},${lib.y}`);
                for (const n of GoCore.getNeighbors(lib, size)) {
                  tacticalPoints.add(`${n.x},${n.y}`);
                }
              }
            }
          }
        }
      }
    }

    if (tacticalPoints.size === 0) return null;

    // 候选着法初筛打分（优先弱棋战术焦点，避免全盘 350+ 点全量重评估拖垮耗时）
    const tacticalCandidates = validMoves.filter((m) => tacticalPoints.has(`${m.x},${m.y}`));
    const pool = tacticalCandidates.length > 0 ? tacticalCandidates : validMoves;

    const scoredCandidates = pool.map((m) => {
      let score = this.evaluateDeepTactics(state, m, color, oppColor, options);
      if (tacticalPoints.has(`${m.x},${m.y}`)) {
        score += 350;
      }
      return { move: m, score };
    });

    scoredCandidates.sort((a, b) => b.score - a.score);
    const topCandidates = scoredCandidates.slice(0, maxCandidates).map((c) => c.move);

    let bestMove: Point | null = null;
    let bestValue = -Infinity;
    let alpha = -Infinity;
    const beta = Infinity;

    for (const move of topCandidates) {
      const sim = GoCore.playMove(state, move, color, options.captureTarget);
      if (sim.error) continue;

      if (sim.captured.length > 0 && options.captureTarget && sim.nextState.captures[color] >= options.captureTarget) {
        return move; // 绝杀胜！
      }

      const val = this.searchTacticsAlphaBeta(
        sim.nextState,
        oppColor,
        color,
        1,
        maxDepth,
        alpha,
        beta,
        options
      );

      const rootScore = scoredCandidates.find((c) => GoCore.pointsEqual(c.move, move))?.score ?? 0;
      const effectiveVal = Math.abs(val) >= 50000 ? val : val + rootScore * 0.5;

      if (effectiveVal > bestValue) {
        bestValue = effectiveVal;
        bestMove = move;
      }
      alpha = Math.max(alpha, val);
    }

    return bestMove;
  }

  /**
   * 为局部杀气对抗搜索生成并排序高质量强迫手 (Forcing Tactical Moves)
   * 排序优先级：提吃 > 反打 > 自救逃跑/出头 > 双叫吃 > 单叫吃 > 切断 > 紧气 > 接触强打
   */
  private static getSortedTacticalBranchMoves(
    state: BoardState,
    turn: Color,
    maxBranch: number = 3,
    options: AIMoveOptions = {}
  ): Point[] {
    const oppColor: Color = turn === 'black' ? 'white' : 'black';
    const legal = this.getFastLegalMoves(state, turn);
    if (legal.length === 0) return [];

    // 1. 提吃 (Immediate Captures)
    const caps = this.findImmediateCaptures(state, turn, legal);
    if (caps.length > 0) {
      if (options.captureTarget) {
        for (const c of caps) {
          const sim = GoCore.playMove(state, c, turn, options.captureTarget);
          if (sim.captured.length > 0 && sim.nextState.captures[turn] >= options.captureTarget) {
            return [c];
          }
        }
      }
      if (caps.length <= maxBranch) {
        caps.sort((a, b) => {
          const simA = GoCore.playMove(state, a, turn);
          const simB = GoCore.playMove(state, b, turn);
          return simB.captured.length - simA.captured.length;
        });
        return caps;
      }
      return [this.pickBestCapture(state, caps, turn)];
    }

    // 2. 收集战术候选集与快速打分
    const candidateScores = new Map<string, { move: Point; score: number }>();
    const legalSet = new Set(legal.map((m) => `${m.x},${m.y}`));

    const addCandidate = (p: Point, baseScore: number) => {
      const key = `${p.x},${p.y}`;
      if (!legalSet.has(key)) return;
      if (this.isTrueEye(state, p, turn)) return;
      if (this.isSelfAtariGift(state, p, turn)) return;

      const existing = candidateScores.get(key);
      if (existing) {
        existing.score = Math.max(existing.score, baseScore);
      } else {
        candidateScores.set(key, { move: p, score: baseScore });
      }
    };

    // 2.1 反打 / 反叫吃 (以攻代守)
    const counterAtaris = this.findCounterAtariMoves(state, turn, legal);
    for (const ca of counterAtaris) {
      addCandidate(ca, 8000);
    }

    // 2.2 自救逃跑 / 出头 (过滤死征子)
    const rescues = this.findEscapeAtariMoves(state, turn, legal);
    for (const r of rescues) {
      if (!this.isDeadEscapeMove(state, r, turn)) {
        const dir = this.getEscapeDirectionScore(state, r, turn);
        addCandidate(r, 7000 + dir);
      }
    }

    // 2.3 双叫吃
    const doubleAtaris = this.findDoubleAtariMoves(state, turn, legal);
    for (const da of doubleAtaris) {
      addCandidate(da, 6000);
    }

    // 2.4 寻找单叫吃 (紧 2 气弱棋) 与切断、紧气
    const size = state.size;
    const checked = new Set<string>();
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const c = state.grid[y][x];
        if (c === null) continue;
        const key = `${x},${y}`;
        if (checked.has(key)) continue;

        const grp = GoCore.findGroup(state.grid, { x, y });
        if (grp) {
          for (const p of grp.points) checked.add(`${p.x},${p.y}`);
          if (c === oppColor) {
            if (grp.liberties.length === 2) {
              for (const lib of grp.liberties) {
                addCandidate(lib, 4500 + grp.points.length * 100);
              }
            } else if (grp.liberties.length === 3) {
              for (const lib of grp.liberties) {
                addCandidate(lib, 2500);
              }
            }
          } else if (c === turn) {
            if (grp.liberties.length === 2) {
              for (const lib of grp.liberties) {
                addCandidate(lib, 3500);
              }
            }
          }
        }
      }
    }

    // 若发现了强迫手，按评分降序取 top maxBranch
    if (candidateScores.size > 0) {
      const sorted = Array.from(candidateScores.values()).sort((a, b) => b.score - a.score);
      return sorted.slice(0, maxBranch).map((item) => item.move);
    }

    // 若当前盘面无直接强迫对杀手，停止微观战术推演（静止剪枝，返回空进入叶子评估）
    return [];
  }

  /**
   * 微观 Alpha-Beta 递归推演
   */
  private static searchTacticsAlphaBeta(
    state: BoardState,
    turn: Color,
    aiColor: Color,
    depth: number,
    maxDepth: number,
    alpha: number,
    beta: number,
    options: AIMoveOptions
  ): number {
    const oppColor: Color = aiColor === 'black' ? 'white' : 'black';

    // 胜负终局检测
    if (options.captureTarget) {
      if (state.captures[aiColor] >= options.captureTarget) {
        return 100000 - depth * 100;
      }
      if (state.captures[oppColor] >= options.captureTarget) {
        return -100000 + depth * 100;
      }
    }

    if (depth >= maxDepth) {
      return this.evaluateTacticalLeaf(state, aiColor, oppColor);
    }

    // 彻底解决 validMoves.slice(0, 3) 裸切片近视 Bug：使用高质量强迫手排序
    const branchMoves = this.getSortedTacticalBranchMoves(state, turn, 3, options);
    if (branchMoves.length === 0) {
      return this.evaluateTacticalLeaf(state, aiColor, oppColor);
    }

    const nextTurn = turn === 'black' ? 'white' : 'black';

    if (turn === aiColor) {
      let maxVal = -Infinity;
      for (const m of branchMoves) {
        const sim = GoCore.playMove(state, m, turn, options.captureTarget);
        if (sim.error) continue;
        if (options.captureTarget && sim.captured.length > 0 && sim.nextState.captures[turn] >= options.captureTarget) {
          return 100000 - depth * 100;
        }
        const val = this.searchTacticsAlphaBeta(
          sim.nextState,
          nextTurn,
          aiColor,
          depth + 1,
          maxDepth,
          alpha,
          beta,
          options
        );
        maxVal = Math.max(maxVal, val);
        alpha = Math.max(alpha, val);
        if (beta <= alpha) break; // Beta 剪枝
      }
      return maxVal === -Infinity ? this.evaluateTacticalLeaf(state, aiColor, oppColor) : maxVal;
    } else {
      let minVal = Infinity;
      for (const m of branchMoves) {
        const sim = GoCore.playMove(state, m, turn, options.captureTarget);
        if (sim.error) continue;
        if (options.captureTarget && sim.captured.length > 0 && sim.nextState.captures[turn] >= options.captureTarget) {
          return -100000 + depth * 100;
        }
        const val = this.searchTacticsAlphaBeta(
          sim.nextState,
          nextTurn,
          aiColor,
          depth + 1,
          maxDepth,
          alpha,
          beta,
          options
        );
        minVal = Math.min(minVal, val);
        beta = Math.min(beta, val);
        if (beta <= alpha) break; // Alpha 剪枝
      }
      return minVal === Infinity ? this.evaluateTacticalLeaf(state, aiColor, oppColor) : minVal;
    }
  }

  /**
   * 静态叶子节点战术评价
   */
  private static evaluateTacticalLeaf(state: BoardState, aiColor: Color, oppColor: Color): number {
    const capDiff = (state.captures[aiColor] - state.captures[oppColor]) * 1000;
    let libScore = 0;
    const size = state.size;
    const visited = new Set<string>();

    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const c = state.grid[y][x];
        if (c !== null && !visited.has(`${x},${y}`)) {
          const grp = GoCore.findGroup(state.grid, { x, y });
          if (grp) {
            for (const p of grp.points) visited.add(`${p.x},${p.y}`);
            const libs = grp.liberties.length;
            if (c === aiColor) {
              if (libs === 1) libScore -= grp.points.length * 900;
              else if (libs === 2) libScore -= 120;
              else libScore += libs * 30;
            } else {
              if (libs === 1) libScore += grp.points.length * 900;
              else if (libs === 2) libScore += 150;
              else libScore -= libs * 30;
            }
          }
        }
      }
    }

    return capDiff + libScore;
  }

  /**
   * Helper: Check if any group is in Atari
   */
  private static hasUrgentAtari(state: BoardState, color: Color, oppColor: Color): boolean {
    const size = state.size;
    const checked = new Set<string>();

    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const c = state.grid[y][x];
        if (c !== null && !checked.has(`${x},${y}`)) {
          const group = GoCore.findGroup(state.grid, { x, y });
          if (group) {
            for (const p of group.points) checked.add(`${p.x},${p.y}`);
            if (group.liberties.length === 1) return true;
          }
        }
      }
    }
    return false;
  }

  /**
   * Fast legal moves generator
   */
  static getFastLegalMoves(state: BoardState, color: Color): Point[] {
    const list: Point[] = [];
    const size = state.size;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        if (state.grid[y][x] === null && GoCore.isLegalMove(state, { x, y }, color).legal) {
          list.push({ x, y });
        }
      }
    }
    return list;
  }

  /**
   * 是否存在「有意义」的落点：既不是自填真眼，也不是下进去只剩 1 气、马上被提的送子手。
   *
   * 用于限时吃子判断「双方都无棋可下」：只要任何一方还有能赢棋的点（哪怕很弱），棋局就该继续；
   * 反之，若全盘可下点只剩「送子手 / 眼位」，双方都该停手，此时按吃子数结算。
   *
   * 注意：这里必须和 AI 自己判断「无棋可下」用的同一把尺子（selectCandidateMoves 的送子过滤），
   * 否则会出现「AI 认为无棋可下停手，但小选手这边因为还有『死洞』被判成能下」的不对称，
   * 导致双方互相停手却永远不结算的死锁。
   */
  static hasMeaningfulMove(state: BoardState, color: Color): boolean {
    const legal = this.getFastLegalMoves(state, color);
    // 与 AI 自己「无棋可下」的判断（selectCandidateMoves）保持同一把尺子：
    // 安全点 → 远处脱先点 → 都没有才算无棋可下。
    return this.selectCandidateMoves(state, color, legal) !== null;
  }

  /**
   * Opening Book: Corner stars and center points
   */
  private static getOpeningBookMove(state: BoardState, legalMoves: Point[]): Point | null {
    const size = state.size;
    const stars: Point[] = [];

    if (size === 9) {
      stars.push(
        { x: 4, y: 4 },
        { x: 2, y: 2 },
        { x: 6, y: 2 },
        { x: 2, y: 6 },
        { x: 6, y: 6 }
      );
    } else if (size === 13) {
      stars.push(
        { x: 3, y: 3 },
        { x: 9, y: 3 },
        { x: 3, y: 9 },
        { x: 9, y: 9 },
        { x: 6, y: 6 },
        { x: 3, y: 4 },
        { x: 4, y: 3 },
        { x: 9, y: 4 },
        { x: 4, y: 9 }
      );
    } else if (size === 19) {
      stars.push(
        { x: 3, y: 3 },
        { x: 15, y: 3 },
        { x: 3, y: 15 },
        { x: 15, y: 15 },
        { x: 3, y: 2 },
        { x: 2, y: 3 },
        { x: 15, y: 2 },
        { x: 2, y: 15 },
        { x: 9, y: 3 },
        { x: 3, y: 9 },
        { x: 15, y: 9 },
        { x: 9, y: 15 },
        { x: 9, y: 9 }
      );
    }

    const available = stars.filter(
      (pt) => state.grid[pt.y][pt.x] === null && legalMoves.some((m) => GoCore.pointsEqual(m, pt))
    );
    if (available.length === 0) return null;

    // Prioritize corners that are completely empty (no stones in 3x3 radius)
    const trulyEmpty = available.filter((pt) => {
      let count = 0;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const cx = pt.x + dx;
          const cy = pt.y + dy;
          if (cx >= 0 && cx < size && cy >= 0 && cy < size && (dx !== 0 || dy !== 0)) {
            if (state.grid[cy][cx] !== null) count++;
          }
        }
      }
      return count === 0;
    });

    const pool = trulyEmpty.length > 0 ? trulyEmpty : available;
    return pool[Math.floor(Math.random() * pool.length)];
  }
}
