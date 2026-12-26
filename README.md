# ttdm — 天天动漫站源模块

guoapp（小果影视）站源模块，适配「天天动漫」。站点是 **MacCMS（苹果CMS）**，采集接口对外开放，所以几乎不用解析 HTML——只有热榜要抓一次页面拿排序。

## 频道对齐网页

| 模块频道 | 网页位置 | 数据源 |
| --- | --- | --- |
| 首页 | 首页 / 最新更新 | `ac=detail&pg=&pagesize=` |
| 今日更新 | 导航「今日更新163」/ `/label/new/` | `ac=detail&h=24&pg=&pagesize=` |
| 热榜 | 导航「热榜」/ `/label/hot/` | 抓 `/label/hot/` 的 `/vod/<id>/` 顺序，再批量取详情 |
| 中国动漫 | `/vod-type/1/` | `ac=detail&t=1` |
| 日本动漫 | `/vod-type/2/` | `ac=detail&t=2` |
| 欧美动漫 | `/vod-type/3/` | `ac=detail&t=3` |
| 其他动漫 | `/vod-type/4/` | `ac=detail&t=4` |
| 动画电影 | `/vod-type/5/` | `ac=detail&t=5` |
| 里番动漫 | `/vod-type/6/` | `ac=detail&t=6` |

核对依据：`h=24` 返回 `total=163`，与网页导航上写死的「今日更新163」完全一致；热榜模块首条 `18860`，与 `/label/hot/` 页面第一个 `/vod/18860/` 一致，前 10 条顺序逐条比对相同。

## 两个必须知道的坑

**1. 不传 `pagesize` 时接口固定每页 3 条。**

```
/api.php/provide/vod/?ac=detail&pg=1              → limit=3,  pagecount=6942
/api.php/provide/vod/?ac=detail&pg=1&pagesize=24  → 24 条
```

`limit=` / `per_page=` 都不认，只有 `pagesize=` 有效。不传就会分出 6900 多页，翻页体验直接废掉。

**2. 封面域名被换成了占位域名。**

接口返回 `http://img.test.com/upload/vod/20261226-1/2df83887...webp`，网页上是 `https://img.ttfile.top/upload/vod/20261226-1/2df83887...webp`——**路径完全一致，只换域名**。模块里做了一次替换，并把 `http` 提到 `https`。

## 接口对照

| 用途 | 接口 |
| --- | --- |
| 最新 / 分页 | `/api.php/provide/vod/?ac=detail&pg=<page>&pagesize=24` |
| 今日更新 | `/api.php/provide/vod/?ac=detail&h=24&pg=&pagesize=` |
| 分类 | `/api.php/provide/vod/?ac=detail&t=<type_id>&pg=&pagesize=` |
| 搜索 | `/api.php/provide/vod/?ac=detail&wd=<关键词>&pg=&pagesize=` |
| 详情 | `/api.php/provide/vod/?ac=detail&ids=<id>&pagesize=1` |
| 批量详情 | `/api.php/provide/vod/?ac=detail&ids=<id1,id2,...>&pagesize=<n>` |
| 播放地址 | 详情里的 `vod_play_url`（`#` 分集、`$` 分「集名$地址」、`$$$` 分线路） |

`vod_play_from` 有 6 条线路（`ikm3u8$$$modum3u8$$$bfzym3u8$$$lzm3u8$$$hhm3u8$$$jsm3u8`），对应 `vod_play_url` 里 6 组。模块按接口顺序取第一条包含该集的线路，取到就是直链 m3u8。

## 域名策略

官网镜像轮换，发布页 `https://www.ttdm00.me/` 里列了 7 个备用线路。实测：

| 镜像 | 状态 |
| --- | --- |
| `www.ttdm15.me` / `www.ttdm12.me` / `www.ttdm10.me` / `www.ttdm7.me` | 200，可用 |
| `www.ttdm13.me` / `www.ttdm16.me` / `www.ttdm11.me` | 503 `upstream connect error` |

模块的解析顺序：宿主缓存（6 小时）→ `KNOWN_HOSTS`（可用性排序）→ 全挂时抓发布页 `ttdm00.me` 里的 `www.ttdmNN.me` 现试。探测判据是 `ac=list&pg=1` 是否返回 `code:1`。

### 换域名时改两处

- `main.js` 的 `KNOWN_HOSTS` 加一条
- `manifest.json` 的 `hosts` 加一条通配 `"*.新域名.me"`

## 安装

1. 下载 `ttdm-1.0.0.zip`。
2. 应用里 **我的 › 模块 › 手动 › 选择本地文件**，选这个 zip。
3. 装好后在 **发现** 页切换站源到「天天动漫」。

## 本地联调

```bash
node tools/test-live.js          # 会真实访问站点，38 项断言
node tools/test-live.js 4844     # 指定剧 ID 测详情与播放
```

脚本用 curl 同步执行请求，模拟 goja 宿主的 `host.fetch` / `cacheGet` / `cacheSet`，验证：镜像发现 → 9 个频道 → 首页 24 条 → `h=24` 真的缩小范围 → 热榜顺序与页面逐条一致 → 分类 / 搜索 / 详情 → m3u8 与子播放列表可下载。

## 实现要点

- **详情页有反爬**：`/vod/<id>/` 会返回 `Security Check` + `eval(String.fromCharCode(...^13))` 的 JS 校验页（599 字节）。所以模块**完全不碰详情页**，字段和播放地址全从 `ac=detail` 接口拿。
- 分集标题直接用站点给的「第01集」；超过 12 个字符就回退成「第 N 集」。
- 简介里带 `<p>` / `<br>`，模块做了标签剥离和常见实体还原。
- 一条线路缺某集时，自动往下一跳线路找；全都没有才报「该集暂无播放地址」。
- 播放列表是 m3u8（master 里是相对路径的子列表），交给 `host.prepareWebMedia` 处理；CDN 不需要 Referer，所以没传。
- CDN 偶发 200 但内容不完整，宿主重试即可正常。

## 许可

GPL-3.0。模块只做接口适配，不存储、不分发任何内容；内容版权归原站点权利人，仅供个人学习与试看。
