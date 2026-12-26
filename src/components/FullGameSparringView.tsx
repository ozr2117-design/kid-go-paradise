import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  BoardSize,
  BoardState,
  Color,
  Point,
  AISparringLevel,
  AIPlayStyle,
  SparringProfile,
  WinRuleMode,
  GameSettlementData,
} from '../types/go';
import { GoCore } from '../engine/go-core';
import { GoAI } from '../engine/go-ai';
import { getKidMoodDialogue } from '../engine/kid-playstyle';
import { AiSensei } from '../engine/ai-sensei';
import { SoundEngine } from '../engine/sound-engine';
import { saveGameRecord, GameRecord } from '../engine/game-recorder';
import { uploadGameRecord } from '../engine/cloud-recorder';
import { PcKataGoClient } from '../engine/pc-katago-client';
import {
  SPARRING_LADDER_STAGES,
  LADDER_CHANGE_EVENT,
  LadderProgressState,
  loadLadderState,
  getStageByIndex,
  recordLadderGameResult,
  getEffectiveKomi,
  isPureSelfTerritoryFill,
  detectCenterWallHabit,
  generateCoachDiagnosis,
  shouldSuggestEndgamePass,
} from '../engine/sparring-ladder';
import { DailyPipelineState } from '../data/daily-challenges';
import { GoBoard } from './GoBoard';
import { SparringSettlementModal } from './SparringSettlementModal';
import {
  RotateCcw,
  Undo2,
  CheckCircle2,
  Eye,
  Bot,
  Swords,
  Flame,
  Award,
  Sparkles,
  Zap,
  Hourglass,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  X,
  Map,
  ArrowLeft,
  Minimize2,
  Maximize2,
  Trophy,
  Lock,
} from 'lucide-react';

const SPARRING_PROFILES: SparringProfile[] = [
  {
    id: '23k',
    name: '20K 启蒙机',
    avatar: '🐣',
    rank: '20K 围地启蒙',
    description: '专为建立围地盘信心打造的 20K 启蒙对手！温和留出破绽但不乱送大龙，最适合练占角围边！',
  },
  {
    id: 'novice',
    name: '18K 小智机',
    avatar: '🤖',
    rank: '18K 经典对标',
    description: '对标 101 围棋网 18K 小智！会逃跑会吃子，稳健占角，中盘留有实战断点，是检验全盘基本功的最佳练手！',
  },
  {
    id: 'club',
    name: '17K 巡逻机',
    avatar: '🚁',
    rank: '17K 巡逻侦察兵',
    description: '101 围棋天梯巡逻兵！对局注重地盘边界与近身缠斗，会主动发起叫吃，考验你的防守专注度！',
  },
  {
    id: 'master',
    name: '16K 哨兵机',
    avatar: '🛡️',
    rank: '16K 防线铁哨兵',
    description: '101 围棋硬核铁哨兵！棋形扎实、算气严密，绝不轻易弃守大龙，是突破级位硬战的实战试金石！',
  },
  {
    id: 'grandmaster',
    name: '15K 冲锋机',
    avatar: '⚔️',
    rank: '15K 锐利冲锋官',
    description: '101 围棋冲段先锋！KataGo Human-SL 神经网络直觉，短兵相接杀气凶悍，大龙绝境死守！',
  },
];

interface FullGameSparringViewProps {
  showCoordinates: boolean;
  pipelineState?: DailyPipelineState;
  onStep2GameComplete?: () => void;
  onGoToDaily?: () => void;
}

const PLAYSTYLE_STORAGE_KEY = 'weiqi_ai_playstyle';

function loadSavedPlayStyle(): AIPlayStyle {
  if (typeof window === 'undefined') return 'kid';
  try {
    const saved = localStorage.getItem(PLAYSTYLE_STORAGE_KEY);
    if (saved === 'calm' || saved === 'kid') return saved;
  } catch {
    // ignore storage error
  }
  return 'kid';
}

