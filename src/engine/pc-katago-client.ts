import { BoardState, Color, AISparringLevel, Point } from '../types/go';

export interface KataGoServerStatus {
  ok: boolean;
  engine: string;
  model: string;
  lanIp: string;
  port: number;
  currentProfile: string;
}

export interface KataGoCandidateMove {
  x: number;
  y: number;
  prior: number;
  visits?: number;
  winrate?: number;
  scoreLead?: number;
}

export interface KataGoMoveResponse {
  ok: boolean;
  move: Point | null;
  gtpMove: string;
  profile: string;
  visits: number;
  durationMs: number;
  passPrior?: number;
  candidates?: KataGoCandidateMove[];
  error?: string;
}

export interface KataGoRichMoveResult {
  move: Point | null;
  passPrior: number;
  candidates: KataGoCandidateMove[];
  durationMs: number;
}

export interface KataGoScoreResult {
  blackScore: number;
  whiteScore: number;
  blackLead: number;
  whiteWin: number;
  komi: number;
  source: string;
  durationMs: number;
}

const DEFAULT_LAN_IP = '192.168.10.135';
const DEFAULT_PORT = 8765;
const STORAGE_KEY = 'weiqi_katago_pc_url';

class PcKataGoClientImpl {
  private activeUrl: string | null = null;
  private isOnline = false;
  private lastCheckTime = 0;
  private checkingPromise: Promise<boolean> | null = null;

  private isAndroidOfflineHost(): boolean {
    if (typeof window === 'undefined') return false;
    const w = window as unknown as { AndroidKataGo?: { isAndroidOfflineApp?: () => boolean } };
    if (w.AndroidKataGo && typeof w.AndroidKataGo.isAndroidOfflineApp === 'function') {
      return true;
    }
    return window.location.hostname === '127.0.0.1' && window.location.port === String(DEFAULT_PORT);
  }

