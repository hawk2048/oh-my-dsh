# 变更记录

## 0.6.2 — 2026-12-08

「闸门」「判死」也是隐喻，从说明、脚本输出与规则文档里换掉。

- **检查器输出**：`[判死]` → `[不合格]`，帮助文本、注释与档位说明一并对齐。以前跑一次检查会看到「✗ [判死]」，那是比报告正文更少见的说法。
- **说明与规则文档**：CHANGELOG、`docs/PLAIN-WRITING-PROMPT.md`、`report-style.md`、`skill-survey.md`、`eval-prompt.md` 里把「闸门」改成「检查」、「判死／判负」改成「不合格」。
- **有意保留的**：persona 与 `omd-plain-writing` 的「禁用词→替代」对照表、脚本里的禁用词清单、以及 CHANGELOG 里记录替换关系的行——这些地方必须展示被禁的原词，否则清单失去意义。

## 0.6.1 — 2026-12-08

P0 三条落地：技能正文改用检查认的词，检查器与测试共用一份词表，技能文档本身进 CI。

- **58 处正文用词替换**：台账→清单、闸门→检查、判据→判断标准、落盘→存成文件、骨架→结构、跑通→验证通过、判死→判为不合格、口径→统计标准、档位→篇幅区间、人判／机器判→由人看过／由脚本检查、裸奔→没有证据、地基→基础。这批词 persona 每轮都在禁，技能正文却在示范，模型学的是示范。`omd-plain-writing` 的对照表豁免——它的职责就是把禁用词和替代说法并排展示；`omd-doctor` 的「自检」触发词留在前言，正文改成「自查」。
- **修掉 3 处检查不合格**：`omd-observe` 的「裸奔」，以及 `omd-postmortem`、`omd-ralplan` 各一句超长句。现在 38 个技能全部通过 `report_lint.py --doc`。
- **词表单一真源**：`report_lint.py` 新增 `--dump-vocab`，导出 50 个词；`tests/vocabulary.test.mjs` 改为从检查器读取，不再手抄。旧测试漏了「裸奔」——检查判为不合格、测试却是绿的，这就是两份词表的代价。
- **检查进 CI**：同一测试逐文件跑 `--doc`，技能文档自己也必须过闸；没有 python 的机器上跳过并明确提示，不让它静默变绿。

## 0.6.0 — 2026-12-08

改对外说明，并把结构化表达接进调研报告的产出流程。

- **市场描述从讲架构改成讲收益**：`package.json`、`preset.yml`、`cordis.patch.yml` 三处统一为「说清需求，它自己走完规划、动手、评审、验证」。原来的描述是英文加一串技能名，新用户读完既不知道解决了什么麻烦，也记不住任何一个模式；技能清单属于 README，不属于选择器。
- **README 开头同步**：中英两版收益优先，OMC 溯源与技术定位收到同一段后半句，触发方式压成一句两种入口。
- **调研报告分体裁给结构**：`omd-research` 的「产出格式」新增两类判据——决策类（选型、方案对比）结论先行；分析类（现状调研、行业研究）先给发现、判断放最后。两类都不写背景介绍开场，并列三项以上改表格。
- **修掉一处规范打架**：收尾段原来要求「首句给结论」，与 `report-style.md` T1-8 禁止的「加粗结论 + 三条 bullet」正面冲突，也让调研报告和自身规范互相否定。现改成按体裁两选一，与 ralplan 对此事的裁决保持一致。

## 0.5.9 — 2026-12-08

清掉技能里的法律腔和黑话，并加一道回归测试，防止改完又长回来。