export const FullGameSparringView: React.FC<FullGameSparringViewProps> = ({
  showCoordinates,
  pipelineState,
  onStep2GameComplete,
  onGoToDaily,
}) => {
  // 自动闯关天梯状态（默认锁定主界面选级，从第 1 关 20K 让 4 子起步）
  const [ladderState, setLadderState] = useState<LadderProgressState>(() => loadLadderState());
  const currentStage = getStageByIndex(ladderState.stageIndex);
  const nextStage =
    ladderState.stageIndex + 1 < SPARRING_LADDER_STAGES.length
      ? SPARRING_LADDER_STAGES[ladderState.stageIndex + 1]
      : null;

  // Default synced to current ladder stage + 13x13 默认开启彩色地盘热力图
  const [boardSize, setBoardSize] = useState<BoardSize>(() => currentStage.boardSize);
  const [playerColor, setPlayerColor] = useState<Color>('black');
  const [aiLevel, setAiLevel] = useState<AISparringLevel>(() => currentStage.aiLevel);
  const [playStyle, setPlayStyle] = useState<AIPlayStyle>(() => loadSavedPlayStyle());
  const winRule: WinRuleMode = 'territory'; // 纯正 101 公开赛点目制：围地盘数子决胜
  const [handicapCount, setHandicapCount] = useState<number>(() => currentStage.handicap);
  const [showTerritoryHeatmap, setShowTerritoryHeatmap] = useState<boolean>(true); // 默认开启地盘地毯视界

  // Runtime Game State
  const [boardState, setBoardState] = useState<BoardState>(() =>
    currentStage.handicap > 0
      ? GoCore.createHandicapBoard(currentStage.boardSize, currentStage.handicap)
      : GoCore.createEmptyBoard(currentStage.boardSize)
  );
  const [isAiThinking, setIsAiThinking] = useState<boolean>(false);
  const [showLiberties, setShowLiberties] = useState<boolean>(false);
  const [aiDialogue, setAiDialogue] = useState<string>(() =>
    currentStage.handicap > 0
      ? `${currentStage.shortLabel}开局！${currentStage.goalHint}`
      : loadSavedPlayStyle() === 'kid'
      ? '嗨！我是同龄小伙伴！先占个大角角，等会儿我们来一场贴身大战！'
      : '你好呀！今天我们下一盘，看谁能先达成目标！'
  );
  const lastAiDialogueRef = useRef<string>('');
  const [statusMessage, setStatusMessage] = useState<string>(() =>
    currentStage.handicap > 0
      ? `让 ${currentStage.handicap} 子已就位，AI（白棋）正在走第一手...`
      : '请在棋盘上落子开始！'
  );
  const [settlementData, setSettlementData] = useState<GameSettlementData | null>(null);
  const [isSettlementOpen, setIsSettlementOpen] = useState<boolean>(false);

  // Interactive Replay & Review Mode (建议 3)
  const [isReviewMode, setIsReviewMode] = useState<boolean>(false);
  const [reviewStep, setReviewStep] = useState<number>(0);

  // Per-move Countdown Timer Switch (建议 5)
  const [timerMode, setTimerMode] = useState<'off' | '30s'>('off');
  const [timeLeft, setTimeLeft] = useState<number>(30);

  // 🦅 两段式温柔降速 + 危险红圈雷达（每手白棋落后先轻停 0.8s 看清落点；连环 2 手快于 2s 温柔停 2.5s；新出现 1 气红圈停 1.8s）
  const [dangerRadarEnabled, setDangerRadarEnabled] = useState<boolean>(true);
  const [dangerAlert, setDangerAlert] = useState<{ stoneCount: number; points: Point[] } | null>(null);
  const [brakeNotice, setBrakeNotice] = useState<{ reason: 'fast' | 'atari'; message: string } | null>(null);
  const [isSettlingTurn, setIsSettlingTurn] = useState<boolean>(false);
  const brakeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const settleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fastStreakRef = useRef<number>(0);
  const pendingFastBrakeRef = useRef<boolean>(false);
  const prevDangerKeyRef = useRef<string>('');

  // 💡 防自填自家铁空轻提示
  const [selfFillBanner, setSelfFillBanner] = useState<string | null>(null);
  const selfFillTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const selfFillCountRef = useRef<number>(0);
  const lastSelfFillVoiceMoveRef = useRef<number>(-10);

  // 🏰 防中间砌围墙（靠墙占角）短语音提示（每局最多 2 次，间隔 >= 8 手，绝不啰嗦）
  const [centerWallBanner, setCenterWallBanner] = useState<string | null>(null);
  const centerWallTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const centerWallAlertsUsedRef = useRef<number>(0);
  const lastCenterWallAlertMoveRef = useRef<number>(-10);

  // 🏁 终局温柔引导（边界基本围满时提醒孩子点「停一手」数地盘，防自填把赢棋填输）
  const [endgamePassBanner, setEndgamePassBanner] = useState<boolean>(false);
  const endgamePassSpokenRef = useRef<boolean>(false);
  const isScoringEndgameRef = useRef<boolean>(false);

  const [thinkTimesMs, setThinkTimesMs] = useState<number[]>([]);
  const turnStartAtRef = useRef<number>(Date.now());

  const avgThinkSec = useMemo(() => {
    if (thinkTimesMs.length === 0) return 0;
    const sum = thinkTimesMs.reduce((a, b) => a + b, 0);
    return Math.round((sum / thinkTimesMs.length / 1000) * 10) / 10;
  }, [thinkTimesMs]);

  const clearSmartBrake = useCallback(() => {
    if (brakeTimerRef.current) {
      clearTimeout(brakeTimerRef.current);
      brakeTimerRef.current = null;
    }
    if (settleTimerRef.current) {
      clearTimeout(settleTimerRef.current);
      settleTimerRef.current = null;
    }
    setBrakeNotice(null);
    setIsSettlingTurn(false);
  }, []);

  const triggerSettleBeat = useCallback((durationMs = 800) => {
    if (settleTimerRef.current) {
      clearTimeout(settleTimerRef.current);
    }
    setIsSettlingTurn(true);
    settleTimerRef.current = setTimeout(() => {
      setIsSettlingTurn(false);
      settleTimerRef.current = null;
      turnStartAtRef.current = Date.now();
    }, durationMs);
  }, []);

  const triggerSmartBrake = useCallback(
    (reason: 'fast' | 'atari', message: string, durationMs: number, speak?: string) => {
      if (brakeTimerRef.current) {
        clearTimeout(brakeTimerRef.current);
      }
      if (settleTimerRef.current) {
        clearTimeout(settleTimerRef.current);
        settleTimerRef.current = null;
      }
      setIsSettlingTurn(false);
      setBrakeNotice({ reason, message });
      if (speak) {
        SoundEngine.speakCoachAlert(speak);
      }
      brakeTimerRef.current = setTimeout(() => {
        setBrakeNotice(null);
        brakeTimerRef.current = null;
        turnStartAtRef.current = Date.now();
      }, durationMs);
    },
    []
  );

  useEffect(() => {
    return () => {
      if (brakeTimerRef.current) clearTimeout(brakeTimerRef.current);
      if (settleTimerRef.current) clearTimeout(settleTimerRef.current);
      if (selfFillTimerRef.current) clearTimeout(selfFillTimerRef.current);
      if (centerWallTimerRef.current) clearTimeout(centerWallTimerRef.current);
    };
  }, []);

  // 扫描玩家棋盘上所有只剩 1 口气（被叫吃）的危险棋块及其坐标
  const scanPlayerAtariDanger = useCallback(
    (state: BoardState, pColor: Color): { stoneCount: number; points: Point[] } | null => {
      const visited = new Set<string>();
      let maxDangerStones = 0;
      const dangerPoints: Point[] = [];
      for (let y = 0; y < state.size; y++) {
        for (let x = 0; x < state.size; x++) {
          if (state.grid[y][x] !== pColor) continue;
          const key = `${x},${y}`;
          if (visited.has(key)) continue;
          const grp = GoCore.findGroup(state.grid, { x, y });
          if (!grp) continue;
          for (const s of grp.points) {
            visited.add(`${s.x},${s.y}`);
          }
          if (grp.liberties.length === 1) {
            dangerPoints.push(...grp.points);
            if (grp.points.length > maxDangerStones) {
              maxDangerStones = grp.points.length;
            }
          }
        }
      }
      return dangerPoints.length > 0 ? { stoneCount: maxDangerStones, points: dangerPoints } : null;
    },
    []
  );

  // 19路全屏沉浸对弈状态 (针对小米平板 6 Pro 深度定制)
  const [isPlayingFullscreen, setIsPlayingFullscreen] = useState<boolean>(false);
  const [showExitConfirm, setShowExitConfirm] = useState<boolean>(false);

  // Restart Double-Insurance Modal (防误触双保险)
  const [isRestartConfirmOpen, setIsRestartConfirmOpen] = useState<boolean>(false);

  // Undo limit rules (每局最多 3 次，每次只能悔 1 次)
  const MAX_UNDOS_PER_GAME = 3;
  const [undosRemaining, setUndosRemaining] = useState<number>(MAX_UNDOS_PER_GAME);
  const [canUndoTurn, setCanUndoTurn] = useState<boolean>(false);

  // 记录小选手是否在对局中使用了停一手（用于名师复盘与投机诊断）
  const [playerAttemptedPass, setPlayerAttemptedPass] = useState<boolean>(false);

  // 防重复上传标记（每局至多保存并上传 D1 一次）
  const hasRecordedGameRef = useRef<boolean>(false);

  // 局域网 PC 满血 KataGo 算力连接状态（在 Android 离线 App 中代表本地 ARM64 KataGo 引擎）
  const isAndroidApp =
    typeof window !== 'undefined' &&
    Boolean((window as unknown as { AndroidKataGo?: { isAndroidOfflineApp?: () => boolean } }).AndroidKataGo?.isAndroidOfflineApp?.());
  const [isPcConnected, setIsPcConnected] = useState<boolean>(false);

  useEffect(() => {
    let mounted = true;
    const checkPc = async () => {
      const ok = await PcKataGoClient.probeStatus();
      if (mounted) setIsPcConnected(ok);
    };
    checkPc();
    const interval = setInterval(checkPc, 10000);
    return () => {
      mounted = false;
      clearInterval(interval);
    };
  }, []);

  const activeProfile =
    SPARRING_PROFILES.find((p) => p.id === (aiLevel === '18k' ? 'novice' : aiLevel)) ||
    SPARRING_PROFILES[0];
  const displayAvatar = playStyle === 'kid' ? '🧒' : activeProfile.avatar;
  const recordOpponentName =
    playStyle === 'kid' ? `${activeProfile.name}（同龄娃）` : activeProfile.name;
  const aiColor: Color = playerColor === 'black' ? 'white' : 'black';

  // AI Dialogue updater with automatic speech synthesis (建议 1)
  const updateAiDialogue = useCallback((text: string) => {
    lastAiDialogueRef.current = text;
    setAiDialogue(text);
    SoundEngine.speakText(text);
  }, []);

  const handleSelectPlayStyle = useCallback(
    (style: AIPlayStyle) => {
      if (style === playStyle) return;
      SoundEngine.playStoneSound();
      setPlayStyle(style);
      try {
        localStorage.setItem(PLAYSTYLE_STORAGE_KEY, style);
      } catch {
        // ignore storage error
      }
      const rankLabel = activeProfile.rank.split(' ')[0];
      const msg =
        style === 'kid'
          ? `已切换为 ${rankLabel} 同龄小朋友棋风！接下来我要爱跟手、爱吃子，小心我的贴身冲断哦！`
          : `已切换为 ${rankLabel} 冷静对标模式，稳扎稳打围地盘！`;
      updateAiDialogue(msg);
      setStatusMessage(
        style === 'kid'
          ? '🧒 同龄小朋友棋风已开启：有技术但爱跟手硬刚，抓紧破绽反击吧！'
          : '🤖 冷静对标模式已开启：标准 101 稳健棋风'
      );
    },
    [playStyle, activeProfile.rank, updateAiDialogue]
  );

  // Countdown Timer Logic
  useEffect(() => {
    if (timerMode !== '30s' || isReviewMode || boardState.isGameOver || isAiThinking || boardState.turn !== playerColor) {
      return;
    }

    const interval = setInterval(() => {
      setTimeLeft((prev) => {
        if (prev <= 1) {
          SoundEngine.playErrorSound();
          updateAiDialogue('30秒思考时间到啦！深呼吸，准备好就可以随时落子哦～');
          setStatusMessage('⏳ 30秒思考时间到！准备好可随时落子');
          return 30;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(interval);
  }, [timerMode, isReviewMode, boardState.isGameOver, isAiThinking, boardState.turn, playerColor, updateAiDialogue]);

  // Reset timer on player turn change
  useEffect(() => {
    if (boardState.turn === playerColor) {
      setTimeLeft(30);
    }
  }, [boardState.turn, playerColor]);

  // Calculate board state at review step
  const reviewState = useMemo(() => {
    if (!isReviewMode) return boardState;
    let b = handicapCount > 0 ? GoCore.createHandicapBoard(boardSize, handicapCount) : GoCore.createEmptyBoard(boardSize);
    const subMoves = boardState.moveHistory.slice(0, reviewStep);
    for (const m of subMoves) {
      b = GoCore.playMove(b, { x: m.x, y: m.y }, m.color).nextState;
    }
    return b;
  }, [isReviewMode, boardState, boardSize, reviewStep, handicapCount]);

  // Start fresh game (纯正 101 公开赛标准数子点目对弈)
  const startNewGame = useCallback(
    (
      sz: BoardSize = boardSize,
      pColor: Color = playerColor,
      lvl: AISparringLevel = aiLevel,
      handicap: number = handicapCount
    ) => {
      // 📝 中途退出也上传棋谱：孩子没下完就重开/换对手，棋谱同样要记录，方便 AI 分析棋路。
      // 已结算（isGameOver 或已记录）的不重复上传；刚开局（<3 手）无分析价值，跳过。
      if (boardState.moveHistory.length >= 3 && !boardState.isGameOver && !hasRecordedGameRef.current) {
        hasRecordedGameRef.current = true;
        const myCaps = playerColor === 'black' ? boardState.captures.black : boardState.captures.white;
        const aiCaps = playerColor === 'black' ? boardState.captures.white : boardState.captures.black;
        const rec: GameRecord = {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          timestamp: Date.now(),
          boardSize,
          winRule: 'territory',
          opponent: recordOpponentName,
          aiLevel,
          playerColor,
          winner: myCaps > aiCaps ? 'player' : aiCaps > myCaps ? 'ai' : 'draw',
          playerCaptures: myCaps,
          aiCaptures: aiCaps,
          totalMoves: boardState.moveHistory.length,
          moves: boardState.moveHistory.map((m) => ({ ...m })),
        };
        saveGameRecord(rec);
        uploadGameRecord(rec);
      }

      hasRecordedGameRef.current = false;
      clearSmartBrake();
      fastStreakRef.current = 0;
      pendingFastBrakeRef.current = false;
      prevDangerKeyRef.current = '';
      selfFillCountRef.current = 0;
      lastSelfFillVoiceMoveRef.current = -10;
      setSelfFillBanner(null);
      centerWallAlertsUsedRef.current = 0;
      lastCenterWallAlertMoveRef.current = -10;
      setCenterWallBanner(null);
      setDangerAlert(null);
      setThinkTimesMs([]);
      turnStartAtRef.current = Date.now();
      setBoardSize(sz);
      if (sz !== 19) {
        setIsPlayingFullscreen(false);
      }
      setPlayerColor(pColor);
      setAiLevel(lvl);
      setHandicapCount(handicap);

      const initialBoard = handicap > 0 ? GoCore.createHandicapBoard(sz, handicap) : GoCore.createEmptyBoard(sz);
      setBoardState(initialBoard);
      setIsAiThinking(false);
      setIsSettlementOpen(false);
      setSettlementData(null);
      setIsReviewMode(false);
      setReviewStep(0);
      setTimeLeft(30);
      setUndosRemaining(MAX_UNDOS_PER_GAME);
      setCanUndoTurn(false);
      setPlayerAttemptedPass(false);
      setEndgamePassBanner(false);
      endgamePassSpokenRef.current = false;
      isScoringEndgameRef.current = false;

      if (handicap > 0) {
        const msg =
          playStyle === 'kid'
            ? `让 ${handicap} 子呀！没问题，我最喜欢贴身比吃子啦，准备接招！`
            : lvl === 'grandmaster'
            ? `我是 15K 冲锋机！今日为你开启让 ${handicap} 子冲段挑战，看你如何守住优势～⚔️`
            : `让 ${handicap} 子对弈！黑棋稳固占领星位，看白棋如何突围～`;
        setAiDialogue(msg);
        SoundEngine.speakText(msg);
        if (pColor === 'black') {
          setStatusMessage(`让 ${handicap} 子已就位，AI（白棋）先行，正在思考...`);
          setIsAiThinking(true);
        } else {
          setStatusMessage('让子已就位，轮到白棋先行，请落子！');
        }
      } else {
        const targetProfile =
          SPARRING_PROFILES.find((p) => p.id === (lvl === '18k' ? 'novice' : lvl)) ||
          SPARRING_PROFILES[0];
        const rankLabel = targetProfile.rank.split(' ')[0];
        const msg =
          playStyle === 'kid'
            ? `我是 ${rankLabel} 同龄小伙伴！先占个大角角，等会儿我们来一场贴身大战！`
            : lvl === '23k'
            ? '我是 20K 启蒙机！咱们一起占大角、围绿地毯，开开心心下围棋！🐣'
            : lvl === 'grandmaster'
            ? '我是 15K 冲锋机！搭载 KataGo 大局直觉与点三三破空，来一场 101 高水准点目实战！⚔️'
            : lvl === 'master'
            ? '我是 16K 哨兵机！金角银边、棋形严密，来一场堂堂正正的正规点目对决！🛡️'
            : lvl === 'club'
            ? '我是 17K 巡逻机！巡逻侦察，争夺地盘，小心你的薄弱连接哦！🚁'
            : '我是 18K 小智机！对标 101 小智，金角银边、稳健做活，占领更多实地就能获胜！🤖';
        setAiDialogue(msg);
        SoundEngine.speakText(msg);
        if (pColor === 'white') {
          setStatusMessage('你执白后行，AI 正在思考第一手开局...');
          setIsAiThinking(true);
        } else {
          setStatusMessage('你执黑先行，请占角开局！');
        }
      }
    },
    [boardSize, playerColor, aiLevel, handicapCount, boardState, recordOpponentName, playStyle, clearSmartBrake]
  );

  // 监听家长后台在版本号弹窗里手动调整关卡或切换自由选级模式
  const startNewGameRef = useRef(startNewGame);
  startNewGameRef.current = startNewGame;
  const lastSyncedStageIdxRef = useRef<number>(ladderState.stageIndex);

  useEffect(() => {
    const onLadderChanged = () => {
      const next = loadLadderState();
      setLadderState(next);
      if (next.stageIndex !== lastSyncedStageIdxRef.current) {
        lastSyncedStageIdxRef.current = next.stageIndex;
        const st = getStageByIndex(next.stageIndex);
        startNewGameRef.current(st.boardSize, 'black', st.aiLevel, st.handicap);
      }
    };
    window.addEventListener(LADDER_CHANGE_EVENT, onLadderChanged);
    return () => window.removeEventListener(LADDER_CHANGE_EVENT, onLadderChanged);
  }, []);

  // Directly switch AI Opponent level with immediate voice and audio feedback
  const handleSelectLevel = useCallback(
    (level: AISparringLevel) => {
      SoundEngine.playStoneSound();
      setAiLevel(level);
      const profile =
        SPARRING_PROFILES.find((p) => p.id === (level === '18k' ? 'novice' : level)) ||
        SPARRING_PROFILES[0];
      const msg = `【${profile.name}】(${profile.rank.split(' ')[0]}) 已就位，请落子！`;
      setAiDialogue(msg);
      SoundEngine.speakText(msg);
      startNewGame(boardSize, playerColor, level, handicapCount);
    },
    [boardSize, playerColor, handicapCount, startNewGame]
  );

  // Handle Restart with Double-Insurance Guard (防手滑误触)
  const handleRequestRestart = () => {
    if (boardState.moveHistory.length <= 2 || boardState.isGameOver) {
      startNewGame();
    } else {
      setIsRestartConfirmOpen(true);
    }
  };

  // Trigger End Game and generate rich settlement data (中国规则子空皆地 + 离线 KataGo 精准辨死子数子)
  const triggerEndGame = useCallback(
    async (finalState: BoardState, reason?: string, manualWinner?: 'player' | 'ai') => {
      if (isScoringEndgameRef.current) return;
      isScoringEndgameRef.current = true;
      clearSmartBrake();
      setEndgamePassBanner(false);

      const komi = getEffectiveKomi(boardSize, handicapCount);
      const isPlayerBlack = playerColor === 'black';

      const playerCaptures = isPlayerBlack ? finalState.captures.black : finalState.captures.white;
      const aiCaptures = isPlayerBlack ? finalState.captures.white : finalState.captures.black;

      // 1. 先算纯中国规则「子空皆地」兜底（含孤死子保守识别，绝不把让子算丢）
      const fallbackArea = GoCore.estimateChineseArea(finalState);
      let blackTotal = fallbackArea.black;
      let whiteTotal = fallbackArea.white + komi;
      let scoringSource: 'katago_chinese' | 'chinese_area' = 'chinese_area';

      // 2. 优先调平板离线/局域网 KataGo 做 0.3 秒神经网络精准辨死子数子（彻底杜绝单颗白死子毁掉整片黑空！）
      if (!manualWinner && finalState.moveHistory.length >= 10) {
        setStatusMessage('正在按中国规则精准数地盘...');
        try {
          const kgScore = await PcKataGoClient.evaluateScore(finalState, komi);
          if (kgScore) {
            blackTotal = kgScore.blackScore;
            whiteTotal = kgScore.whiteScore;
            scoringSource = 'katago_chinese';
          }
        } catch {
          // 静默降级为中国规则本地数子
        }
      }

      const playerTerritory = isPlayerBlack ? blackTotal : whiteTotal;
      const aiTerritory = isPlayerBlack ? whiteTotal : blackTotal;

      let winner: 'player' | 'ai' | 'draw' = 'draw';
      let titleBadge = '坚韧小棋手';
      let stars = 2;
      let finalReason = reason || '';

      const scoreRuleLabel =
        scoringSource === 'katago_chinese' ? '中国规则智能数子（自动辨死子）' : '中国规则数子（子空皆地）';

      if (manualWinner) {
        winner = manualWinner;
      } else {
        if (playerTerritory > aiTerritory) {
          winner = 'player';
          finalReason = `🏆 ${scoreRuleLabel}：你以 ${playerTerritory.toFixed(1)} 子领先 ${activeProfile.name} (${aiTerritory.toFixed(1)} 子)！`;
          titleBadge = '围地大领主';
          stars = 3;
        } else if (aiTerritory > playerTerritory) {
          winner = 'ai';
          finalReason = `${scoreRuleLabel}：${activeProfile.name} 以 ${aiTerritory.toFixed(1)} 子险胜 (${playerTerritory.toFixed(1)} 子)。`;
          titleBadge = '实战小达人';
          stars = 1;
        } else {
          winner = 'draw';
          finalReason = `${scoreRuleLabel}：双方总子数完全一致，握手言和！`;
          titleBadge = '弈林和平使者';
          stars = 2;
        }
      }

      const baseSettlement: GameSettlementData = {
        winner,
        winReason: finalReason,
        winRule,
        playerCaptures,
        aiCaptures,
        playerTerritory,
        aiTerritory,
        totalMoves: finalState.moveHistory.length,
        titleBadge,
        stars,
      };

      // 🧠 双脑协同：调用名师认知脑生成专业复盘评测
      const senseiReview = AiSensei.generateSenseiReview(
        baseSettlement,
        finalState,
        playerColor,
        activeProfile.name,
        playerAttemptedPass
      );

      // 🎯 教练 1 句话白话诊断 + 家长直接照念夸奖词
      const diag = generateCoachDiagnosis({
        finalState,
        playerColor,
        winner,
        playerCaptures,
        aiCaptures,
        selfFillCount: selfFillCountRef.current,
        avgThinkSec,
      });

      // 🏆 更新自动闯关升降梯（每局仅计一次；连输 2 盘启动温柔台阶缓冲）
      let ladderBanner: string | undefined;
      let ladderEvent: 'promoted' | 'demoted' | 'win_progress' | 'stay' | 'ignored_short_game' | undefined;
      let suggestBreak = false;
      let breakMessage: string | undefined;
      if (!hasRecordedGameRef.current && !ladderState.parentFreeSelect) {
        const ladderRes = recordLadderGameResult(winner, finalState.moveHistory.length);
        setLadderState(ladderRes.state);
        lastSyncedStageIdxRef.current = ladderRes.state.stageIndex;
        ladderBanner = ladderRes.bannerText;
        ladderEvent = ladderRes.event;
        suggestBreak = ladderRes.suggestBreak;
        breakMessage = ladderRes.breakMessage;
      }

      // 🏅 统计今日标准课表完成度（6 道热身题 + 1 至 2 盘认真棋 -> 今日围棋小勇士大勋章）
      const prevGamesCount = pipelineState?.step2GamesCount ?? 0;
      const isValidSeriousGame = finalState.moveHistory.length >= 20;
      const nextTodayGames = prevGamesCount + (isValidSeriousGame ? 1 : 0);
      const todayChampionMedal = Boolean(
        (pipelineState?.step1Completed && nextTodayGames >= 1) || nextTodayGames >= 2
      );

      // 🦅 鹰眼狙击手正向荣誉反馈（只奖励不批评）
      const paceNote =
        thinkTimesMs.length >= 5 && avgThinkSec >= 2.5
          ? `【🦅 鹰眼狙击手勋章】本局平均每手瞄准 ${avgThinkSec.toFixed(1)} 秒，看清局势再出手，超稳！`
          : '';

      setSettlementData({
        ...baseSettlement,
        winReason: paceNote
          ? `${baseSettlement.winReason} ${paceNote}`
          : baseSettlement.winReason,
        senseiReview,
        coachDiagnosis: {
          summary: diag.summary,
          parentPraise: diag.parentPraise,
          tipForNextGame: diag.tipForNextGame,
          selfFillCount: diag.selfFillCount,
          firstLineWasteCount: diag.firstLineWasteCount,
          ladderBanner,
          ladderEvent,
          suggestBreak,
          breakMessage,
          todayChampionMedal,
          todayGamesCount: nextTodayGames,
          scoringSource,
        },
      });
      setIsSettlementOpen(true);

      // 📝 保存棋谱（供家长导出、AI 分析孩子棋路；防重复上传）
      if (!hasRecordedGameRef.current) {
        hasRecordedGameRef.current = true;
        const record: GameRecord = {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          timestamp: Date.now(),
          boardSize,
          winRule,
          opponent: recordOpponentName,
          aiLevel,
          playerColor,
          winner,
          playerCaptures,
          aiCaptures,
          totalMoves: finalState.moveHistory.length,
          moves: finalState.moveHistory.map((m) => ({ ...m })),
        };
        saveGameRecord(record);
        // ☁️ 同步上传云端，AI 直接读表分析棋路（失败静默降级到本地，不影响对局）
        uploadGameRecord(record);
      }
      // 标记今日流水线第 2 步完成
      onStep2GameComplete?.();
    },
    [
      boardSize,
      handicapCount,
      playerColor,
      activeProfile.name,
      recordOpponentName,
      aiLevel,
      playerAttemptedPass,
      onStep2GameComplete,
      avgThinkSec,
      thinkTimesMs.length,
      ladderState.parentFreeSelect,
      pipelineState?.step1Completed,
      pipelineState?.step2GamesCount,
      clearSmartBrake,
    ]
  );

  // Player Move Handler (两段式温柔降速 + 防自填自家空 + 防中间砌墙短语音提醒)
  const handlePlayerMove = (point: Point) => {
    if (
      boardState.isGameOver ||
      boardState.turn !== playerColor ||
      isAiThinking ||
      isReviewMode ||
      brakeNotice ||
      isSettlingTurn
    ) {
      return;
    }

    // 19 路对弈首手落子时，自动平滑切入全屏大棋盘（纯净视口顶格，无系统黑条）
    if (boardSize === 19 && !isPlayingFullscreen && boardState.moveHistory.length === 0) {
      setIsPlayingFullscreen(true);
    }

    // 落子前检测是否属于“往自己 100% 围死的铁空里自填废子”以及当前是否处于救险状态
    const fillingOwnSafeTerritory = isPureSelfTerritoryFill(boardState, point, playerColor);
    const wasInDanger = Boolean(dangerAlert);

    const res = GoCore.playMove(boardState, point, playerColor);
    if (res.error) {
      SoundEngine.playErrorSound();
      setStatusMessage(`❌ ${res.error}`);
      return;
    }

    // 记录本手思考时长（忽略超过 60 秒的离屏挂机），连环 2 手快于 2.0 秒触发温柔减速
    const elapsed = Date.now() - turnStartAtRef.current;
    if (elapsed > 0 && elapsed < 60000) {
      setThinkTimesMs((prev) => [...prev, elapsed]);
      if (elapsed < 2000) {
        fastStreakRef.current += 1;
        if (fastStreakRef.current >= 2) {
          pendingFastBrakeRef.current = true;
          fastStreakRef.current = 0;
        }
      } else {
        fastStreakRef.current = 0;
      }
    }
    setDangerAlert(null);

    // 若往自家安全绿地毯里自填废子（且没有提子），给出简短大徽章 + 高优语音提醒
    if (fillingOwnSafeTerritory && res.captured.length === 0) {
      selfFillCountRef.current += 1;
      setSelfFillBanner('🚫 这块已经是你的地盘啦');
      if (selfFillTimerRef.current) clearTimeout(selfFillTimerRef.current);
      selfFillTimerRef.current = setTimeout(() => setSelfFillBanner(null), 3800);
      if (res.nextState.moveHistory.length - lastSelfFillVoiceMoveRef.current >= 3) {
        lastSelfFillVoiceMoveRef.current = res.nextState.moveHistory.length;
        SoundEngine.speakCoachAlert('这已经是你的地盘啦，去外面占大角！');
      }
    } else if (
      centerWallAlertsUsedRef.current < 2 &&
      res.nextState.moveHistory.length - lastCenterWallAlertMoveRef.current >= 8 &&
      detectCenterWallHabit(res.nextState, playerColor, {
        capturedCount: res.captured.length,
        wasRescuingAtari: wasInDanger,
      })
    ) {
      // 🏰 抓现行：前 40 手在正中间连续砌围墙，不往角边靠时给一次温柔短语音提醒（整局最多 2 次）
      centerWallAlertsUsedRef.current += 1;
      lastCenterWallAlertMoveRef.current = res.nextState.moveHistory.length;
      setCenterWallBanner('🏰 别在中间砌墙 · 去占大角！');
      if (centerWallTimerRef.current) clearTimeout(centerWallTimerRef.current);
      centerWallTimerRef.current = setTimeout(() => setCenterWallBanner(null), 4000);
      const voiceLine =
        centerWallAlertsUsedRef.current === 1
          ? '别在中间砌墙啦，靠着墙壁占大角，地盘更大哦！'
          : '四个角和边边才是金矿，快去靠墙围地吧！';
      SoundEngine.speakCoachAlert(voiceLine);
    }

    setBoardState(res.nextState);
    setCanUndoTurn(true);

    // Dynamic positive audio & visual reaction
    if (res.captured.length > 0) {
      SoundEngine.playCaptureSound();
      const reactions =
        playStyle === 'kid'
          ? [
              '哎呀！被你吃到子啦，哼，我马上要反击回来！',
              '哇你好厉害！看破我的破绽了，看我下一招！',
              '痛痛痛！这块居然被你抓住了，我要小心咯！',
            ]
          : [
              '哎呀！我的棋子被你吃掉了！这步吃子太漂亮了！',
              '痛痛痛！你居然看穿了我的断点！',
              '好厉害的打吃！我得小心了！',
            ];
      updateAiDialogue(reactions[Math.floor(Math.random() * reactions.length)]);
      setStatusMessage(`你提掉了对方 ${res.captured.length} 颗棋子！`);
    } else {
      SoundEngine.playStoneSound();
      setStatusMessage('落子完成，等待 AI 应对...');
    }

    // Check game over
    if (res.nextState.isGameOver) {
      triggerEndGame(res.nextState);
    }
  };

  // AI Turn Logic
  const stateRef = useRef(boardState);
  stateRef.current = boardState;

  useEffect(() => {
    if (boardState.turn === aiColor && !boardState.isGameOver && !isReviewMode) {
      setIsAiThinking(true);
      const timer = setTimeout(async () => {
        try {
          const current = stateRef.current;
          if (current.turn !== aiColor || current.isGameOver) {
            return;
          }

          // 🏁 若已进入终局边界封口阶段且孩子点了停一手，AI 礼貌同意停一手直接数地盘，绝不拖戏！
          if (current.consecutivePasses > 0 && shouldSuggestEndgamePass(current)) {
            const passed = GoCore.pass(current);
            setBoardState(passed);
            updateAiDialogue('地盘都围好啦，我也停一手，咱们来数地盘看胜负吧！');
            setStatusMessage(`${activeProfile.name} 也停一手，准备中国规则数地盘！`);
            if (passed.isGameOver) {
              triggerEndGame(passed);
            }
            return;
          }

          const decision = await GoAI.getBestMoveDecisionAsync(current, aiColor, {
            sparringLevel: aiLevel,
            isFullGame: true,
            playStyle,
          });
          const aiMove = decision.move;
          const kidMood = decision.kidMood;

          if (aiMove) {
            let effectiveMove = aiMove;
            let res = GoCore.playMove(current, effectiveMove, aiColor);
            // 防卡死安全兜底：若远程/神经引擎返回非法点（如重叠或禁着），立即退回本地战术引擎补一手合法棋
            if (res.error) {
              const fallbackMove = GoAI.getBestMove(current, aiColor, {
                sparringLevel: aiLevel,
                isFullGame: true,
              });
              if (fallbackMove) {
                effectiveMove = fallbackMove;
                res = GoCore.playMove(current, effectiveMove, aiColor);
              }
            }
            if (res.error) {
              // 极端兜底：无合法点时由 AI 停一手，绝不卡死在 AI 回合
              const passed = GoCore.pass(current);
              setBoardState(passed);
              return;
            }
            setBoardState(res.nextState);

            // 🛡️ 双脑协同：仅在开局前 25 手识破投机停一手；中后盘绝不误伤孩子正常收官停手
            if (current.consecutivePasses > 0 && current.moveHistory.length <= 25) {
              const isDragon = aiLevel === 'grandmaster';
              const antiPassText = AiSensei.getAntiPassSpeech(activeProfile.name, isDragon);
              updateAiDialogue(antiPassText);
              setStatusMessage(`🔥 【胜负手打入】${activeProfile.name} 识破停一手，落子于 (${effectiveMove.x + 1}, ${effectiveMove.y + 1}) 强势反扑！`);
            } else if (current.consecutivePasses > 0) {
              SoundEngine.playStoneSound();
              updateAiDialogue('我先补完最后一处边界，觉得围好啦随时再点停一手数地盘哦～');
              setStatusMessage(`${activeProfile.name} 收官补子于 (${effectiveMove.x + 1}, ${effectiveMove.y + 1})`);
            } else if (res.captured.length > 0) {
              SoundEngine.playCaptureSound();
              const capLine =
                playStyle === 'kid'
                  ? getKidMoodDialogue('capture', lastAiDialogueRef.current)
                  : '嘿嘿，我也吃到了一颗棋子，接下来换你反击啦！';
              updateAiDialogue(capLine);
              setStatusMessage(`${activeProfile.name} 提掉了你 ${res.captured.length} 颗棋子！`);
            } else {
              SoundEngine.playStoneSound();
              if (playStyle === 'kid' && kidMood && kidMood !== 'normal') {
                const shouldSpeak =
                  kidMood === 'double_atari' ||
                  kidMood === 'atari' ||
                  kidMood === 'cut' ||
                  kidMood === 'dragon_rescue' ||
                  (kidMood === 'opening' && current.moveHistory.length <= 2) ||
                  (kidMood === 'follow_fight' && Math.random() < 0.42);
                if (shouldSpeak) {
                  updateAiDialogue(getKidMoodDialogue(kidMood, lastAiDialogueRef.current));
                }
              }
              setStatusMessage(`${activeProfile.name} 落子于 (${effectiveMove.x + 1}, ${effectiveMove.y + 1})`);
            }

            if (res.nextState.isGameOver) {
              triggerEndGame(res.nextState);
            } else {
              // 🏁 终局温柔引导：13路/9路边界基本围满时，提醒孩子点「停一手」数地盘，防自填把赢棋填输
              if (shouldSuggestEndgamePass(res.nextState)) {
                setEndgamePassBanner(true);
                if (!endgamePassSpokenRef.current) {
                  endgamePassSpokenRef.current = true;
                  SoundEngine.speakCoachAlert('地盘都围好啦，点绿色按钮看谁赢吧！');
                }
              }

              // AI 落子完成：两段式温柔降速（危急红圈 1.8s 短语音优先；连环 2 手快于 2s 停 2.5s；普通手先轻停 0.8s 看清白棋）
              turnStartAtRef.current = Date.now();
              if (dangerRadarEnabled) {
                const danger = scanPlayerAtariDanger(res.nextState, playerColor);
                setDangerAlert(danger);
                const dangerKey = danger
                  ? danger.points.map((p) => `${p.x},${p.y}`).sort().join('|')
                  : '';
                if (danger && dangerKey !== prevDangerKeyRef.current) {
                  prevDangerKeyRef.current = dangerKey;
                  pendingFastBrakeRef.current = false;
                  triggerSmartBrake(
                    'atari',
                    '🆘 红圈快救！',
                    1800,
                    '红圈快被吃啦，快救它！'
                  );
                } else {
                  prevDangerKeyRef.current = dangerKey;
                  if (pendingFastBrakeRef.current) {
                    pendingFastBrakeRef.current = false;
                    triggerSmartBrake(
                      'fast',
                      '🐢 慢一点 · 先看棋盘',
                      2500,
                      '太快啦，先看一眼棋盘再下！'
                    );
                  } else {
                    triggerSettleBeat(800);
                  }
                }
              } else {
                setDangerAlert(null);
                prevDangerKeyRef.current = '';
                if (pendingFastBrakeRef.current) {
                  pendingFastBrakeRef.current = false;
                  triggerSmartBrake(
                    'fast',
                    '🐢 慢一点 · 先看棋盘',
                    2500,
                    '太快啦，先看一眼棋盘再下！'
                  );
                } else {
                  triggerSettleBeat(800);
                }
              }
            }
          } else {
            // AI 没有合法的非真眼可下之步：按中国规则子空皆地终局处理（让子棋使用 0.5 目贴目）
            const est = GoCore.estimateChineseArea(current);
            const komi = getEffectiveKomi(current.size, handicapCount);
            const myScore = aiColor === 'black' ? est.black : est.white + komi;
            const oppScore = aiColor === 'black' ? est.white + komi : est.black;

            if (myScore < oppScore) {
              // 劣势且全盘单官收尽：体面投子认负！
              const resignMsg = `黑棋大阵坚不可摧，防守滴水不漏！${activeProfile.name} 甘拜下风，投子认负！`;
              updateAiDialogue(resignMsg);
              setStatusMessage(`${activeProfile.name} 投子认负（中盘认输）`);
              const resignedState = GoCore.cloneState(current);
              resignedState.isGameOver = true;
              resignedState.winner = playerColor;
              resignedState.winReason = `对手【${activeProfile.name}】投子认负，中盘胜！`;
              setBoardState(resignedState);
              triggerEndGame(resignedState, resignedState.winReason, 'player');
            } else {
              // 优势且确实已终局：才选择停一手
              const passed = GoCore.pass(current);
              setBoardState(passed);
              updateAiDialogue('棋局大势已定，边界已经分清，我选择停一手！');
              setStatusMessage(`${activeProfile.name} 停一手 (Pass)`);
              if (passed.isGameOver) {
                triggerEndGame(passed);
              }
            }
          }
        } finally {
          setIsAiThinking(false);
        }
      }, 120);

      return () => clearTimeout(timer);
    }
  }, [
    boardState.turn,
    boardState.isGameOver,
    isReviewMode,
    aiColor,
    aiLevel,
    playStyle,
    winRule,
    handicapCount,
    dangerRadarEnabled,
    activeProfile.name,
    playerColor,
    triggerEndGame,
    updateAiDialogue,
    scanPlayerAtariDanger,
    triggerSmartBrake,
    triggerSettleBeat,
  ]);

  // 家长手动结束本局：孩子下到「无棋可下/胜负已分」但没触发自动结算（限时没到点）时，
  // 家长点一下主动按当前比分结算 + 上传棋谱 + 弹结算页。
  const handleManualEnd = () => {
    if (boardState.isGameOver || isReviewMode || boardState.moveHistory.length < 3) return;
    const finalState = GoCore.cloneState(boardState);
    finalState.isGameOver = true;
    triggerEndGame(finalState);
  };

  // Player Pass (标准 101 双 Pass 点目终局)
  const handlePass = () => {
    if (boardState.isGameOver || boardState.turn !== playerColor || isAiThinking || isReviewMode) return;

    setPlayerAttemptedPass(true);
    const next = GoCore.pass(boardState);
    setBoardState(next);
    setCanUndoTurn(true);
    setStatusMessage('你选择停一手 (Pass)，已将宝贵先手让给对手！');
    if (next.isGameOver) {
      triggerEndGame(next);
    }
  };

  // Undo (Take back 2 moves: player + AI) - 每局最多 3 次，每次只能悔 1 次（完整保留让子棋初始黑星位）
  const minUndoMoves = handicapCount > 0 && playerColor === 'black' ? 3 : 2;
  const handleUndo = () => {
    if (
      boardState.moveHistory.length < minUndoMoves ||
      isAiThinking ||
      isReviewMode ||
      undosRemaining <= 0 ||
      !canUndoTurn
    ) {
      return;
    }

    clearSmartBrake();
    let reverted =
      handicapCount > 0
        ? GoCore.createHandicapBoard(boardSize, handicapCount)
        : GoCore.createEmptyBoard(boardSize);
    const moves = boardState.moveHistory.slice(0, -2);
    for (const m of moves) {
      reverted = GoCore.playMove(reverted, { x: m.x, y: m.y }, m.color).nextState;
    }
    setBoardState(reverted);
    setDangerAlert(dangerRadarEnabled ? scanPlayerAtariDanger(reverted, playerColor) : null);

    const nextRemaining = undosRemaining - 1;
    setUndosRemaining(nextRemaining);
    setCanUndoTurn(false); // 每次只能悔一次，重下后才能再悔

    const dialogueText =
      nextRemaining > 0
        ? `没关系，悔棋重来！本局还剩 ${nextRemaining} 次悔棋机会，看清气数再下！`
        : '没关系，悔棋重来！这是本局最后一次悔棋机会啦，接下来要仔细思考哦！';
    updateAiDialogue(dialogueText);
    setStatusMessage(`已悔棋回上一个回合 (本局还剩 ${nextRemaining} 次悔棋机会)`);
  };

  // 结算弹窗点击「再来一局」时，如果闯关模式下已晋级或护航退阶，自动按最新关卡参数开新局
  const handlePlayAgainFromSettlement = useCallback(() => {
    if (!ladderState.parentFreeSelect) {
      const st = getStageByIndex(ladderState.stageIndex);
      startNewGame(st.boardSize, 'black', st.aiLevel, st.handicap);
    } else {
      startNewGame(boardSize, playerColor, aiLevel, handicapCount);
    }
  }, [ladderState.parentFreeSelect, ladderState.stageIndex, boardSize, playerColor, aiLevel, handicapCount, startNewGame]);

  // Calculate live territory & energy bar (中国规则子空皆地 + 让子棋自动贴 0.5 目)
  const myCaptures = playerColor === 'black' ? boardState.captures.black : boardState.captures.white;
  const oppCaptures = playerColor === 'black' ? boardState.captures.white : boardState.captures.black;

  const territory = GoCore.estimateChineseArea(boardState);
  const komi = getEffectiveKomi(boardSize, handicapCount);
  const blackScore = territory.black;
  const whiteScore = territory.white + komi;
  const totalScore = blackScore + whiteScore || 1;
  const blackPercent = Math.min(95, Math.max(5, Math.round((blackScore / totalScore) * 100)));
  const whitePercent = 100 - blackPercent;

  // =========================================================================
  // VIEW MODE A: 19路全屏沉浸对弈界面 (针对小米平板 6 Pro 深度定制，纯净视口顶格)
  // =========================================================================
  if (isPlayingFullscreen && boardSize === 19) {
    return (
      <div className="fixed inset-0 z-50 bg-[#F4EEE1] flex flex-col md:flex-row items-stretch justify-between p-1 sm:p-2 select-none overflow-hidden">
        {/* 1. LEFT WING: OPPONENT (WHITE/AI) & RETURN BUTTON & LIVE SPEECH */}
        <div className="w-full md:w-44 lg:w-48 xl:w-56 h-auto md:h-full flex flex-row md:flex-col justify-between items-center md:items-stretch gap-1.5 p-2 bg-white/95 rounded-2xl border-2 border-amber-300 shadow-md shrink-0">
          {/* Top Section */}
          <div className="flex flex-col gap-2 w-full">
            <button
              onClick={() => {
                if (boardState.moveHistory.length > 2 && !boardState.isGameOver) {
                  setShowExitConfirm(true);
                } else {
                  setIsPlayingFullscreen(false);
                }
              }}
              className="self-start flex items-center gap-1.5 px-3 py-1.5 text-xs font-black text-amber-900 bg-amber-100 hover:bg-amber-200 rounded-xl border border-amber-300 transition active:scale-95 shadow-xs cursor-pointer"
              title="退出全屏实战，返回常规视窗"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>退出全屏</span>
            </button>

            {/* Opponent Profile */}
            <div className="flex items-center md:flex-col md:items-center gap-2 pt-1">
              <div className="w-12 h-12 md:w-16 md:h-16 rounded-2xl bg-gradient-to-br from-amber-100 to-yellow-200 border-2 border-amber-400 flex items-center justify-center text-3xl md:text-4xl shadow-inner shrink-0">
                {displayAvatar}
              </div>
              <div className="text-left md:text-center min-w-0">
                <h3 className="font-black text-amber-950 text-sm md:text-base font-cartoon truncate">
                  {activeProfile.name}
                </h3>
                <span className="inline-block text-[10px] font-bold text-amber-800 bg-amber-100 px-2 py-0.5 rounded-full mt-0.5">
                  {activeProfile.rank}
                </span>
                <span
                  className={`block text-[9px] font-black px-1.5 py-0.5 rounded-md mt-0.5 ${
                    playStyle === 'kid'
                      ? 'text-rose-800 bg-rose-100 border border-rose-200'
                      : 'text-slate-700 bg-slate-100 border border-slate-200'
                  }`}
                >
                  {playStyle === 'kid' ? '🧒 同龄小朋友棋风' : '🤖 冷静对标棋风'}
                </span>
                {isPcConnected && (
                  <span className="block text-[9px] font-bold text-emerald-700 bg-emerald-100/90 px-1.5 py-0.5 rounded-md mt-0.5">
                    {isAndroidApp ? '⚡ 平板离线算力' : '⚡ PC满血算力'}
                  </span>
                )}
              </div>
            </div>

            {/* AI Territory & Capture Scoreboard */}
            <div className="bg-amber-50/90 p-2 md:p-2.5 rounded-xl border border-amber-200 flex flex-col gap-1 mt-1">
              <div className="flex items-center justify-between text-xs font-bold text-gray-800">
                <span className="flex items-center gap-1">
                  <span className={`w-3 h-3 rounded-full ${aiColor === 'black' ? 'bg-black border border-gray-700' : 'bg-white border border-gray-400'} inline-block shrink-0`} />
                  <span>AI 占地</span>
                </span>
                <span className="text-sm md:text-base font-black text-orange-700 font-cartoon">
                  {aiColor === 'black' ? blackScore : whiteScore.toFixed(1)} <span className="text-[10px] text-gray-500 font-normal">目</span>
                </span>
              </div>
              <div className="flex items-center justify-between text-[11px] font-bold text-amber-900 mt-0.5 pt-0.5 border-t border-amber-200/60">
                <span>提吃对手:</span>
                <span className="font-cartoon text-xs text-amber-950 font-black">{oppCaptures} 子</span>
              </div>
            </div>
          </div>

          {/* Bottom Section: Speech bubble */}
          <div className="hidden md:block w-full bg-amber-50/90 p-2.5 rounded-xl border border-amber-200 text-xs font-bold text-amber-950 relative">
            <div className="absolute -top-1.5 left-6 w-3 h-3 bg-amber-50 border-t border-l border-amber-200 transform rotate-45"></div>
            {isAiThinking ? (
              <span className="text-amber-600 flex items-center gap-1.5 animate-pulse">
                <span>💭 正在深度推演局势...</span>
              </span>
            ) : (
              <span className="line-clamp-3 leading-relaxed">“{aiDialogue}”</span>
            )}
          </div>
        </div>

        {/* 2. CENTER: MAXIMIZED 19-BOARD (100% HEIGHT, IMMERSIVE) */}
        <div className="flex-1 h-full min-h-0 min-w-0 flex items-center justify-center p-0.5 overflow-hidden relative">
          {/* Floating Review Controller when in Replay Mode */}
          {isReviewMode && (
            <div className="absolute top-2 z-30 flex items-center gap-1 sm:gap-2 bg-white/95 backdrop-blur-md px-3 py-1.5 rounded-2xl shadow-xl border-2 border-amber-400 text-amber-950 animate-pop-in">
              <span className="text-xs font-black bg-amber-100 px-2 py-0.5 rounded-lg text-amber-900 font-cartoon">
                📖 棋盘复盘
              </span>
              <button
                onClick={() => {
                  setReviewStep(0);
                  SoundEngine.playStoneSound();
                }}
                disabled={reviewStep === 0}
                className="p-1 rounded-lg bg-amber-100 hover:bg-amber-200 disabled:opacity-40 text-amber-900 transition cursor-pointer"
                title="首手"
              >
                <ChevronsLeft className="w-4 h-4" />
              </button>
              <button
                onClick={() => {
                  setReviewStep((s) => Math.max(0, s - 1));
                  SoundEngine.playStoneSound();
                }}
                disabled={reviewStep === 0}
                className="p-1 rounded-lg bg-amber-100 hover:bg-amber-200 disabled:opacity-40 text-amber-900 transition cursor-pointer"
                title="上一手"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="text-xs font-black min-w-16 text-center">
                第 {reviewStep} / {boardState.moveHistory.length} 手
              </span>
              <button
                onClick={() => {
                  setReviewStep((s) => Math.min(boardState.moveHistory.length, s + 1));
                  SoundEngine.playStoneSound();
                }}
                disabled={reviewStep === boardState.moveHistory.length}
                className="p-1 rounded-lg bg-amber-100 hover:bg-amber-200 disabled:opacity-40 text-amber-900 transition cursor-pointer"
                title="下一手"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
              <button
                onClick={() => {
                  setReviewStep(boardState.moveHistory.length);
                  SoundEngine.playStoneSound();
                }}
                disabled={reviewStep === boardState.moveHistory.length}
                className="p-1 rounded-lg bg-amber-100 hover:bg-amber-200 disabled:opacity-40 text-amber-900 transition cursor-pointer"
                title="末手"
              >
                <ChevronsRight className="w-4 h-4" />
              </button>
              <button
                onClick={() => setIsReviewMode(false)}
                className="flex items-center gap-0.5 ml-1 sm:ml-2 px-2 py-0.5 bg-red-100 hover:bg-red-200 text-red-900 text-xs font-bold rounded-lg border border-red-300 transition cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                <span>退出复盘</span>
              </button>
            </div>
          )}

          {/* 🦅 极简大图标提示（幼儿一眼看懂 + 短语音优先播报，全屏模式） */}
          {brakeNotice && !isReviewMode && !boardState.isGameOver ? (
            <div
              className={`absolute top-2 left-1/2 -translate-x-1/2 z-30 flex items-center gap-2 px-5 py-2 rounded-full shadow-xl border-2 text-sm sm:text-base font-black pointer-events-none animate-pulse ${
                brakeNotice.reason === 'atari'
                  ? 'bg-red-600/95 text-white border-yellow-300'
                  : 'bg-amber-500/95 text-white border-yellow-200'
              }`}
            >
              <span>{brakeNotice.message}</span>
            </div>
          ) : dangerRadarEnabled && dangerAlert && !isReviewMode && !boardState.isGameOver ? (
            <div className="absolute top-2 left-1/2 -translate-x-1/2 z-30 flex items-center gap-2 bg-red-600/95 text-white px-5 py-1.5 rounded-full shadow-lg border-2 border-yellow-300 text-sm sm:text-base font-black pointer-events-none animate-pulse">
              <span>🆘 红圈快救！</span>
            </div>
          ) : centerWallBanner && !isReviewMode && !boardState.isGameOver ? (
            <div className="absolute top-2 left-1/2 -translate-x-1/2 z-30 flex items-center gap-2 bg-indigo-600/95 text-white px-5 py-1.5 rounded-full shadow-xl border-2 border-yellow-300 text-sm sm:text-base font-black pointer-events-none">
              <span>{centerWallBanner}</span>
            </div>
          ) : selfFillBanner && !isReviewMode && !boardState.isGameOver ? (
            <div className="absolute top-2 left-1/2 -translate-x-1/2 z-30 flex items-center gap-2 bg-amber-600/95 text-white px-5 py-1.5 rounded-full shadow-lg border-2 border-yellow-200 text-sm sm:text-base font-black pointer-events-none">
              <span>{selfFillBanner}</span>
            </div>
          ) : endgamePassBanner && !isReviewMode && !boardState.isGameOver ? (
            <div className="absolute top-2 left-1/2 -translate-x-1/2 z-30 flex items-center gap-2.5 bg-emerald-600/95 text-white px-4 py-1.5 rounded-full shadow-xl border-2 border-yellow-300 text-sm font-black">
              <span>🏁 围好啦！</span>
              <button
                onClick={handlePass}
                className="px-3 py-1 rounded-full bg-yellow-300 hover:bg-yellow-200 text-emerald-950 font-black text-xs shadow cursor-pointer active:scale-95"
              >
                停一手看谁赢
              </button>
            </div>
          ) : null}

          <GoBoard
            state={isReviewMode ? reviewState : boardState}
            onPlayMove={handlePlayerMove}
            onIllegalMove={(reason) => {
              setStatusMessage(`❌ ${reason}`);
              if (reason.includes('打劫')) {
                updateAiDialogue('此处正在打劫中 🔒，刚被吃不能立刻回提，请先在别处落子（找劫材）哦！');
              } else if (reason.includes('自杀')) {
                updateAiDialogue('这里落子没有气，属于自杀禁着点，不能下在这里哦！');
              }
            }}
            disabled={isReviewMode || boardState.turn !== playerColor || isAiThinking || boardState.isGameOver || Boolean(brakeNotice) || isSettlingTurn}
            showCoordinates={showCoordinates}
            showLibertiesHelper={showLiberties && !isReviewMode}
            showTerritoryHeatmap={showTerritoryHeatmap && !isReviewMode}
            dangerPoints={dangerRadarEnabled && dangerAlert && !isReviewMode ? dangerAlert.points : []}
            isImmersiveFullscreen={true}
          />
        </div>

        {/* 3. RIGHT WING: PLAYER SCOREBOARD & ERGONOMIC TOUCH CONTROLS */}
        <div className="w-full md:w-44 lg:w-48 xl:w-56 h-auto md:h-full flex flex-row md:flex-col justify-between items-center md:items-stretch gap-1.5 p-2 bg-white/95 rounded-2xl border-2 border-amber-300 shadow-md shrink-0">
          {/* Top Section */}
          <div className="flex flex-col gap-2 w-full">
            <div className="bg-gradient-to-r from-yellow-100 to-amber-100 px-2.5 py-1.5 rounded-xl border border-amber-300 text-center">
              <span className="text-[11px] font-black text-amber-950 font-cartoon flex items-center justify-center gap-1">
                <Trophy className="w-3.5 h-3.5 text-amber-700" />
                <span>19路公开赛点目标准</span>
              </span>
              <p className="text-[9.5px] font-bold text-amber-800 mt-0.5">
                {handicapCount > 0 ? `让 ${handicapCount} 子 · 黑贴 0.5 目` : '黑贴 3又3/4子 (7.5目)'}
              </p>
            </div>

            {/* Player Territory & Capture Scoreboard */}
            <div className="bg-emerald-50/90 p-2 md:p-2.5 rounded-xl border border-emerald-200 flex flex-col gap-1">
              <div className="flex items-center justify-between text-xs font-bold text-gray-800">
                <span className="flex items-center gap-1">
                  <span className={`w-3 h-3 rounded-full ${playerColor === 'black' ? 'bg-black border border-gray-700' : 'bg-white border border-gray-400'} inline-block shrink-0`} />
                  <span>你已占地</span>
                </span>
                <span className="text-sm md:text-base font-black text-emerald-700 font-cartoon">
                  {playerColor === 'black' ? blackScore : whiteScore.toFixed(1)} <span className="text-[10px] text-gray-500 font-normal">目</span>
                </span>
              </div>
              <div className="flex items-center justify-between text-[11px] font-bold text-emerald-900 mt-0.5 pt-0.5 border-t border-emerald-200/60">
                <span>提吃对手:</span>
                <span className="font-cartoon text-xs text-emerald-950 font-black">{myCaptures} 子</span>
              </div>
            </div>

            {/* Live Territory Ratio Bar */}
            <div className="bg-amber-50/90 p-1.5 rounded-xl border border-amber-200 flex flex-col gap-1">
              <div className="flex items-center justify-between text-[10px] font-black text-amber-950">
                <span>黑: {blackScore}目</span>
                <span className="text-amber-800 font-cartoon text-[9.5px]">实时地盘占比</span>
                <span>白: {whiteScore.toFixed(1)}目</span>
              </div>
              <div className="w-full h-1.5 bg-gray-300 rounded-full overflow-hidden flex border border-amber-300">
                <div style={{ width: `${blackPercent}%` }} className="h-full bg-gray-900 transition-all duration-500" />
                <div style={{ width: `${whitePercent}%` }} className="h-full bg-gray-100 transition-all duration-500" />
              </div>
            </div>
          </div>

          {/* Bottom Section: Tactile Touch Controls */}
          <div className="flex flex-col gap-1.5 w-full pt-1">
            <button
              onClick={handleUndo}
              disabled={
                boardState.moveHistory.length < minUndoMoves ||
                isAiThinking ||
                isReviewMode ||
                undosRemaining <= 0 ||
                !canUndoTurn
              }
              className="w-full py-2.5 px-2 bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-600 hover:to-teal-700 disabled:opacity-40 text-white font-black rounded-xl text-xs md:text-sm shadow-md transition active:scale-95 flex items-center justify-center gap-1.5 cursor-pointer"
              title={
                undosRemaining <= 0
                  ? '本局 3 次悔棋机会已用完'
                  : !canUndoTurn && boardState.moveHistory.length >= 2
                  ? '每次只能悔棋一次，请重新落子'
                  : `悔棋一步（本局剩 ${undosRemaining} 次）`
              }
            >
              <Undo2 className="w-4 h-4" />
              <span>悔一步棋 ({undosRemaining}/3)</span>
            </button>

            <button
              onClick={handlePass}
              disabled={boardState.turn !== playerColor || isAiThinking || isReviewMode}
              className="w-full py-2 px-2 bg-white hover:bg-amber-50 disabled:opacity-40 text-amber-900 font-bold rounded-xl border border-amber-300 text-xs shadow-xs transition active:scale-95 flex items-center justify-center gap-1.5 cursor-pointer"
              title="放弃本手（停一手）"
            >
              <CheckCircle2 className="w-3.5 h-3.5 text-amber-700" />
              <span>停一手 (Pass)</span>
            </button>

            <div className="grid grid-cols-2 gap-1">
              <button
                onClick={() => {
                  const next = !showTerritoryHeatmap;
                  setShowTerritoryHeatmap(next);
                  if (next) {
                    SoundEngine.playSuccessSound();
                    updateAiDialogue('地盘视界已开启！绿区是你的大本营，橙区是我的地盘哦！');
                  }
                }}
                disabled={isReviewMode}
                className={`py-1.5 px-1 font-bold rounded-xl border text-[11px] shadow-xs transition active:scale-95 flex items-center justify-center gap-1 cursor-pointer ${
                  showTerritoryHeatmap
                    ? 'bg-gradient-to-r from-emerald-500 to-teal-500 text-white border-emerald-600'
                    : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-50'
                }`}
              >
                <Map className="w-3.5 h-3.5" />
                <span>看地盘</span>
              </button>

              <button
                onClick={() => setShowLiberties(!showLiberties)}
                disabled={isReviewMode}
                className={`py-1.5 px-1 font-bold rounded-xl border text-[11px] shadow-xs transition active:scale-95 flex items-center justify-center gap-1 cursor-pointer ${
                  showLiberties
                    ? 'bg-emerald-500 text-white border-emerald-600'
                    : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-50'
                }`}
              >
                <Eye className="w-3.5 h-3.5" />
                <span>数气点</span>
              </button>
            </div>

            <button
              onClick={handleManualEnd}
              disabled={boardState.isGameOver || isReviewMode || boardState.moveHistory.length < 3}
              className="w-full py-2 px-2 bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 disabled:opacity-40 text-white font-black rounded-xl text-xs shadow-xs transition active:scale-95 flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>结束本局 · 记录棋谱</span>
            </button>

            <button
              onClick={() => setIsPlayingFullscreen(false)}
              className="text-[11px] text-gray-500 hover:text-gray-800 font-bold flex items-center justify-center gap-1 py-0.5 transition cursor-pointer"
              title="退出全屏，返回普通视窗"
            >
              <Minimize2 className="w-3 h-3" />
              <span>缩小窗口</span>
            </button>
          </div>
        </div>

        {/* Exit Confirmation Modal */}
        {showExitConfirm && (
          <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-pop-in">
            <div className="bg-gradient-to-b from-amber-50 to-orange-100 rounded-3xl p-5 max-w-xs w-full text-center shadow-2xl border-4 border-amber-400">
              <div className="text-3xl mb-1">🏁</div>
              <h3 className="text-lg font-black text-amber-950 font-cartoon">
                退出全屏实战？
              </h3>
              <p className="text-xs text-amber-900 mt-2 font-bold leading-relaxed">
                当前对局进度将完好保留，切回普通视窗模式继续下棋～
              </p>
              <div className="grid grid-cols-2 gap-2 mt-4">
                <button
                  onClick={() => setShowExitConfirm(false)}
                  className="py-2.5 px-3 bg-white hover:bg-amber-100 text-amber-900 font-black rounded-xl border border-amber-300 text-xs shadow-sm transition active:scale-95 cursor-pointer"
                >
                  继续全屏
                </button>
                <button
                  onClick={() => {
                    setShowExitConfirm(false);
                    setIsPlayingFullscreen(false);
                  }}
                  className="py-2.5 px-3 bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 text-white font-black rounded-xl text-xs shadow-md transition active:scale-95 cursor-pointer"
                >
                  切回普通视窗
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Settlement Modal */}
        <SparringSettlementModal
          isOpen={isSettlementOpen}
          data={settlementData}
          onPlayAgain={handlePlayAgainFromSettlement}
          onCloseReview={() => {
            setIsSettlementOpen(false);
            setIsReviewMode(true);
            setReviewStep(boardState.moveHistory.length);
          }}
          onBackToMap={() => {
            setIsSettlementOpen(false);
            setIsPlayingFullscreen(false);
          }}
        />

        {/* Restart Confirmation Modal */}
        {isRestartConfirmOpen && (
          <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 animate-pop-in select-none">
            <div className="bg-gradient-to-b from-amber-50 to-orange-100 rounded-3xl p-5 sm:p-6 max-w-sm w-full text-center shadow-2xl border-4 border-yellow-400 relative flex flex-col gap-3">
              <div className="w-12 h-12 rounded-full bg-amber-200 text-amber-800 flex items-center justify-center text-2xl mx-auto shadow-inner border border-amber-300">
                ⚠️
              </div>
              <div>
                <h3 className="text-lg sm:text-xl font-black text-amber-950 font-cartoon">
                  正在激战中，确定重开吗？
                </h3>
                <p className="text-xs font-bold text-amber-900 mt-2 leading-relaxed bg-amber-100/80 p-3 rounded-2xl border border-amber-300">
                  当前对局已经下了 <span className="text-red-600 font-black">{boardState.moveHistory.length}</span> 手，双方地盘正在激烈争夺中！<br />
                  重新开局将清空当前棋盘。
                </p>
              </div>
              <div className="flex flex-col gap-2 mt-1">
                <button
                  onClick={() => setIsRestartConfirmOpen(false)}
                  className="w-full py-3 px-4 bg-gradient-to-r from-emerald-500 to-green-600 hover:from-emerald-600 hover:to-green-700 text-white font-black rounded-2xl shadow-md text-sm active:scale-95 transition flex items-center justify-center gap-1.5 font-cartoon cursor-pointer"
                >
                  <span>🟢 继续这盘棋（不要重开）</span>
                </button>
                <button
                  onClick={() => {
                    setIsRestartConfirmOpen(false);
                    startNewGame();
                  }}
                  className="w-full py-2 px-3 bg-white hover:bg-gray-100 text-gray-600 font-bold rounded-xl border border-gray-300 text-xs active:scale-95 transition cursor-pointer"
                >
                  <span>确定清空并重新开始</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="w-full h-full flex flex-col md:flex-row items-stretch justify-between gap-1.5 sm:gap-2 p-1 sm:p-1.5 select-none overflow-hidden">
      {/* 1. LEFT/CENTER: FULL-HEIGHT GO BOARD (ZERO top/bottom distractions, maximum scaling) */}
      <div className="flex-1 h-full min-h-0 min-w-0 flex flex-col items-center justify-center overflow-hidden relative">
        {/* Floating Review Controller when in Replay Mode (建议 3) */}
        {isReviewMode && (
          <div className="absolute top-2 z-30 flex items-center gap-1 sm:gap-2 bg-white/95 backdrop-blur-md px-3 py-1.5 rounded-2xl shadow-xl border-2 border-amber-400 text-amber-950 animate-pop-in">
            <span className="text-xs font-black bg-amber-100 px-2 py-0.5 rounded-lg text-amber-900 font-cartoon">
              📖 棋盘复盘
            </span>
            <button
              onClick={() => {
                setReviewStep(0);
                SoundEngine.playStoneSound();
              }}
              disabled={reviewStep === 0}
              className="p-1 rounded-lg bg-amber-100 hover:bg-amber-200 disabled:opacity-40 text-amber-900 transition"
              title="首手"
            >
              <ChevronsLeft className="w-4 h-4" />
            </button>
            <button
              onClick={() => {
                setReviewStep((s) => Math.max(0, s - 1));
                SoundEngine.playStoneSound();
              }}
              disabled={reviewStep === 0}
              className="p-1 rounded-lg bg-amber-100 hover:bg-amber-200 disabled:opacity-40 text-amber-900 transition"
              title="上一手"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span className="text-xs font-black min-w-16 text-center">
              第 {reviewStep} / {boardState.moveHistory.length} 手
            </span>
            <button
              onClick={() => {
                setReviewStep((s) => Math.min(boardState.moveHistory.length, s + 1));
                SoundEngine.playStoneSound();
              }}
              disabled={reviewStep === boardState.moveHistory.length}
              className="p-1 rounded-lg bg-amber-100 hover:bg-amber-200 disabled:opacity-40 text-amber-900 transition"
              title="下一手"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
            <button
              onClick={() => {
                setReviewStep(boardState.moveHistory.length);
                SoundEngine.playStoneSound();
              }}
              disabled={reviewStep === boardState.moveHistory.length}
              className="p-1 rounded-lg bg-amber-100 hover:bg-amber-200 disabled:opacity-40 text-amber-900 transition"
              title="末手"
            >
              <ChevronsRight className="w-4 h-4" />
            </button>
            <button
              onClick={() => setIsReviewMode(false)}
              className="flex items-center gap-0.5 ml-1 sm:ml-2 px-2 py-0.5 bg-red-100 hover:bg-red-200 text-red-900 text-xs font-bold rounded-lg border border-red-300 transition"
            >
              <X className="w-3.5 h-3.5" />
              <span>退出复盘</span>
            </button>
          </div>
        )}

        {/* Floating 19-Board Fullscreen Button in windowed mode */}
        {boardSize === 19 && !isReviewMode && (
          <button
            onClick={() => {
              setIsPlayingFullscreen(true);
              SoundEngine.speakText('已开启19路全屏沉浸对弈！');
            }}
            className="absolute top-2 right-2 z-20 flex items-center gap-1 bg-amber-500 hover:bg-amber-600 text-white px-2.5 py-1 rounded-xl text-xs font-black shadow-md border border-amber-300 transition active:scale-95 cursor-pointer"
            title="切换为平板全屏沉浸大棋盘"
          >
            <Maximize2 className="w-3.5 h-3.5" />
            <span>全屏大棋盘</span>
          </button>
        )}

        {/* 🦅 极简大图标提示（幼儿一眼看懂 + 短语音优先播报，窗口模式） */}
        {brakeNotice && !isReviewMode && !boardState.isGameOver ? (
          <div
            className={`absolute top-2 left-1/2 -translate-x-1/2 z-30 flex items-center gap-2 px-5 py-2 rounded-full shadow-xl border-2 text-sm sm:text-base font-black pointer-events-none animate-pulse ${
              brakeNotice.reason === 'atari'
                ? 'bg-red-600/95 text-white border-yellow-300'
                : 'bg-amber-500/95 text-white border-yellow-200'
            }`}
          >
            <span>{brakeNotice.message}</span>
          </div>
        ) : dangerRadarEnabled && dangerAlert && !isReviewMode && !boardState.isGameOver ? (
          <div className="absolute top-2 left-1/2 -translate-x-1/2 z-30 flex items-center gap-2 bg-red-600/95 text-white px-5 py-1.5 rounded-full shadow-lg border-2 border-yellow-300 text-sm sm:text-base font-black pointer-events-none animate-pulse">
            <span>🆘 红圈快救！</span>
          </div>
        ) : centerWallBanner && !isReviewMode && !boardState.isGameOver ? (
          <div className="absolute top-2 left-1/2 -translate-x-1/2 z-30 flex items-center gap-2 bg-indigo-600/95 text-white px-5 py-1.5 rounded-full shadow-xl border-2 border-yellow-300 text-sm sm:text-base font-black pointer-events-none">
            <span>{centerWallBanner}</span>
          </div>
        ) : selfFillBanner && !isReviewMode && !boardState.isGameOver ? (
          <div className="absolute top-2 left-1/2 -translate-x-1/2 z-30 flex items-center gap-2 bg-amber-600/95 text-white px-5 py-1.5 rounded-full shadow-lg border-2 border-yellow-200 text-sm sm:text-base font-black pointer-events-none">
            <span>{selfFillBanner}</span>
          </div>
        ) : endgamePassBanner && !isReviewMode && !boardState.isGameOver ? (
          <div className="absolute top-2 left-1/2 -translate-x-1/2 z-30 flex items-center gap-2.5 bg-emerald-600/95 text-white px-4 py-1.5 rounded-full shadow-xl border-2 border-yellow-300 text-sm font-black">
            <span>🏁 围好啦！</span>
            <button
              onClick={handlePass}
              className="px-3 py-1 rounded-full bg-yellow-300 hover:bg-yellow-200 text-emerald-950 font-black text-xs shadow cursor-pointer active:scale-95"
            >
              停一手看谁赢
            </button>
          </div>
        ) : null}

        <GoBoard
          state={isReviewMode ? reviewState : boardState}
          onPlayMove={handlePlayerMove}
          onIllegalMove={(reason) => {
            setStatusMessage(`❌ ${reason}`);
            if (reason.includes('打劫')) {
              updateAiDialogue('此处正在打劫中 🔒，刚被吃不能立刻回提，请先在别处落子（找劫材）哦！');
            } else if (reason.includes('自杀')) {
              updateAiDialogue('这里落子没有气，属于自杀禁着点，不能下在这里哦！');
            }
          }}
          disabled={isReviewMode || boardState.turn !== playerColor || isAiThinking || boardState.isGameOver || Boolean(brakeNotice) || isSettlingTurn}
          showCoordinates={showCoordinates}
          showLibertiesHelper={showLiberties && !isReviewMode}
          showTerritoryHeatmap={showTerritoryHeatmap && !isReviewMode}
          dangerPoints={dangerRadarEnabled && dangerAlert && !isReviewMode ? dangerAlert.points : []}
        />
      </div>

      {/* 2. RIGHT SIDEBAR: ALL STATS, CAPTURE FEEDBACK & OPTIONS */}
      <div className="w-full md:w-80 lg:w-84 xl:w-88 h-full flex flex-col justify-start gap-1.5 sm:gap-2 overflow-y-auto pr-0.5 shrink-0">
        {/* 19-Board Fullscreen CTA Button in right sidebar */}
        {boardSize === 19 && (
          <button
            onClick={() => {
              setIsPlayingFullscreen(true);
              SoundEngine.speakText('已开启19路全屏沉浸对弈！');
            }}
            className="w-full py-2.5 px-3 bg-gradient-to-r from-emerald-500 via-teal-500 to-green-600 hover:from-emerald-600 hover:to-teal-700 text-white font-black text-xs sm:text-sm rounded-xl shadow-md border border-emerald-300 transition-all active:scale-95 flex items-center justify-center gap-1.5 cursor-pointer animate-bounce-short shrink-0"
          >
            <Swords className="w-4 h-4 text-yellow-200" />
            <span>⚔️ 开启19路全屏实战 · 顶天立地 🏆</span>
          </button>
        )}

        {/* 今日标准课表状态条（6 道热身题 + 1 至 2 盘 13 路认真棋） */}
        {pipelineState && (
          <div
            className={`rounded-xl px-2.5 py-1.5 border text-xs font-black flex items-center justify-between gap-2 shrink-0 ${
              pipelineState.step1Completed && pipelineState.step2Completed
                ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                : pipelineState.step1Completed
                ? 'bg-yellow-50 border-yellow-400 text-amber-950'
                : 'bg-amber-50/90 border-amber-200 text-amber-900'
            }`}
          >
            <span className="truncate">
              {pipelineState.step1Completed && pipelineState.step2Completed
                ? `🏅 今日围棋小勇士已通关！（热身 6 题 ✅ · 认真棋 ${pipelineState.step2GamesCount}/2 盘）`
                : pipelineState.step1Completed
                ? `📍 今日课表：热身 6 题 ✅ · 认真下完 1 至 2 盘即拿小勇士勋章！`
                : `💡 今日课表：先做 6 道围地热身题 + 1 至 2 盘 13 路认真棋`}
            </span>
            {onGoToDaily && (
              <button
                onClick={onGoToDaily}
                className="px-2 py-0.5 rounded-lg bg-white hover:bg-amber-100 border border-amber-300 text-amber-900 text-[11px] font-black shrink-0 transition active:scale-95"
              >
                {pipelineState.step1Completed ? '看打卡总结' : '去热身 6 题'}
              </button>
            )}
          </div>
        )}

        {/* Top: 闯关天梯锁定卡片（默认锁死防乱点；家长可在左上角版本号后台开放自由选级） */}
        <div className="bg-white/95 rounded-2xl p-1.5 sm:p-2 border-2 border-amber-300 shadow-xs flex flex-col gap-1.5 shrink-0">
          <div className="flex items-center justify-between px-0.5">
            <span className="text-xs font-black text-amber-950 font-cartoon flex items-center gap-1">
              {ladderState.parentFreeSelect ? (
                <span>🥋 自由选级模式（家长已解锁）</span>
              ) : (
                <>
                  <Trophy className="w-3.5 h-3.5 text-amber-600" />
                  <span>20K 至 15K 闯关天梯</span>
                </>
              )}
            </span>
            <div className="flex items-center gap-1.5">
              {isPcConnected ? (
                <span
                  className="text-[9px] font-bold text-emerald-800 bg-emerald-100/90 border border-emerald-300 px-1.5 py-0.5 rounded-full flex items-center gap-1 shadow-2xs"
                  title={
                    isAndroidApp
                      ? '已启用平板本地 ARM64 KataGo Human-SL 纯离线引擎'
                      : '已直连局域网 PC 满血 KataGo Human-SL 算力 (192.168.10.135:8765)'
                  }
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></span>
                  <span>{isAndroidApp ? '平板离线算力' : 'PC满血算力'}</span>
                </span>
              ) : (
                <span
                  className="text-[9px] font-bold text-amber-800/80 bg-amber-100/70 border border-amber-200 px-1.5 py-0.5 rounded-full flex items-center gap-1"
                  title="移动端单机模式（内置启发式引擎与轻量神经策略）"
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-amber-400"></span>
                  <span>单机模式</span>
                </span>
              )}
            </div>
          </div>

          {!ladderState.parentFreeSelect ? (
            <div className="bg-gradient-to-br from-amber-50 via-yellow-50 to-orange-50 rounded-xl p-2 border border-amber-300 flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-1.5">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="text-xl leading-none shrink-0">{currentStage.avatar}</span>
                  <div className="min-w-0">
                    <div className="text-xs font-black text-amber-950 font-cartoon truncate">
                      {currentStage.shortLabel}
                    </div>
                    <div className="text-[10px] font-bold text-amber-800 truncate">
                      {currentStage.handicap > 0
                        ? `黑受让 ${currentStage.handicap} 子 · 贴 0.5 目`
                        : '13 路分先对决 · 贴 5.5 目'}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-0.5 bg-white/90 px-2 py-1 rounded-lg border border-amber-300 shrink-0">
                  {Array.from({ length: Math.min(currentStage.winsToAdvance, 3) }).map((_, i) => (
                    <span
                      key={i}
                      className={`text-sm leading-none ${
                        i < ladderState.stageWins ? 'text-yellow-500' : 'text-gray-300'
                      }`}
                    >
                      ★
                    </span>
                  ))}
                  <span className="text-[10px] font-black text-amber-900 ml-1">
                    {ladderState.stageWins}/{currentStage.winsToAdvance}
                  </span>
                </div>
              </div>

              <div className="text-[10px] font-bold text-amber-900 leading-snug bg-white/70 px-2 py-1 rounded-lg border border-amber-200/80">
                {currentStage.goalHint}
              </div>

              {nextStage && (
                <div className="flex items-center justify-between text-[10px] font-bold text-amber-700 px-1">
                  <span className="flex items-center gap-1 truncate">
                    <Lock className="w-3 h-3 text-amber-500 shrink-0" />
                    <span className="truncate">下一关锁定：{nextStage.shortLabel}</span>
                  </span>
                  <span className="text-[9.5px] text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200 shrink-0">
                    赢满 {currentStage.winsToAdvance} 盘解锁
                  </span>
                </div>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-5 gap-1">
              {SPARRING_PROFILES.map((p) => {
                const isSelected = p.id === aiLevel;
                return (
                  <button
                    key={p.id}
                    onClick={() => handleSelectLevel(p.id)}
                    className={`flex flex-col items-center justify-center py-1 px-0.5 rounded-xl font-bold transition-all cursor-pointer active:scale-95 ${
                      isSelected
                        ? p.id === 'grandmaster'
                          ? 'bg-gradient-to-r from-purple-600 via-indigo-600 to-amber-500 text-white shadow-md scale-[1.02] ring-2 ring-yellow-400'
                          : p.id === 'master'
                          ? 'bg-gradient-to-r from-teal-600 to-emerald-600 text-white shadow-md scale-[1.02] ring-2 ring-teal-300'
                          : p.id === 'club'
                          ? 'bg-gradient-to-r from-orange-600 to-red-600 text-white shadow-md scale-[1.02] ring-2 ring-orange-300'
                          : p.id === '23k'
                          ? 'bg-gradient-to-r from-emerald-500 to-green-500 text-white shadow-md scale-[1.02] ring-2 ring-emerald-300'
                          : 'bg-gradient-to-r from-amber-500 to-orange-500 text-white shadow-md scale-[1.02] ring-2 ring-amber-300'
                        : 'bg-amber-100/70 hover:bg-amber-200 text-amber-900 border border-amber-300'
                    }`}
                    title={`${p.name} (${p.rank})\n${p.description}`}
                  >
                    <span className="text-base leading-none">{p.avatar}</span>
                    <span className="text-[9px] font-cartoon mt-0.5 truncate w-full text-center leading-tight">
                      {p.rank.split(' ')[0]}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {/* 极简二选一棋风切换：同龄小朋友（拟真好战） vs 冷静对标（101标准） */}
          <div className="grid grid-cols-2 gap-1 pt-0.5 border-t border-amber-200/70">
            <button
              onClick={() => handleSelectPlayStyle('kid')}
              className={`flex items-center justify-center gap-1 py-1 px-2 rounded-xl text-[11px] font-black transition-all cursor-pointer active:scale-95 ${
                playStyle === 'kid'
                  ? 'bg-gradient-to-r from-rose-500 to-orange-500 text-white shadow-sm ring-1 ring-rose-300'
                  : 'bg-rose-50/80 hover:bg-rose-100 text-rose-900 border border-rose-200'
              }`}
              title="仿照同龄小朋友：有技术底子但爱跟手硬刚、爱叫吃切断，不爱冷静脱先"
            >
              <span>🧒</span>
              <span>同龄小朋友</span>
            </button>
            <button
              onClick={() => handleSelectPlayStyle('calm')}
              className={`flex items-center justify-center gap-1 py-1 px-2 rounded-xl text-[11px] font-black transition-all cursor-pointer active:scale-95 ${
                playStyle === 'calm'
                  ? 'bg-gradient-to-r from-slate-700 to-slate-800 text-white shadow-sm ring-1 ring-slate-400'
                  : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border border-slate-200'
              }`}
              title="标准 101 围棋冷静机器棋风：大局均衡、稳健围空"
            >
              <span>🤖</span>
              <span>冷静对标</span>
            </button>
          </div>
        </div>

        {/* Top Section 2: AI Avatar, Profile & Live Dialogue (紧凑优化，省去冗余大段文字，直出台词与状态) */}
        <div className="bg-white/95 rounded-2xl p-1.5 sm:p-2 border-2 border-amber-300 shadow-xs flex flex-col gap-1.5 shrink-0">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-amber-100 to-yellow-200 border-2 border-amber-400 flex items-center justify-center text-lg shadow-inner shrink-0">
              {displayAvatar}
            </div>
            <div className="min-w-0 flex-1 flex items-center justify-between gap-1">
              <div className="flex items-center gap-1 min-w-0">
                <h3 className="font-black text-amber-950 text-xs font-cartoon truncate">
                  {activeProfile.name}
                </h3>
                <span className="text-[10px] font-bold text-amber-800 bg-amber-100 px-1.5 py-0.5 rounded-full shrink-0">
                  {playStyle === 'kid' ? `${activeProfile.rank.split(' ')[0]} · 同龄娃` : activeProfile.rank}
                </span>
              </div>

              {/* Repositioned Reset Button (Double-Insurance Protected) */}
              <button
                onClick={handleRequestRestart}
                className="flex items-center gap-1 text-[10px] font-black text-amber-900 hover:text-amber-950 bg-amber-100 hover:bg-amber-200 px-2 py-0.5 rounded-lg border border-amber-300 transition active:scale-95 shrink-0 shadow-2xs"
                title="重新开始一盘对局（带防误触确认）"
              >
                <RotateCcw className="w-2.5 h-2.5 text-amber-700" />
                <span>重开</span>
              </button>
            </div>
          </div>

          {/* Dynamic AI speech bubble */}
          <div className="bg-amber-50/90 px-2 py-1 rounded-xl border border-amber-200 text-[11px] font-bold text-amber-950 relative">
            <div className="absolute -top-1 left-4 w-2 h-2 bg-amber-50 border-t border-l border-amber-200 transform rotate-45"></div>
            {isAiThinking ? (
              <div className="flex items-center gap-1 text-amber-600 animate-pulse text-[11px]">
                <Bot className="w-3 h-3 shrink-0" />
                <span className="truncate">{activeProfile.name} 正在深度推演局势...</span>
              </div>
            ) : (
              <span className="line-clamp-2">“{aiDialogue}”</span>
            )}
          </div>

          {/* Current Move Status Banner */}
          <div className="flex items-center justify-between text-[11px] font-bold bg-amber-100/70 px-2 py-0.5 rounded-lg text-amber-900 border border-amber-200">
            <div className="flex items-center min-w-0">
              <span className="shrink-0 text-amber-700">提示：</span>
              <span className="text-amber-900 font-semibold truncate ml-1">{statusMessage}</span>
            </div>
            {timerMode === '30s' && !boardState.isGameOver && !isReviewMode && boardState.turn === playerColor && (
              <span
                className={`shrink-0 ml-1.5 px-1.5 py-0.5 rounded-md text-[9px] font-black flex items-center gap-0.5 ${
                  timeLeft <= 5
                    ? 'bg-red-500 text-white animate-pulse'
                    : timeLeft <= 10
                    ? 'bg-amber-500 text-white'
                    : 'bg-emerald-600 text-white'
                }`}
              >
                <Hourglass className="w-2.5 h-2.5" />
                <span>{timeLeft}s</span>
              </span>
            )}
          </div>
        </div>

        {/* Middle Section 1: Live Territory Progress */}
        <div className="shrink-0">
          <div className="bg-gradient-to-r from-amber-100 via-yellow-100 to-amber-100 p-2 rounded-2xl border-2 border-amber-400 shadow-xs flex flex-col gap-1">
            <div className="flex items-center justify-between text-[11px] font-black text-amber-950 px-0.5">
              <div className="flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-full bg-black inline-block border border-gray-700" />
                <span>黑: {blackScore} 目</span>
              </div>
              <div className="flex items-center gap-1 text-amber-800 font-cartoon text-[10px]">
                <Flame className="w-3 h-3 text-orange-500 fill-orange-500 animate-pulse" />
                <span>实时地盘</span>
              </div>
              <div className="flex items-center gap-1">
                <span>白: {whiteScore.toFixed(1)} 目</span>
                <span className="w-2.5 h-2.5 rounded-full bg-white inline-block border border-gray-300" />
              </div>
            </div>
            <div className="w-full h-2 bg-gray-300 rounded-full overflow-hidden flex shadow-inner border border-amber-300">
              <div
                style={{ width: `${blackPercent}%` }}
                className="h-full bg-gray-900 transition-all duration-500"
              />
              <div
                style={{ width: `${whitePercent}%` }}
                className="h-full bg-gray-100 transition-all duration-500"
              />
            </div>
          </div>
        </div>

        {/* Middle Section 2: Options & Settings (选项的情况) */}
        <div className="bg-white/95 rounded-2xl p-1.5 sm:p-2 border-2 border-amber-300 shadow-xs flex flex-col gap-1.5 shrink-0">
          <div className="text-xs font-black text-amber-950 font-cartoon flex items-center gap-1 border-b border-amber-200 pb-0.5">
            <Sparkles className="w-3 h-3 text-amber-600" />
            <span>对弈设置与选项</span>
          </div>

          {/* Tournament Standard Badge */}
          <div className="flex items-center justify-between bg-gradient-to-r from-emerald-500 to-green-600 text-white px-2.5 py-1.5 rounded-xl shadow-xs border border-emerald-600">
            <div className="flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4 text-emerald-100 shrink-0" />
              <div className="flex flex-col">
                <span className="font-cartoon font-black text-xs tracking-wide">
                  {handicapCount > 0 ? `让 ${handicapCount} 子围地闯关赛制` : '101 围棋公开赛标准赛制'}
                </span>
                <span className="text-[9px] text-emerald-100 font-medium leading-none">
                  {handicapCount > 0
                    ? `${boardSize}路 · 让 ${handicapCount} 子 · 黑贴 0.5 目`
                    : boardSize === 19
                    ? '19路十九道 · 黑贴 3又3/4子 (7.5目)'
                    : '13路十三道 · 黑贴 2又3/4子 (5.5目)'}
                </span>
              </div>
            </div>
            <span className="bg-emerald-700/80 text-[10px] font-bold px-1.5 py-0.5 rounded-md border border-emerald-400/40">
              围地盘点目
            </span>
          </div>

          {/* 路数 / 执子 / 让子设置仅在家长后台解锁自由模式时显示，防止孩子误点 */}
          {ladderState.parentFreeSelect && (
            <>
              <div className="grid grid-cols-2 gap-1 text-[11px]">
                {/* Size */}
                <div className="flex items-center gap-1 bg-amber-50 px-1.5 py-0.5 rounded-lg border border-amber-200 justify-between">
                  <span className="text-[10px] font-bold text-amber-900">路数:</span>
                  <div className="flex gap-1">
                    {([13, 19] as BoardSize[]).map((sz) => (
                      <button
                        key={sz}
                        onClick={() => startNewGame(sz, playerColor, aiLevel, handicapCount)}
                        className={`px-1.5 py-0.5 rounded-md font-black text-[10px] transition ${
                          boardSize === sz
                            ? 'bg-amber-600 text-white shadow-xs'
                            : 'bg-white hover:bg-amber-100 text-amber-900 border border-amber-200'
                        }`}
                      >
                        {sz}×{sz}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Color */}
                <div className="flex items-center gap-1 bg-amber-50 px-1.5 py-0.5 rounded-lg border border-amber-200 justify-between">
                  <span className="text-[10px] font-bold text-amber-900">执子:</span>
                  <div className="flex gap-1">
                    <button
                      onClick={() => startNewGame(boardSize, 'black', aiLevel, handicapCount)}
                      className={`px-1.5 py-0.5 rounded-md font-black text-[10px] transition ${
                        playerColor === 'black'
                          ? 'bg-black text-white shadow-xs'
                          : 'bg-white text-gray-800 border border-gray-300'
                      }`}
                    >
                      ⚫黑
                    </button>
                    <button
                      onClick={() => startNewGame(boardSize, 'white', aiLevel, handicapCount)}
                      className={`px-1.5 py-0.5 rounded-md font-black text-[10px] transition ${
                        playerColor === 'white'
                          ? 'bg-white text-gray-900 border border-amber-500 shadow-xs'
                          : 'bg-gray-100 text-gray-700 border border-gray-300'
                      }`}
                    >
                      ⚪白
                    </button>
                  </div>
                </div>
              </div>

              {/* Handicap Setting (让子) */}
              <div className="flex items-center gap-1 bg-amber-50 px-1.5 py-0.5 rounded-lg border border-amber-200 justify-between text-[11px]">
                <span className="text-[10px] font-bold text-amber-900">让子:</span>
                <div className="flex gap-1">
                  {[0, 2, 3, 4].concat(boardSize === 19 ? [9] : []).map((h) => (
                    <button
                      key={h}
                      onClick={() => startNewGame(boardSize, playerColor, aiLevel, h)}
                      className={`px-1.5 py-0.5 rounded-md font-black text-[10px] transition ${
                        handicapCount === h
                          ? 'bg-amber-600 text-white shadow-xs'
                          : 'bg-white hover:bg-amber-100 text-amber-900 border border-amber-200'
                      }`}
                      title={h === 0 ? '分先（不让子）' : `让 ${h} 子对弈`}
                    >
                      {h === 0 ? '分先' : `${h}子`}
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}

          {/* Timer Switch */}
          <div className="flex items-center justify-between bg-amber-50 px-1.5 py-0.5 rounded-lg border border-amber-200 text-[11px]">
            <span className="text-[10px] font-bold text-amber-900 flex items-center gap-1">
              <Hourglass className="w-3 h-3 text-amber-600" />
              <span>思考计时:</span>
            </span>
            <div className="flex items-center gap-1 flex-wrap justify-end">
              <button
                onClick={() => {
                  const next = !dangerRadarEnabled;
                  setDangerRadarEnabled(next);
                  if (!next) setDangerAlert(null);
                }}
                className={`px-1.5 py-0.5 rounded-md font-black text-[10px] transition ${
                  dangerRadarEnabled
                    ? 'bg-emerald-600 text-white shadow-xs'
                    : 'bg-white hover:bg-amber-100 text-amber-900 border border-amber-200'
                }`}
                title="平时 0 延迟丝滑落子，仅当己方棋子被叫吃（剩 1 口气）时拉响鹰眼危险雷达"
              >
                🦅 危险雷达{dangerRadarEnabled ? '·开' : ''}
              </button>
              {thinkTimesMs.length > 0 && (
                <span
                  className={`px-1.5 py-0.5 rounded-md font-black text-[10px] border ${
                    avgThinkSec >= 2.5
                      ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                      : 'bg-amber-50 text-amber-800 border-amber-200'
                  }`}
                  title="本局平均每手瞄准时长（达到 2.5 秒可获鹰眼狙击手勋章）"
                >
                  均时 {avgThinkSec.toFixed(1)}秒
                </span>
              )}
              <button
                onClick={() => setTimerMode('off')}
                className={`px-1.5 py-0.5 rounded-md font-black text-[10px] transition ${
                  timerMode === 'off'
                    ? 'bg-amber-600 text-white shadow-xs'
                    : 'bg-white hover:bg-amber-100 text-amber-900 border border-amber-200'
                }`}
              >
                ♾️ 不限时
              </button>
              <button
                onClick={() => {
                  setTimerMode('30s');
                  setTimeLeft(30);
                }}
                className={`px-1.5 py-0.5 rounded-md font-black text-[10px] transition ${
                  timerMode === '30s'
                    ? 'bg-amber-600 text-white shadow-xs'
                    : 'bg-white hover:bg-amber-100 text-amber-900 border border-amber-200'
                }`}
              >
                ⏳ 30秒
              </button>
            </div>
          </div>
        </div>

        {/* Bottom Section: In-Game Action Controls (4 Balanced Action Buttons) */}
        <div className="grid grid-cols-4 gap-1 shrink-0 pt-0.5">
          <button
            onClick={handleUndo}
            disabled={
              boardState.moveHistory.length < minUndoMoves ||
              isAiThinking ||
              isReviewMode ||
              undosRemaining <= 0 ||
              !canUndoTurn
            }
            className="flex items-center justify-center gap-0.5 py-1.5 px-0.5 bg-white hover:bg-amber-50 disabled:opacity-40 text-amber-900 font-bold rounded-xl border border-amber-300 text-[11px] shadow-xs transition active:scale-95 cursor-pointer"
            title={
              undosRemaining <= 0
                ? '本局 3 次悔棋机会已用完'
                : !canUndoTurn && boardState.moveHistory.length >= 2
                ? '每次只能悔棋一次，请重新落子'
                : `悔棋一步（本局剩 ${undosRemaining} 次）`
            }
          >
            <Undo2 className="w-3.5 h-3.5 text-amber-700 shrink-0" />
            <span className="truncate">悔棋({undosRemaining})</span>
          </button>

          <button
            onClick={handlePass}
            disabled={boardState.turn !== playerColor || isAiThinking || isReviewMode}
            className="flex items-center justify-center gap-0.5 py-1.5 px-0.5 bg-white hover:bg-amber-50 disabled:opacity-40 text-amber-900 font-bold rounded-xl border border-amber-300 text-[11px] shadow-xs transition active:scale-95 cursor-pointer"
            title="放弃本手（停一手，双方连续停一手将自动点目终局）"
          >
            <CheckCircle2 className="w-3.5 h-3.5 text-amber-700 shrink-0" />
            <span>停一手</span>
          </button>

          <button
            onClick={() => setShowLiberties(!showLiberties)}
            disabled={isReviewMode}
            className={`flex items-center justify-center gap-0.5 py-1.5 px-0.5 font-bold rounded-xl border text-[11px] shadow-xs transition active:scale-95 cursor-pointer ${
              showLiberties
                ? 'bg-emerald-500 text-white border-emerald-600 shadow-xs'
                : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-50'
            }`}
            title="数气辅助光圈"
          >
            <Eye className="w-3.5 h-3.5 shrink-0" />
            <span>数气点</span>
          </button>

          <button
            onClick={() => {
              const next = !showTerritoryHeatmap;
              setShowTerritoryHeatmap(next);
              if (next) {
                SoundEngine.playSuccessSound();
                updateAiDialogue('地盘视界已开启！绿区是你的大本营，橙区是我的地盘哦！');
              }
            }}
            disabled={isReviewMode}
            className={`flex items-center justify-center gap-0.5 py-1.5 px-0.5 font-bold rounded-xl border text-[11px] shadow-xs transition active:scale-95 cursor-pointer ${
              showTerritoryHeatmap
                ? 'bg-gradient-to-r from-emerald-500 to-teal-500 text-white border-emerald-600 shadow-xs'
                : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-50'
            }`}
            title="地盘势力范围视界（绿区黑地，橙区白地）"
          >
            <Map className="w-3.5 h-3.5 shrink-0" />
            <span>看地盘</span>
          </button>
        </div>

        {/* 家长手动结束本局：下到无棋可下/胜负已分但没弹结算时，点一下主动结算+上传 */}
        <button
          onClick={handleManualEnd}
          disabled={boardState.isGameOver || isReviewMode || boardState.moveHistory.length < 3}
          className="w-full py-2 px-3 flex items-center justify-center gap-1.5 bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-600 hover:to-teal-600 disabled:opacity-40 text-white font-black rounded-xl shadow-xs transition active:scale-95 text-[12px]"
          title="孩子下到无棋可下或胜负已分时，点这里主动结束并记录棋谱"
        >
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          <span>结束本局 · 记录棋谱</span>
        </button>
      </div>

      {/* 4. VISUAL SETTLEMENT MODAL */}
      <SparringSettlementModal
        isOpen={isSettlementOpen}
        data={settlementData}
        onPlayAgain={handlePlayAgainFromSettlement}
        onCloseReview={() => {
          setIsSettlementOpen(false);
          setIsReviewMode(true);
          setReviewStep(boardState.moveHistory.length);
        }}
        onBackToMap={() => setIsSettlementOpen(false)}
      />

      {/* 6. RESTART CONFIRMATION MODAL (防误触双保险弹窗) */}
      {isRestartConfirmOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 animate-pop-in select-none">
          <div className="bg-gradient-to-b from-amber-50 to-orange-100 rounded-3xl p-5 sm:p-6 max-w-sm w-full text-center shadow-2xl border-4 border-yellow-400 relative flex flex-col gap-3">
            <div className="w-12 h-12 rounded-full bg-amber-200 text-amber-800 flex items-center justify-center text-2xl mx-auto shadow-inner border border-amber-300">
              ⚠️
            </div>

            <div>
              <h3 className="text-lg sm:text-xl font-black text-amber-950 font-cartoon">
                正在激战中，确定重开吗？
              </h3>
              <p className="text-xs font-bold text-amber-900 mt-2 leading-relaxed bg-amber-100/80 p-3 rounded-2xl border border-amber-300">
                当前对局已经下了 <span className="text-red-600 font-black">{boardState.moveHistory.length}</span> 手，双方地盘正在激烈争夺中！<br />
                重新开局将清空当前棋盘。
              </p>
            </div>

            <div className="flex flex-col gap-2 mt-1">
              {/* Primary button: Continue playing (Huge, Green, Safe) */}
              <button
                onClick={() => setIsRestartConfirmOpen(false)}
                className="w-full py-3 px-4 bg-gradient-to-r from-emerald-500 to-green-600 hover:from-emerald-600 hover:to-green-700 text-white font-black rounded-2xl shadow-md text-sm active:scale-95 transition flex items-center justify-center gap-1.5 font-cartoon"
              >
                <span>🟢 继续这盘棋（不要重开）</span>
              </button>

              {/* Secondary button: Confirm restart */}
              <button
                onClick={() => {
                  setIsRestartConfirmOpen(false);
                  startNewGame();
                }}
                className="w-full py-2 px-3 bg-white hover:bg-gray-100 text-gray-600 font-bold rounded-xl border border-gray-300 text-xs active:scale-95 transition"
              >
                <span>确定清空并重新开始</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
