/**
 * Installs the llama.cpp engine the Mac native LLM provider runs local GGUF
 * models with: the `llama-server` executable and its `*.dylib` libraries,
 * kept in `build/llama-cpp/`.
 *
 * The engine is not committed. It is only usable on Apple Silicon, and
 * electron-builder ships it with the macOS build as an extra resource outside
 * the asar (see `extraResources` in electron-builder.yml). This runs after
 * every install (see `postinstall` in package.json) and:
 *
 * 1. skips with exit code 0 on any platform other than macOS on Apple Silicon,
 *    and when `build/llama-cpp/llama-server` is already in place
 * 2. downloads the pinned llama.cpp release and verifies its SHA-256, so a
 *    tampered or truncated archive is never installed
 * 3. extracts it to a temporary folder and copies only the executable and the
 *    libraries into `build/llama-cpp/`, nothing else
 *
 * The archive holds most libraries as symlinks next to the real versioned
 * files. The symlinks are copied as symlinks, because `llama-server` resolves
 * its libraries through `@loader_path` and must find them in its own folder.
 */
const { createHash } = require('node:crypto')
const { spawnSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { Readable } = require('node:stream')
const { pipeline } = require('node:stream/promises')

const ARCHIVE_FILE_NAME = 'llama-b13019-bin-macos-arm64.tar.gz'

const ARCHIVE_SHA256 = '0e976435f32abaf81d92b5ca9854aa99e00c07f0309f127bc5334360bb5ce7b7'

const ARCHIVE_URL = `https://github.com/ggml-org/llama.cpp/releases/download/b13019/${ARCHIVE_FILE_NAME}`

const LIBRARY_FILE_SUFFIX = '.dylib'

const SERVER_FILE_NAME = 'llama-server'

const projectRoot = path.join(__dirname, '..', '..')

const targetDirPath = path.join(projectRoot, 'build', 'llama-cpp')

main().catch((error) => {
  console.error(`Installing the llama.cpp engine from ${ARCHIVE_URL} failed:`, error)
  process.exit(1)
})

async function main() {
  if (!isSupportedPlatform()) {
    console.log(
      `llama.cpp engine skipped: it only runs on macOS with Apple Silicon, this is ${process.platform} ${process.arch}`,
    )
    return
  }
  if (fs.existsSync(path.join(targetDirPath, SERVER_FILE_NAME))) {
    console.log(`llama.cpp engine already installed in ${path.relative(projectRoot, targetDirPath)}`)
    return
  }

  const workDirPath = fs.mkdtempSync(path.join(os.tmpdir(), 'message-assistant-llama-cpp-'))
  try {
    const archivePath = path.join(workDirPath, ARCHIVE_FILE_NAME)
    await downloadArchive(archivePath)
    assertArchiveHash(archivePath)
    const extractDirPath = path.join(workDirPath, 'extracted')
    fs.mkdirSync(extractDirPath)
    extractArchive(archivePath, extractDirPath)
    installRuntimeFiles(listRuntimeFilePaths(extractDirPath), targetDirPath)
    console.log(`llama.cpp engine installed in ${path.relative(projectRoot, targetDirPath)}`)
  } finally {
    fs.rmSync(workDirPath, { force: true, recursive: true })
  }
}

function assertArchiveHash(archivePath) {
  const archiveSha256 = createHash('sha256').update(fs.readFileSync(archivePath)).digest('hex')
  if (archiveSha256 !== ARCHIVE_SHA256) {
    throw new Error(`SHA-256 mismatch for ${ARCHIVE_FILE_NAME}: expected ${ARCHIVE_SHA256}, got ${archiveSha256}`)
  }
  console.log(`SHA-256 verified: ${archiveSha256}`)
}

async function downloadArchive(archivePath) {
  console.log(`Downloading ${ARCHIVE_URL}`)
  const response = await fetch(ARCHIVE_URL)
  if (!response.ok) {
    throw new Error(`Download failed with status ${response.status}`)
  }
  await pipeline(Readable.fromWeb(response.body), fs.createWriteStream(archivePath))
}

function extractArchive(archivePath, extractDirPath) {
  const result = spawnSync('tar', ['-xzf', archivePath, '-C', extractDirPath], { stdio: 'inherit' })
  if (result.status !== 0) {
    throw new Error(`tar exited with code ${result.status ?? 1}`)
  }
}

function installRuntimeFiles(runtimeFilePaths, dirPath) {
  fs.rmSync(dirPath, { force: true, recursive: true })
  fs.mkdirSync(dirPath, { recursive: true })
  runtimeFilePaths.forEach((filePath) => {
    fs.cpSync(filePath, path.join(dirPath, path.basename(filePath)), {
      dereference: false,
      recursive: true,
      verbatimSymlinks: true,
    })
  })
  console.log(`Copied ${runtimeFilePaths.length} file(s) to ${path.relative(projectRoot, dirPath)}`)
}

function isRuntimeFile(filePath) {
  const fileName = path.basename(filePath)

  return fileName === SERVER_FILE_NAME || fileName.endsWith(LIBRARY_FILE_SUFFIX)
}

function isSupportedPlatform() {
  return process.platform === 'darwin' && process.arch === 'arm64'
}

function listFilePaths(dirPath) {
  return fs.readdirSync(dirPath, { withFileTypes: true }).flatMap((entry) => {
    const entryPath = path.join(dirPath, entry.name)
    if (entry.isDirectory()) {
      return listFilePaths(entryPath)
    }

    return [entryPath]
  })
}

function listRuntimeFilePaths(dirPath) {
  const runtimeFilePaths = listFilePaths(dirPath).filter(isRuntimeFile)
  const hasServerFile = runtimeFilePaths.some((filePath) => {
    return path.basename(filePath) === SERVER_FILE_NAME
  })
  if (!hasServerFile) {
    throw new Error(`${SERVER_FILE_NAME} is missing from ${ARCHIVE_FILE_NAME}`)
  }

  return runtimeFilePaths
}