- **起因**：`omd-challenge` 明确要求输出「裁决」，`omd-ralplan` 通篇「仲裁 / 审议 / 收敛」。技能的语域会被模型照搬——写报告时就写成了「裁决分歧、收敛成共识计划」。而报告检查对这几个词完全不设防（词表命中 0），等于规范自己在教这套腔调。
- **改法**：裁决→结论，仲裁→汇总（汇总子代理、分歧识别与汇总），审议→讨论，收敛→归并 / 定下来 / 走完一轮，裁定与研判一并清掉。`omd-challenge` 的「反证之后给结论」保留三段式判定（采纳 / 修改后采纳 / 否决），只换标签。
- **顺带清理**：检查器早已判定为黑话、技能里却还在用的词——闭环 6 处、沉淀 5 处、兜底 2 处、收口 2 处、打穿 / 抓手 / 链路 各 1 处，全部换成日常说法。`omd-visual-verdict` 的正文措辞从「视觉裁决」改为「视觉比对」，技能名与触发词不动，避免破坏既有调用。
- **命令描述同步**：`commands/omd-commands.mjs` 里 ralplan / challenge / deep-interview 的提示文案一并改，否则斜杠命令仍会把旧词送进上下文。
- **回归防线**：新增 `tests/vocabulary.test.mjs`，扫描 37 个技能与命令模块，命中禁区词即失败；`omd-plain-writing` 豁免——它的职责就是把禁用词和替代说法并排展示。已接进 `tests/run.mjs`。

## 0.5.8 — 2026-12-08

修一个「算了但没报」的死检查：名词化。

- **问题**：`report_lint.py` 一直在统计「名词化」——把动作写成「进行了优化」「开展了调研」——但这条指标只写进 `metrics`，没有任何规则读它。也就是说这项检查装了但从来没响过。
- **影响**：名词化是最典型的 AI 腔之一，句子看着规整、读完不知道做了什么。它躲过检查，报告就多一层翻译腔。
- **修复**：补上规则，默认报警，`--strict` 不合格，并给出改法（进行了优化 → 改顺了）。`selftest.py` 加一条回归用例锁住，防止再退回「只统计不报」。

## 0.5.7 — 2026-12-08

把写作纪律从「事后清洗」挪到「生成时约束」，调研类产物交付前必须过机器检查。

- **问题**：`omd-research` 只约束结构（按 pyramid 写），没有任何文字层纪律，所以调研报告天然带 AI 腔；写完之后只能再喊一次 `omd-ai-slop-cleaner` 去擦。擦出来的是改写腔，不是人话，而且多花一轮。
- **根因**：写作检查（`report-style.md` + `report_lint.py` + 「不过不交」）只长在 `omd-autoresearch` 里，其余产出型技能一个都没接。
- **`omd-research` 加「交付前的写作检查」**：起草时按 `omd-plain-writing` 的纪律落笔；交付前把正文落到工作区文件，跑 `report_lint.py <file> --strict`，退出码非 0 就改到 PASS 再交。检查只管字面下限，结构仍归 pyramid，事实与来源仍归产出格式，三层各管一段。
- **检查器支持标准输入**：`report_lint.py -` 直接读 stdin，任何技能的草稿都能过闸，不必先落盘；文件模式不变。`selftest.py` 加两条对应用例（好文本过、烂文本拦），共 9 条。
- **`omd-ai-slop-cleaner` 重新定位**：明确写成「修旧稿」工具——别人的旧稿、已生成的长文、只有成品回不到生成过程的情况；新写的东西不走这里。这一条是这次改造的关键：不把责任落回事后清洗，才会真的在生成时把话说清楚。
- **`omd-plain-writing` 补交付动作**：写明交付前跑 `--strict`，退出码非 0 就改到 PASS。

## 0.5.6 — 2026-12-07

适配 DSH 0.2.3 的原生 Agent Teams，并把注释规范做成可执行门禁。

### 适配新框架：原生 Agent Teams

