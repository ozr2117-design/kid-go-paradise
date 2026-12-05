import { PuzzleData } from '../types/go';

/**
 * 2026-12-05 棋院学期总复习卷（12 道连环手筋真题）
 * 全量支持「黑 1 → 白 2 自动应手 → 黑 3/5 绝杀」多步真实互动！
 * 其中第 1 题、第 7 题、第 11 题为森森课堂首次做错的重点巩固题。
 */
export const SEMESTER_REVIEW_PUZZLES: PuzzleData[] = [
  // 第 1 题（森森课堂错题 #1）：切断向一路连环追吃 4 子
  {
    id: 'sem-rev-01',
    title: '学期复习第1题（错题巩固）·切断赶往一路',
    category: 'tactics',
    difficulty: 'medium',
    boardSize: 9,
    initialTurn: 'black',
    description: '【课堂错题巩固】中间两颗白子想回家！先切断白棋右边的退路，再一路把白棋赶进 1 路死胡同全歼！（需连下 3 步黑棋）',
    voicePrompt: '先切断白棋右边退路叫吃，再一路封锁把白棋赶进一路死胡同！',
    hint: '第 1 步先在 (6, 8) 切断叫吃，千万别先下底线让白棋连回家！',
    explanation: '如果先下底线 (5, 9)，白棋就会从 (6, 8) 连上援军逃跑。正解是黑 1 先在 (6, 8) 切断叫吃，白 2 只能往底线逃，黑 3 在 (6, 9) 封死右路，白 4 往左爬后黑 5 关门全吃 4 子！',
    initialBoard: {
      black: [
        { x: 4, y: 4 },
        { x: 4, y: 5 },
        { x: 3, y: 6 },
        { x: 5, y: 6 },
        { x: 3, y: 7 },
      ],
      white: [
        { x: 2, y: 5 },
        { x: 3, y: 5 },
        { x: 5, y: 5 },
        { x: 6, y: 5 },
        { x: 4, y: 6 },
        { x: 4, y: 7 },
        { x: 6, y: 7 },
      ],
    },
    solutionTree: {
      move: { x: 5, y: 7 },
      isCorrect: true,
      comment: '漂亮！第 1 步切断退路叫吃！',
      children: [
        {
          move: { x: 4, y: 8 },
          comment: '白棋被迫往 1 路逃跑！快封住它右边！',
          children: [
            {
              move: { x: 5, y: 8 },
              isCorrect: true,
              comment: '好棋！封死右路，白棋只剩最后一条死胡同！',
              children: [
                {
                  move: { x: 3, y: 8 },
                  comment: '白棋往左爬，最后一步关门吃！',
                  children: [
                    {
                      move: { x: 2, y: 8 },
                      isCorrect: true,
                      comment: '大获全胜！一口气提吃 4 颗白子！',
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    },
  },

  // 第 2 题：切断援军叫吃 + 封头
  {
    id: 'sem-rev-02',
    title: '学期复习第2题·切断叫吃再封头',
    category: 'tactics',
    difficulty: 'easy',
    boardSize: 9,
    initialTurn: 'black',
    description: '白棋两颗子在中间想往上连接援军！黑棋先从上方切断叫吃，再迎头封锁！（2 步黑棋）',
    voicePrompt: '先切断白棋上面回家的路，白棋往下跑时迎头封住它！',
    hint: '第 1 步先在 (5, 5) 切断叫吃，白棋往下跑后在 (5, 8) 迎头封锁！',
    explanation: '黑 1 必须先在 (5, 5) 切断白棋与上方援军的联络并叫吃；白 2 被迫往下长气，黑 3 在 (5, 8) 迎头封锁，彻底把白棋按在包围圈里！',
    initialBoard: {
      black: [
        { x: 3, y: 4 },
        { x: 2, y: 5 },
        { x: 5, y: 5 },
        { x: 3, y: 6 },
      ],
      white: [
        { x: 4, y: 3 },
        { x: 3, y: 5 },
        { x: 4, y: 5 },
      ],
    },
    solutionTree: {
      move: { x: 4, y: 4 },
      isCorrect: true,
      comment: '精准切断叫吃！白棋回不了家啦！',
      children: [
        {
          move: { x: 4, y: 6 },
          comment: '白棋往下逃跑，迎头封住它！',
          children: [
            {
              move: { x: 4, y: 7 },
              isCorrect: true,
              comment: '太棒了！迎头封锁，白棋无路可逃！',
            },
          ],
        },
      ],
    },
  },

  // 第 3 题：向友军厚势赶吃
  {
    id: 'sem-rev-03',
    title: '学期复习第3题·把白棋赶向黑棋伏兵',
    category: 'tactics',
    difficulty: 'easy',
    boardSize: 9,
    initialTurn: 'black',
    description: '下面有两颗黑棋伏兵在等着！黑棋从右边叫吃，把白棋往黑棋伏兵怀里赶！（2 步黑棋）',
    voicePrompt: '下面有黑棋伏兵接应！先从右边叫吃，再贴身封锁！',
    hint: '第 1 步在 (5, 5) 叫吃，白棋往下跑后在 (5, 6) 接住伏兵封死右边！',
    explanation: '叫吃要向自己人多的方向赶！黑 1 在 (5, 5) 叫吃，白 2 只能往下跑进黑棋伏兵圈，黑 3 在 (5, 6) 连成铁墙，白棋插翅难飞！',
    initialBoard: {
      black: [
        { x: 3, y: 3 },
        { x: 1, y: 4 },
        { x: 2, y: 4 },
        { x: 2, y: 6 },
        { x: 4, y: 6 },
      ],
      white: [
        { x: 2, y: 2 },
        { x: 2, y: 3 },
        { x: 3, y: 4 },
      ],
    },
    solutionTree: {
      move: { x: 4, y: 4 },
      isCorrect: true,
      comment: '方向选得太准了！把白棋赶向伏兵！',
      children: [
        {
          move: { x: 3, y: 5 },
          comment: '白棋往下跑，快连上伏兵关门！',
          children: [
            {
              move: { x: 4, y: 5 },
              isCorrect: true,
              comment: '关门大吉！白棋彻底钻进了黑棋口袋！',
            },
          ],
        },
      ],
    },
  },

  // 第 4 题：边线封锁向一路赶吃
  {
    id: 'sem-rev-04',
    title: '学期复习第4题·边线封锁向一路赶',
    category: 'tactics',
    difficulty: 'medium',
    boardSize: 9,
    initialTurn: 'black',
    description: '黑棋要吃掉边路落单的白子！从外侧叫吃并牢牢封住右边，把白棋压向 1 路死线！（2 步黑棋）',
    voicePrompt: '从外边叫吃把白棋往底线赶，千万别让它往右边大广场跑！',
    hint: '第 1 步先在 (7, 7) 封住右边叫吃，白棋往下逃时在 (7, 8) 继续封死！',
    explanation: '黑 1 在 (7, 7) 从外侧叫吃，逼白 2 往底线逃跑；黑 3 在 (7, 8) 稳稳立下封锁右路，白棋被死死困在 1 路边线无处可逃！',
    initialBoard: {
      black: [
        { x: 5, y: 4 },
        { x: 5, y: 5 },
        { x: 3, y: 6 },
        { x: 4, y: 6 },
        { x: 2, y: 7 },
        { x: 3, y: 7 },
      ],
      white: [
        { x: 3, y: 5 },
        { x: 4, y: 5 },
        { x: 1, y: 6 },
        { x: 2, y: 6 },
        { x: 5, y: 6 },
        { x: 1, y: 7 },
      ],
    },
    solutionTree: {
      move: { x: 6, y: 6 },
      isCorrect: true,
      comment: '外侧叫吃！封死大广场退路！',
      children: [
        {
          move: { x: 5, y: 7 },
          comment: '白棋往下跑，继续在右边立下封锁！',
          children: [
            {
              move: { x: 6, y: 7 },
              isCorrect: true,
              comment: '严丝合缝！白棋被彻底锁死在底边！',
            },
          ],
        },
      ],
    },
  },

  // 第 5 题：切断向一路赶吃 5 子
  {
    id: 'sem-rev-05',
    title: '学期复习第5题·切断接不归吃5子',
    category: 'tactics',
    difficulty: 'medium',
    boardSize: 9,
    initialTurn: 'black',
    description: '横向四颗白棋被黑墙压在下方！先切断它们右边的连接，再一步全歼 5 颗白子！（2 步黑棋）',
    voicePrompt: '先切断右边回家的路，等白棋往下逃，一口气吃掉 5 颗白子！',
    hint: '第 1 步在 (5, 8) 切断叫吃，白棋往下逃后在 (3, 9) 一锅端！',
    explanation: '黑 1 在 (5, 8) 果断切断并叫吃，白 2 只能往 (3, 8) 逃跑但只剩 1 路最后一口气，黑 3 在 (3, 9) 提吃整排 5 颗白子！',
    initialBoard: {
      black: [
        { x: 1, y: 5 },
        { x: 2, y: 5 },
        { x: 3, y: 5 },
        { x: 4, y: 5 },
        { x: 5, y: 5 },
        { x: 0, y: 6 },
        { x: 5, y: 6 },
        { x: 1, y: 7 },
        { x: 3, y: 7 },
      ],
      white: [
        { x: 1, y: 6 },
        { x: 2, y: 6 },
        { x: 3, y: 6 },
        { x: 4, y: 6 },
        { x: 6, y: 6 },
        { x: 5, y: 7 },
        { x: 6, y: 7 },
      ],
    },
    solutionTree: {
      move: { x: 4, y: 7 },
      isCorrect: true,
      comment: '精准切断叫吃！白棋连不回家啦！',
      children: [
        {
          move: { x: 2, y: 7 },
          comment: '白棋往左边逃，只剩最后一口气啦！快吃掉！',
          children: [
            {
              move: { x: 2, y: 8 },
              isCorrect: true,
              comment: '太痛快了！一锅端提吃 5 颗白子！',
            },
          ],
        },
      ],
    },
  },

  // 第 6 题：边线致命提吃
  {
    id: 'sem-rev-06',
    title: '学期复习第6题·边线一击提吃',
    category: 'tactics',
    difficulty: 'easy',
    boardSize: 9,
    initialTurn: 'black',
    description: '底边白棋露出致命破绽！找准那颗只剩一口气的白子，一子提吃并切断底部白棋！',
    voicePrompt: '找准只剩一口气的白子，落子提吃，同时叫吃底边白棋！',
    hint: '下在 (4, 9) 直接提吃白子并叫吃右边白子！',
    explanation: '白棋 (4, 8) 只剩 (4, 9) 最后一口气，黑棋直接下在 (4, 9) 提吃该子，同时反过来叫吃 (5, 9) 白子，一举两得！',
    initialBoard: {
      black: [
        { x: 3, y: 6 },
        { x: 2, y: 7 },
        { x: 4, y: 7 },
        { x: 5, y: 7 },
      ],
      white: [
        { x: 4, y: 6 },
        { x: 5, y: 6 },
        { x: 3, y: 7 },
        { x: 6, y: 7 },
        { x: 4, y: 8 },
      ],
    },
    solutionTree: {
      move: { x: 3, y: 8 },
      isCorrect: true,
      comment: '精准提吃！同时叫吃底边白子！',
    },
  },

  // 第 7 题（森森课堂错题 #2）：边线经典接不归 5 子全歼
  {
    id: 'sem-rev-07',
    title: '学期复习第7题（错题巩固）·边线接不归吃5子',
    category: 'tactics',
    difficulty: 'hard',
    boardSize: 9,
    initialTurn: 'black',
    description: '【课堂错题巩固】底边白棋想连成一片！先从右边叫吃 1 路白子，逼白棋自己连成“接不归”，再一口吞掉 5 颗白子！（2 步黑棋）',
    voicePrompt: '先从右边叫吃一路白子，逼它连在一起自紧气，再一口吃光五颗白棋！',
    hint: '第 1 步先在 (5, 9) 叫吃底边单子，白棋连上后在 (2, 9) 全部提光！',
    explanation: '这题非常经典！如果先下 (2, 9)，白棋就会在 (3, 9) 连上底边子逃跑。正解是黑 1 先在 (5, 9) 叫吃，逼白 2 在 (3, 9) 粘连自紧气，此时整块 5 颗白子只剩 (2, 9) 一口气，黑 3 一口全歼！',
    initialBoard: {
      black: [
        { x: 1, y: 4 },
        { x: 2, y: 5 },
        { x: 3, y: 5 },
        { x: 1, y: 6 },
        { x: 3, y: 6 },
        { x: 0, y: 7 },
        { x: 3, y: 7 },
      ],
      white: [
        { x: 4, y: 5 },
        { x: 2, y: 6 },
        { x: 4, y: 6 },
        { x: 1, y: 7 },
        { x: 2, y: 7 },
        { x: 4, y: 7 },
        { x: 3, y: 8 },
      ],
    },
    solutionTree: {
      move: { x: 4, y: 8 },
      isCorrect: true,
      comment: '绝妙好手！先叫吃底边白子逼它自紧气！',
      children: [
        {
          move: { x: 2, y: 8 },
          comment: '白棋粘连后整块只剩 1 口气！快一锅端！',
          children: [
            {
              move: { x: 1, y: 8 },
              isCorrect: true,
              comment: '太神勇了！经典接不归，一口吃掉 5 颗白子！',
            },
          ],
        },
      ],
    },
  },

  // 第 8 题：方向叫吃扑杀 4 子
  {
    id: 'sem-rev-08',
    title: '学期复习第8题·方向叫吃封杀4子',
    category: 'tactics',
    difficulty: 'medium',
    boardSize: 9,
    initialTurn: 'black',
    description: '竖排三颗白棋被黑棋夹在中间！从上方叫吃把白棋赶向黑棋伏兵，2 步全吃 4 颗白子！（2 步黑棋）',
    voicePrompt: '先封住上面的逃跑口叫吃，把白棋赶向黑棋口袋，一口吃掉 4 颗！',
    hint: '第 1 步先在 (4, 5) 叫吃，白棋往左逃后在 (3, 6) 关门吃！',
    explanation: '黑 1 必须先在 (4, 5) 封住上方出口叫吃（若先下下面白棋就从上方逃掉了）；白 2 只能往 (4, 6) 逃跑，黑 3 在 (3, 6) 关门提吃 4 颗白子！',
    initialBoard: {
      black: [
        { x: 4, y: 3 },
        { x: 6, y: 3 },
        { x: 5, y: 4 },
        { x: 5, y: 5 },
        { x: 2, y: 6 },
        { x: 3, y: 6 },
        { x: 5, y: 6 },
        { x: 4, y: 7 },
        { x: 5, y: 7 },
      ],
      white: [
        { x: 4, y: 4 },
        { x: 6, y: 4 },
        { x: 4, y: 5 },
        { x: 6, y: 5 },
        { x: 4, y: 6 },
        { x: 6, y: 6 },
        { x: 6, y: 7 },
      ],
    },
    solutionTree: {
      move: { x: 3, y: 4 },
      isCorrect: true,
      comment: '封住上方出口叫吃！方向完全正确！',
      children: [
        {
          move: { x: 3, y: 5 },
          comment: '白棋往左撞墙，快关门提吃 4 子！',
          children: [
            {
              move: { x: 2, y: 5 },
              isCorrect: true,
              comment: '漂亮！一口气提吃 4 颗白子！',
            },
          ],
        },
      ],
    },
  },

  // 第 9 题：边线一路追吃 3 子
  {
    id: 'sem-rev-09',
    title: '学期复习第9题·边线一路追吃3子',
    category: 'tactics',
    difficulty: 'medium',
    boardSize: 9,
    initialTurn: 'black',
    description: '右下方两颗白棋被黑棋压在边线！先从左边叫吃，把白棋赶向右侧黑子关门吃掉！（2 步黑棋）',
    voicePrompt: '先保护好自己并从左边叫吃，把白棋赶进右下死胡同！',
    hint: '第 1 步先在 (6, 9) 叫吃，白棋往右逃后在 (8, 9) 关门吃掉 3 子！',
    explanation: '黑 1 在 (6, 9) 叫吃，既救活了自己又切断白棋左边退路；白 2 被迫往 1 路 (7, 9) 逃跑，黑 3 在 (8, 9) 关门提吃 3 颗白子！',
    initialBoard: {
      black: [
        { x: 2, y: 4 },
        { x: 0, y: 6 },
        { x: 1, y: 6 },
        { x: 2, y: 6 },
        { x: 5, y: 6 },
        { x: 6, y: 6 },
        { x: 3, y: 7 },
        { x: 4, y: 7 },
        { x: 7, y: 7 },
      ],
      white: [
        { x: 4, y: 3 },
        { x: 4, y: 4 },
        { x: 4, y: 5 },
        { x: 3, y: 6 },
        { x: 4, y: 6 },
        { x: 0, y: 7 },
        { x: 1, y: 7 },
        { x: 2, y: 7 },
        { x: 5, y: 7 },
        { x: 6, y: 7 },
      ],
    },
    solutionTree: {
      move: { x: 5, y: 8 },
      isCorrect: true,
      comment: '好棋！从左边叫吃，把白棋赶进死角！',
      children: [
        {
          move: { x: 6, y: 8 },
          comment: '白棋往 1 路逃，快在右边关门！',
          children: [
            {
              move: { x: 7, y: 8 },
              isCorrect: true,
              comment: '关门大吉！稳稳吃掉 3 颗白子！',
            },
          ],
        },
      ],
    },
  },

  // 第 10 题：5 步边线连环追吃
  {
    id: 'sem-rev-10',
    title: '学期复习第10题·5步边线连环追杀',
    category: 'tactics',
    difficulty: 'hard',
    boardSize: 9,
    initialTurn: 'black',
    description: '压轴挑战！先切断白棋右边退路，再把白棋一路逼进底线死胡同，连下 3 步黑棋全歼！（3 步黑棋）',
    voicePrompt: '先切断右边退路叫吃，再在底边封右路，最后一步在左边关门吃！',
    hint: '黑 1 (8, 8) → 黑 3 (8, 9) 封死右路 → 黑 5 (5, 9) 关门吃掉 3 子！',
    explanation: '黑 1 在 (8, 8) 切断白子与右上援军的联络；白 2 下到 1 路 (7, 9) 后，黑 3 在 (8, 9) 封死右路；白 4 往左爬到 (6, 9) 时只剩最后一口气，黑 5 在 (5, 9) 一口吃掉 3 子！',
    initialBoard: {
      black: [
        { x: 2, y: 4 },
        { x: 1, y: 6 },
        { x: 2, y: 6 },
        { x: 3, y: 6 },
        { x: 5, y: 6 },
        { x: 6, y: 6 },
        { x: 0, y: 7 },
        { x: 4, y: 7 },
        { x: 5, y: 7 },
      ],
      white: [
        { x: 4, y: 5 },
        { x: 5, y: 5 },
        { x: 6, y: 5 },
        { x: 4, y: 6 },
        { x: 7, y: 6 },
        { x: 1, y: 7 },
        { x: 2, y: 7 },
        { x: 3, y: 7 },
        { x: 6, y: 7 },
      ],
    },
    solutionTree: {
      move: { x: 7, y: 7 },
      isCorrect: true,
      comment: '第 1 步精准切断右边退路！',
      children: [
        {
          move: { x: 6, y: 8 },
          comment: '白棋往底边逃，快封死它右边的路！',
          children: [
            {
              move: { x: 7, y: 8 },
              isCorrect: true,
              comment: '漂亮！右边封死，白棋只能往左爬死胡同！',
              children: [
                {
                  move: { x: 5, y: 8 },
                  comment: '白棋只剩最后一口气，关门收网！',
                  children: [
                    {
                      move: { x: 4, y: 8 },
                      isCorrect: true,
                      comment: '五步绝杀！稳稳提吃 3 颗白子！',
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    },
  },

  // 第 11 题（森森课堂错题 #3）：中心十字双打吃
  {
    id: 'sem-rev-11',
    title: '学期复习第11题（错题巩固）·中心十字双打吃',
    category: 'tactics',
    difficulty: 'hard',
    boardSize: 9,
    initialTurn: 'black',
    description: '【课堂错题巩固】白棋大包围圈中间暗藏致命弱点！大胆钻进中心要点，一子同时叫吃两块白棋，白棋顾此失彼必丢大龙！（2 步黑棋）',
    voicePrompt: '别怕钻进去！找准中间十字要点双打吃，两块白棋同时只剩一口气！',
    hint: '黑 1 大胆下在 (4, 5) 形成双打吃，白棋救左边后黑 3 在 (5, 5) 提吃 4 颗白子！',
    explanation: '这题看起来吓人，其实黑 1 下在 (4, 5) 后自己有两口气非常安全，同时把左边 2 颗白子和下边 4 颗白子全部打成 1 口气（双打吃）！白 2 救左边，黑 3 在 (5, 5) 一口提吃下边 4 颗白子！',
    initialBoard: {
      black: [
        { x: 2, y: 1 },
        { x: 3, y: 1 },
        { x: 2, y: 2 },
        { x: 1, y: 3 },
        { x: 5, y: 3 },
        { x: 6, y: 3 },
        { x: 1, y: 4 },
        { x: 6, y: 4 },
        { x: 2, y: 5 },
        { x: 6, y: 5 },
        { x: 3, y: 6 },
        { x: 4, y: 6 },
        { x: 5, y: 6 },
      ],
      white: [
        { x: 4, y: 0 },
        { x: 4, y: 1 },
        { x: 3, y: 2 },
        { x: 5, y: 2 },
        { x: 2, y: 3 },
        { x: 4, y: 3 },
        { x: 2, y: 4 },
        { x: 5, y: 4 },
        { x: 3, y: 5 },
        { x: 4, y: 5 },
        { x: 5, y: 5 },
      ],
    },
    solutionTree: {
      move: { x: 3, y: 4 },
      isCorrect: true,
      comment: '神之一手！大胆钻进中心形成双打吃！',
      children: [
        {
          move: { x: 3, y: 3 },
          comment: '白棋救了左边两子，快提吃下边四颗白子！',
          children: [
            {
              move: { x: 4, y: 4 },
              isCorrect: true,
              comment: '漂亮复仇！一口提吃 4 颗白子！',
            },
          ],
        },
      ],
    },
  },

  // 第 12 题：压轴天罗地网枷吃 7 子
  {
    id: 'sem-rev-12',
    title: '学期复习第12题·压轴天罗地网枷吃',
    category: 'tactics',
    difficulty: 'hard',
    boardSize: 9,
    initialTurn: 'black',
    description: '压轴大题！左下五颗白棋想往外逃跑！直接叫吃会被白棋跑掉，必须先在远处布下“天罗地网”枷吃，再两步收网吃光 7 颗白子！（3 步黑棋）',
    voicePrompt: '直接叫吃白棋会跑掉哦！先在斜前方布下天罗地网枷住它，再把逃兵一网打尽！',
    hint: '黑 1 先下在 (5, 4) 凌空枷吃！白棋往上冲时黑 3 在 (4, 3) 挡住，白棋往右冲时黑 5 在 (6, 5) 全歼！',
    explanation: '高阶枷吃经典题！直接打吃白棋会顺利逃脱。黑 1 在 (5, 4) 凌空一罩，白 2 往 (4, 4) 冲时黑 3 在 (4, 3) 稳稳挡住，白 4 只能往 (5, 5) 挣扎，黑 5 在 (6, 5) 关门一口吃掉整整 7 颗白子！',
    initialBoard: {
      black: [
        { x: 2, y: 2 },
        { x: 1, y: 3 },
        { x: 1, y: 4 },
        { x: 2, y: 5 },
        { x: 5, y: 5 },
        { x: 3, y: 6 },
        { x: 4, y: 6 },
      ],
      white: [
        { x: 3, y: 1 },
        { x: 4, y: 1 },
        { x: 5, y: 2 },
        { x: 2, y: 3 },
        { x: 6, y: 3 },
        { x: 2, y: 4 },
        { x: 3, y: 4 },
        { x: 6, y: 4 },
        { x: 3, y: 5 },
        { x: 4, y: 5 },
      ],
    },
    solutionTree: {
      move: { x: 4, y: 3 },
      isCorrect: true,
      comment: '天罗地网！凌空枷吃太帅了！',
      children: [
        {
          move: { x: 3, y: 3 },
          comment: '白棋试图往上冲破包围，快挡住它！',
          children: [
            {
              move: { x: 3, y: 2 },
              isCorrect: true,
              comment: '稳稳挡住！白棋只能往另一个方向挣扎！',
              children: [
                {
                  move: { x: 4, y: 4 },
                  comment: '白棋往右冲，最后一步收网全歼！',
                  children: [
                    {
                      move: { x: 5, y: 4 },
                      isCorrect: true,
                      comment: '大满贯！天罗地网一口吃掉 7 颗白子！',
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    },
  },
];
