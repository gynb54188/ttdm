// 天天动漫站源模块 v1.0
// 站点是 MacCMS（苹果CMS），标准采集接口对外开放，全部数据走 JSON，只解析一处 HTML（热榜 id 列表）。
//   GET /api.php/provide/vod/?ac=detail&pg=&pagesize=        最新更新
//   GET /api.php/provide/vod/?ac=detail&h=24&pg=&pagesize=   今日更新（最近 24 小时）
//   GET /api.php/provide/vod/?ac=detail&t=<type>&pg=&pagesize= 分类
//   GET /api.php/provide/vod/?ac=detail&wd=<q>&pg=&pagesize=   搜索
//   GET /api.php/provide/vod/?ac=detail&ids=<id>&pagesize=1    详情
//   GET /label/hot/                                           热榜（只有 id 顺序，详情仍走接口）
//
// 两个必须知道的坑：
//   1. 不传 pagesize 时接口固定每页 3 条（limit=3），分页会炸成 6900 多页。
//   2. vod_pic 的域名被替换成 http://img.test.com/，真实图床是 https://img.ttfile.top/，路径完全一致。
//
// 域名策略：官网有 8 个以上镜像轮换，实测 ttdm13/16/11 返回 503，ttdm15/12/10/7 正常。
// 解析顺序：缓存 → 已知镜像 → 发布页里列出的镜像。

const SITE = {
  name: "天天动漫",
  userAgent:
    "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36",
  pageSize: 24,
  probeTimeoutMs: 6000,
};

const API_PATH = "/api.php/provide/vod/";

// 已知镜像，按实测可用性排序（503 的放后面当兜底）
const KNOWN_HOSTS = [
  "https://www.ttdm15.me",
  "https://www.ttdm12.me",
  "https://www.ttdm10.me",
  "https://www.ttdm7.me",
  "https://www.ttdm13.me",
  "https://www.ttdm16.me",
  "https://www.ttdm11.me",
];

// 官网地址发布页，镜像全挂时从这里现扒
const PUBLISH_PAGES = ["https://www.ttdm00.me/"];

// 封面域名修复：接口给的是占位域名，真实图床路径不变
const COVER_HOST_FROM = "img.test.com";
const COVER_HOST_TO = "img.ttfile.top";

// 分类（MacCMS type_id），顺序照网页导航
const TYPES = [
  { id: "1", name: "中国动漫" },
  { id: "2", name: "日本动漫" },
  { id: "3", name: "欧美动漫" },
  { id: "4", name: "其他动漫" },
  { id: "5", name: "动画电影" },
  { id: "6", name: "里番动漫" },
];

const HEAD_CHANNELS = [
  { id: "", name: "首页" },
  { id: "new", name: "今日更新" },
  { id: "hot", name: "热榜" },
];

const BASE_CACHE_KEY = "ttdm-base";
const BASE_CACHE_TTL = 6 * 60 * 60 * 1000;
const HOT_CACHE_KEY = "ttdm-hot-ids";
const HOT_CACHE_TTL = 10 * 60 * 1000;
const PROBE_TIMEOUT_MS = 6000;

let activeBase = "";

function readCache(key) {
  try {
    const raw = host.cacheGet(key);
    return raw ? String(raw) : "";
  } catch (failure) {
    return "";
  }
}

function writeCache(key, value, ttlMs) {
  try {
    host.cacheSet(key, value, ttlMs);
  } catch (failure) {
    // 缓存不可用不影响功能
  }
}

function request(url, options) {
  options = options || {};
  const payload = {
    url: url,
    method: "GET",
    headers: {
      Accept: "application/json, text/html;q=0.9",
      "User-Agent": SITE.userAgent,
    },
    timeoutMs: options.timeoutMs || 15000,
    acceptStatus: [404, 410],
  };
  try {
    return host.fetch(payload);
  } catch (failure) {
    const error = new Error(SITE.name + "网络请求失败：" + (failure.message || ""));
    error.network = true;
    throw error;
  }
}

function probe(base) {
  try {
    const response = request(base + API_PATH + "?ac=list&pg=1", { timeoutMs: PROBE_TIMEOUT_MS });
    const payload = JSON.parse(response.body);
    return !!(payload && Number(payload.code) === 1 && payload.list);
  } catch (failure) {
    return false;
  }
}

