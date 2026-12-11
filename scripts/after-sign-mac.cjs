// 打包完成后为 macOS 应用写入固定的本机签名。
const { execFileSync } = require('node:child_process')
const path = require('node:path')

exports.default = async function afterSign(context) {
  if (context.electronPlatformName !== 'darwin') return
  const appName = context.packager.appInfo.productFilename
  const appPath = path.join(context.appOutDir, `${appName}.app`)
  execFileSync(process.execPath, [path.join(__dirname, 'sign-mac-local.mjs'), appPath], {
    stdio: 'inherit'
  })
}