- **任务板从看不到变成默认开**：`@deepseek-ai/dsh-base` 已经注册了 `agent-team` 服务与 `team_task_create` / `team_task_list` / `team_task_get` / `team_task_update` 四个工具，但服务的 `defaultEnabled` 默认 false，工具按 agent 逐个下发，所以 omd 会话此前从来拿不到任务板。bundle patch 现在**按 id 覆盖** `agent-team` 的配置打开 `defaultEnabled: true`。
- **为什么是覆盖不是新增**：再插一行 `@deepseek-ai/dsh-agent-team` 会重复注册 `agentTeams` 服务，挂载直接失败。按 id 打补丁会整块替换该行配置，因此 `maxTasks: 256` 一并重述，不能指望深合并。
- **`omd-team` 改走原生任务板**：先建板（`write_scopes` 写清各自要改的文件或目录）→ `subagent` 派人 → 子代理 `team_task_list(ready=true)` 挑活、`team_task_update(action='claim', expected_revision)` 认领 → 干完 `complete`。`blocked_by` 表达顺序，被依赖的任务 `ready` 为 false，不会被抢。
- **写作用域是提醒不是锁**：子代理共享同一工作区与文件系统，`write_scopes` 重叠只报警告。拆活必须按文件或目录切开，写作用域冲突只能靠拆得对，不能靠工具拦。
- **任务板不唤醒代理**：改任务状态不发消息、不启动空闲代理。要谁动就 `send_message`；根代理必须等齐必需的队友再给最终答复。
- **退回路线**：会话里没有 `team_task_create` 时（Team 模式关着，或框架没有这套原语），`omd-team` 回到原来的 workflow 五阶段流水线，行为不变。
- **persona 路由同步**：`agent.cordis.yml` 与 bundle patch 两处同文，团队任务优先原生任务板。
- **契约测试**：`preset-contract` 增 11 条断言——覆盖行必须按 id、必须带 `defaultEnabled: true` 与 `maxTasks`、不得重复注册服务、team skill 必须驱动任务板且保留回退、persona 两处都要点名 `team_task_*`。

### 注释规范：从「读一遍规范」变成「跑一条命令拿退出码」

- **新 skill `omd-comment-discipline`**：写注释前先取仓库条文，改完就跑机检。`references/comment_lint.py`（零依赖，Python 3.8+）查 8 类可机判违规——日期戳、署名头、被注释掉的代码、装饰线/emoji、无主 TODO、禁用词与符号、过程叙事、`@param` 与声明不符；`references/rules.example.json` 是规则模板，`ruleRefs` 把每条规则挂到项目条文编号，评审 issue 能引用条文而不是「我觉得」。
- **`--diff REF` 只查新增行**：存量先不背锅，新增必须先清。这是「注释总是不遵循规范」真正的落点——只清一次存量、不接新增，过两周又长回来。
- **接进流水线**：`omd-execute` 写作时就套注释四类硬约束、改完立即跑机检；`omd-review` 以机检退出码当门禁（作者自述不算证据，issue 必须带条文编号）；`omd-verify` 把机检结果列为「已完成」的证据之一。
- **优先级写死**：仓库自带检查器（如 `code-hygiene`）优先，本检查器只补它没覆盖的项，不重复造。
- **测试**：`tests/run.mjs` 增加 `comment_lint.py --selftest`（20 个断言，覆盖 8 条规则、误报防护——中文散文里的 `;{}`、分节标题里的 `──`、Doxygen 的 `@{`/`@}`——以及 `--diff` 的中文名/空格名/子目录/未跟踪新文件四种情况）。
- **实测**：在真实工程上跑存量，直角引号、装饰线、日期戳各有数百/数十处——存量违规是真实存在的，新增用 `--diff` 卡住即可。
- **计数**：37 → 38 个 skill；`README` / `README.zh` / `preset.yml` / `cordis.patch.yml` / `docs/ARCHITECTURE.md` / `docs/RELEASE.md` 同步。
- **persona 内置“禁用 到 替代”清单**：不靠 skill 触发、不等用户要求，每轮请求都渲染——对偶拔高、自我更正、空转连接、客服腔、拔高收尾、抽象名词、两字缩写、形容词顶数字，各给替代写法；`agent.cordis.yml` 与 `cordis.patch.yml` 两处同文，`preset-contract` 增两条断言防丢失。
- **禁用符号入 persona**：分段符号、序号圈字、装饰符号、双箭头与方向箭头一律不用；章节引用写“第 2.1 节”，因果写“因此”，方向写“到、来自、上、下”。`comment_lint.py` 的规则模板同步扩了 `bannedChars`。

