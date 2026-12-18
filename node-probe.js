// node-probe：Pipe / Surge 节点探活脚本（通用版）
// 每 10 分钟经每个节点 policy 请求校验地址（真实协议握手级），
// DIRECT 请求作对照排除本地断网。连续失败计数存 $persistentStore；
// 每次运行向自备的触发端点发一份 HMAC 签名报告，某节点连续失败
// 达阈值时同报 action=trigger，由服务器侧复核判定是否换端口。
// 节点名单、端点、密钥、阈值全部经模块参数传入，设备由系统自动识别，
// 脚本本身不含任何个人信息与凭证。
(function () {
  var CHECK_URL = "https://www.gstatic.com/generate_204";
  var CONTROL_URLS = ["https://www.baidu.com/", "https://captive.apple.com/"];
  var STORE_KEY = "node-probe-state-v1";

  // ---- argument: key=...&endpoint=...&nodes=A|B|C&threshold=3 ----
  var arg = {};
  String(typeof $argument !== "undefined" ? $argument : "")
    .split("&")
    .forEach(function (pair) {
      var i = pair.indexOf("=");
      if (i > 0) {
        var v = pair.slice(i + 1);
        try { v = decodeURIComponent(v); } catch (e) {}
        arg[pair.slice(0, i)] = v;
      }
    });
  var KEY = arg.key || "";
  var ENDPOINT = arg.endpoint || "";
  var NODES = String(arg.nodes || "").split("|")
    .map(function (n) { return n.trim(); })
    .filter(function (n) { return n.length > 0; });
  var THRESHOLD = parseInt(arg.threshold || "3", 10) || 3;
  var PLATFORM = (typeof $environment !== "undefined" && $environment &&
                  $environment.system) || "unknown";
  // 设备自动识别：配置同步参数时不会串名
  var DEVICE = PLATFORM === "macOS" ? "mac"
    : PLATFORM === "iOS" ? "iphone"
    : String(PLATFORM).toLowerCase();
  // network-changed 事件：计数按网络指纹分开存，换网不混数，无需清零
  if (arg.clear === "1") {
    console.log("[node-probe] network changed (counts are per-network)");
    return $done();
  }

  if (!NODES.length || !ENDPOINT) {
    console.log("[node-probe] nodes/endpoint 参数未填，跳过本轮");
    return $done();
  }

  // ---- SHA-256 / HMAC-SHA256（纯 JS，Pipe 无 crypto.subtle 签名）----
  var K = [
    0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
    0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
    0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
    0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
    0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
    0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
    0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
    0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2
  ];
  function rotr(x, n) { return (x >>> n) | (x << (32 - n)); }
  function sha256(bytes) {
    var H = [0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
    var l = bytes.length;
    var total = (((l + 9 + 63) >> 6) << 6);
    var m = new Uint8Array(total);
    m.set(bytes);
    m[l] = 0x80;
    var dv = new DataView(m.buffer);
    dv.setUint32(total - 4, (l << 3) >>> 0);
    dv.setUint32(total - 8, Math.floor(l / 536870912));
    var w = new Int32Array(64);
    for (var off = 0; off < total; off += 64) {
      for (var t = 0; t < 16; t++) w[t] = dv.getInt32(off + t * 4);
      for (t = 16; t < 64; t++) {
        var s0 = rotr(w[t-15],7) ^ rotr(w[t-15],18) ^ (w[t-15] >>> 3);
        var s1 = rotr(w[t-2],17) ^ rotr(w[t-2],19) ^ (w[t-2] >>> 10);
        w[t] = (w[t-16] + s0 + w[t-7] + s1) | 0;
      }
      var a=H[0],b=H[1],c=H[2],d=H[3],e=H[4],f=H[5],g=H[6],h=H[7];
      for (t = 0; t < 64; t++) {
        var S1 = rotr(e,6) ^ rotr(e,11) ^ rotr(e,25);
        var ch = (e & f) ^ (~e & g);
        var t1 = (h + S1 + ch + K[t] + w[t]) | 0;
        var S0 = rotr(a,2) ^ rotr(a,13) ^ rotr(a,22);
        var mj = (a & b) ^ (a & c) ^ (b & c);
        var t2 = (S0 + mj) | 0;
        h=g; g=f; f=e; e=(d+t1)|0; d=c; c=b; b=a; a=(t1+t2)|0;
      }
      H[0]=(H[0]+a)|0; H[1]=(H[1]+b)|0; H[2]=(H[2]+c)|0; H[3]=(H[3]+d)|0;
      H[4]=(H[4]+e)|0; H[5]=(H[5]+f)|0; H[6]=(H[6]+g)|0; H[7]=(H[7]+h)|0;
    }
    var out = new Uint8Array(32);
    var od = new DataView(out.buffer);
    for (var i = 0; i < 8; i++) od.setInt32(i * 4, H[i]);
    return out;
  }
  function utf8(s) {
    var out = [];
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      if (c < 0x80) out.push(c);
      else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
      else if (c >= 0xd800 && c < 0xdc00 && i + 1 < s.length) {
        var cp = 0x10000 + ((c - 0xd800) << 10) + (s.charCodeAt(++i) - 0xdc00);
        out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 63), 0x80 | ((cp >> 6) & 63), 0x80 | (cp & 63));
      } else out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    }
    return new Uint8Array(out);
  }
  function hmacHex(keyStr, msgStr) {
    var key = utf8(keyStr);
    if (key.length > 64) key = sha256(key);
    var ipad = new Uint8Array(64), opad = new Uint8Array(64);
    for (var i = 0; i < 64; i++) {
      var b = i < key.length ? key[i] : 0;
      ipad[i] = b ^ 0x36; opad[i] = b ^ 0x5c;
    }
    var msg = utf8(msgStr);
    var inner = new Uint8Array(64 + msg.length);
    inner.set(ipad); inner.set(msg, 64);
    var ih = sha256(inner);
    var outer = new Uint8Array(64 + 32);
    outer.set(opad); outer.set(ih, 64);
    var oh = sha256(outer);
    var hex = "";
    for (i = 0; i < 32; i++) hex += ("0" + oh[i].toString(16)).slice(-2);
    return hex;
  }

  // ---- 探活 ----
  function loadState() {
    try {
      var raw = $persistentStore.read(STORE_KEY);
      if (raw) return JSON.parse(raw);
    } catch (e) {}
    return { fails: {}, lastRun: 0 };
  }
  function errKind(e) {
    var s = String(e).toLowerCase();
    if (/dns|resolve|name|nxdomain|host/.test(s)) return "dns";
    if (/reset|refused|rst|econnreset/.test(s)) return "rst";
    if (/timed? ?out|timeout|deadline/.test(s)) return "timeout";
    return "other";
  }
  function probeOnce(policy, url, cb) {
    var t0 = Date.now();
    $httpClient.get(
      { url: url, policy: policy, timeout: 8, "auto-redirect": false,
        headers: { "User-Agent": "node-probe/1" } },
      function (error, response) {
        var ms = Date.now() - t0;
        if (error) cb({ ok: false, ms: ms, kind: errKind(error),
                        err: String(error).slice(0, 120) });
        else cb({ ok: response.status >= 200 && response.status < 400,
                  ms: ms, status: response.status });
      }
    );
  }
  // 节点失败轮内间隔重试一次确认；DNS 失败不算节点失败
  function probe(policy, url, cb) {
    probeOnce(policy, url, function (r) {
      if (r.ok || policy === "DIRECT") return cb(r);
      setTimeout(function () {
        probeOnce(policy, url, function (r2) {
          r2.retried = true;
          if (!r2.ok && r2.kind === "dns") r2.invalid = true;
          cb(r2);
        });
      }, 3000);
    });
  }

  var state = loadState();
  state.fails = state.fails || {};
  state.failSince = state.failSince || {};
  var results = {};
  var controls = [];
  var pending = NODES.length + CONTROL_URLS.length;

  // 网络指纹：SSID/主 IP 变了 = 网络环境变化，计数清零
  function netInfo() {
    var n = {};
    try { n = (typeof $network !== "undefined" && $network) || {}; } catch (e) {}
    var ssid = (n.wifi && n.wifi.ssid) || "";
    var carrier = (n["cellular-data"] && n["cellular-data"].carrier) || "";
    var type = ssid ? "wifi" : (carrier ? "cellular" : "wired-or-unknown");
    var raw = ssid + "|" + ((n.wifi && n.wifi.bssid) || "") + "|" + carrier +
              "|" + ((n.v4 && n.v4.primaryRouter) || "");
    // 指纹只存/报哈希，不上报明文 SSID
    var fp = hmacHex("node-probe-fp", raw).slice(0, 12);
    return { type: type, fp: fp };
  }

  function finish() {
    if (--pending > 0) return;
    var now = Math.floor(Date.now() / 1000);
    var controlOk = controls.some(function (c) { return c.ok; });
    var controlDegraded = controlOk && controls.some(function (c) { return !c.ok; });
    var net = netInfo();
    // 所有网络都有资格计数触发（宽带/蜂窝/Wi-Fi）；计数按节点+网络指纹分开
    var roundValid = controlOk;
    var invalidReason = controlOk ? "" : "control_failed";
    // 睡眠缺轮次（间隔>25分钟）或网络变化：计数清零、本轮不计数
    if (state.lastRun && now - state.lastRun > 1500) {
      state.fails = {}; state.failSince = {};
      roundValid = false; invalidReason = "wake_gap";
    }
    state.netFp = net.fp;

    var anySuccess = NODES.some(function (n) { return results[n].ok; });
    var allFail = NODES.every(function (n) { return !results[n].ok; });
    function fk(name) { return name + "|" + net.fp; }
    if (roundValid) {
      NODES.forEach(function (name) {
        var r = results[name], k = fk(name);
        if (r.ok) { state.fails[k] = 0; delete state.failSince[k]; }
        else if (r.invalid) { /* DNS 失败不算节点失败，不计数不清零 */ }
        else {
          state.fails[k] = (state.fails[k] || 0) + 1;
          if (!state.failSince[k]) state.failSince[k] = now;
        }
      });
    }
    var curFails = {};
    NODES.forEach(function (name) { curFails[name] = state.fails[fk(name)] || 0; });
    state.lastRun = now;
    try { $persistentStore.write(JSON.stringify(state), STORE_KEY); } catch (e) {}

    // 升级条件：连续达阈值 + 本轮至少另一个节点成功（证明本地/Pipe 正常）
    // 全部节点全挂也上报，但服务器只告警不自动换
    var triggered = NODES.filter(function (name) {
      return roundValid && curFails[name] >= THRESHOLD &&
             (anySuccess || allFail);
    });
    var eventIds = {};
    triggered.forEach(function (name) {
      eventIds[name] = name + "@" + net.fp + "@" +
        (state.failSince[fk(name)] || now);
    });
    console.log("[node-probe] net=" + net.type + "/" + net.fp +
      " control=" + controlOk +
      (controlDegraded ? "(degraded)" : "") +
      (roundValid ? "" : " INVALID:" + invalidReason) +
      " " + NODES.map(function (n) {
        return n + "=" + (results[n].ok ? results[n].ms + "ms"
          : "FAIL/" + (results[n].kind || "?") + "(" + curFails[n] + ")");
      }).join(" "));

    if (!KEY) {
      console.log("[node-probe] no trigger key configured, report skipped");
      return $done();
    }
    var payload = {
      v: 2,
      action: triggered.length ? "trigger" : "report",
      device: DEVICE,
      platform: PLATFORM,
      network_type: net.type,
      network_fp: net.fp,
      ts: now,
      nonce: Math.random().toString(36).slice(2) + Date.now().toString(36),
      control_ok: controlOk,
      control_degraded: controlDegraded,
      round_valid: roundValid,
      invalid_reason: invalidReason,
      any_success: anySuccess,
      all_fail: allFail,
      results: results,
      fails: curFails,
      triggered: triggered,
      event_ids: eventIds
    };
    var body = JSON.stringify(payload);
    var sig = hmacHex(KEY, payload.ts + "." + payload.nonce + "." + body);
    // 报告走 DIRECT，避免节点全挂时发不出去
    $httpClient.post(
      { url: ENDPOINT, policy: "DIRECT", timeout: 10,
        headers: { "Content-Type": "application/json", "X-NP-Sig": sig },
        body: body },
      function (error, response, data) {
        console.log("[node-probe] report " + payload.action + " -> " +
          (error ? "error " + String(error).slice(0, 120)
                 : response.status + " " + String(data || "").slice(0, 200)));
        if (triggered.length && typeof $notification !== "undefined") {
          try {
            $notification.post("节点探活", triggered.join("、") + " 连续失败",
              "已上报服务器复核");
          } catch (e) {}
        }
        $done();
      }
    );
  }

  CONTROL_URLS.forEach(function (url) {
    probe("DIRECT", url, function (r) { controls.push(r); finish(); });
  });
  NODES.forEach(function (name) {
    probe(name, CHECK_URL, function (r) { results[name] = r; finish(); });
  });
})();
