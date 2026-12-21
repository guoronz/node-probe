// 2026-12-19  Surge 移植版（原版：TG@ZenMoFiShi Quantumult X pdddk.js v1.0.0）
/*
@Name：拼多多打卡（自动获取 CK）
@Author：TG@ZenMoFiShi（原版）/ mickeu（Surge 移植）
@Version：1.0.0-surge.1
@Source：https://github.com/ZenMoFeiShi/Qx/blob/main/pdddk.js

Surge 模块：拼多多打卡.sgmodule
  [Script] http-request ×3（m.pinduoduo.net / api.pinduoduo.com/api / mobile.yangkeduo.com，抓 CK）
  [Script] cron（每日 08:18 自动打卡）

模块可编辑参数（Surge 模块详情页，改完 reload 生效）：
  cron       打卡时间，cron 5 段「分 时 日 月 周」，默认 18 8 * * *（每天 08:18）
  notify     1 开启通知（默认）/ 0 静默
  skip_draw  1 抽奖日跳过（默认）/ 0 自动抽奖一次
  dry_run    1 只查询不打卡（演练）/ 0 正常打卡（默认）
  cookie_enabled  1 开启抓 CK（默认）/ 0 关闭（命中直接放行，不写状态）

首次使用：打开拼多多 → 百亿补贴会员打卡页一次，自动捕获 CK。
*/

const PDD_NAME = "拼多多打卡";
const PDD_STATE_KEY = "pdd_qx_state_v1";
const PDD_API_BASE = "https://m.pinduoduo.net/proxy/api/api";
const PDD_DEFAULT_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 27_2_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Model/iPhone15,3 phh_ios_version/8.35.0 phh_ios_build/202612071710 pversion/0";
const PDD_PAGE_URL = "https://m.pinduoduo.net/tandy_vase.html?__rp_name=xbrand_points_landing&_pdd_fs=1&_pdd_tc=ffffff&_pdd_sbs=1&access_from=home&anchor_module=point_sign_module";

// ── Surge 兼容层：QX 的 $prefs / $notify / $task 映射到 Surge 原生 API ──
if (typeof $prefs === "undefined" && typeof $persistentStore !== "undefined") {
    globalThis.$prefs = {
        valueForKey: key => $persistentStore.read(key),
        setValueForKey: (value, key) => $persistentStore.write(value === undefined ? "" : String(value), key)
    };
}
if (typeof $notify === "undefined" && typeof $notification !== "undefined") {
    globalThis.$notify = (title, subtitle, body) => $notification.post(String(title || ""), String(subtitle || ""), String(body || ""));
}
if (typeof $task === "undefined" && typeof $httpClient !== "undefined") {
    globalThis.$task = {
        fetch: opts => new Promise((resolve, reject) => {
            const o = opts || {};
            const method = String(o.method || "GET").toUpperCase();
            const req = { url: String(o.url || ""), headers: o.headers || {} };
            if (o.body !== undefined) req.body = typeof o.body === "string" ? o.body : JSON.stringify(o.body);
            const cb = (error, response, data) => {
                if (error) {
                    reject(new Error(typeof error === "string" ? error : (error.error || error.message || "网络错误")));
                    return;
                }
                const status = (response && (response.status || response.statusCode)) || 0;
                resolve({ statusCode: status, status: status, headers: (response && response.headers) || {}, body: data === undefined || data === null ? "" : String(data) });
            };
            if (method === "POST") $httpClient.post(req, cb);
            else if (method === "PUT") $httpClient.put(req, cb);
            else if (method === "DELETE") $httpClient.delete(req, cb);
            else $httpClient.get(req, cb);
        })
    };
}

// ── 模块参数（argument = notify=1&skip_draw=1&dry_run=0） ──
const PDD_ARGS = (() => {
    const out = {};
    let raw = "";
    try { raw = typeof $argument !== "undefined" && $argument ? String($argument) : ""; } catch (e) { raw = ""; }
    raw.split("&").forEach(pair => {
        const i = pair.indexOf("=");
        if (i <= 0) return;
        const k = pair.slice(0, i).trim().toLowerCase();
        const v = pair.slice(i + 1).trim();
        let dv = v;
        try { dv = decodeURIComponent(v); } catch (e) { dv = v; }
        if (k) out[k] = dv;
    });
    return out;
})();