## 0.5.5 — 2026-11-28

内容与 0.5.4 相同，重发一次。0.5.4 上传中断，registry 上只有版本元数据、没有 tarball，装不上（`ERR_PNPM_FETCH_404 ... oh-my-dsh-0.5.4.tgz`）。该版本号撤不下来（撤版需要 2FA），所以改用 0.5.5。

- 技能路径修正：`new URL('node_modules/@hawk2048/oh-my-dsh/skills/', baseUrl)`。bundle 层的 `baseUrl` 是 profile 目录，裸 `skills/` 指向 `<profile>/skills`，provider 实际注册 0 个技能。
- `omd-doctor` 第 5 条：`<DSH_HOME>/skills/omd-*` 旧副本优先级更高，会遮蔽包内技能，需要挪走。

## 0.5.4 — 2026-11-28（发布损坏，勿用）

修「技能一直是旧的 / 新技能不出现」——bundle patch 里的技能路径指错了目录。

- **路径修正**：`omd-skills` 的 `customSkillDirs` 原来写 `new URL('skills/', baseUrl)`。bundle 层的 `baseUrl` 是 **profile 目录**，不是包目录，所以它指向 `<profile>/skills/`（不存在），这个 provider 实际注册了 0 个技能。改成 `new URL('node_modules/@hawk2048/oh-my-dsh/skills/', baseUrl)`。
- **为什么以前看不出来**：旧安装脚本往 `<DSH_HOME>/skills/` 复制过一份 `omd-*`，用户级目录优先级高于包内目录，加载的一直是那份旧副本（本机是 9–10 月的文件），所以「升级没变化」被掩盖了。
- **`omd-doctor` 加第 5 条检测**：`<DSH_HOME>/skills/omd-*` 存在旧副本时提示挪走，否则包内技能永远被遮蔽。
- **测试**：`preset-contract` 的路径断言改成必须包含 `node_modules/@hawk2048/oh-my-dsh/skills/`，防止再退回裸 `skills/`。

## 0.5.3 — 2026-11-28

补升级路径：手写过 preset 声明的人，升级后看不到变化。