// 发布页是静态 HTML，里面直接写着 www.ttdmNN.me 备用线路
function hostsFromPublishPage() {
  const found = [];
  for (const page of PUBLISH_PAGES) {
    try {
      const response = request(page, { timeoutMs: PROBE_TIMEOUT_MS });
      const text = response.body;
      const matches = text.match(/www\.ttdm\d+\.me/g) || [];
      for (const match of matches) {
        const base = "https://" + match;
        if (found.indexOf(base) < 0) {
          found.push(base);
        }
      }
    } catch (failure) {
      host.log("发布页不可用：" + page);
    }
  }
  return found;
}

function resolveBase() {
  if (activeBase) {
    return activeBase;
  }
  const cached = readCache(BASE_CACHE_KEY);
  const list = [];
  if (cached && cached.indexOf("https://") === 0) {
    list.push(cached);
  }
  for (const base of KNOWN_HOSTS) {
    if (list.indexOf(base) < 0) {
      list.push(base);
    }
  }
  for (const base of list) {
    if (probe(base)) {
      activeBase = base;
      writeCache(BASE_CACHE_KEY, base, BASE_CACHE_TTL);
      host.log("使用镜像 " + base);
      return activeBase;
    }
  }
  // 已知镜像全挂，去发布页扒
  const fresh = hostsFromPublishPage();
  for (const base of fresh) {
    if (list.indexOf(base) >= 0) {
      continue;
    }
    if (probe(base)) {
      activeBase = base;
      writeCache(BASE_CACHE_KEY, base, BASE_CACHE_TTL);
      host.log("发布页发现可用镜像 " + base);
      return activeBase;
    }
  }
  throw new Error(SITE.name + "所有镜像都无法连接，请稍后重试或更新模块");
}

function buildQuery(params) {
  const parts = [];
  for (const key in params) {
    if (!Object.prototype.hasOwnProperty.call(params, key)) {
      continue;
    }
    const value = params[key];
    if (value === undefined || value === null || value === "") {
      continue;
    }
    parts.push(key + "=" + encodeURIComponent(String(value)));
  }
  return parts.join("&");
}

// 所有列表接口都走这里；pagesize 必须显式传，否则只回 3 条
function apiJson(params) {
  const query = buildQuery(params);
  const data = apiRaw(activeQueryBase(), query);
  return data;
}

function activeQueryBase() {
  return resolveBase();
}

function apiRaw(base, query) {
  const url = base + API_PATH + "?" + query;
  let response = null;
  try {
    response = request(url);
  } catch (failure) {
    if (!failure.network) {
      throw failure;
    }
    // 换镜像重试一次
    activeBase = "";
    writeCache(BASE_CACHE_KEY, "", 1000);
    response = request(resolveBase() + API_PATH + "?" + query);
  }
  let payload = null;
  try {
    payload = JSON.parse(response.body);
  } catch (failure) {
    throw new Error(SITE.name + "接口返回的不是 JSON");
  }
  if (!payload || Number(payload.code) !== 1) {
    const message = (payload && (payload.msg || payload.message)) || "接口返回异常";
    throw new Error(SITE.name + " " + message);
  }
  return payload;
}

function fixCover(url) {
  if (!url) {
    return "";
  }
  let out = String(url);
  if (out.indexOf(COVER_HOST_FROM) >= 0) {
    out = out.split(COVER_HOST_FROM).join(COVER_HOST_TO);
  }
  if (out.indexOf("//") === 0) {
    out = "https:" + out;
  }
  return out;
}

function stripTags(text) {
  if (!text) {
    return "";
  }
  return String(text)
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .trim();
}

function truncate(text, limit) {
  const value = (text || "").trim();
  const characters = Array.from(value);
  return characters.length <= limit ? value : characters.slice(0, limit).join("") + "...";
}

function tagList(row) {
  const out = [];
  const sources = [row.vod_class, row.vod_tag, row.vod_area, row.vod_year];
  for (const source of sources) {
    if (!source) {
      continue;
    }
    for (const piece of String(source).split(/[,，\/]/)) {
      const name = piece.trim();
      if (name && out.indexOf(name) < 0 && out.length < 8) {
        out.push(name);
      }
    }
  }
  return out;
}

