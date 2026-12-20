// TestFlight 地区解锁（自家转换版，2026-12-20）
// 原理：把安装请求 body 里的 storefrontId 换成美区 143441-1,29，绕过国区 TF 区域限制。
// 注意：iRingo 2025-09-17 起称 testflight.apple.com 已不可 MITM 改写，本脚本可能已失效，装上实测为准。
// 无联网调用，只改当前请求 body。
let body = $request.body || "";
if (body) {
  body = body.replace(/("storefrontId"\s*:\s*")\d{6}-\d{1,2},\d{1,2}(")/, "$1143441-1,29$2");
  body = body.replace(/(storefrontId=)\d{6}-\d{1,2},\d{1,2}/, "$1143441-1,29");
}
$done({ body });
