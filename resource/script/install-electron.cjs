/**
 * Electron 43+ ships without a `postinstall` hook: its binary is downloaded
 * lazily the first time something does `require('electron')`. pnpm never
 * triggers that path, and electron-vite resolves the executable by reading
 * `path.txt` directly (throwing `Electron uninstall` when it is absent), so the
 * binary is never fetched on a fresh install. Run the Electron installer
 * explicitly on every install so the executable is always present.
 *
 * On macOS this script also patches the dev-mode Electron.app Info.plist with
 * NSLocalNetworkUsageDescription and re-signs it, mirroring the packaged app's
 * electron-builder config: without that key macOS never shows the Local Network
 * permission prompt for `pnpm dev` runs, and LAN requests (e.g. an Ollama
 * server at http://ai-box.lan:11434) fail silently.
 */
const { spawnSync } = require('node:child_process')
const { existsSync, readFileSync, writeFileSync } = require('node:fs')
const path = require('node:path')

const LOCAL_NETWORK_USAGE_DESCRIPTION =
  'Message Assistant needs local network access so it can reach the LLM server configured in Settings, for example an Ollama instance on your network.'

const installScript = require.resolve('electron/install.js')
const result = spawnSync(process.execPath, [installScript], { stdio: 'inherit' })

if (result.status !== 0) {
  process.exit(result.status ?? 1)
}

if (process.platform === 'darwin') {
  patchDevElectronInfoPlist()
}

function patchDevElectronInfoPlist() {
  const electronRoot = path.dirname(require.resolve('electron/package.json'))
  const infoPlistPath = path.join(electronRoot, 'dist', 'Electron.app', 'Contents', 'Info.plist')
  if (!existsSync(infoPlistPath)) {
    console.error('dev electron Info.plist not found - local network usage key not added')
    return
  }
  const content = readFileSync(infoPlistPath, 'utf8')
  if (content.includes('<key>NSLocalNetworkUsageDescription</key>')) {
    console.log('dev electron Info.plist already has NSLocalNetworkUsageDescription')
    return
  }
  const closeDictIndex = content.lastIndexOf('</dict>')
  if (closeDictIndex === -1) {
    console.error('dev electron Info.plist has an unexpected shape - local network usage key not added')
    return
  }
  const entry = `\t<key>NSLocalNetworkUsageDescription</key>\n\t<string>${LOCAL_NETWORK_USAGE_DESCRIPTION}</string>\n`
  writeFileSync(infoPlistPath, `${content.slice(0, closeDictIndex)}${entry}${content.slice(closeDictIndex)}`)
  console.log('added NSLocalNetworkUsageDescription to dev electron Info.plist')
  resignDevElectronApp(path.join(electronRoot, 'dist', 'Electron.app'))
}

function resignDevElectronApp(appPath) {
  const codesign = spawnSync('codesign', ['--force', '--sign', '-', appPath], { stdio: 'inherit' })
  if (codesign.status !== 0) {
    console.warn(`codesign failed with exit code ${codesign.status ?? 1} - dev app may be blocked by macOS`)
    return
  }
  console.log('dev electron app re-signed after Info.plist patch')
}
