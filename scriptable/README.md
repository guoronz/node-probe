# Scriptable 国家电网小组件（自家镜像）

审过后镜像的第三方脚本，设备只从本仓拉取，不挂上游链接。上游更新先审差异、成哥点头才同步（每周一上游审查任务覆盖本目录两条线）。

## 基线

| 文件 | 上游 | 审过版本 | 上游原文 SHA-256 | 镜像版 SHA-256 |
|---|---|---|---|---|
| SGCC.js | https://raw.githubusercontent.com/githubdulong/Script/master/Scriptable/SGCC.js （作者脑瓜 @anker1209） | v2.4.0，2026-10-16 | de2173388e3ba2693c5cb11d40f06f2eca7574953b5897650c5c0af1ea81ad84 | c4a577f17949522959aed0982410ff565d7ccef498904518386f187dd905e32a |
| DmYY.js | https://raw.githubusercontent.com/githubdulong/Script/master/Scriptable/DmYY.js （作者 2Ya / dompling，SGCC 的 UI 框架依赖） | 2026-12-21 拉取版，2241 行 | d8d64566836c1904ec98237bd57c9d6215a5bc6948ec7c4f990ea2af152ae34f | 6f5d83fa7b0bbfa1aa86d766da0d577ec52065104d7669b0643584d5d0dd11c3 |

审查日期：2026-12-21。协议部分移植自 stevenjoezhang/hass-state-grid（MIT），脚本头有署名，保留。

## 审计结论（2026-12-21）

- 数据只发国家电网自己的接口 `csc-service.sgcc.com.cn:28630`（登录、短信验证、日/月用电、余额共 5 个路径），按网上国网 Android App 3.2.3 协议加密登录，不走第三方网关。
- 手机号、密码存在 iOS Keychain（DmYY 的 settings 整体存 Keychain）；登录会话、设备令牌、短信状态存 Keychain；账单缓存存脚本本地目录并有 Keychain 兜底。不外发。
- 无 eval / 动态执行远程代码；无剪贴板、定位、通讯录读取。相册只在用户自己选背景图/头像时打开。
- 更新机制：每天静默检查一次，有新版发通知，手动点「立即更新」才覆盖脚本文件。镜像版更新源已改指本仓。
- DmYY 的 BoxJs 查询函数 SGCC 不调用；设置页 WebView 原会拉阿里 iconfont CSS、作者头像、预览图标，镜像版已去掉。

## 本地改动（有意差异，上游审查时不要误报，同步时保留）

SGCC.js：
0. 文件最开头加 Scriptable 元数据头三行（icon-color: orange; icon-glyph: bolt;）。2026-12-21 真机踩坑：没这个头脚本不出现在列表里；仓版带头后，脚本自带更新覆盖自己也不会丢头。
1. 文件头加自家镜像版说明行（版本号仍为 2.4.0，更新比对靠它）。
2. 更新检查与更新下载地址改指本仓 `scriptable/SGCC.js`（2 处）。
3. 设置页 68 个远程 PNG 图标 URL 删除，DmYY 自动落 SF Symbol 占位图标。
4. 阶梯默认改湖北年阶梯：二档门槛 step_2 默认 2520 → 2160，设置页占位与说明同步（一档 ≤2160 度 0.558 元/度，二档 2161–4800 度 0.608 元，三档 >4800 度 0.858 元；脚本只用门槛算阶梯进度，电费金额取国网接口返回值，不本地按单价算）。阶梯计算方式默认「年」。

DmYY.js：
0. 元数据头去重：上游文件头有两份相同的三行头（teal/cogs），镜像版只留一份。
1. 预览尺寸图标 3 个远程 URL 删除（落 SF Symbol 占位）。
2. 设置页默认头像外链改本地内嵌 SVG。
3. 设置页阿里 iconfont 远程 CSS 删除（设置页箭头等小图标不显示，功能不受影响）。

残留上游字样（仅署名/链接，不联网拉取）：SGCC 头部作者与 telegram、DmYY 头部作者 GitHub、gist 出处注释、BoxJs 教程链接（getCache 未被 SGCC 调用）、设置页页脚 iMarkr 链接、图片过大时用户点击才打开的 sojson 链接。

## 安装

用同目录 `install.js`（v3）：在 Scriptable 新建脚本粘贴运行一次，自动从本仓下载 SGCC.js + DmYY.js、规范化元数据头后同时写入本地与 iCloud 两个脚本目录，写入后验证文件带头，失败弹窗明说不误报。粘贴时覆盖新建脚本自带三行头没关系，安装器本身不需在列表显示。装完把 Scriptable 从后台划掉重开，列表应出现 SGCC（橙色闪电）与 DmYY；运行 SGCC 进「账户设置」填网上国网手机号和密码（首次可能短信验证），桌面添加 Scriptable 中号小组件并选 SGCC，多户在小组件 Parameter 填户号下标（0 起）。

## 残余风险

- 非官方协议实现，国网改接口或风控可能失效或触发新设备验证；数据以国网 App 为准。
- 密码以可逆形式存在本机 Keychain（脚本要拿它登录），手机解锁状态下能读 Keychain 的脚本理论上可读；只装审过的脚本。
- 镜像后上游修复不自动跟进，靠每周一审查 + 成哥批准同步。
