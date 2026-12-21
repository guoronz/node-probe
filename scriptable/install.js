// 国家电网小组件安装器 v3（自家仓版）
// 用法：在 Scriptable 里新建脚本，粘贴本文件全部内容，点运行一次。
// 它从自家仓 guoronz/node-probe 下载 SGCC.js 和 DmYY.js，补齐
// Scriptable 元数据头后同时写入本地和 iCloud 两个脚本目录。
// 注意：粘贴时覆盖掉新建脚本自带的三行头没关系，安装器本身
// 不需要在列表里显示；装完可删。SGCC 和 DmYY 会带头写入。
const BASE = 'https://raw.githubusercontent.com/guoronz/node-probe/main/scriptable/';
const HEADERS = {
  'SGCC.js': '// Variables used by Scriptable.\n// These must be at the very top of the file. Do not edit.\n// icon-color: orange; icon-glyph: bolt;\n',
  'DmYY.js': '// Variables used by Scriptable.\n// These must be at the very top of the file. Do not edit.\n// icon-color: teal; icon-glyph: cogs;\n'
};
const MARKERS = { 'SGCC.js': 'SgccProtocol', 'DmYY.js': 'module.exports' };

async function showAlert(title, message) {
  const a = new Alert();
  a.title = title;
  a.message = message;
  a.addAction('好');
  await a.presentAlert();
}

function normalize(name, code) {
  const lines = code.split('\n');
  while (lines.length &&
    (lines[0].startsWith('// Variables used by Scriptable.') ||
     lines[0].startsWith('// These must be at the very top') ||
     lines[0].startsWith('// icon-color:'))) {
    lines.shift();
  }
  return HEADERS[name] + lines.join('\n');
}

let codes = {};
try {
  for (const name of Object.keys(HEADERS)) {
    const req = new Request(BASE + name);
    req.timeoutInterval = 30;
    const code = await req.loadString();
    const status = req.response ? req.response.statusCode : 0;
    if (status !== 200 || !code || code.length < 1000 || !code.includes(MARKERS[name])) {
      throw new Error(name + ' 下载异常（HTTP ' + status + '），未写入任何文件');
    }
    codes[name] = normalize(name, code);
  }
} catch (e) {
  await showAlert('安装失败', e.message + '\n检查网络后重新运行安装器。');
  throw e;
}

let report = [];
let successCount = 0;
for (const kind of ['local', 'iCloud']) {
  try {
    const fm = FileManager[kind]();
    const dir = fm.documentsDirectory();
    for (const name of Object.keys(codes)) {
      fm.writeString(fm.joinPath(dir, name), codes[name]);
    }
    const ok = Object.keys(codes).every(name => {
      const p = fm.joinPath(dir, name);
      return fm.fileExists(p) &&
        fm.readString(p).startsWith('// Variables used by Scriptable.');
    });
    if (!ok) throw new Error('写入后验证未通过');
    successCount++;
    report.push(kind + ' 写入成功');
  } catch (e) {
    report.push(kind + ' 失败：' + e.message);
  }
}

if (successCount === 2) {
  await showAlert('安装完成 v3',
    report.join('\n') +
    '\n点好后把 Scriptable 从后台划掉重开，列表里应能看到 SGCC（橙色闪电）和 DmYY。点 SGCC 进「账户设置」填国网手机号和密码。');
} else if (successCount === 1) {
  await showAlert('部分成功 v3',
    report.join('\n') +
    '\n有一个目录没写成。先把 Scriptable 划掉重开看列表里有没有 SGCC；没有就把这个弹窗截图发我。');
} else {
  await showAlert('安装失败 v3',
    report.join('\n') + '\n两个目录都没写成，把这个弹窗截图发我。');
}