function pddFlag(name, dflt) {
    const v = PDD_ARGS[name];
    if (v === undefined || v === null || v === "") return dflt;
    const low = String(v).toLowerCase();
    return !(low === "0" || low === "false" || low === "off");
}

const PDD_NOTIFY = pddFlag("notify", true);
const PDD_SKIP_DRAW = pddFlag("skip_draw", true);
const PDD_DRY_RUN = pddFlag("dry_run", false);
const PDD_CAPTURE = pddFlag("cookie_enabled", true);
const PDD_RANDOM = pddFlag("random", true); // 本地改动：随机打卡开关，默认开启（与模块默认一致；Pipe 等客户端不传 argument 时也不能退化成每 10 分钟直打）

function pddHeader(headers, name) {
    const keys = Object.keys(headers || {});
    const target = String(name).toLowerCase();
    for (let i = 0; i < keys.length; i++) {
        if (keys[i].toLowerCase() === target) return String(headers[keys[i]] || "");
    }
    return "";
}

function pddLoad() {
    try {
        const raw = $prefs.valueForKey(PDD_STATE_KEY);
        const obj = JSON.parse(raw || "{}");
        return obj && typeof obj === "object" ? obj : {};
    } catch (e) {
        return {};
    }
}

function pddSave(state) {
    $prefs.setValueForKey(JSON.stringify(state), PDD_STATE_KEY);
}

// ── 本地改动（2026-12-21）：判重/通知标记单独存一个 key ──
// 与 CK 状态分开，抓 CK 钩子整包覆盖状态时冲不掉判重标记。
const PDD_GUARD_KEY = "pdd_guard_v1";

function pddLoadGuard(st) {
    let guard = {};
    try {
        const raw = $prefs.valueForKey(PDD_GUARD_KEY);
        const obj = JSON.parse(raw || "{}");
        if (obj && typeof obj === "object") guard = obj;
    } catch (e) {
        guard = {};
    }
    // 旧版字段迁移（判重/随机/尝试次数原先存在 CK 状态包里）
    if (!guard.date && st && st.lastRunDate) {
        guard.date = st.lastRunDate;
        guard.done = st.lastResult || "";
    }
    if (!guard.randomDate && st && st.randomDate) {
        guard.randomDate = st.randomDate;
        guard.randomTarget = st.randomTarget;
    }
    if (!guard.attemptDate && st && st.attemptDate) {
        guard.attemptDate = st.attemptDate;
        guard.attempts = st.attempts || 0;
    }
    if (!guard.notified || typeof guard.notified !== "object") guard.notified = {};
    return guard;
}

function pddSaveGuard(guard) {
    $prefs.setValueForKey(JSON.stringify(guard), PDD_GUARD_KEY);
}

// 先落盘标记、再发通知：同一类通知当天只发一次
function pddNotifyOnce(guard, kind, title, body) {
    const today = pddToday();
    if (guard.notified[kind] === today) {
        pddLog("今日已通知过（" + kind + "），静默跳过通知");
        return false;
    }
    guard.notified[kind] = today;
    pddSaveGuard(guard);
    pddNotify(title, body);
    return true;
}

// 失败通知：随机模式下只在最后一次尝试时发；固定时间模式立即发（当天一次）
function pddNotifyFailure(guard, title, body) {
    if (PDD_RANDOM && (guard.attempts || 0) < PDD_MAX_ATTEMPTS) {
        pddLog("失败待重试（今日第 " + (guard.attempts || 0) + " 次），暂不通知：" + title);
        return;
    }
    pddNotifyOnce(guard, "fail", title, body);
}