// vod_play_url 用 # 分隔集、$ 分隔「集名$地址」；vod_play_from 用 $$$ 分隔线路
function playLines(row) {
  const froms = String(row.vod_play_from || "").split("$$$");
  const groups = String(row.vod_play_url || "").split("$$$");
  const lines = [];
  for (let index = 0; index < groups.length; index++) {
    const episodes = [];
    for (const chunk of groups[index].split("#")) {
      const parts = String(chunk).split("$");
      if (parts.length < 2) {
        continue;
      }
      const url = parts[1].trim();
      if (url.indexOf("http") !== 0) {
        continue;
      }
      episodes.push({ title: parts[0].trim(), url: url });
    }
    if (episodes.length > 0) {
      lines.push({ from: froms[index] || "线路" + (index + 1), episodes: episodes });
    }
  }
  return lines;
}

function episodeCount(row) {
  const lines = playLines(row);
  return lines.length > 0 ? lines[0].episodes.length : 0;
}

function toDrama(row) {
  const sourceId = String(row.vod_id);
  const title = truncate(row.vod_name || "", 120) || SITE.name + " " + sourceId;
  const intro = truncate(stripTags(row.vod_content || row.vod_blurb || ""), 2000);
  const drama = {
    id: host.dramaId(sourceId),
    source: host.source,
    sourceId: sourceId,
    title: title,
    name: title,
    cover: fixCover(row.vod_pic || row.vod_pic_thumb || ""),
    intro: intro,
    desc: intro,
    totalEpisode: episodeCount(row),
    tags: tagList(row),
    releaseStatus: Number(row.vod_isend) === 1 ? "finished" : "ongoing",
    badge: truncate(row.vod_remarks || "", 14),
  };
  const score = row.vod_douban_score || row.vod_score;
  if (score && Number(score) > 0) {
    drama.score = String(score);
  }
  if (row.vod_hits) {
    drama.heat = String(row.vod_hits);
  }
  return drama;
}

function categories() {
  const result = [];
  for (const channel of HEAD_CHANNELS) {
    result.push({ id: channel.id, name: channel.name });
  }
  for (const type of TYPES) {
    result.push({ id: type.id, name: type.name });
  }
  return result;
}

function validCategory(category) {
  if (category === "") {
    return true;
  }
  return /^[a-z0-9][a-z0-9-]{0,15}$/.test(category) || /^\d{1,3}$/.test(category);
}

