"""
KataGo Human-SL Daemon & Sparring Server
Provides REST API for full-blood KataGo humanSL play over LAN,
as well as serving the frontend SPA static files for tablet / local play.
Zero third-party dependencies (pure standard library).
"""

import os
import sys
import json
import time
import socket
import logging
import threading
import subprocess
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from urllib.parse import urlparse

# Configure logging
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(message)s",
    datefmt="%H:%M:%S"
)
logger = logging.getLogger("KataGoServer")

DIR_PATH = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.dirname(DIR_PATH)
DIST_DIR = os.path.join(PROJECT_ROOT, "dist")

GTP_COLS = "ABCDEFGHJKLMNOPQRST"

def point_to_gtp(x: int, y: int, size: int) -> str:
    if 0 <= x < len(GTP_COLS) and 0 <= y < size:
        col = GTP_COLS[x]
        row = size - y
        return f"{col}{row}"
    return "pass"

def gtp_to_point(gtp_str: str, size: int):
    cleaned = gtp_str.strip().upper()
    if not cleaned or cleaned == "PASS" or cleaned == "RESIGN":
        return None
    try:
        col_char = cleaned[0]
        row_num = int(cleaned[1:])
        x = GTP_COLS.index(col_char)
        y = size - row_num
        if 0 <= x < size and 0 <= y < size:
            return {"x": x, "y": y}
    except Exception as e:
        logger.warning(f"Failed to parse GTP coordinate '{gtp_str}': {e}")
    return None

def get_lan_ip():
    try:
        # Check local network interfaces for 192.168.* or 10.*
        addrs = socket.getaddrinfo(socket.gethostname(), None)
        for item in addrs:
            ip = item[4][0]
            if ip.startswith("192.168.") or ip.startswith("10."):
                return ip
    except Exception:
        pass
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("8.8.8.8", 80))
        ip = s.getsockname()[0]
        s.close()
        return ip
    except Exception:
        return "127.0.0.1"