// 标记今日已处理（落盘在先），之后所有唤醒一律静默
function pddMarkDone(st, guard, result) {
    guard.date = pddToday();
    guard.done = result;
    pddSaveGuard(guard);
    st.lastRunDate = guard.date;
    st.lastResult = result;
    pddSave(st);
}

function pddNotify(title, body) {
    if (!PDD_NOTIFY) return;
    $notify(PDD_NAME, title, body || "");
}

function pddLog(text) {
    console.log("[拼多多打卡] " + text);
}

function pddError(err) {
    return (err && (err.message || err.error)) || String(err || "未知错误");
}

function pddSleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

function pddParseCookie(str) {
    const map = {};
    String(str || "").split(";").forEach(part => {
        const idx = part.indexOf("=");
        if (idx <= 0) return;
        const key = part.slice(0, idx).trim();
        const val = part.slice(idx + 1).trim();
        if (key) map[key] = val;
    });
    return map;
}

function pddCookieLine(map) {
    return Object.keys(map || {}).filter(k => map[k] !== undefined && map[k] !== "").map(k => k + "=" + map[k]).join("; ");
}

function pddMergeCookies(dst, src) {
    let changed = false;
    Object.keys(src || {}).forEach(key => {
        const val = String(src[key] === undefined ? "" : src[key]);
        if (!val) return;
        if (String(dst[key] === undefined ? "" : dst[key]) !== val) {
            dst[key] = val;
            changed = true;
        }
    });
    return changed;
}

function pddNum(val, fallback) {
    const n = Number(val);
    return isFinite(n) ? n : fallback;
}

function pddCaptureRequest(req) {
    const url = String((req && req.url) || "");
    const headers = (req && req.headers) || {};
    const st = pddLoad();
    const isApiHost = /^https?:\/\/api\.pinduoduo\.com\//i.test(url);
    const bucketName = isApiHost ? "apiCookies" : "cookies";
    if (!st[bucketName] || typeof st[bucketName] !== "object") st[bucketName] = {};

    let dirty = false;
    const oldToken = st.token || "";

    const cookieMap = pddParseCookie(pddHeader(headers, "cookie"));
    if (Object.keys(cookieMap).length && pddMergeCookies(st[bucketName], cookieMap)) dirty = true;

    const hdrToken = pddHeader(headers, "accesstoken").trim();
    const web = st.cookies || {};

    if (hdrToken) {
        if (hdrToken !== oldToken) {
            st.token = hdrToken;
            st.cookies = st.cookies || {};
            st.cookies.PDDAccessToken = hdrToken;
            dirty = true;
        }
    } else if (!oldToken && web.PDDAccessToken) {
        st.token = web.PDDAccessToken;
        dirty = true;
    }

    const uidMatch = url.match(/[?&]pdduid=(\d+)/);
    const uidCandidate = (uidMatch && uidMatch[1] !== "0" ? uidMatch[1] : "") || (web.pdd_user_id && web.pdd_user_id !== "0" ? web.pdd_user_id : "");
    if (uidCandidate && uidCandidate !== "0" && uidCandidate !== st.uid) {
        st.uid = uidCandidate;
        dirty = true;
    }
    if (web.pdd_user_uin && web.pdd_user_uin !== st.uin) {
        st.uin = web.pdd_user_uin;
        dirty = true;
    }

    const anti = pddHeader(headers, "anti-token").trim();
    if (anti && anti.length >= 20 && anti !== st.antiToken) {
        st.antiToken = anti;
        dirty = true;
    }

    const ua = pddHeader(headers, "user-agent").trim();
    if (ua && !isApiHost && /iPhone|iPad|Android/i.test(ua) && ua !== st.ua) {
        st.ua = ua;
        dirty = true;
    }

    const referer = pddHeader(headers, "referer").trim();
    if (referer && /xbrand_points_landing|tandy_vase/i.test(referer) && referer !== st.pageUrl) {
        st.pageUrl = referer;
        dirty = true;
    }

    const tokenChanged = !!(st.token && st.token !== oldToken);
    if (dirty) {
        st.updatedAt = Date.now();
        pddSave(st);
        if (tokenChanged) {
            pddLog("CK 已" + (oldToken ? "更新" : "获取") + "，Cookie 项数=" + Object.keys(st.cookies || {}).length + "，anti-token=" + (st.antiToken ? "有" : "无"));
            if (!oldToken) {
                pddNotify("CK 获取成功", "登录凭证已自动保存，每日自动打卡");
            } else {
                pddNotify("CK 已更新", "已捕获新的登录凭证");
            }
        }
    }
}

