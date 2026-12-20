# 全局状态与交接档案 (STATE.md)

## 1. 全局目标与当前总进度 (Overview & Progress)
- **阶段目标**：寒假过渡期（2026-12 至 2027-01-20 开营前），助力森森（大三班）从“纯吃子”平滑过渡到“两眼做活、占角围空、稳步落子”，对接 **2027-01-20 至 01-29 寒假入门加强集训（19 至 15 级）** 与 **2027-02-25 春季基础精品 2 班（14 至 10 级）**；寒假班上 15K 后（2027-02 起）再开通新博少儿会员打真人实战。
- **当前线上与 APK 交付版本 (`v9.69`, commit `d1772f1`)**：
  1. **纯离线 ARM64 KataGo APK 全面落地 (`v9.67`)**：新建极简原生 Android WebView 壳（`android-app/`，仅 ~8.2 MB，固定签名 `android-app/keystore/default_release.keystore`），内置 GitHub Actions 交叉编译的官方 `KataGo v1.15.3` ARM64 Eigen 二进制（`libkatago.so`），通过本机 `127.0.0.1:8765` 托管单模型双用（`-model` 与 `-human-model` 均加载 `b18c384nbt-humanv0.bin.gz`，95 MB），支持首次启动双通道模型落盘（公网直链 / 局域网 `server.py` 秒传 / 本地文件导入），彻底摆脱笔记本电脑。
  2. **码云 + GitHub 双层在线更新闭环 (`v9.68`)**：
     - 日常改前端/加题库：GitHub Actions 约 1.5 分钟自动编译并推送 `update.json` + `app.dat`（压缩仅 ~172 KB）至码云公开仓库 `https://gitee.com/ozr2117/kid-go-updates`，平板联网启动 1 秒后台静默热更落盘至 `filesDir/web/index.html`，无需重装 APK；
     - 原生壳/引擎升级：GitHub Actions 内网秒发 GitHub Release 签名 APK 并写入 `gh-proxy.com` 国内加速直链至码云 `update.json`，平板一键弹窗下载并通过 `FileProvider` 无感覆盖安装（保留打卡记录与 95 MB 模型）。
  3. **Android 端 UI 精简与防误触退出 (`v9.68` 至 `v9.69`)**：
     - 隐藏 Android 离线 App 内多余的顶栏「全屏」按钮（App 已默认系统级沉浸横屏全屏）；
     - 全盘陪练内绿色算力标签自动正名为「平板离线算力」；
     - 左上角 `↻ v9.69` 弹窗接入原生「检查码云更新」「模型管理」及底部防误触「退出应用（关闭后台棋力引擎）」（调用 `finishAndRemoveTask()` + `exitProcess(0)` 彻底释放 ~1 GB 后台进程内存）；
     - 已核实 `cloud-recorder.ts` 对 `127.0.0.1:8765` 强制走 `https://weiqi-kids.pages.dev/api/record` 上传 D1，断网暂存本地、下次连 Wi-Fi 自动补传。
  4. **既有核心能力持续保留 (`v9.60` 至 `v9.66`)**：极简 2 栏每日流水线（8 题精选打卡 + 错题闪电二刷/次日复仇 → 1 盘全盘实战）、18K 至 15K 算气阶梯（`visits = 2 至 6`）、0 延迟「鹰眼危险雷达」、学期总复习 12 道多步真题、让子棋 `handicapStones` 与 `komi = 0.5` 同步。

---

## 2. 踩坑挑战与死胡同 (Challenges & Failed Attempts)
1. **GitHub Actions 交叉编译 KataGo v1.15.3 (Android NDK) 的两个必坑点**：
   - Android NDK toolchain 默认屏蔽宿主机包查找，必须动态定位 `Eigen3Config.cmake` 传入 `-DEigen3_DIR="$EIGEN_CMAKE_DIR" -DCMAKE_FIND_ROOT_PATH_MODE_PACKAGE=BOTH`；
   - Android Bionic libc 编译 `core/sha2.cpp` 报错未定义字节序，必须加 `-DBYTE_ORDER=__BYTE_ORDER__ -DLITTLE_ENDIAN=__ORDER_LITTLE_ENDIAN__ -DBIG_ENDIAN=__ORDER_BIG_ENDIAN__`。
