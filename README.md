# agh-prompt — Prompt Toolbox

**24 条预制 prompt 模板 + 自定义模板库：检索、取正文、按光标位放置、按草稿智能推荐。**

上游是一个浏览器面板：输入框旁的按钮打开模板列表，点一下就把模板正文注入草稿，另有「智能模式」按当前草稿推荐最多三张卡。本插件把**决定插入什么**的那一半完整搬过来，并把它做成 AGH 的 `tools` + `skills`：

- 24 条预制模板（正文逐字保留，含领域 / 阶段 / 动作标签）；
- 标签规则（最多 3 个词、每个 1–10 字、空列表回落「自定义」、重复与空白自动清理、超长/超数报错而不截断）；
- 游标约定：正文里的 `{{cursor}}` 标记插入后的光标位；没有标记时回落到第一个全角冒号之后，再没有就落在末尾；
- 检索：名称 / 英文名 / 正文 / 旧三件套 / 标签的单一字面子串，忽略大小写；
- 两种排序：目录顺序、用量降序、以及面板的 bottom-up 顺序（置顶簇聚底）；
- 置顶上限 5 条、用量计数、最近使用；
- 智能模式：专属词 ×2、通用词 ×1、门限 2、最多两条命中 + 一条最近使用、代码块内不出卡；
- 颜色标签的可读性判据（WCAG 相对亮度带）与描边规则；
- 自定义模板库：工作区 `.agh-prompt/library.json`，写入带 revision 乐观锁，临时文件 + 原子改名。

## 工具

| 工具 | 作用 | 类型 |
| --- | --- | --- |
| `prompt_template_catalog` | 目录、规则、上限、游标与颜色约定、个人库位置 | 只读 |
| `prompt_template_list` | 检索 / 过滤 / 三种排序，可返回完整正文与光标 | 只读 |
| `prompt_template_render` | 取一条模板：`text` + `caret` 放置载荷 | 只读 |
| `prompt_template_smart` | 草稿 → 最多三条候选（含得分与命中词） | 只读 |
| `prompt_template_labels` | 标签归一与校验、已知词表 | 只读 |
| `prompt_template_ink` | 颜色可读性与取色带判定 | 只读 |
| `prompt_template_library` | 个人库读 / 导出 / 新建 / 修改 / 删除 / 复制 / 置顶 / 计数 / 屏蔽预制 | 写入 |

另有 skill `prompt-toolbox`，说明「检索 → 取正文 → 放置 → 维护个人库」的调用顺序。

## 安装与使用

```bash
agh plugins add agh-prompt
```

```text
prompt_template_list  {"query":"代码审查","full":true}
prompt_template_render {"id":"codereview"}
prompt_template_smart {"draft":"帮我看看这个 PR 的并发问题和边界条件"}
```

`prompt_template_render` 返回的 `insertion.text` 就是应放进输入框的正文，`insertion.caret` 是插入后光标应停的字符偏移。

## 个人模板库

默认 `.agh-prompt/library.json`（工作区内）：

```json
{
  "schemaVersion": 1,
  "revision": 3,
  "customs": [
    { "id": "clx1a2b3", "name": "周报模板", "nameEn": "", "labels": ["执行", "复盘"],
      "body": "请按以下结构整理本周工作：", "builtin": false, "createdAt": 1766400000000 }
  ],
  "usage": { "codereview": 4 },
  "pinned": ["codereview"],
  "lastUsed": "codereview",
  "hidePreset": true
}
```

写入必须携带 `revision`：过期即拒绝，文件不动。文件损坏或无权限时，写入类操作会明确报错并保持原文，不会覆盖。

## 已知限制（如实说明）

- **不向对话输入框写入**：AGH 未提供该接口。插件给出确切正文与光标偏移，由调用代理/用户放到目标输入框。这是唯一有意缺失的一步，不是模拟。
- **没有面板 UI**：上游的输入框按钮、悬浮列表、悬浮卡、设置页、明暗与壁纸适配属于浏览器 UI 层，本包未复刻。
- **没有更新检查与遥测**：上游的更新包、日志上报路由不在本包内。
- **远程大卡/缩放/方向适配**：上游的面板尺寸偏好属于 UI，本包不含。

除上述之外的行为（模板正文、标签规则、排序、置顶上限、智能评分与候选、颜色判据、游标回落）与上游一致，且都可离线确定复现。

## 许可

MIT，见 `LICENSE`。上游版权声明随包保留。
