// Supplements: no llama-cpp-server-file.contract.yaml exists on purpose. LlamaCppServerFile reads
// `app.isPackaged` from `electron` and the project root from `#src/main/util/path-util`, and the
// contract runner imports its subject through Node's native loader, which cannot resolve the
// extensionless `#src/*` runtime imports. Covered here with the packaged flag, the project root
// and the resources folder of a packaged app stubbed: where the engine binary is looked for while
// developing and inside a packaged app, the path returned when it is installed, and the message
// that explains how to repair each kind of installation when it is missing.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { LlamaCppServerFile } from '#src/main/lib/llama-cpp/llama-cpp-server-file'

const mocks = vi.hoisted(() => {
  return { isPackaged: false, projectRoot: '' }
})

vi.mock('electron', () => ({
  app: {
    getAppPath: (): string => mocks.projectRoot,
    getPath: (): string => '/tmp/message-assistant-test',
    get isPackaged(): boolean {
      return mocks.isPackaged
    },
  },
}))

const packagedResourcesPath = '/Applications/Message Assistant.app/Contents/Resources'

const forgetResourcesPath = (): void => {
  Reflect.deleteProperty(process, 'resourcesPath')
}

describe('LlamaCppServerFile', () => {
  beforeEach(() => {
    mocks.isPackaged = false
    mocks.projectRoot = '/Users/me/code/message-assistant'
    vi.stubEnv('APP_ROOT', mocks.projectRoot)
  })

  afterEach(() => {
    forgetResourcesPath()
    vi.unstubAllEnvs()
  })

  it('looks for the engine in the build folder of the project root while developing', () => {
    expect(new LlamaCppServerFile().resolvePath()).toBe(
      path.join(mocks.projectRoot, 'build', 'llama-cpp', 'llama-server'),
    )
  })

  it('looks for the engine in the bundled resources folder of a packaged app', () => {
    mocks.isPackaged = true
    Object.defineProperty(process, 'resourcesPath', { configurable: true, value: packagedResourcesPath })

    expect(new LlamaCppServerFile().resolvePath()).toBe(path.join(packagedResourcesPath, 'llama-cpp', 'llama-server'))
  })

  it('returns the engine path when the engine is installed', () => {
    const projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'message-assistant-llama-cpp-'))
    const serverFilePath = path.join(projectRoot, 'build', 'llama-cpp', 'llama-server')
    fs.mkdirSync(path.dirname(serverFilePath), { recursive: true })
    fs.writeFileSync(serverFilePath, '#!/bin/sh\n')
    mocks.projectRoot = projectRoot
    vi.stubEnv('APP_ROOT', projectRoot)

    const resolvedPath = new LlamaCppServerFile().resolveInstalledPath()
    fs.rmSync(projectRoot, { force: true, recursive: true })

    expect(resolvedPath).toBe(serverFilePath)
  })

  it('explains how to install the engine that a project folder lacks', () => {
    expect(() => new LlamaCppServerFile().resolveInstalledPath()).toThrow(
      'The local LLM engine (llama-server) is not installed. Run "pnpm install" in the project folder to download it.',
    )
  })

  it('asks for a reinstall when a packaged app lacks the engine', () => {
    mocks.isPackaged = true
    Object.defineProperty(process, 'resourcesPath', { configurable: true, value: packagedResourcesPath })

    expect(() => new LlamaCppServerFile().resolveInstalledPath()).toThrow(
      'The local LLM engine (llama-server) is missing from this app. The installation is incomplete: install Message Assistant again to repair it.',
    )
    expect(fs.existsSync(path.join(packagedResourcesPath, 'llama-cpp', 'llama-server'))).toBe(false)
  })
})