2. **码云（Gitee）OTA 发布的三个实测风控坑（严禁再踩）**：
   - **API 建仓默认强制私有**：即使传 `private: false` 创建，仍会变私有返回 `403`，必须再用 `PATCH` 设为 `private: false`（`ozr2117/kid-go-updates` 已设为公开）；
   - **GitHub Actions 海外节点往码云传 8.2 MB APK 会超时**：切勿再往码云上传大 APK；改由 GitHub Release 内网秒传 + 码云仅承载 `update.json` 与 `app.dat`（172 KB 2 秒推完）；
   - **码云禁止 raw 直链 `.html` 后缀（返回 `HTTP 451`）**：前端热更文件在码云仓库必须命名为 `app.dat`（内容仍为 `dist/index.html`，App 端校验 `<html` 头部后重命名为本地 `index.html`），绝不能改回 `index.html`！
   - **码云 `git push` 认证格式**：必须使用 `https://${GITEE_OWNER}:${GITEE_TOKEN}@gitee.com/...` 并加 `GIT_TERMINAL_PROMPT=0`，不能用 GitHub 的 `oauth2:` 前缀。
3. **本机 `npm ci` 与 lockfile 不同步**：GitHub Actions 必须用 `npm install --no-audit --no-fund`（Node 22），不要用 `npm ci`。
4. **Redmi K30 Pro 真机测试后必须强制退程序并彻底熄屏**：
   - 家长明确要求：**以后每次 K30 Pro 真机测试完毕，必须执行 `am force-stop com.kidgo.paradise; su -c 'svc power stayon false'; input keyevent 223` 并核验 `dumpsys power | grep mWakefulness=` 返回 `mWakefulness=Asleep`**，严禁留着亮屏。
5. **既有教学与引擎红线（勿重复踩坑）**：
   - 严禁恢复每手 2.5 秒硬等待“乌龟模式”（引发孩子强烈抗拒）；
   - 18K 至 15K 全盘档位必须保持 `visits >= 2`（`visits = 1` 会残局白送大龙）；
   - PowerShell 分隔符用 `;` 不用 `&&`；`git push` 遇 OpenSSL EOF 加 `-c http.sslBackend=schannel`。

---

## 3. 跑通的成功经验 (Successes & Key Patterns)
1. **单模型双用大幅瘦身与提速**：
   - KataGo 在 `humanSLChosenMoveProp = 1.0` 模式下实测 `-model b18c384nbt-humanv0.bin.gz -human-model b18c384nbt-humanv0.bin.gz` 100% 合法，省一半体积与内存；
   - Redmi K30 Pro（骁龙 865）真机实测：冷启动就绪 4 至 5 秒，13 路让 4 子热态单步耗时 `18K(2v) ~1.3s`、`17K(3v) 1.97s`、`16K(4v) 2.43s`、`15K(6v) 3.43s`（小米平板 6 Pro 骁龙 8+ Gen 1 更快）。
2. **Android 10+ 免 Root 执行原生二进制规范**：
   - 将交叉编译的 `katago` 放入 `jniLibs/arm64-v8a/libkatago.so`，配合 `android:extractNativeLibs="true"` 与 `useLegacyPackaging = true`，通过 `applicationInfo.nativeLibraryDir` 启动，并开独立 daemon 线程持续消费 `stderr` 防死锁。
3. **固定签名与无感覆盖升级**：
   - 复用全局密钥库 `android-app/keystore/default_release.keystore`，`debug` 与 `release` 绑定同一 `signingConfig`，覆盖升级 100% 保留本地打卡进度与 95 MB 模型。
