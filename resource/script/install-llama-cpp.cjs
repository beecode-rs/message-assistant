/**
 * Installs the llama.cpp engine the Local LLM provider runs GGUF models with: the
 * `llama-server` executable and its shared libraries (`*.dylib` on macOS, `*.so`
 * on Linux), kept in `build/llama-cpp/`.
 *
 * The engine is not committed. It is downloaded for the platform this install
 * runs on, and only where the Local provider is offered: macOS on Apple Silicon
 * and Linux on x64. electron-builder ships it with the macOS and Linux builds as
 * an extra resource outside the asar (see `extraResources` in
 * electron-builder.yml). This runs after every install (see `postinstall` in
 * package.json) and:
 *
 * 1. skips with exit code 0 on any other platform or processor, and when
 *    `build/llama-cpp/llama-server` is already in place
 * 2. downloads the pinned llama.cpp release of this platform and verifies its
 *    SHA-256, so a tampered or truncated archive is never installed
 * 3. extracts it to a temporary folder and copies only the executable and the
 *    shared libraries into `build/llama-cpp/`, nothing else
 *
 * Both archives hold most libraries as symlinks next to the real versioned
 * files. The symlinks are copied as symlinks, because `llama-server` resolves
 * its libraries through its own folder (`@loader_path` on macOS, `$ORIGIN` on
 * Linux) and must find them there.
 *
 * The Linux archive is the plain CPU build of the release: it carries no GPU
 * backend, so it runs the model on the processor and needs the C, C++, OpenMP
 * and OpenSSL 3 runtime libraries of the system (glibc 2.34 or newer).
 */
const { createHash } = require('node:crypto')
const { spawnSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { Readable } = require('node:stream')
const { pipeline } = require('node:stream/promises')

const RELEASE_DOWNLOAD_URL = 'https://github.com/ggml-org/llama.cpp/releases/download/b13019'

const LIBRARY_FILE_PATTERN = /\.(dylib|so)(\.\d+)*$/

const PLATFORMS = {
  darwin: {
    arm64: {
      archiveFileName: 'llama-b13019-bin-macos-arm64.tar.gz',
      archiveSha256: '0e976435f32abaf81d92b5ca9854aa99e00c07f0309f127bc5334360bb5ce7b7',
    },
  },
  linux: {
    x64: {
      archiveFileName: 'llama-b13019-bin-ubuntu-x64.tar.gz',
      archiveSha256: 'f9f088c9ec75e5a6efbd601edaabba8007d047ceba416d02200c9d02c5812c16',
    },
  },
}

const SERVER_FILE_NAME = 'llama-server'

const projectRoot = path.join(__dirname, '..', '..')

const targetDirPath = path.join(projectRoot, 'build', 'llama-cpp')

main().catch((error) => {
  console.error('Installing the llama.cpp engine failed:', error)
  process.exit(1)
})

async function main() {
  const platform = resolvePlatform()
  if (!platform) {
    console.log(
      `llama.cpp engine skipped: it only runs on macOS with Apple Silicon and on x64 Linux, this is ${process.platform} ${process.arch}`,
    )
    return
  }
  if (fs.existsSync(path.join(targetDirPath, SERVER_FILE_NAME))) {
    console.log(`llama.cpp engine already installed in ${path.relative(projectRoot, targetDirPath)}`)
    return
  }

  const workDirPath = fs.mkdtempSync(path.join(os.tmpdir(), 'message-assistant-llama-cpp-'))
  try {
    const archivePath = path.join(workDirPath, platform.archiveFileName)
    await downloadArchive(archivePath, platform)
    assertArchiveHash(archivePath, platform)
    const extractDirPath = path.join(workDirPath, 'extracted')
    fs.mkdirSync(extractDirPath)
    extractArchive(archivePath, extractDirPath)
    installRuntimeFiles(listRuntimeFilePaths(extractDirPath, platform), targetDirPath)
    console.log(`llama.cpp engine installed in ${path.relative(projectRoot, targetDirPath)}`)
  } finally {
    fs.rmSync(workDirPath, { force: true, recursive: true })
  }
}

function resolvePlatform() {
  return PLATFORMS[process.platform]?.[process.arch] ?? null
}

function resolveArchiveUrl(platform) {
  return `${RELEASE_DOWNLOAD_URL}/${platform.archiveFileName}`
}

function assertArchiveHash(archivePath, platform) {
  const archiveSha256 = createHash('sha256').update(fs.readFileSync(archivePath)).digest('hex')
  if (archiveSha256 !== platform.archiveSha256) {
    throw new Error(
      `SHA-256 mismatch for ${platform.archiveFileName}: expected ${platform.archiveSha256}, got ${archiveSha256}`,
    )
  }
  console.log(`SHA-256 verified: ${archiveSha256}`)
}

async function downloadArchive(archivePath, platform) {
  const archiveUrl = resolveArchiveUrl(platform)
  console.log(`Downloading ${archiveUrl}`)
  const response = await fetch(archiveUrl)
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

  return fileName === SERVER_FILE_NAME || LIBRARY_FILE_PATTERN.test(fileName)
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

function listRuntimeFilePaths(dirPath, platform) {
  const runtimeFilePaths = listFilePaths(dirPath).filter(isRuntimeFile)
  const hasServerFile = runtimeFilePaths.some((filePath) => {
    return path.basename(filePath) === SERVER_FILE_NAME
  })
  if (!hasServerFile) {
    throw new Error(`${SERVER_FILE_NAME} is missing from ${platform.archiveFileName}`)
  }

  return runtimeFilePaths
}
