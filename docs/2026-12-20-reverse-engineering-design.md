# MyScribe 逆向工程用途需求设计

- 文档版本：v1
- 日期：2026-12-20
- 状态：需求设计稿，尚未实现代码
- 目标：把 MyScribe 导出的 HTML / Markdown 文档作为逆向工程证据，离线生成被录制 Web 系统的需求设计文档
- 适用范围：MyScribe 后续功能设计；不改变当前录制、编辑、导出主流程

---

## 0. 结论先行

可以做，而且现有导出物已经具备逆向工程所需的最小证据：

1. **步骤文案**：可推断操作流程、页面控件、输入字段、枚举值。
2. **截图**：可作为界面证据；当前版本不做 OCR，只作为人工核对依据。
3. **备注**：可推断业务规则、待确认事项、隐含约束。
4. **URL**：HTML 导出中每步都有页面地址，可按页面聚合。
5. **API 请求信息**：若录制时捕获，HTML / Markdown 导出可生成 API 证据块；样例导出未捕获 API。
6. **Markdown zip**：包含 README、manifest 与图片目录，适合作为结构化输入；但当前 manifest 缺少 URL / action / API，需要补强。

本设计坚持 MyScribe 的本地优先原则：**不接入 AI 云服务，不上传用户数据，不执行导出文档中的脚本，只用本地规则引擎生成可追溯的草稿，并把不确定项显式标注为“待确认”。**

---

## 1. 背景与问题定义

### 1.1 用户目标

用户希望基于 MyScribe 导出的 md / html 文档，逆向还原目标系统的：

- 业务流程与操作步骤
- 页面与控件结构
- 字段、枚举、敏感字段
- 接口清单与请求参数
- 业务规则与校验约束
- 权限、角色、状态流转线索
- 未观察到但需要人工确认的事项

### 1.2 与现有导出的区别

| 现有导出 | 逆向工程用途 |
|---|---|
| 输出“人怎么做”的图文 SOP | 输出“系统是什么、规则是什么、接口是什么”的分析文档 |
| 重点是步骤顺序与截图 | 重点是证据抽取、归类、置信度、待确认项 |
| 用户阅读后手工理解 | 工具先生成结构化草稿，用户再修订 |

### 1.3 非目标

- 不声称仅凭导出物即可 100% 还原系统设计。
- 不读取目标系统数据库、源码或生产环境。
- 不执行 HTML 中的脚本，不发起任何网络请求。
- 不引入在线大模型；AI 辅助不作为本期范围。
- 不把截图中的可见文本自动当作事实；未做 OCR 前只作为人工证据。

---

## 2. 当前导出物的证据能力

### 2.1 HTML 导出

样例：`test-results/exports-1797682779337/账号创建与授权流程.html`

已核实事实：

- 标题：账号创建与授权流程
- 创建时间：2026-12-19 20:19
- 步骤数：4
- 图片：9 张内联 base64 图片（1 张封面 + 4 张局部图 + 4 张完整图）
- 备注：1 条（步骤 1）
- 页面 URL：4 条，均为 `http://127.0.0.1:50791/page1.html`
- API 请求块：0
- 外部资源：0
- 脚本标签：0

HTML 导出适合逆向工程，因为它保留了每步 URL、备注、完整截图与局部截图，且完全自包含。

### 2.2 Markdown zip 导出

样例：`test-results/exports-1797682779337/账号创建与授权流程.zip`

已核实结构：

- `账号创建与授权流程/README.md`
- `账号创建与授权流程/manifest.json`
- `images/step-01-focus.png`、`step-01-full.png`、`step-01-vector.svg`
- 后续步骤同理

当前 README 包含标题、日期、步骤数、步骤标题、局部图、完整图、备注；但不包含页面 URL。manifest 当前只有 schemaVersion、exportedAt、title、steps[].focus/full，缺少 url、action、note、apiRecords。

因此：Markdown zip 适合做结构化输入，但若要完整逆向工程，需要补强 manifest 或新增 `reverse-input.json`。

### 2.3 证据来源优先级

| 优先级 | 来源 | 用途 | 置信度 |
|---|---|---|---|
| 1 | 结构化 manifest / reverse-input.json | 精确还原步骤、动作、目标、URL、API | 高 |
| 2 | HTML 导出 | 还原步骤文案、备注、URL、图片、API 块 | 高 |
| 3 | Markdown README | 还原步骤文案、备注、图片相对路径 | 中 |
| 4 | 截图 | 人工核对界面、字段位置、上下文 | 中，需人工确认 |
| 5 | 标题/目录 | 推断业务主题与用例名称 | 低到中 |

---

## 3. 用户流程