4. **GitHub Actions 缓存加速与双层 OTA**：
   - `actions/cache@v4` 已缓存编译好的 `libkatago.so`（key: `katago-v1.15.3-arm64-eigen-v1`），后续任何改动云端构建 + 发布到 GitHub Release & 码云仅需 **1 分 20 秒 至 1 分 40 秒**；
   - GitHub Secrets 已托管 `GITEE_TOKEN` 与 `GITEE_OWNER`（`ozr2117`）。
5. **D1 云端棋谱逐手回放诊断**：
   - 通过 `https://api.cloudflare.com/client/v4/accounts/006960eb51dac6fb10e8b8b253083c1f/d1/database/87149d92-522c-4fe4-a4ed-6a6b9d4fef29/query`（Token 见 `functions/api/record.js`）可秒拉 `game_records` 回放提子、1 路废子、终局子+空。

---

## 4. 下一棒唯一待办 (Next Problem to Solve)
- **当前无未完工程阻塞，进入日常实战追踪与迭代期**：
  - 下一新窗口优先根据家长反馈执行其一：（A）拉取小米平板离线 APK 实战上传至 Cloudflare D1 的最新棋谱做针对性复盘与弱项加题（每次改题推送 `master` 后，平板 1 秒自动热更新，无需再重装 APK）；或（B）根据森森在寒假过渡期的实战表现，针对性补充「两眼做活 / 1 路防废子 / 官子收束」专项题库。

---

## 5. 核心重要文件清单 (Important Files ONLY)
- `.github/workflows/build-android-apk.yml`（云端交叉编译 ARM64 KataGo、签名打包 APK、发布 GitHub Release 与推送码云 `update.json` + `app.dat`）
- `android-app/app/build.gradle.kts` 与 `android-app/app/src/main/AndroidManifest.xml`（`versionCode=969`、`versionName="9.69"`、固定签名、沉浸横屏、`FileProvider`）
- `android-app/app/src/main/java/com/kidgo/paradise/KataGoEngine.kt`（托管 `libkatago.so`、单模型双用、18K 至 15K 阶梯与增量 GTP 同步）
- `android-app/app/src/main/java/com/kidgo/paradise/LocalHttpServer.kt`（`127.0.0.1:8765` 服务、热更目录 `filesDir/web/` 优先加载、`/api/status`、`/api/move`、`/api/health`）
- `android-app/app/src/main/java/com/kidgo/paradise/UpdateManager.kt`（码云双层在线更新调度：前端 `app.dat` 秒级热更 + APK 覆盖安装）
- `android-app/app/src/main/java/com/kidgo/paradise/MainActivity.kt`（WebView 桥接 `AndroidKataGo`、首次模型导入双通道引导、防误触 `exitApp()`）
- `src/components/KidNavbar.tsx`（极简 2 栏导航、Android 隐藏全屏键、左上角 `↻ v9.69` 弹窗含检查码云更新 / 模型管理 / 退出应用）
- `src/components/FullGameSparringView.tsx`（18K 至 15K 全盘对弈、0 延迟鹰眼危险雷达、「平板离线算力」标识、让子防卡死兜底）
- `src/engine/pc-katago-client.ts` 与 `src/engine/cloud-recorder.ts`（优先直连 `127.0.0.1:8765` 与线上 D1 棋谱直传/离线补传）
- `src/components/DailyChallengeView.tsx`、`src/data/daily-challenges.ts`、`src/data/puzzles-semester-review.ts`（每日 8 题流水线、错题回炉、12 道多步学期真题）
- `katago_server/server.py`（PC 端兼容服务 + `/api/model/human-sl` 局域网模型秒传端点）
- `functions/api/record.js`（Cloudflare D1 棋谱上报与 REST 查询 Token）
- `src/version.ts`（当前版本 `v9.69`）