class KataGoProcess:
    def __init__(self):
        self.lock = threading.Lock()
        self.proc = None
        self.current_profile = None
        self.current_visits = None
        self.current_temp = None
        self.current_board_size = None
        self.current_komi = None
        self.current_moves = []
        self.start_process()

    def start_process(self):
        katago_exe = os.path.join(DIR_PATH, "katago.exe")
        cfg_path = os.path.join(DIR_PATH, "gtp_server.cfg")
        model_path = os.path.join(DIR_PATH, "kata1-b18c384nbt.bin.gz")
        human_model_path = os.path.join(DIR_PATH, "b18c384nbt-humanv0.bin.gz")

        if not os.path.exists(katago_exe):
            raise FileNotFoundError(f"KataGo executable not found: {katago_exe}")

        cmd = [
            katago_exe,
            "gtp",
            "-config", cfg_path,
            "-model", model_path,
            "-human-model", human_model_path
        ]
        logger.info(f"Starting KataGo process: {' '.join(cmd)}")
        self.proc = subprocess.Popen(
            cmd,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            bufsize=1,
            cwd=DIR_PATH
        )

        # Handshake with KataGo using 'name' command
        self.proc.stdin.write("name\n")
        self.proc.stdin.flush()
        while True:
            line = self.proc.stdout.readline()
            if not line:
                break
            if line.startswith("="):
                logger.info(f"KataGo GTP engine initialized and ready: {line.strip()}")
                break
        # Consume any trailing newline
        self.proc.stdout.readline()

    def send_command(self, cmd: str) -> str:
        if self.proc.poll() is not None:
            logger.warning("KataGo process died, restarting...")
            self.start_process()

        self.proc.stdin.write(cmd + "\n")
        self.proc.stdin.flush()

        response_lines = []
        while True:
            line = self.proc.stdout.readline()
            if not line:
                break
            stripped = line.strip()
            if stripped == "" and response_lines:
                # GTP empty line marks end of response
                break
            if stripped:
                response_lines.append(stripped)

        raw = "\n".join(response_lines)
        if raw.startswith("="):
            return raw[1:].strip()
        elif raw.startswith("?"):
            logger.error(f"GTP Error for command '{cmd}': {raw}")
            raise RuntimeError(f"GTP Error: {raw}")
        return raw.strip()

    def _parse_raw_human_nn_policy(self, raw: str, board_size: int):
        lines = [ln.strip() for ln in raw.splitlines() if ln.strip()]
        try:
            policy_idx = lines.index("policy")
        except ValueError:
            return [], 0.0
        if policy_idx + board_size >= len(lines):
            return [], 0.0

        cands = []
        for y in range(board_size):
            tokens = lines[policy_idx + 1 + y].split()
            if len(tokens) < board_size:
                continue
            for x in range(board_size):
                tok = tokens[x]
                if tok.upper() == "NAN":
                    continue
                try:
                    p = float(tok)
                except ValueError:
                    continue
                if p > 0.0:
                    cands.append({"x": x, "y": y, "prior": p})

        pass_prior = 0.0
        for ln in lines[policy_idx + board_size + 1:]:
            if ln.startswith("policyPass "):
                try:
                    pass_prior = float(ln.split()[1])
                except Exception:
                    pass_prior = 0.0
                break

        cands.sort(key=lambda item: item["prior"], reverse=True)
        return cands[:32], pass_prior

    def _parse_search_analyze(self, raw: str, board_size: int):
        lines = [ln.strip() for ln in raw.splitlines() if ln.strip()]
        default_gtp = "pass"
        infos = []
        for ln in lines:
            if ln.startswith("play "):
                default_gtp = ln[5:].strip()
            elif "info move " in ln:
                for seg in ln.split("info move "):
                    seg = seg.strip()
                    if not seg:
                        continue
                    tokens = seg.split()
                    if not tokens:
                        continue
                    pt = gtp_to_point(tokens[0], board_size)
                    if not pt:
                        continue
                    entry = {"x": pt["x"], "y": pt["y"], "prior": 0.0}
                    i = 1
                    while i + 1 < len(tokens):
                        k, v = tokens[i], tokens[i + 1]
                        if k == "visits":
                            try:
                                entry["visits"] = int(v)
                            except ValueError:
                                pass
                        elif k == "prior":
                            try:
                                entry["prior"] = float(v)
                            except ValueError:
                                pass
                        elif k == "winrate":
                            try:
                                entry["winrate"] = float(v)
                            except ValueError:
                                pass
                        elif k == "scoreLead":
                            try:
                                entry["scoreLead"] = float(v)
                            except ValueError:
                                pass
                        elif k == "pv":
                            break
                        i += 2
                    infos.append(entry)
        return default_gtp, infos

    def generate_move(self, board_size: int, move_history: list, turn: str, level: str, komi: float = 7.5, include_candidates: bool = False):
        with self.lock:
            t0 = time.time()
            # Map level to Human-SL profile, visits & temperature
            lvl = (level or "").lower()
            if lvl in ["23k", "20k", "starter", "rookie"]:
                profile = "rank_20k"
                visits = 1
                temp = 1.25
            elif lvl in ["18k", "18k_gentle"]:
                profile = "rank_18k"
                visits = 1
                temp = 1.05
            elif lvl in ["novice", "beginner"]:
                profile = "rank_18k"
                visits = 2
                temp = 0.90
            elif lvl in ["17k", "intermediate", "club"]:
                profile = "rank_17k"
                visits = 3
                temp = 0.80
            elif lvl in ["16k", "master", "advanced"]:
                profile = "rank_16k"
                visits = 4
                temp = 0.70
            else:  # 15k, grandmaster, default
                profile = "rank_15k"
                visits = 6
                temp = 0.60

            # Update parameters on the fly if changed
            if self.current_profile != profile:
                self.send_command(f"kata-set-param humanSLProfile {profile}")
                self.current_profile = profile
            if self.current_visits != visits:
                self.send_command(f"kata-set-param maxVisits {visits}")
                self.current_visits = visits
            if self.current_temp != temp:
                self.send_command(f"kata-set-param chosenMoveTemperature {temp}")
                self.send_command(f"kata-set-param chosenMoveTemperatureEarly {temp}")
                self.send_command("kata-set-param chosenMoveTemperatureOnlyBelowProb 1.0")
                self.send_command("kata-set-param chosenMoveTemperatureHalflife 9999")
                self.current_temp = temp

            # Check if current board in KataGo matches move_history prefix (incremental sync)
            is_incremental = (
                self.current_board_size == board_size and
                self.current_komi == komi and
                len(move_history) >= len(self.current_moves) and
                all(
                    m1.get("x") == m2.get("x") and
                    m1.get("y") == m2.get("y") and
                    m1.get("color") == m2.get("color")
                    for m1, m2 in zip(self.current_moves, move_history[:len(self.current_moves)])
                )
            )

            if not is_incremental:
                # Reset board and replay full history
                self.send_command(f"boardsize {board_size}")
                self.send_command("clear_board")
                self.send_command(f"komi {komi}")
                self.current_board_size = board_size
                self.current_komi = komi
                self.current_moves = []
                new_moves = move_history
            else:
                # Only play delta moves since last turn
                new_moves = move_history[len(self.current_moves):]

            for m in new_moves:
                m_color = "B" if m.get("color") == "black" else "W"
                gtp_pos = point_to_gtp(m.get("x", -1), m.get("y", -1), board_size)
                self.send_command(f"play {m_color} {gtp_pos}")
                self.current_moves.append(m)

            # Request move
            ai_color = "B" if turn == "black" else "W"
            if not include_candidates:
                res = self.send_command(f"genmove {ai_color}")
                duration_ms = int((time.time() - t0) * 1000)

                pt = gtp_to_point(res, board_size)
                if pt:
                    self.current_moves.append({"x": pt["x"], "y": pt["y"], "color": turn})

                logger.info(f"[{profile}|t={temp}|{visits}v|{len(self.current_moves)}m] Move generated: {res} -> {pt} in {duration_ms}ms (incremental={is_incremental})")

                return {
                    "move": pt,
                    "gtpMove": res,
                    "profile": profile,
                    "visits": visits,
                    "temperature": temp,
                    "durationMs": duration_ms
                }

            cand_map = {}
            pass_prior = 0.0
            can_query_raw = (len(move_history) == 0 and turn == "black") or (
                len(move_history) > 0 and move_history[-1].get("color") != turn
            )
            if can_query_raw:
                try:
                    raw_out = self.send_command("kata-raw-human-nn 0")
                    raw_cands, pass_prior = self._parse_raw_human_nn_policy(raw_out, board_size)
                    for c in raw_cands:
                        cand_map[(c["x"], c["y"])] = c
                except Exception as e:
                    logger.warning(f"kata-raw-human-nn failed: {e}")

            analyze_out = self.send_command(f"kata-search_analyze {ai_color} maxmoves 12")
            default_gtp, search_infos = self._parse_search_analyze(analyze_out, board_size)
            for info in search_infos:
                key = (info["x"], info["y"])
                if key in cand_map:
                    for field in ("visits", "winrate", "scoreLead"):
                        if field in info:
                            cand_map[key][field] = info[field]
                    if cand_map[key].get("prior", 0.0) <= 0.0:
                        cand_map[key]["prior"] = info.get("prior", 0.0)
                else:
                    cand_map[key] = info

            pt = gtp_to_point(default_gtp, board_size)
            if pt and (pt["x"], pt["y"]) not in cand_map:
                cand_map[(pt["x"], pt["y"])] = {"x": pt["x"], "y": pt["y"], "prior": 0.05}

            sorted_cands = sorted(
                cand_map.values(),
                key=lambda item: (item.get("prior", 0.0), item.get("visits", 0)),
                reverse=True
            )[:32]

            duration_ms = int((time.time() - t0) * 1000)
            logger.info(f"[{profile}|CANDIDATES|{visits}v|{len(self.current_moves)}m] default={default_gtp} n={len(sorted_cands)} in {duration_ms}ms (incremental={is_incremental})")

            return {
                "move": pt,
                "gtpMove": default_gtp,
                "profile": profile,
                "visits": visits,
                "temperature": temp,
                "passPrior": pass_prior,
                "candidates": sorted_cands,
                "durationMs": duration_ms
            }


    def evaluate_score(self, board_size: int, move_history: list, komi: float = 5.5):
        with self.lock:
            t0 = time.time()
            is_incremental = (
                self.current_board_size == board_size and
                self.current_komi == komi and
                len(move_history) >= len(self.current_moves) and
                all(
                    m1.get("x") == m2.get("x") and
                    m1.get("y") == m2.get("y") and
                    m1.get("color") == m2.get("color")
                    for m1, m2 in zip(self.current_moves, move_history[:len(self.current_moves)])
                )
            )
            if not is_incremental:
                self.send_command(f"boardsize {board_size}")
                self.send_command("clear_board")
                self.send_command(f"komi {komi}")
                self.current_board_size = board_size
                self.current_komi = komi
                self.current_moves = []
                new_moves = move_history
            else:
                new_moves = move_history[len(self.current_moves):]

            for m in new_moves:
                m_color = "B" if m.get("color") == "black" else "W"
                gtp_pos = point_to_gtp(m.get("x", -1), m.get("y", -1), board_size)
                self.send_command(f"play {m_color} {gtp_pos}")
                self.current_moves.append(m)

            raw_out = self.send_command("kata-raw-nn 0")
            white_score = None
            white_win = 0.5
            for ln in raw_out.splitlines():
                parts = ln.strip().split()
                if len(parts) == 2:
                    if parts[0] in ("whiteScore", "whiteLead"):
                        white_score = float(parts[1])
                    elif parts[0] == "whiteWin":
                        white_win = float(parts[1])

            if white_score is None:
                raise RuntimeError("Failed to parse whiteScore from kata-raw-nn")

            total_area = float(board_size * board_size)
            black_score = max(0.0, min(total_area, (total_area + komi - white_score) / 2.0))
            white_total = max(0.0, min(total_area + komi, (total_area + komi + white_score) / 2.0))
            duration_ms = int((time.time() - t0) * 1000)
            return {
                "ok": True,
                "blackScore": round(black_score, 1),
                "whiteScore": round(white_total, 1),
                "blackLead": round(-white_score, 1),
                "whiteWin": white_win,
                "komi": komi,
                "source": "katago_chinese",
                "durationMs": duration_ms,
            }


