// 国家电网小组件安装器（自家仓版）
// 用法：在 Scriptable 里新建脚本，粘贴本文件全部内容，点运行一次。
// 它会从自家仓 guoronz/node-probe 下载 SGCC.js 和 DmYY.js，
// 写到和本安装器相同的脚本目录。装完本安装器可以删掉。
const BASE = 'https://raw.githubusercontent.com/guoronz/node-probe/main/scriptable/';
const FILES = ['SGCC.js', 'DmYY.js'];
const fm = FileManager[module.filename.includes('Documents/iCloud~') ? 'iCloud' : 'local']();
const dir = fm.documentsDirectory();
let done = [];
for (const name of FILES) {
  const req = new Request(BASE + name);
  req.timeoutInterval = 30;
  const code = await req.loadString();
  if (!code || code.length < 1000) throw new Error(name + ' 下载内容异常，已中止');
  fm.writeString(fm.joinPath(dir, name), code);
  done.push(name + '（' + Math.round(code.length / 1024) + 'KB）');
}
const a = new Alert();
a.title = '安装完成';
a.message = '已写入：' + done.join('、') + '\n回到脚本列表，运行 SGCC 填网上国网手机号和密码。';
a.addAction('好');
await a.presentAlert();
