/**
 * electron-builder afterPack hook: give the macOS main executable a unique Mach-O UUID.
 *
 * Every Electron app ships the same stub main executable, so its LC_UUID is shared by
 * the dev Electron.app and every other app built on the same Electron version. macOS
 * Local Network privacy identifies apps by that UUID (Apple TN3179: "If your main
 * executable ... shares a UUID with other programs, local network privacy may behave
 * weirdly"), which is why a granted Local Network toggle never reached this app and LAN
 * requests (e.g. Ollama at http://ai-box.lan:11434) kept failing.
 *
 * The UUID is derived from the appId and CPU type, so it is unique to this app but stable
 * across releases. afterPack runs before electron-builder signs the bundle, so the
 * patched executable is (re)signed normally. The stub holds no app code (it only loads
 * Electron Framework), so changing its UUID affects nothing but this identity.
 */
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')

const FAT_MAGIC = 0xcafebabe
const FAT_MAGIC_64 = 0xcafebabf
const MH_MAGIC = 0xfeedface
const MH_MAGIC_64 = 0xfeedfacf
const LC_UUID = 0x1b
const UUID_BYTE_LENGTH = 16

class MachOUuidPatcher {
  constructor(params) {
    const { appId, executablePath } = params
    this._appId = appId
    this._executablePath = executablePath
  }

  patch = () => {
    const buffer = fs.readFileSync(this._executablePath)
    const patchedSliceCount = this._sliceOffsets({ buffer }).filter((sliceOffset) => {
      return this._patchSlice({ buffer, sliceOffset })
    }).length
    if (patchedSliceCount === 0) {
      throw new Error(`no LC_UUID found in ${this._executablePath}`)
    }
    fs.writeFileSync(this._executablePath, buffer)
    console.log(`after-pack: set unique Mach-O UUID on ${patchedSliceCount} slice(s) of ${this._executablePath}`)
  }

  _sliceOffsets = (params) => {
    const { buffer } = params
    const magic = buffer.readUInt32BE(0)
    if (magic === FAT_MAGIC) {
      return this._fatSliceOffsets({ archEntrySize: 20, buffer, readOffset: (entry) => buffer.readUInt32BE(entry + 8) })
    }
    if (magic === FAT_MAGIC_64) {
      return this._fatSliceOffsets({
        archEntrySize: 32,
        buffer,
        readOffset: (entry) => Number(buffer.readBigUInt64BE(entry + 8)),
      })
    }

    return [0]
  }

  _fatSliceOffsets = (params) => {
    const { archEntrySize, buffer, readOffset } = params
    const archCount = buffer.readUInt32BE(4)

    return Array.from({ length: archCount }, (_value, index) => {
      return readOffset(8 + index * archEntrySize)
    })
  }

  _patchSlice = (params) => {
    const { buffer, sliceOffset } = params
    const magic = buffer.readUInt32LE(sliceOffset)
    if (magic !== MH_MAGIC && magic !== MH_MAGIC_64) {
      throw new Error(`unexpected Mach-O magic 0x${magic.toString(16)} at offset ${sliceOffset}`)
    }
    const cpuType = buffer.readUInt32LE(sliceOffset + 4)
    const commandCount = buffer.readUInt32LE(sliceOffset + 16)
    const headerSize = magic === MH_MAGIC_64 ? 32 : 28
    const uuidOffset = this._findUuidOffset({ buffer, commandCount, firstCommandOffset: sliceOffset + headerSize })
    if (uuidOffset === undefined) {
      return false
    }
    this._uniqueUuid({ cpuType }).copy(buffer, uuidOffset)

    return true
  }

  _findUuidOffset = (params) => {
    const { buffer, commandCount, firstCommandOffset } = params
    let commandOffset = firstCommandOffset
    for (let index = 0; index < commandCount; index++) {
      if (buffer.readUInt32LE(commandOffset) === LC_UUID) {
        return commandOffset + 8
      }
      commandOffset += buffer.readUInt32LE(commandOffset + 4)
    }

    return undefined
  }

  _uniqueUuid = (params) => {
    const { cpuType } = params
    const uuid = crypto.createHash('sha256').update(`${this._appId}:${cpuType}`).digest().subarray(0, UUID_BYTE_LENGTH)
    // RFC 4122 name-based UUID: version 5 nibble and variant bits.
    uuid[6] = (uuid[6] & 0x0f) | 0x50
    uuid[8] = (uuid[8] & 0x3f) | 0x80

    return Buffer.from(uuid)
  }
}

exports.default = async (context) => {
  if (context.electronPlatformName !== 'darwin') {
    return
  }
  const { productFilename, id: appId } = context.packager.appInfo
  const executablePath = path.join(context.appOutDir, `${productFilename}.app`, 'Contents', 'MacOS', productFilename)
  new MachOUuidPatcher({ appId, executablePath }).patch()
}