  public getSavedServerUrl(): string {
    if (typeof window !== 'undefined') {
      if (this.isAndroidOfflineHost()) {
        return `http://127.0.0.1:${DEFAULT_PORT}`;
      }
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) return saved;
      // If served directly from server.py (same host)
      if (window.location.port === String(DEFAULT_PORT)) {
        return `${window.location.protocol}//${window.location.host}`;
      }
      // If on public domain (e.g. Cloudflare Pages), fallback to default LAN IP
      if (window.location.hostname.includes('pages.dev') || window.location.hostname.includes('github.io')) {
        return `http://${DEFAULT_LAN_IP}:${DEFAULT_PORT}`;
      }
      // If served from Vite dev server on LAN IP
      if (window.location.hostname !== 'localhost' && window.location.hostname !== '127.0.0.1') {
        return `http://${window.location.hostname}:${DEFAULT_PORT}`;
      }
    }
    return `http://${DEFAULT_LAN_IP}:${DEFAULT_PORT}`;
  }

  public setServerUrl(url: string) {
    if (typeof window !== 'undefined') {
      localStorage.setItem(STORAGE_KEY, url);
    }
    this.activeUrl = url;
    this.lastCheckTime = 0;
  }

  public isConnected(): boolean {
    return this.isOnline;
  }

  /**
   * Probes PC server status with 1.5s timeout.
   */
  public async probeStatus(): Promise<boolean> {
    const now = Date.now();
    // Cache positive status for 8 seconds, negative for 3 seconds
    if (this.checkingPromise) return this.checkingPromise;
    if (this.isOnline && now - this.lastCheckTime < 8000) return true;
    if (!this.isOnline && now - this.lastCheckTime < 3000) return false;

    this.checkingPromise = (async () => {
      const candidates = this.isAndroidOfflineHost()
        ? [`http://127.0.0.1:${DEFAULT_PORT}`]
        : [
            this.getSavedServerUrl(),
            `http://127.0.0.1:${DEFAULT_PORT}`,
            `http://${DEFAULT_LAN_IP}:${DEFAULT_PORT}`,
            `http://localhost:${DEFAULT_PORT}`,
          ];

      // Deduplicate candidates
      const uniqueCandidates = Array.from(new Set(candidates));

      for (const url of uniqueCandidates) {
        try {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 2500);
          const res = await fetch(`${url}/api/status`, {
            method: 'GET',
            signal: controller.signal,
          });
          clearTimeout(timer);

          if (res.ok) {
            const data = (await res.json()) as KataGoServerStatus;
            if (data && data.ok) {
              this.activeUrl = url;
              this.isOnline = true;
              this.lastCheckTime = Date.now();
              return true;
            }
          }
        } catch {
          // Continue trying next candidate
        }
      }

      this.isOnline = false;
      this.lastCheckTime = Date.now();
      return false;
    })().finally(() => {
      this.checkingPromise = null;
    });

    return this.checkingPromise;
  }

  /**
   * Request move from PC / Android offline KataGo Human-SL engine.
   */
  public async requestMove(
    state: BoardState,
    color: Color,
    level: AISparringLevel = '15k'
  ): Promise<Point | null> {
    const rich = await this.requestMoveWithCandidates(state, color, level, false);
    return rich ? rich.move : null;
  }

  /**
   * Request move plus top Human-SL candidate moves for playstyle re-ranking.
   * Gracefully degrades if talking to an older APK/server that omits `candidates`.
   */
  public async requestMoveWithCandidates(
    state: BoardState,
    color: Color,
    level: AISparringLevel = '15k',
    includeCandidates = true
  ): Promise<KataGoRichMoveResult | null> {
    const available = await this.probeStatus();
    if (!available || !this.activeUrl) {
      return null;
    }

    const handicapMoves = (state.handicapStones || []).map((pt) => ({
      x: pt.x,
      y: pt.y,
      color: 'black' as Color,
    }));
    const hasHandicap = handicapMoves.length > 0;

    const payload = {
      boardSize: state.size,
      moveHistory: [
        ...handicapMoves,
        ...state.moveHistory.map((m) => ({
          x: m.x,
          y: m.y,
          color: m.color,
        })),
      ],
      turn: color,
      sparringLevel: level,
      komi: hasHandicap ? 0.5 : state.size === 19 ? 7.5 : state.size === 13 ? 5.5 : 3.5,
      includeCandidates,
    };

    const controller = new AbortController();
    // 15 seconds max timeout for full search
    const timer = setTimeout(() => controller.abort(), 15000);

    try {
      const res = await fetch(`${this.activeUrl}/api/move`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      clearTimeout(timer);

      if (!res.ok) {
        throw new Error(`HTTP ${res.status}: ${res.statusText}`);
      }

      const data = (await res.json()) as KataGoMoveResponse;
      if (data && data.ok) {
        return {
          move: data.move,
          passPrior: typeof data.passPrior === 'number' ? data.passPrior : 0,
          candidates: Array.isArray(data.candidates) ? data.candidates : [],
          durationMs: data.durationMs || 0,
        };
      }
      return null;
    } catch (e) {
      // eslint-disable-next-line no-console
      console.warn('[PcKataGoClient] Move request failed, falling back to local engine:', e);
      this.isOnline = false;
      this.lastCheckTime = 0;
      return null;
    }
  }

  /**
   * Evaluate accurate Chinese-rule area score with neural dead-stone recognition
   * via Android offline KataGo or PC LAN KataGo (`/api/score`).
   * Gracefully returns null if engine is unavailable or older APK lacks `/api/score`.
   */
  public async evaluateScore(
    state: BoardState,
    komi: number
  ): Promise<KataGoScoreResult | null> {
    const available = await this.probeStatus();
    if (!available || !this.activeUrl) {
      return null;
    }

    const handicapMoves = (state.handicapStones || []).map((pt) => ({
      x: pt.x,
      y: pt.y,
      color: 'black' as Color,
    }));

    const payload = {
      boardSize: state.size,
      moveHistory: [
        ...handicapMoves,
        ...state.moveHistory.map((m) => ({
          x: m.x,
          y: m.y,
          color: m.color,
        })),
      ],
      komi,
    };

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);

    try {
      const res = await fetch(`${this.activeUrl}/api/score`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      clearTimeout(timer);

      if (!res.ok) return null;
      const data = await res.json();
      if (data && data.ok && typeof data.blackScore === 'number' && typeof data.whiteScore === 'number') {
        return {
          blackScore: data.blackScore,
          whiteScore: data.whiteScore,
          blackLead: typeof data.blackLead === 'number' ? data.blackLead : data.blackScore - data.whiteScore,
          whiteWin: typeof data.whiteWin === 'number' ? data.whiteWin : 0.5,
          komi: typeof data.komi === 'number' ? data.komi : komi,
          source: data.source || 'katago_chinese',
          durationMs: data.durationMs || 0,
        };
      }
      return null;
    } catch {
      return null;
    }
  }
}

export const PcKataGoClient = new PcKataGoClientImpl();
