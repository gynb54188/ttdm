// 真机联调：node tools/test-live.js [剧ID]
// 用 curl 同步执行请求模拟 goja 宿主 host.fetch，一路验证到 m3u8 可下载。
const { execSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const UA =
  "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36";

const cacheStore = {};

function shellQuote(value) {
  return "'" + String(value).replace(/'/g, "'\\''") + "'";
}

function curl(url, options) {
  options = options || {};
  const stamp = process.pid + "-" + Date.now() + "-" + Math.floor(Math.random() * 1e6);
  const bodyPath = path.join(os.tmpdir(), "tttest-" + stamp + ".bin");
  const headPath = path.join(os.tmpdir(), "tttest-" + stamp + ".hdr");
  const args = ["-sS", "--max-time", "25", "-L", "-A", shellQuote(UA), "-D", shellQuote(headPath), "-o", shellQuote(bodyPath)];
  args.push(shellQuote(url));
  execSync("curl " + args.join(" "), { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  const headers = fs.existsSync(headPath) ? fs.readFileSync(headPath, "utf8") : "";
  const codes = headers.match(/^HTTP\/[\d.]+ (\d{3})/gm) || [];
  const status = codes.length > 0 ? Number(codes[codes.length - 1].slice(-3)) : 0;
  const buffer = fs.existsSync(bodyPath) ? fs.readFileSync(bodyPath) : Buffer.alloc(0);
  fs.rmSync(bodyPath, { force: true });
  fs.rmSync(headPath, { force: true });
  return { status: status, buffer: buffer, body: buffer.toString("utf8") };
}

function makeHost() {
  return {
    source: "ttdm",
    dramaId: (sourceId) => "ttdm:" + sourceId,
    chapterId: (sourceId, key) => "ttdm:" + sourceId + ":" + key,
    fetch: (request) => {
      const response = curl(request.url, request);
      const accepted = (request.acceptStatus || []).indexOf(response.status) >= 0;
      if (response.status >= 400 && !accepted) {
        throw Object.assign(new Error("HTTP " + response.status + " " + request.url), {
          status: response.status,
          body: response.body,
        });
      }
      return response;
    },
    cacheGet: (key) => (Object.prototype.hasOwnProperty.call(cacheStore, key) ? cacheStore[key] : ""),
    cacheSet: (key, value) => {
      cacheStore[key] = value;
    },
    prepareWebMedia: (media, sourceName) => Object.assign({}, media, { preparedBy: sourceName }),
    log: (message) => console.log("[module] " + message),
  };
}

const code = fs.readFileSync(path.join(__dirname, "..", "main.js"), "utf8");

function loadModule() {
  const sandbox = { exports: {} };
  new Function("module", "exports", "host", "encodeURIComponent", "JSON", "Number", "String", "Array", "Object", "RegExp", "Error", "Math", code)(
    sandbox,
    sandbox.exports,
    makeHost(),
    encodeURIComponent,
    JSON,
    Number,
    String,
    Array,
    Object,
    RegExp,
    Error,
    Math
  );
  return sandbox.exports;
}

let pass = 0;
let fail = 0;
function ok(name, condition, detail) {
  if (condition) {
    pass++;
    console.log("PASS  " + name + (detail ? "  " + detail : ""));
  } else {
    fail++;
    console.log("FAIL  " + name + (detail ? "  " + detail : ""));
  }
}

console.log("--- 冷启动：镜像发现 ---");
const mod = loadModule();
const cats = mod.categories();
ok("频道数量 = 9", cats.length === 9, String(cats.length));

console.log("--- 频道结构 ---");
const names = cats.map((c) => c.name);
const ids = cats.map((c) => c.id);
ok("有「首页」", ids[0] === "");
ok("有「今日更新」", names.indexOf("今日更新") >= 0);
ok("有「热榜」", names.indexOf("热榜") >= 0);
ok("有六个动漫分类", ["1", "2", "3", "4", "5", "6"].every((id) => ids.indexOf(id) >= 0), ids.join(","));
ok("分类名与网页一致", ["中国动漫", "日本动漫", "欧美动漫", "其他动漫", "动画电影", "里番动漫"].every((n) => names.indexOf(n) >= 0));

console.log("--- 首页 ---");
const home = mod.catalogPage(1, "");
const base = cacheStore["ttdm-base"] || "";
ok("锁定了可用镜像", /^https:\/\/www\.ttdm\d+\.me$/.test(base), base);
ok("首页有内容", home.items.length === 24, "条数=" + home.items.length);
ok("hasMore 为真", home.hasMore === true);
ok("id 前缀正确", home.items[0].id === "ttdm:" + home.items[0].sourceId, home.items[0].id);
ok("封面已修成真实图床", home.items[0].cover.indexOf("img.ttfile.top") >= 0, home.items[0].cover.slice(0, 62));
ok("封面不含占位域名", home.items.every((item) => item.cover.indexOf("img.test.com") < 0));
ok("剧名非空", home.items[0].title.length > 0, home.items[0].title);
ok("首条有角标", (home.items[0].badge || "").length > 0, home.items[0].badge);

console.log("--- 今日更新 ---");
const fresh = mod.catalogPage(1, "new");
ok("今日更新有内容", fresh.items.length > 0, "条数=" + fresh.items.length);
ok("h=24 真的缩小了范围", (() => {
  const all = JSON.parse(curl(base + "/api.php/provide/vod/?ac=detail&pg=1&pagesize=1").body);
  const day = JSON.parse(curl(base + "/api.php/provide/vod/?ac=detail&h=24&pg=1&pagesize=1").body);
  const allTotal = Number(all.total || 0);
  const dayTotal = Number(day.total || 0);
  console.log("      全站=" + allTotal + " 24小时内=" + dayTotal);
  return allTotal > 0 && dayTotal > 0 && dayTotal < allTotal;
})());

console.log("--- 热榜（解析 HTML 顺序）---");
const hot = mod.catalogPage(1, "hot");
const hotHtml = curl(base + "/label/hot/").body;
const hotFirstId = (hotHtml.match(/\/vod\/(\d+)\//) || [])[1];
ok("热榜有内容", hot.items.length >= 10, "条数=" + hot.items.length);
ok("热榜首条与页面一致", !!hotFirstId && hot.items[0].sourceId === hotFirstId, "模块=" + hot.items[0].sourceId + " 页面=" + hotFirstId);
ok("热榜顺序与页面一致", (() => {
  const pageIds = [];
  for (const match of hotHtml.match(/\/vod\/(\d+)\//g) || []) {
    const digits = match.replace(/[^\d]/g, "");
    if (digits && pageIds.indexOf(digits) < 0) {
      pageIds.push(digits);
    }
  }
  const moduleIds = hot.items.map((item) => item.sourceId);
  const size = Math.min(moduleIds.length, 10);
  for (let index = 0; index < size; index++) {
    if (moduleIds[index] !== pageIds[index]) {
      return false;
    }
  }
  return size > 0;
})());

console.log("--- 分类 ---");
const jp = mod.catalogPage(1, "2");
ok("日本动漫有内容", jp.items.length === 24, "条数=" + jp.items.length);
const movie = mod.catalogPage(1, "5");
ok("动画电影有内容", movie.items.length > 0, "条数=" + movie.items.length);

console.log("--- 搜索 ---");
const searched = mod.search(1, "罗小黑");
ok("搜索命中", searched.items.length > 0, "条数=" + searched.items.length);
ok("搜到目标剧", searched.items.some((item) => item.title.indexOf("罗小黑") >= 0), searched.items[0].title);

console.log("--- 详情 ---");
const target = process.argv[2] || "19282";
const detail = mod.detail(target);
ok("详情有剧名", detail.drama.title.length > 0, detail.drama.title);
ok("详情有分集", detail.chapters.length > 0, "分集数=" + detail.chapters.length);
ok("分集 id 格式", detail.chapters[0].id === "ttdm:" + target + ":1", detail.chapters[0].id);
ok("分集标题不超长", Array.from(detail.chapters[0].title).length <= 12, detail.chapters[0].title);
ok("简介不含 HTML", (detail.drama.intro || "").indexOf("<") < 0, (detail.drama.intro || "").slice(0, 40));
ok("totalEpisode 与分集数一致", detail.drama.totalEpisode === detail.chapters.length);

console.log("--- resolveMedia ---");
const media = mod.resolveMedia({ dramaId: detail.drama.id, chapter: detail.chapters[0], index: 1 });
ok("播放地址是 m3u8", /\.m3u8/.test(media.url), media.url.slice(0, 68));
ok("过了 prepareWebMedia", media.preparedBy === "天天动漫");
let playlist = curl(media.url);
if (!(playlist.status === 200 && playlist.body.indexOf("#EXTM3U") >= 0)) {
  console.log("      首次未拿到 m3u8（" + playlist.status + " / " + playlist.body.length + "B），重试一次");
  console.log("      实际内容：" + playlist.body.slice(0, 80).replace(/\n/g, "|"));
  playlist = curl(media.url);
}
ok("m3u8 可下载", playlist.status === 200 && playlist.body.indexOf("#EXTM3U") >= 0, "长度=" + playlist.body.length);
const variantRaw = (playlist.body.match(/^(?!#)(\/[^\s]+|\S+\.m3u8)\s*$/m) || [])[0];
const variant = variantRaw ? variantRaw.trim() : "";
if (variant) {
  const sub = variant.indexOf("/") === 0 ? media.url.split("/").slice(0, 3).join("/") + variant : variant;
  const subRes = curl(sub);
  ok("子播放列表可下载", subRes.status === 200 && subRes.body.indexOf("#EXTINF") >= 0, "长度=" + subRes.body.length);
}

console.log("--- 非法入参 ---");
function expectThrow(name, fn) {
  try {
    fn();
    fail++;
    console.log("FAIL  " + name + " 期望抛错");
  } catch (error) {
    pass++;
    console.log("PASS  " + name + " 抛错：" + error.message);
  }
}
expectThrow("分类非法", () => mod.catalogPage(1, "不合法 分类"));
expectThrow("页码非法", () => mod.catalogPage(0, ""));
expectThrow("空关键词", () => mod.search(1, "   "));
expectThrow("剧 ID 非法", () => mod.detail("abc"));
expectThrow("分集 ID 非法", () => mod.resolveMedia({ chapter: { id: "xx:yy" } }));

console.log("\n" + pass + " passed, " + fail + " failed");
process.exit(fail === 0 ? 0 : 1);