// 热榜页只有播放顺序，没有接口，抓 /label/hot/ 里的 /vod/<id>/ 顺序
function hotIds() {
  const cached = readCache(HOT_CACHE_KEY);
  if (cached) {
    const ids = cached.split(",").filter((item) => item !== "");
    if (ids.length > 0) {
      return ids;
    }
  }
  const base = resolveBase();
  let text = "";
  try {
    text = request(base + "/label/hot/").body;
  } catch (failure) {
    throw new Error(SITE.name + "热榜页面读取失败");
  }
  const matches = text.match(/\/vod\/(\d+)\//g) || [];
  const ids = [];
  for (const match of matches) {
    const digits = match.replace(/[^\d]/g, "");
    if (digits && ids.indexOf(digits) < 0) {
      ids.push(digits);
    }
  }
  if (ids.length === 0) {
    throw new Error(SITE.name + "热榜解析失败");
  }
  writeCache(HOT_CACHE_KEY, ids.join(","), HOT_CACHE_TTL);
  return ids;
}

function rowsByIds(ids) {
  if (ids.length === 0) {
    return [];
  }
  const payload = apiJson({ ac: "detail", ids: ids.join(","), pagesize: ids.length });
  const rows = payload.list || [];
  const map = {};
  for (const row of rows) {
    map[String(row.vod_id)] = row;
  }
  const ordered = [];
  for (const id of ids) {
    if (map[id]) {
      ordered.push(map[id]);
    }
  }
  return ordered;
}

function catalogPage(page, category) {
  if (!(page >= 1 && page <= 10000)) {
    throw new Error(SITE.name + "目录页码无效");
  }
  if (!validCategory(category)) {
    throw new Error(SITE.name + "分类无效");
  }
  if (category === "hot") {
    const ids = hotIds();
    const start = (page - 1) * SITE.pageSize;
    const slice = ids.slice(start, start + SITE.pageSize);
    const items = [];
    for (const row of rowsByIds(slice)) {
      items.push(toDrama(row));
    }
    return { items: items, hasMore: start + SITE.pageSize < ids.length };
  }
  const params = { ac: "detail", pg: page, pagesize: SITE.pageSize };
  if (category === "new") {
    params.h = 24;
  } else if (category !== "") {
    params.t = category;
  }
  const payload = apiJson(params);
  const rows = payload.list || [];
  const items = [];
  for (const row of rows) {
    items.push(toDrama(row));
  }
  const pageCount = Number(payload.pagecount || 0);
  return { items: items, hasMore: pageCount > 0 ? page < pageCount : items.length >= SITE.pageSize };
}

function search(page, query) {
  query = (query || "").trim();
  if (query === "" || Array.from(query).length > 32) {
    throw new Error(SITE.name + "搜索关键词无效");
  }
  if (!(page >= 1 && page <= 10000)) {
    throw new Error(SITE.name + "搜索页码无效");
  }
  const payload = apiJson({ ac: "detail", wd: query, pg: page, pagesize: SITE.pageSize });
  const rows = payload.list || [];
  const items = [];
  for (const row of rows) {
    items.push(toDrama(row));
  }
  const pageCount = Number(payload.pagecount || 0);
  return { items: items, hasMore: pageCount > 0 ? page < pageCount : items.length >= SITE.pageSize };
}

function detail(sourceId) {
  const id = String(sourceId || "").trim();
  if (!/^\d{1,10}$/.test(id)) {
    throw new Error(SITE.name + "剧集 ID 无效");
  }
  const payload = apiJson({ ac: "detail", ids: id, pagesize: 1 });
  const rows = payload.list || [];
  if (rows.length === 0) {
    throw new Error(SITE.name + "剧集不存在");
  }
  const row = rows[0];
  const drama = toDrama(row);
  const lines = playLines(row);
  if (lines.length === 0) {
    throw new Error(SITE.name + "该剧暂无可用播放线路（可能已下线）");
  }
  const episodes = lines[0].episodes;
  const chapters = [];
  for (let index = 0; index < episodes.length; index++) {
    const number = index + 1;
    const raw = episodes[index].title || "";
    const short = Array.from(raw).length <= 12 ? raw : "";
    chapters.push({
      id: host.chapterId(id, String(number)),
      source: host.source,
      title: short || "第 " + number + " 集",
      currentEpisode: number,
    });
  }
  drama.totalEpisode = chapters.length;
  return { drama: drama, chapters: chapters };
}

function parseChapter(chapter) {
  const prefix = host.source + ":";
  const id = chapter && chapter.id ? String(chapter.id) : "";
  if (id.indexOf(prefix) !== 0) {
    return null;
  }
  const parts = id.slice(prefix.length).split(":");
  if (parts.length !== 2 || !/^\d{1,10}$/.test(parts[0]) || !/^\d{1,6}$/.test(parts[1])) {
    return null;
  }
  return { sourceId: parts[0], episode: Number(parts[1]) };
}

// 多条线路里取第一条有这一集的地址；线路按接口顺序（ikm3u8 → modum3u8 → bfzym3u8 …）
function resolveMedia(task) {
  const parsed = parseChapter(task && task.chapter);
  if (!parsed) {
    throw new Error(SITE.name + "分集信息无效，请刷新详情");
  }
  const payload = apiJson({ ac: "detail", ids: parsed.sourceId, pagesize: 1 });
  const rows = payload.list || [];
  if (rows.length === 0) {
    throw new Error(SITE.name + "剧集不存在");
  }
  const lines = playLines(rows[0]);
  let picked = "";
  for (const line of lines) {
    if (line.episodes.length >= parsed.episode) {
      picked = line.episodes[parsed.episode - 1].url;
      break;
    }
  }
  if (picked === "") {
    throw new Error(SITE.name + "该集暂无播放地址");
  }
  // 播放列表是 m3u8（含相对路径子列表），交给宿主拉取与重写；不传 referer，CDN 不需要
  return host.prepareWebMedia({ url: picked }, SITE.name);
}

module.exports = {
  validCategory: validCategory,
  categories: categories,
  catalogPage: catalogPage,
  search: search,
  detail: detail,
  resolveMedia: resolveMedia,
};