- **`omd-doctor` 加一条检测**：读 profile 的 `cordis.patch.yml`，出现 `- id: preset-oh-my-dsh` 插入行就是它在生效，不是包里的新版——层序是 bundle 在前、用户 patch 在后，同 id 整行替换。症状是「升级了没变化」或仍报 `Unknown agent preset`；处理是删掉那一整块。
- **README / README.zh 加「从 0.5.0 或手改过的 profile 升级」**：写清 `dsh plugin add` 只换包、不动用户 patch 层，并给出要删除的块与「preset id 不变、选择保留」。
- 起因见 [0.5.2](#052--2026-11-28)：改掉覆盖 `skill-filesystem` 之后，仍然存在用户手写行遮蔽 bundle 声明这条路。

## 0.5.2 — 2026-11-28

装包不再碰用户已有的那行配置；补两条执行纪律。

- **`skill-filesystem` 覆盖改成独立 provider**：带 id 的补丁会整行替换 `config`，用户自己写的 `customSkillDirs`、`includeDefaultRoots`、`providerName`、watch 参数会在装包时被覆盖。现在插一条 `omd-skills`（`providerName: omd`、`includeDefaultRoots: false`、`watch: false`），宿主那一行一个字都不动。技能注册表按 provider 名索引，不同名相加，重名才报错。
- **开跑前检查**：`omd-execute` 加「影响面 / 不可逆动作 / 怎么算过」三条；`omd-ralph` 加每轮固定动作——风险检查、单一验证执行者、预算核对。
- **收尾预算核对**：`execute` 收尾读一次本轮 token 用量，超过约定就停下，写清做到哪、还差什么；超出的部分不算完成。
- **测试**：`tests/preset-contract.test.mjs` 增 4 条断言——`omd-skills` 行存在、只扫包内目录、不覆盖共享的 `skill-filesystem` 行、preset 仍保留自己那行。
- **文档**：`docs/ARCHITECTURE.md` 说明 bundle 形态为什么不能覆盖共享行；`omd-doctor` 与 `docs/RELEASE.md` 的检查项改成看 `omd-skills`。

## 0.5.1 — 2026-11-27

修「市场装完没有 preset，得在本机自己修」——preset 改成随 bundle 一起声明。

- **`cordis.patch.yml` 里新增 `preset-oh-my-dsh` 声明行**：`@deepseek-ai/dsh-agent-preset` + 内联 `plugins`。一次 `dsh plugin add` 同时拿到 `/omd-*` 命令、37 个 skill 和可在「新建会话」里选择的 preset，不再需要第二步。
- **preset 内不含 `command-omd`**：host 层那行已经注册同一批命令名，preset 里再来一个 producer 会重复注册。preset 的 `skill-filesystem` 也不带 `customSkillDirs`——host 层的 override 已经把本包的 `skills/` 加进去了，重复声明只会在目录里出现两份。
- **修掉三处会挂的写法**：`workflow-worker-thread`（包已从 DSH 删除）改成 `workflow-ptc`；`./commands/omd-commands.mjs` 改成包名 `@hawk2048/oh-my-dsh/commands`（相对名按 profile 解析，导入时报 `never started`）；`skills/` 改成 `node_modules/@hawk2048/oh-my-dsh/skills/`（preset 声明的 `baseUrl` 是 profile，不是预设目录）。
- **`.agent-presets/<id>/` 目录路线作废**：现在的 DSH 不读这个目录，`install.ps1` / `install.sh` 只作为旧版本与归档用途保留；README 的安装说明改成「一条命令、含 preset」。
- **`tests/preset-contract.test.mjs` 扩测**：同时守 `agent.cordis.yml` 与 `cordis.patch.yml` 的声明——preset 行存在、插件名来自包、没有已删的 `workflow-worker-thread`、没有 `./` 开头的相对名。

## 0.5.0 — 2026-11-22

修复「技能装了但调用时想不起来」——触发入口补齐。

- **persona 路由表**：旧的平铺技能清单换成「场景 → 技能」路由，覆盖 0.4.6–0.4.9 新增的 6 个思维技能；明确「匹配场景先加载技能，不要凭通用知识跳过」「多个匹配时加载更具体的那个」。模型在对话中能主动想起。
- **6 条新斜杠命令**：`/omd-first-principles`、`/omd-contradictions`、`/omd-challenge`、`/omd-postmortem`、`/omd-decision-record`、`/omd-observe`（总数 14 → 20）。记不住触发词可直接 `/omd-` 补全。
- **help 索引更新**：分类覆盖全部 37 技能 / 20 命令，补新技能的入口指路。
- 技能名不改动：触发靠 description，改名会破坏命令映射、persona/测试引用和已装包，前缀归类经评估不做。

## 0.4.9 — 2026-11-22

补「看现场」与「站反面」两层，omd 思维工具箱收口。

- 新技能 `omd-observe`：结构化采证——进程真实参数 > 配置/文档，磁盘配置 ≠ 生效配置（进程可能缓存旧值需重启），元数据缓存延迟 ≠ 写失败（别急着重跑），找活跃日志文件，会话历史是高价值现场。沉淀自近期 Ollama/DSH/ego lite 的实际排查经验。
- 新技能 `omd-challenge`：采纳前的对抗性检查——先 steelman 再攻五个面（前提/反例/代价/失败模式/边界），每条质疑必须可验证，严重度分级，以裁决收口（采纳/修改后采纳/否决）。与 review（实现后审代码）时序不同。
- 至此 omd 共 37 技能，五个思维方向闭环：铺开(deep-analyze)、还原(first-principles)、排序(contradictions)、看现场(observe)、站反面(challenge)。

## 0.4.8 — 2026-11-22

补「排序」这一层：多个问题争资源时先打哪个。

- 新技能 `omd-contradictions`：把局面拆成 A ↔ B 张力对，用证据认领唯一主线，定矛盾的主要方面，写转化信号，按矛盾性质匹配解法。填的是现有思考技能的空白——`deep-analyze` 铺开但不排序，`ultrathink` 穷举但不分主次。
- 只取通用方法论层（主次、转化、具体问题具体分析），不含任何政治语境。反空泛化：判据带不出来标 `[待验证]` 先查；禁止同时认领多个主线；转化信号必须写下来定期回看。
- 与 `decision-record` 的推翻条件联动：主线变了，基于旧主线的决策要重估。

## 0.4.7 — 2026-11-22

补「事后」与「为什么」两层。

- 新技能 `omd-postmortem`：失败或长时间空转后倒推时间线、根因分三层（直接/系统/假设）、审计失效的防线、产出可执行护栏。与 `debug`（修当下）、`review`（审当前 diff）互补，填的是「事后」这个空白。
- 新技能 `omd-decision-record`：轻量 ADR——背景、约束、候选对比、可追溯依据、代价、**推翻条件**。核心差异是「什么时候该反悔」，避免过去决策变教条；被推翻时标 superseded 保留演化链。
- 两个技能都按 omd 范式：何时用/纪律/模式分工/HUD 三表/反模式，触发词覆盖中文口语。

## 0.4.6 — 2026-11-20

纵向还原式推理：`first-principles`。

- 新技能 `omd-first-principles`：把问题还原到可验证的基本事实，拆掉惯性假设，从事实层重建方案。与 `deep-analyze`（横向多角度）互补，补上「往下拆」这一层。
- 反口号化纪律：每条「事实」必须落到可验证来源（代码行/文档/实测），给不出来源一律降级为假设；能用便宜实验证伪的假设，先跑实验再推演。
- 反模式四条：伪造公理、为拆而拆、当修辞用、跳过验证。收尾用 `omd-hud` 出事实表、假设证伪表、重建方案三张表。

## 0.4.5 — 2026-11-08

补一层脚本查不到的节律规则。

- `report-style.md` 新增 T1-8：三项并列密度、每节都收尾、模板开场、文档自指、收尾抬价值，五类节奏问题各给一条判据。
- 这五条不进 `report_lint.py`。排比密度和收尾节奏靠读，正则写不准，还会误伤清单与表格。
- `SKILL.md` 的报告硬规则加第 10 条，交付前照它通读一遍。

## 0.4.4 — 2026-11-08

对偶句的反语序变体补进写作规则。

- `report-style.md` T1-1 加了两条反例：`…的是 X，不是 Y`、`没有回答 A，回答的是 B`。骨架与 `不是…而是…` 相同，区别只是先说肯定或先说否定。
- 没有加正则。脚本只认原先那一种语序，这两条靠人读一遍；把语序组合都写成正则，会开始误伤正常句子。

## 0.4.3 — 2026-11-06

预设人设里的写作约束改成中文。

- 原来那段是英语，夹在一段英文人设里；现在整段中文，和用户的对话语言一致，也省掉一层翻译。
- 内容不变：每句要有具体的东西、判断用动词、一段一个主张、不写对偶开场、不叙述更正、不造抽象名词、不砍两字缩写、删掉只复述段落的收尾句。

## 0.4.2 — 2026-11-06

把「说人话」装进预设本身。

- `agent.cordis.yml` 的人设段补一段写作约束：每句要有具体的东西，判断用动词，一段一个主张，不写对偶开场、不写自我更正、不造抽象名词、不把动词砍成两字，发送前删掉只复述段落的收尾句。这段每轮都在上下文最前面，不依赖是否加载了技能。
- 与 `omd-plain-writing` 的关系：人设管每一轮，技能管专门写东西时的细项；两者规则同源。

## 0.4.1 — 2026-11-06

按一次真实写作的反馈改的两处。

- `evidence_check.py`：不再取文件里第一张表，改为找带「编号」表头的那张。之前来源表放在文末、正文另有特征表时，会读错表并报出空结果。
- `omd-plain-writing`：新增「读者凭什么认定这是 AI 写的」一节，把五个特征按被识破的容易程度排成表，对偶句排第一，并补一条反向检查：如果读者要用这五条指认我，他会指向哪几句。

## 0.4.0 — 2026-11-04

证据这一层从「写了规矩」推进到「能查」。

### 新增

- `references/evidence_check.py`：读证据清单与正文，查编号重复、正文引用了清单里没有的编号、清单里从未核验的条目、登记了但正文没用的条目。`--strict` 把未核验也算不合格。
- `references/selftest.py`：两个检查脚本自己的回归测试，七个用例，内存里生成样本，不需要外部文件。
- `npm test` 里加入这个自测；没有 python 的机器跳过并说明。

### 变更

- 证据清单加两列：核验状态（未核 / 已开页 / 已交叉）与核验人。填编号的人不能自己把状态写成已核。
- 技能第二步补一行检查命令；调研报告的证据表已按新格式迁移，13 条全部标了状态。

## 0.3.6 — 2026-11-04

把这两份新文档自己也过一遍：示例栏改成行内代码，正文里的内部用词全部展开。

- `omd-plain-writing`：报告一节的标题从「骨架」改成「结构」；禁用词对照表全部加反引号，机器不会再把示例当正文。
- `PLAIN-WRITING-PROMPT.md`：两处列表里的禁用词加反引号。
- `omd-autoresearch`：正文里的闸门、档位、落盘、口径、骨架分别改成检查、篇幅区间、存成文件、统计标准、结构。

## 0.3.5 — 2026-11-04

新增生成期的写作约束：`omd-plain-writing` 技能与一份可直接粘贴的提示词。

脚本只能事后捡漏，词表是开放的；这份东西管的是落笔时的句式、结构与自查。

- `skills/omd-plain-writing/SKILL.md`：落笔前定三件事、四种不写的句式、三种不写的腔调、报告骨架、输出前八条自查、三条例外。
- `docs/PLAIN-WRITING-PROMPT.md`：约三百字的独立提示词，可贴进系统提示词、agent 指令或 preset。
- 新命令 `/omd-plain`。
- README 与 README.zh 增加一行；`omd-help` 归类补上；`omd-autoresearch` 的关系段指向它。

## 0.3.4 — 2026-11-04

按两份独立评审的意见修 omd-autoresearch 的六处问题。

- 数字密度不再把引用编号算成数据；表格按块计，不再按行累加。
- 事实性数据更正不再被判为对偶句；引用他人原话时工程词放行。
- 缩写统一展开（「机器判」「人判」「不合格」等），新增半截词规则一节。
- 事实检查加回读动作；轮次边界补两条（复核不计轮次、达标后关闭目标）。
- 评分表标明脚本只覆盖语言与格式层。
- 调研记录补记三家外部项目的脚本面，并把 huashu-report 的星数更新为 484。

## 0.3.3 — 2026-11-04

omd-autoresearch 升到 2.0，从纯提示词改成带检查脚本的流程。

### 新增

- `skills/omd-autoresearch/references/report_lint.py`：可执行的写作检查脚本，覆盖对偶句、生造词、工程词外泄、比喻、句长、段长、破折号、密度、篇幅、标题层级。
- `skills/omd-autoresearch/references/`：评分模板、评估提示词模板、证据与结构规范、语言规范、外部项目调研记录。
- 写作阶段的分段检查与字数额度表。
- 语域规则：给读者的正文不出现工具内部词。

### 修正

- 破折号重复计数（一处被算成三处）。
- 同一句被多条规则重复命中。
- `--scale` 对下限型密度方向相反。
- 两份文档的篇幅数字不一致。
- 段落长度口径不一致。
- 引用他人原话被误判为对偶句。
- 字面义术语被误判为生造词。

### 文档

- README 与 README.zh 的 Autoresearch 行补充检查脚本说明。

## 0.3.2

上一个发布版本。
