// Supplements: no mac-native-provider.contract.yaml exists on purpose. MacNativeProvider imports
// `electron` transitively through the model DAL, and the contract runner imports its subject through
// Node's native loader, which cannot resolve the extensionless `#src/*` runtime imports. Covered
// here with the engine service singleton mocked and the model DAL running against the real file
// system in a throwaway user data folder: the models on disk listed under their id, and a
// completion handed to the engine service together with the model id, the cancel signal, the
// context length, the idle unload time and the thinking switch the provider was built with.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { MacNativeProvider } from '#src/main/lib/llm/mac-native-provider'
import { CONTEXT_TOKENS_DEFAULT } from '#src/shared/llm/llm-defaults'

type CompleteParams = Parameters<MacNativeProvider['complete']>[0]

const mocks = vi.hoisted(() => {
  return {
    engineComplete: vi.fn<(params: Omit<CompleteParams, 'model'> & { modelId: string }) => Promise<string>>(),
    userDataPath: '',
  }
})

vi.mock('electron', () => ({
  app: {
    getAppPath: (): string => mocks.userDataPath,
    getPath: (): string => mocks.userDataPath,
    isPackaged: false,
  },
}))

vi.mock('#src/main/business/service/mac-native-engine-service', () => ({
  macNativeEngineServiceSingleton: () => ({
    complete: (params: Omit<CompleteParams, 'model'> & { modelId: string }) => mocks.engineComplete(params),
  }),
}))

const installModel = (modelId: string): void => {
  const modelFilePath = path.join(mocks.userDataPath, 'model', modelId, 'model.gguf')
  fs.mkdirSync(path.dirname(modelFilePath), { recursive: true })
  fs.writeFileSync(modelFilePath, 'GG')
}

const provider = (params: { contextTokens?: number; isThinkingEnabled?: boolean } = {}): MacNativeProvider => {
  return new MacNativeProvider({
    contextTokens: params.contextTokens ?? CONTEXT_TOKENS_DEFAULT,
    idleUnloadSeconds: 120,
    isThinkingEnabled: params.isThinkingEnabled ?? false,
    providerName: 'On this Mac',
  })
}

const completeParams = (): Parameters<MacNativeProvider['complete']>[0] => {
  return {
    model: 'alpha',
    signal: new AbortController().signal,
    system: 'SYSTEM PROMPT',
    timeoutMs: 45000,
    user: 'SELECTED TEXT',
  }
}

describe('MacNativeProvider', () => {
  beforeEach(() => {
    mocks.userDataPath = fs.mkdtempSync(path.join(os.tmpdir(), 'message-assistant-mac-native-provider-'))
    mocks.engineComplete.mockResolvedValue('An answer.')
  })

  afterEach(() => {
    fs.rmSync(mocks.userDataPath, { force: true, recursive: true })
  })

  it('lists nothing while no model is on disk', async () => {
    expect(await provider().listModels()).toEqual([])
  })

  it('lists the models on disk under their id, in name order, projector files aside', async () => {
    installModel('zeta')
    installModel('alpha')
    fs.mkdirSync(path.join(mocks.userDataPath, 'model', 'vision-only'), { recursive: true })
    fs.writeFileSync(path.join(mocks.userDataPath, 'model', 'vision-only', 'mmproj.gguf'), 'G')

    expect(await provider().listModels()).toEqual([
      { id: 'alpha', name: 'alpha' },
      { id: 'zeta', name: 'zeta' },
    ])
  })

  it('hands a completion to the engine service with the model id, the cancel signal and its settings', async () => {
    const controller = new AbortController()
    const params = { ...completeParams(), signal: controller.signal }

    const answer = await provider().complete(params)

    expect(answer).toBe('An answer.')
    expect(mocks.engineComplete).toHaveBeenCalledTimes(1)
    expect(mocks.engineComplete).toHaveBeenCalledWith({
      contextTokens: CONTEXT_TOKENS_DEFAULT,
      idleUnloadSeconds: 120,
      isThinkingEnabled: false,
      modelId: 'alpha',
      signal: controller.signal,
      system: 'SYSTEM PROMPT',
      timeoutMs: 45000,
      user: 'SELECTED TEXT',
    })
  })

  it('hands the engine service the thinking switch the provider was built with', async () => {
    await provider({ isThinkingEnabled: true }).complete(completeParams())

    expect(mocks.engineComplete).toHaveBeenCalledWith(expect.objectContaining({ isThinkingEnabled: true }))
  })

  it('hands the engine service the context length the provider was built with', async () => {
    await provider({ contextTokens: 4096 }).complete(completeParams())

    expect(mocks.engineComplete).toHaveBeenCalledWith(expect.objectContaining({ contextTokens: 4096 }))
  })

  it('hands the engine failure back to the caller', async () => {
    mocks.engineComplete.mockRejectedValue(new Error('Local model "alpha" is not on this Mac.'))

    await expect(provider().complete(completeParams())).rejects.toThrow('Local model "alpha" is not on this Mac.')
  })
})