1. 用户打开 MyScribe 的新入口「逆向分析」。
2. 选择输入：
   - 本地 HTML 文件；或
   - Markdown zip；或
   - 未来新增的结构化 `reverse-input.json`。
3. 系统解析并展示证据清单：步骤、备注、URL、图片、API 记录。
4. 用户点击「生成逆向需求设计文档」。
5. 系统生成 Markdown 草稿，每条结论带证据编号与置信度。
6. 用户在编辑器中修订、删除、补充待确认项。
7. 用户导出逆向文档：Markdown / HTML；可选导出证据索引 JSON。

---

## 4. 功能需求

### FR-01 导入 HTML 导出物

- 解析 `<title>`、标题、描述、创建时间、步骤数。
- 解析每个 `<section class="step">`：
  - 序号
  - 步骤文案
  - 备注
  - URL
  - 局部图 / 完整图
  - API 请求块
- 禁止执行 HTML 中的脚本；只允许读取文本和 `img src`。

### FR-02 导入 Markdown zip

- 解析 `README.md` 与 `manifest.json`。
- 读取 `images/` 下图片文件。
- 若 zip 中存在 `reverse-input.json`，优先使用它。
- 若 manifest 缺少 URL / action / API，降级为 README 解析，并在输出中标明“证据不足”。

### FR-03 归一化证据模型

所有输入统一成 `ReverseProject`：

- 项目标题、来源类型、导出时间
- 步骤列表
- 每步的文案、备注、URL、页面标题、图片、API 记录
- 证据编号，例如 `S1-CAPTION`、`S1-URL`、`S1-NOTE`、`S1-API-1`

### FR-04 需求推断

从证据生成：

- 业务用例
- 操作流程
- 页面清单
- 控件清单
- 字段清单
- 枚举值
- 敏感字段
- 业务规则
- 异常与待确认项

### FR-05 设计推断

从 API 与页面证据生成：

- 接口清单
- 请求方法、URL、Query、Body、Response
- 数据对象草案
- 页面到接口的关联
- 状态流转线索

样例未捕获 API 时，必须输出“未观察到 API 证据”，不得虚构接口。

### FR-06 证据可追溯

每条结论必须包含：

- 结论编号
- 结论文本
- 证据编号列表
- 置信度：high / medium / low
- 状态：observed / inferred / needs-confirmation

### FR-07 待确认清单

系统必须显式列出：

- 只出现一次的信息
- 由标题推断但步骤中未出现的能力
- 备注与步骤不一致的地方
- 缺失的提交动作、接口、校验、权限信息

### FR-08 本地导出

支持导出：

- Markdown 逆向文档
- HTML 阅读版
- 证据索引 JSON（可选）

### FR-09 隐私与安全

- 不联网、不上传、不调用远程 AI。
- 不执行导入 HTML 中的任何脚本。
- 所有文本输出必须转义。
- 敏感字段仍按 MyScribe 原规则脱敏；导出物中的“已脱敏”不得被还原。
- 截图只做本地展示，不自动上传 OCR。

### FR-10 结构化输入增强

建议在现有导出中新增 `reverse-input.json`，至少包含：

```json
{
  "schemaVersion": 1,
  "title": "账号创建与授权流程",
  "exportedAt": 1766151540000,
  "steps": [
    {
      "index": 1,
      "action": "click",
      "caption": "点击「新建用户」按钮",
      "note": "这里填写真实邮箱",
      "pageUrl": "http://127.0.0.1:50791/page1.html",
      "pageTitle": "",
      "target": {
        "tag": "button",
        "role": "button",
        "name": "新建用户",
        "selectorKind": "role-text"
      },
      "images": {
        "focus": "images/step-01-focus.png",
        "full": "images/step-01-full.png"
      },
      "apiRecords": []
    }
  ]
}
```

---

## 5. 输出文档结构

生成的逆向需求设计文档固定包含以下章节：

1. **文档信息**
   - 来源文件、生成时间、输入类型、步骤数
2. **证据边界**
   - 哪些来自导出物，哪些是推断，哪些未观察
3. **业务背景与目标**
   - 从标题和步骤推断系统目标
4. **角色与权限线索**
   - 仅当证据中出现角色、登录、授权时才生成
5. **用例清单**
   - 用例编号、名称、触发、主流程、证据
6. **页面与控件清单**
   - 页面 URL、控件名称、控件类型、字段
7. **字段与数据模型**
   - 字段名、类型、是否敏感、枚举值、证据
8. **业务流程**
   - 步骤表：序号、动作、对象、输入、结果、证据
9. **业务规则与校验**
   - 明文规则、推断规则、待确认规则
10. **接口清单**
    - 方法、URL、参数、响应、脱敏状态、证据