function pddBuildCookie(st) {
    const map = Object.assign({}, st.cookies || {});
    if (st.token) map.PDDAccessToken = st.token;
    if (st.uid) map.pdd_user_id = st.uid;
    if (st.uin) map.pdd_user_uin = st.uin;
    return pddCookieLine(map);
}

function pddPost(st, path, payload) {
    const url = PDD_API_BASE + path + (path.indexOf("?") >= 0 ? "&" : "?") + "pdduid=" + encodeURIComponent(st.uid || "0");
    const headers = {
        "Accept": "application/json, text/plain, */*",
        "Accept-Language": "zh-CN,zh-Hans;q=0.9",
        "Content-Type": "application/json;charset=UTF-8",
        "Origin": "https://m.pinduoduo.net",
        "Referer": st.pageUrl || PDD_PAGE_URL,
        "User-Agent": st.ua || PDD_DEFAULT_UA,
        "Cookie": pddBuildCookie(st),
        "p-mode": "1"
    };
    if (st.antiToken) headers["anti-token"] = st.antiToken;
    const opts = {
        url: url,
        method: "POST",
        headers: headers,
        body: JSON.stringify(payload || {})
    };
    return new Promise((resolve, reject) => {
        let settled = false;
        const timer = setTimeout(() => {
            if (settled) return;
            settled = true;
            reject(new Error("请求超时"));
        }, 20000);
        $task.fetch(opts).then(res => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            let json = null;
            try { json = JSON.parse((res && res.body) || ""); } catch (e) { json = null; }
            resolve({ status: res && res.statusCode, json: json, body: (res && res.body) || "" });
        }, err => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            reject(new Error(pddError(err)));
        });
    });
}

function pddRespCode(json) {
    if (!json || typeof json !== "object") return null;
    if (json.error_code !== undefined && json.error_code !== null) return pddNum(json.error_code, null);
    if (json.errorCode !== undefined && json.errorCode !== null) return pddNum(json.errorCode, null);
    return null;
}

function pddRespMsg(json) {
    if (!json || typeof json !== "object") return "";
    return String(json.error_msg || json.errorMsg || json.message || json.toast || "");
}

function pddIsAuthFail(json) {
    const code = pddRespCode(json);
    return code === 40001 || code === 40003 || code === 43058;
}

function pddIsRisk(json) {
    const code = pddRespCode(json);
    const msg = pddRespMsg(json);
    return code === 54001 || code === 54002 || code === 54003 || code === 43042 || code === 10018 || /风控|验证|拦截|频繁|异常|anti/i.test(msg);
}

