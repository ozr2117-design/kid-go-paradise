# 全局状态与交接档案 (STATE.md)

## 1. 全局目标与当前总进度 (Overview & Progress)
- **阶段目标**：寒假过渡期（2026-12 至 2027-01-20 开营前），助力森森（大三班）从“纯吃子”平滑过渡到“两眼做活、占角围空、稳步落子”，对接 **2027-01-20 至 01-29 寒假入门加强集训（19 至 15 级）** 与 **2027-02-25 春季基础精品 2 班（14 至 10 级）**；寒假班上 15K 后（2027-02 起）再开通新博少儿会员打真人实战。
- **当前线上与构建版本 (`v9.66`, commit `977b7df`)**：
  1. **极简 2 栏每日流水线 (`v9.60`)**：顶栏精简为「每日打卡」「全盘陪练」2 栏（默认直达「每日打卡」），形成 **第 1 步（每日 8 题打卡 + 白话分类总结）→ 第 2 步（AI 全盘实战 1 盘）→ 今日全部达成** 的无摩擦自主练习闭环；基础吃子旧题（第 0/1/2 章）已移出日常打卡池。
  2. **错题双级自动回炉闭环 (`v9.61`)**：不新增独立错题本栏目，改为「8 题后当场错题闪电二刷清零 + 次日自动混入最多 3 道『错题复仇』题 + 次日一次过自动毕业」；修复全盘对弈 6 秒内重复上传 D1 的 Bug（`hasRecordedGameRef`）。
  3. **对手阶梯校准与 PC KataGo 算气强化 (`v9.62` + `3713eb6`)**：下线偏弱的 `20K`，默认直通 `18K 小智机`（13 路）；PC 端 `katago_server/server.py` 校准为 `18K(rank_18k/2v/t=0.90)` → `17K(rank_17k/3v/t=0.80)` → `16K(rank_16k/4v/t=0.70)` → `15K(rank_15k/6v/t=0.60)`，杜绝残局白送大龙。
  4. **0 延迟「鹰眼危险雷达」(`v9.64`)**：取消引发孩子抗拒的 2.5 秒乌龟硬等待，改为平时 0 延迟丝滑落子，仅在己方棋子被叫吃（剩 1 口气）时拉响红色警报条，并保留正向「鹰眼狙击手勋章」（均时 >= 2.5 秒）。
  5. **学期总复习 12 道真题全量录入与多步互动 (`v9.65`)**：新增 `src/data/puzzles-semester-review.ts` 完整录入 2026-12-05 棋院学期总复习 12 题（标注森森首错第 1/7/11 题），升级 `DailyChallengeView.tsx` 支持「黑 1 → 白 2 自动应手 → 黑 3/5 绝杀」真实多步互动，`semester-review.test.ts` + 题库共 123 项测试全绿。
  6. **让子棋 PC KataGo 同步修复 (`v9.66`)**：修复 `createHandicapBoard` 未将让子同步给 PC KataGo 导致 AI 下在让子星位卡死的 Bug，同步将让子局贴目设为 `0.5`，并补充 AI 非法落子本地兜底。

---

## 2. 踩坑挑战与死胡同 (Challenges & Failed Attempts)
1. **每手 2.5 秒硬等待（“乌龟模式”）引发 5 至 6 岁孩子强烈抗拒**：
   - 实测森森极度排斥被强行卡住 2.5 秒不让落子；绝对不要再恢复每手硬锁倒计时。保持 0 延迟落子 + 仅在被叫吃（1 口气）时触发「鹰眼危险雷达」，配合家长口头引导“让 4 子稳稳下完 1 盘”。
2. **让子棋未向 KataGo 传让子导致开局卡死**：
   - `GoCore.createHandicapBoard` 只改 `grid` 不写 `moveHistory`；必须在 `BoardState.handicapStones` 记录初始让子，由 `PcKataGoClient.requestMove` 在发给 `server.py` 前置为黑棋 `play B` 序列，同时在 `FullGameSparringView.tsx` 保留 `res.error` 本地引擎兜底。