11. **状态流转**
    - 若观察到状态变化则生成，否则写“未观察到”
12. **异常与边界**
    - 空值、重复、失败、权限不足等未观察项
13. **待确认问题**
    - 明确列出需要回到现场确认的问题
14. **附录：证据索引**
    - 证据编号、来源、原文/摘要、关联步骤

---

## 6. 推断规则

| 证据模式 | 输出 | 置信度 |
|---|---|---|
| 标题含“创建/新建/添加 + 名词” | 用例：新增某对象 | high |
| 步骤文案“点击「X」按钮” | 页面控件：按钮 X；动作：click | high |
| “在「X」中输入「Y」” | 字段 X；文本/输入动作；示例值 Y | high |
| “在「X」中输入密码” | 敏感字段 X；不记录明文 | high |
| “在「X」下拉框中选择「Y」” | 字段 X；枚举/下拉；已观察值 Y | high |
| “勾选/取消勾选「X」” | 布尔字段 X | high |
| “按下 Enter” | 提交/确认动作线索 | medium |
| “跳转到「X」页面” | 页面流转线索 | medium |
| 备注中出现“邮箱/手机号/身份证/银行卡” | 业务规则或待确认字段 | medium |
| HTML 中 API 块 | 接口清单、参数、响应 | high |
| 只有标题提到“授权”，步骤未出现 | 待确认能力 | low |

---

## 7. 核心数据模型

```ts
interface ReverseEvidence {
  id: string;
  source: 'html' | 'markdown' | 'manifest' | 'reverse-json' | 'screenshot';
  stepIndex?: number;
  kind: 'caption' | 'note' | 'url' | 'image' | 'api' | 'title' | 'target';
  text: string;
}

interface ReverseStep {
  index: number;
  action?: string;
  caption: string;
  note?: string;
  pageUrl?: string;
  pageTitle?: string;
  target?: { tag?: string; role?: string; name?: string; selector?: string };
  images: { focus?: string; full?: string; vector?: string };
  apiRecords: unknown[];
  evidences: string[];
}

interface ReverseFinding {
  id: string;
  section: 'usecase' | 'page' | 'field' | 'rule' | 'api' | 'state' | 'question';
  title: string;
  statement: string;
  evidences: string[];
  confidence: 'high' | 'medium' | 'low';
  status: 'observed' | 'inferred' | 'needs-confirmation';
}

interface ReverseProject {
  id: string;
  title: string;
  sourceType: 'html' | 'markdown-zip' | 'reverse-json';
  createdAt: number;
  steps: ReverseStep[];
  findings: ReverseFinding[];
  evidences: ReverseEvidence[];
}
```

---

## 8. 架构设计

### 8.1 模块划分

```text
src/reverse/
  parseHtml.ts          解析 MyScribe HTML 导出
  parseMarkdownZip.ts   解析 Markdown zip / manifest / reverse-input.json
  normalize.ts          统一为 ReverseProject
  infer.ts              规则引擎，生成 findings
  render.ts             渲染 Markdown / HTML 文档
  types.ts              逆向工程数据模型
  evidence.ts           证据编号与引用
```

### 8.2 UI 入口

- 指南库新增「逆向分析」按钮。
- 编辑器导出菜单新增「逆向需求设计文档」。
- 独立页面 `reverse.html` 用于选择文件、查看证据、预览生成结果。

### 8.3 执行链路

```text
导出文件
  -> 解析器
  -> 证据索引
  -> 归一化步骤
  -> 规则推断
  -> findings
  -> 文档渲染
  -> 用户修订
  -> 本地导出
```

---

## 9. 样例逆向结果

以下结果基于当前样例导出 `账号创建与授权流程.html`，仅作为生成效果预期，不代表目标系统完整事实。

### 9.1 业务背景

- 标题表明目标流程是“账号创建与授权流程”。
- 当前导出的 4 个步骤只覆盖了“新建用户”相关的输入过程，未观察到授权动作。
- 结论：标题中的“授权”属于待确认能力，不能从当前步骤直接确认为已观察事实。

### 9.2 用例清单

| 用例 | 证据 | 状态 | 置信度 |
|---|---|---|---|
| UC-01 新建用户 | 步骤 1：点击「新建用户」按钮；步骤 2-4 为字段输入 | observed | high |
| UC-02 用户授权 | 仅标题包含“授权” | needs-confirmation | low |

### 9.3 页面与控件

| 页面 | 控件 | 类型 | 证据 |
|---|---|---|---|
| `http://127.0.0.1:50791/page1.html` | 新建用户 | 按钮 | S1-CAPTION |
| 同上 | 用户名 | 文本输入框 | S2-CAPTION |
| 同上 | 城市 | 下拉框 | S3-CAPTION |
| 同上 | 密码 | 密码输入框 | S4-CAPTION |