function pddAnalyzeIndex(json) {
    const root = (json && (json.result || json.data)) || {};
    const signIn = root.signIn || root.sign_in || {};
    const rawList = signIn.sevenSignItemList || signIn.seven_sign_item_list || [];
    const list = Array.isArray(rawList) ? rawList : [];
    const btn = signIn.signBtnStatus !== undefined ? pddNum(signIn.signBtnStatus, -1) : pddNum(signIn.sign_btn_status, -1);
    let today = null;
    for (let i = 0; i < list.length; i++) {
        const it = list[i];
        if (it && (it.todayItem === true || it.today_item === true)) { today = it; break; }
    }
    if (!today) {
        for (let i = 0; i < list.length; i++) {
            const it = list[i];
            if (it && (pddNum(it.status, -1) === 0 || pddNum(it.status, -1) === 3)) { today = it; break; }
        }
    }
    const status = today ? pddNum(today.status, -1) : -1;
    const isDraw = !!(today && (today.isDraw === true || today.is_draw === true));
    let state = "unknown";
    if (isDraw) state = "draw";
    else if (today && status === 0) state = "can";
    else if (today && (status === 1 || status === 3)) state = "signed";
    else if (!today && btn === 0) state = "can";
    else if (!today && btn > 0) state = "signed";
    else if (status === 4) state = "notSign";
    const daysRaw = signIn.signInStatus !== undefined ? signIn.signInStatus : signIn.sign_in_status;
    const days = daysRaw !== undefined && daysRaw !== null && daysRaw !== "" && isFinite(Number(daysRaw)) ? Number(daysRaw) : null;
    const pointRaw = root.point !== undefined ? root.point : root.userPoint;
    const point = pointRaw !== undefined && pointRaw !== null && pointRaw !== "" && isFinite(Number(pointRaw)) ? Number(pointRaw) : null;
    return {
        state: state,
        status: status,
        btn: btn,
        isDraw: isDraw,
        days: days,
        point: point,
        hasSignModule: !!(root.signIn || root.sign_in)
    };
}

function pddSummary(info) {
    const parts = [];
    if (info && info.point !== null && info.point !== undefined) parts.push("积分：" + info.point);
    if (info && info.days !== null && info.days !== undefined) parts.push("连续打卡：" + info.days + " 天");
    return parts.join("\n");
}


// ── 本地改动（2026-12-20，成哥批准）：08:00–10:00 随机打卡 ──
// 模块 cron 改为窗口内每 10 分钟醒一次（*/10 8-9 * * *）。
// 每天第一次醒来随机抽一个目标时刻（10 分钟粒度），没到点静默退出；
// 到点后再随机等 0–50 秒才发请求。成功/抽奖日/演练/未知状态当天只处理一次，
// 失败最多重试 3 次，只在最后一次通知。2026-12-21 修重复通知：判重最优先、random 默认开启、标记单独落盘。
const PDD_RANDOM_START = 8 * 60;   // 08:00
const PDD_RANDOM_END = 10 * 60;    // 10:00（不含，最后一个目标 09:50）
const PDD_RANDOM_SLOT = 10;        // 分钟粒度，与 cron 步进一致
const PDD_MAX_ATTEMPTS = 3;

function pddFmtMinutes(m) {
    const hh = String(Math.floor(m / 60)).padStart(2, "0");
    const mm = String(m % 60).padStart(2, "0");
    return hh + ":" + mm;
}

async function pddRandomGate(st, guard) {
    const today = pddToday();
    // 判重最优先：不管 random 开关、参数有没有传进来，当天已处理一律静默
    if (guard.date === today && guard.done) {
        pddLog("今日已处理（" + guard.done + "），静默跳过");
        return false;
    }
    if (guard.attemptDate === today && (guard.attempts || 0) >= PDD_MAX_ATTEMPTS) {
        pddLog("今日已尝试 " + guard.attempts + " 次，静默跳过");
        return false;
    }
    if (!PDD_RANDOM) {
        guard.attempts = (guard.attemptDate === today ? (guard.attempts || 0) : 0) + 1;
        guard.attemptDate = today;
        pddSaveGuard(guard);
        return true;
    }
    const now = new Date();
    const nowMin = now.getHours() * 60 + now.getMinutes();
    // 保护：不在整 10 分钟点（容差 2 分钟）醒来，说明还是旧固定定时或手动触发，
    // 直接执行，避免抽了未来目标时间却没有后续唤醒而漏打。
    if (nowMin % PDD_RANDOM_SLOT > 2) {
        pddLog("非随机窗口唤醒（" + pddFmtMinutes(nowMin) + "），直接执行");
        guard.attempts = (guard.attemptDate === today ? (guard.attempts || 0) : 0) + 1;
        guard.attemptDate = today;
        pddSaveGuard(guard);
        return true;
    }
    if (guard.randomDate !== today) {
        const firstSlot = Math.max(PDD_RANDOM_START, Math.ceil(nowMin / PDD_RANDOM_SLOT) * PDD_RANDOM_SLOT);
        let target;
        if (firstSlot >= PDD_RANDOM_END) {
            target = nowMin; // 已过窗口（如手动触发），立即执行
        } else {
            const slots = Math.floor((PDD_RANDOM_END - firstSlot) / PDD_RANDOM_SLOT);
            target = firstSlot + Math.floor(Math.random() * slots) * PDD_RANDOM_SLOT;
        }
        guard.randomDate = today;
        guard.randomTarget = target;
        pddSaveGuard(guard);
        pddLog("今日随机打卡时间：" + pddFmtMinutes(target));
    }
    if (nowMin < guard.randomTarget) {
        pddLog("未到随机打卡时间 " + pddFmtMinutes(guard.randomTarget) + "，静默退出");
        return false;
    }
    guard.attempts = (guard.attemptDate === today ? (guard.attempts || 0) : 0) + 1;
    guard.attemptDate = today;
    pddSaveGuard(guard);
    const jitterSec = Math.floor(Math.random() * 51);
    if (jitterSec > 0) {
        pddLog("随机等待 " + jitterSec + " 秒后打卡（今日第 " + guard.attempts + " 次尝试）");
        await pddSleep(jitterSec * 1000);
    }
    return true;
}