3. **PC KataGo 18K 档位 `visits = 1` + `temp = 1.20` 导致残局失智白送 39 子大龙**：
   - `visits = 1` 零步搜索在残局杀气中会频繁脱先送大龙，所有全盘档位必须保持 `visits >= 2`。
4. **路由器 `GOOGLE-5G` 同频隔离与 HTTPS 混合内容拦截**：
   - 小米平板必须连 `GOOGLE`（2.4G）并直接访问 `http://192.168.10.135:8765`；`katago_server/server.py` 随会话重启会停止，使用前需确认已拉起。
5. **PowerShell 与 Git TLS**：
   - PowerShell 分隔符用 `;` 不用 `&&`；`git push` 遇 OpenSSL EOF 加 `-c http.sslBackend=schannel`。

---

## 3. 跑通的成功经验 (Successes & Key Patterns)
1. **D1 云端棋谱逐手回放诊断**：
   - 通过 `https://api.cloudflare.com/client/v4/accounts/006960eb51dac6fb10e8b8b253083c1f/d1/database/87149d92-522c-4fe4-a4ed-6a6b9d4fef29/query`（Token 见 `functions/api/record.js`）可秒拉 `game_records` 回放提子、1 路废子、终局子+空，精准定位“吃子赢但数子输在没留空”等真实短板。
2. **纸质讲义真题录入标准流程**：
   - 先用 Python Pillow 裁切高分辨率行图 → 逐石核对坐标 → 用 `GoCore.playMove` 写 Vitest 数学合法性测试（如 `semester-review.test.ts`）验证每一步落子与提子 → 接入 `daily-challenges.ts` 每日轮换池。
3. **单文件打包瘦身**：
   - 隐藏冗余入口后，`dist/index.html` 稳定控制在 ~597 kB（gzip ~171 kB），`npm run build` 仅需 1 至 2 秒。

---

## 4. 下一棒唯一待办 (Next Problem to Solve)
- **下一阶段唯一待办**：按寒假前过渡节奏持续跟踪森森的云端 D1 棋谱（特别是「让 4 子 / 让 2 子」13 路全盘是否稳步拉长思考时间、开始留空与停一手）；若家长后续反馈仍需轻度防连点，可评估按需加一个可选的「1.2 秒轻瞄准开关」或将 PC KataGo 配置为 Windows 开机静默自启；若有棋院新讲义，按标准流程追加进每日打卡题池。

---

## 5. 核心重要文件清单 (Important Files ONLY)
- `src/App.tsx`（默认入口 `'daily'`、每日 2 步流水线状态 `pipelineState` 联动）
- `src/components/KidNavbar.tsx`（极简 2 栏导航：每日打卡 + 全盘陪练）
- `src/components/DailyChallengeView.tsx`（8 题流水线、多步互动 `activeNode`、当场错题闪电二刷、分类白话总结弹窗）
- `src/data/daily-challenges.ts`（每日 8 题均衡派题、`weiqi_mistake_queue_v1` 跨日错题复仇队列、`DAILY_TARGET_COUNT = 8`）
- `src/data/puzzles-semester-review.ts`（2026-12-05 棋院学期总复习 12 道多步真题）
- `src/components/FullGameSparringView.tsx`（18K 至 15K 全盘对弈、0 延迟鹰眼危险雷达、让子防卡死兜底、防重复上传 D1）
- `src/engine/go-core.ts` 与 `src/engine/pc-katago-client.ts`（`handicapStones` 与 PC KataGo 同步）
- `katago_server/server.py`（`ThreadingHTTPServer`，端口 `8765`，18K 至 15K 算气阶梯参数）
- `src/engine/semester-review.test.ts`（12 道学期真题数学合法性测试）
- `src/version.ts` 与 `public/sw.js`（当前版本 `v9.66`）