### 9.4 字段清单

| 字段 | 类型 | 已观察值 | 敏感 | 证据 |
|---|---|---|---|---|
| 用户名 | 文本 | 王五 | 否 | S2-CAPTION |
| 城市 | 枚举/下拉 | 北京 | 否 | S3-CAPTION |
| 密码 | 密码 | 未记录明文 | 是 | S4-CAPTION |

### 9.5 业务流程

1. 点击「新建用户」按钮。
2. 在「用户名」中输入「王五」。
3. 在「城市」下拉框中选择「北京」。
4. 在「密码」中输入密码。

### 9.6 业务规则与待确认

| 编号 | 结论 | 状态 | 证据 |
|---|---|---|---|
| BR-01 | 密码字段不记录明文；导出只写“输入密码” | observed | S4-CAPTION |
| BR-02 | 步骤 1 备注“这里填写真实邮箱”，但步骤中未出现邮箱字段 | needs-confirmation | S1-NOTE |
| BR-03 | 城市字段至少包含“北京”选项，其他选项未知 | inferred | S3-CAPTION |
| BR-04 | 未观察到最终提交按钮或保存动作 | needs-confirmation | 全流程步骤 |
| BR-05 | 未观察到授权动作，尽管标题包含“授权” | needs-confirmation | 标题 vs 步骤 |

### 9.7 接口清单

当前样例未捕获 API 请求信息，输出应为：

> 未观察到 API 证据。不能据此判断目标系统没有接口调用；建议重新录制并开启 API 捕获，或结合浏览器开发者工具补充证据。

### 9.8 建议现场确认的问题

1. 新建用户后是否需要点击“保存 / 提交 / 确定”？
2. “授权”具体是角色授权、菜单授权还是数据权限授权？
3. 邮箱字段是否存在？备注中的“真实邮箱”对应哪个控件？
4. 用户名、密码、城市字段有哪些校验规则？
5. 城市下拉框完整选项有哪些？
6. 创建用户接口是什么？请求体字段有哪些？
7. 创建成功后是否有状态变化、提示消息或跳转？

---

## 10. 验收标准

### 10.1 功能验收

- 能导入当前样例 HTML，并识别出 4 个步骤、1 条备注、4 条 URL、9 张图片。
- 能导入当前样例 Markdown zip，并识别出步骤、图片、备注。
- 能生成包含第 5 章全部章节的 Markdown 文档。
- 每条结论都带证据编号。
- 未观察到 API 时不虚构接口。
- 标题与步骤不一致时进入待确认清单。
- 导入恶意 HTML（含 `<script>`）时脚本不执行，输出内容被转义。

### 10.2 测试要求

单元测试至少覆盖：

- HTML 正常解析
- HTML 缺字段容错
- HTML 恶意脚本转义
- Markdown zip 解析
- manifest 缺字段降级
- 步骤文案到字段/控件的规则推断
- 密码字段脱敏结论
- 备注与步骤冲突识别
- API 块解析
- 无 API 时的输出
- 文档渲染快照

E2E 测试至少覆盖：

- 选择 HTML 文件 -> 生成文档 -> 预览 -> 导出 Markdown
- 选择 Markdown zip -> 生成文档 -> 待确认清单展示
- 全流程离线完成，无外部网络请求

---

## 11. 分期计划

### M0：解析与证据索引

- 实现 HTML / Markdown zip 解析
- 实现证据编号
- 输出归一化步骤 JSON
- 不生成复杂推断，只验证输入能力

### M1：规则推断与文档生成

- 实现用例、页面、控件、字段、规则推断
- 实现待确认清单
- 实现 Markdown 文档渲染

### M2：结构化输入补强

- 在导出中增加 `reverse-input.json`
- 保留 URL、action、target、note、apiRecords
- 提升推断准确性和可测试性

### M3：体验增强

- UI 修订结论
- 证据跳转到截图
- HTML 阅读版导出
- 批量导入多篇导出物合并分析

---

## 12. 风险与未解决事项

1. **截图未做 OCR**：当前只能作为人工证据，不能自动提取界面文本。
2. **Markdown 信息不足**：当前 README 不含 URL，manifest 不含 action / target / API。
3. **标题与步骤可能不一致**：必须进入待确认，不可强行推断。
4. **API 脱敏后信息有限**：只能生成接口结构草稿，不能还原敏感值。
5. **规则引擎误判**：所有推断必须带置信度和证据，用户可修订。
6. **本期无 AI**：不接入在线模型；后续若允许，可作为可选增强，但不能成为默认依赖。