async function pddCron() {
    const st = pddLoad();
    const guard = pddLoadGuard(st);
    if (!(await pddRandomGate(st, guard))) return;
    if (!st.token && !st.uid) {
        pddNotifyOnce(guard, "ck", "未获取到 CK", "请先打开拼多多 → 百亿补贴会员页（打卡页）一次，自动获取登录凭证");
        return;
    }
    if (!st.token || !st.uid) {
        pddNotifyOnce(guard, "ck", "CK 不完整", "缺少 " + (!st.token ? "PDDAccessToken" : "pdd_user_id") + "，请打开拼多多百亿补贴会员页一次");
        return;
    }
    pddLog("开始：uid=" + st.uid + "，token 长度=" + st.token.length);

    let indexRes;
    try {
        indexRes = await pddPost(st, "/brand-burberry/bybt_point/index", { access_from: "home", isPostRisk: true });
    } catch (e) {
        pddNotifyFailure(guard, "打卡失败", "网络请求失败：" + pddError(e));
        return;
    }
    pddLog("index HTTP=" + indexRes.status + " body=" + String(indexRes.body || "").slice(0, 200));

    if (pddIsAuthFail(indexRes.json)) {
        pddNotifyOnce(guard, "ck", "拼多多 CK 已失效", "请打开拼多多 App 或百亿补贴会员打卡页一次，自动捕获新的 CK");
        return;
    }
    if (!indexRes.json || indexRes.json.success === false) {
        const msg = pddRespMsg(indexRes.json) || ("HTTP " + indexRes.status);
        const code = pddRespCode(indexRes.json);
        pddNotifyFailure(guard, pddIsRisk(indexRes.json) ? "打卡被风控" : "打卡失败", (code !== null ? "错误码：" + code + "\n" : "") + msg);
        return;
    }

    const before = pddAnalyzeIndex(indexRes.json);
    pddLog("状态=" + before.state + "，btn=" + before.btn + "，今日status=" + before.status + "，积分=" + before.point + "，连续=" + before.days);

    if (before.state === "signed") {
        pddMarkDone(st, guard, "signed");
        pddNotifyOnce(guard, "done", "今日已打卡", pddSummary(before) || "明日可继续打卡");
        return;
    }
    if (before.state === "draw" && (PDD_SKIP_DRAW || PDD_DRY_RUN)) {
        pddMarkDone(st, guard, "draw");
        pddNotifyOnce(guard, "done", "今日为打卡抽奖日", (PDD_DRY_RUN ? "演练模式：" : "") + "已跳过，不自动抽奖" + (pddSummary(before) ? "\n" + pddSummary(before) : ""));
        return;
    }
    if (before.state !== "can" && before.state !== "draw") {
        pddMarkDone(st, guard, "unknown");
        pddNotifyOnce(guard, "done", "今日暂不可打卡", (before.hasSignModule ? "未找到可打卡状态" : "页面未返回打卡模块") + (pddSummary(before) ? "\n" + pddSummary(before) : ""));
        return;
    }

    if (PDD_DRY_RUN) {
        pddMarkDone(st, guard, "dry");
        pddNotifyOnce(guard, "done", "演练模式（未打卡）", "今日可打卡，DRY_RUN=1 未实际提交" + (pddSummary(before) ? "\n" + pddSummary(before) : ""));
        return;
    }

    const isDraw = before.state === "draw";
    let signRes;
    try {
        signRes = await pddPost(st, "/brand-burberry/bybt_point/manual_sign", { is_draw: isDraw, isPostRisk: true });
    } catch (e) {
        pddNotifyFailure(guard, "打卡失败", "签到请求失败：" + pddError(e));
        return;
    }
    pddLog("manual_sign HTTP=" + signRes.status + " body=" + String(signRes.body || "").slice(0, 200));

    if (pddIsAuthFail(signRes.json)) {
        pddNotifyOnce(guard, "ck", "拼多多 CK 已失效", "请打开拼多多 App 或百亿补贴会员打卡页一次，自动捕获新的 CK");
        return;
    }
    if (!signRes.json || signRes.json.success === false) {
        const msg = pddRespMsg(signRes.json) || ("HTTP " + signRes.status);
        const code = pddRespCode(signRes.json);
        if (/已打卡|已签到|已签|重复/.test(msg)) {
            pddMarkDone(st, guard, "signed");
            pddNotifyOnce(guard, "done", "今日已打卡", (pddSummary(before) ? pddSummary(before) + "\n" : "") + msg);
            return;
        }
        pddNotifyFailure(guard, pddIsRisk(signRes.json) ? "打卡被风控" : "打卡失败", (code !== null ? "错误码：" + code + "\n" : "") + msg);
        return;
    }

    const signResult = (signRes.json && (signRes.json.result || {})) || {};
    const toast = String(signResult.toast || signRes.json.toast || "").trim();

    await pddSleep(1000);
    let after = before;
    try {
        const again = await pddPost(st, "/brand-burberry/bybt_point/index", { access_from: "home", isPostRisk: true });
        if (again.json && again.json.success !== false && !pddIsAuthFail(again.json)) after = pddAnalyzeIndex(again.json);
    } catch (e) {
        pddLog("复查失败：" + pddError(e));
    }

    const lines = [];
    if (toast) lines.push(toast);
    if (after.point !== null && before.point !== null && after.point !== before.point) {
        lines.push("积分：" + before.point + " → " + after.point + "（+" + (after.point - before.point) + "）");
    } else if (after.point !== null) {
        lines.push("积分：" + after.point);
    }
    if (after.days !== null && after.days !== undefined) lines.push("连续打卡：" + after.days + " 天");
    pddMarkDone(st, guard, "signed");
    pddNotifyOnce(guard, "done", isDraw ? "拼多多抽奖成功" : "拼多多打卡成功", lines.join("\n") || "打卡完成");
}

function pddToday() {
    const d = new Date();
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
}

const pddIsRequest = typeof $request !== "undefined" && $request !== null;

if (pddIsRequest) {
    if (PDD_CAPTURE) {
        try {
            pddCaptureRequest($request);
        } catch (e) {
            pddLog("hook 异常：" + pddError(e));
        }
    }
    $done({});
} else {
    pddCron().catch(e => {
        pddLog("cron 异常：" + pddError(e));
        try { pddNotifyOnce(pddLoadGuard(pddLoad()), "fail", "打卡异常", pddError(e)); }
        catch (e2) { pddNotify("打卡异常", pddError(e)); }
    }).then(() => {
        if (typeof $done === "function") $done({});
    });
}