KATAGO_ENGINE = None

class AppRequestHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=DIST_DIR if os.path.exists(DIST_DIR) else DIR_PATH, **kwargs)

    def end_headers(self):
        # Enable permissive CORS for mobile / LAN access
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization")
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def do_OPTIONS(self):
        self.send_response(204)
        self.end_headers()

    def do_GET(self):
        parsed = urlparse(self.path)
        if parsed.path == "/api/status" or parsed.path == "/status":
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.end_headers()
            data = {
                "ok": True,
                "engine": "KataGo v1.15.3 Human-SL",
                "model": "kata1-b18c384nbt + b18c384nbt-humanv0",
                "lanIp": get_lan_ip(),
                "port": 8765,
                "currentProfile": KATAGO_ENGINE.current_profile or "rank_15k"
            }
            self.wfile.write(json.dumps(data).encode("utf-8"))
            return

        if parsed.path == "/api/model/human-sl":
            model_path = os.path.join(DIR_PATH, "b18c384nbt-humanv0.bin.gz")
            if not os.path.exists(model_path):
                self.send_response(404)
                self.end_headers()
                self.wfile.write(b"Model not found")
                return
            file_size = os.path.getsize(model_path)
            self.send_response(200)
            self.send_header("Content-Type", "application/octet-stream")
            self.send_header("Content-Length", str(file_size))
            self.send_header("Content-Disposition", 'attachment; filename="b18c384nbt-humanv0.bin.gz"')
            self.end_headers()
            with open(model_path, "rb") as mf:
                while True:
                    chunk = mf.read(256 * 1024)
                    if not chunk:
                        break
                    self.wfile.write(chunk)
            return

        if parsed.path == "/api/last_game":
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.end_headers()
            data = {
                "ok": True,
                "boardSize": KATAGO_ENGINE.current_board_size,
                "moves": KATAGO_ENGINE.current_moves,
                "totalMoves": len(KATAGO_ENGINE.current_moves)
            }
            self.wfile.write(json.dumps(data).encode("utf-8"))
            return

        # SPA Fallback: if requesting a route that doesn't exist on disk, serve index.html
        local_path = self.translate_path(self.path)
        if not os.path.exists(local_path) and os.path.exists(os.path.join(DIST_DIR, "index.html")):
            self.path = "/index.html"

        super().do_GET()

    def do_POST(self):
        parsed = urlparse(self.path)
        if parsed.path == "/api/record":
            try:
                content_length = int(self.headers.get("Content-Length", 0))
                body = self.rfile.read(content_length).decode("utf-8")
                payload = json.loads(body)

                records_file = os.path.join(DIR_PATH, "game_records.json")
                existing = []
                if os.path.exists(records_file):
                    try:
                        with open(records_file, "r", encoding="utf-8") as rf:
                            existing = json.load(rf)
                    except Exception:
                        existing = []

                incoming = payload.get("records") if isinstance(payload, dict) and "records" in payload else [payload]
                for r in incoming:
                    if r and isinstance(r, dict):
                        existing.append(r)

                with open(records_file, "w", encoding="utf-8") as wf:
                    json.dump(existing, wf, ensure_ascii=False, indent=2)
                logger.info(f"Successfully recorded {len(incoming)} game record(s) to local file")

                self.send_response(200)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.end_headers()
                self.wfile.write(json.dumps({"ok": True, "saved": len(incoming)}).encode("utf-8"))
            except Exception as e:
                logger.error(f"Error handling /api/record: {e}", exc_info=True)
                self.send_response(500)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.end_headers()
                self.wfile.write(json.dumps({"ok": False, "error": str(e)}).encode("utf-8"))
            return

        if parsed.path == "/api/score":
            try:
                content_length = int(self.headers.get("Content-Length", 0))
                body = self.rfile.read(content_length).decode("utf-8")
                payload = json.loads(body)

                board_size = int(payload.get("boardSize", 13))
                move_history = payload.get("moveHistory", [])
                komi = float(payload.get("komi", 5.5))

                result = KATAGO_ENGINE.evaluate_score(board_size, move_history, komi)
                self.send_response(200)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.end_headers()
                self.wfile.write(json.dumps(result).encode("utf-8"))
            except Exception as e:
                logger.error(f"Error handling /api/score: {e}", exc_info=True)
                self.send_response(500)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.end_headers()
                self.wfile.write(json.dumps({"ok": False, "error": str(e)}).encode("utf-8"))
            return

        if parsed.path == "/api/move":
            try:
                content_length = int(self.headers.get("Content-Length", 0))
                body = self.rfile.read(content_length).decode("utf-8")
                payload = json.loads(body)

                board_size = int(payload.get("boardSize", 19))
                move_history = payload.get("moveHistory", [])
                turn = payload.get("turn", "white")
                level = payload.get("sparringLevel") or payload.get("level") or "18k"
                komi = float(payload.get("komi", 7.5))
                include_candidates = bool(payload.get("includeCandidates", False))

                result = KATAGO_ENGINE.generate_move(
                    board_size, move_history, turn, level, komi, include_candidates
                )

                self.send_response(200)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.end_headers()
                self.wfile.write(json.dumps({"ok": True, **result}).encode("utf-8"))
            except Exception as e:
                logger.error(f"Error handling /api/move: {e}", exc_info=True)
                self.send_response(500)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.end_headers()
                self.wfile.write(json.dumps({"ok": False, "error": str(e)}).encode("utf-8"))
            return

        self.send_response(404)
        self.end_headers()


def run():
    global KATAGO_ENGINE
    logger.info("Initializing KataGo Human-SL background engine...")
    KATAGO_ENGINE = KataGoProcess()

    port = 8765
    server_address = ("0.0.0.0", port)
    lan_ip = get_lan_ip()

    httpd = ThreadingHTTPServer(server_address, AppRequestHandler)
    print("=" * 65)
    print("KataGo Human-SL Daemon running successfully!")
    print(f"LAN API & Web Portal: http://{lan_ip}:{port}")
    print(f"Localhost:           http://localhost:{port}")
    print("Ready to serve tablet & web sparring moves!")
    print("=" * 65)

    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        logger.info("Shutting down KataGo server...")
        if KATAGO_ENGINE and KATAGO_ENGINE.proc:
            KATAGO_ENGINE.proc.terminate()
        httpd.server_close()

if __name__ == "__main__":
    run()
