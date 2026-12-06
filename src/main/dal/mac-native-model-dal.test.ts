// Supplements: no mac-native-model-dal.contract.yaml exists on purpose. MacNativeModelDal imports
// `#src/main/util/path-util`, which reads `electron` while the module loads, and the contract
// runner imports its subject through Node's native loader, which cannot resolve the extensionless
// `#src/*` runtime imports. Covered here against the real file system in a throwaway user data
// folder (injected through the mocked `electron` app): which folders count as installed models
// (a weight file that is not the vision projector, and a manifest that does not say the model is
// still unverified), model id validation, the manifest and revision marker round trips, and the
// staging and file primitives the download pipeline is built from.
import { once } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { MacNativeModelDal } from '#src/main/dal/mac-native-model-dal'

const mocks = vi.hoisted(() => {
  return { userDataPath: '' }
})

vi.mock('electron', () => ({
  app: {
    getAppPath: (): string => mocks.userDataPath,
    getPath: (): string => mocks.userDataPath,
    isPackaged: false,
  },
}))

const dal = new MacNativeModelDal()

const invalidIdMessage =
  'It must start with a lowercase letter, digit or "_", and may then contain lowercase letters, digits, ".", "_" and "-".'

const manifest = { repoId: 'owner/repo', weightPath: 'sub/My Model.Q4_K_M.gguf' }

const modelRootPath = (): string => path.join(mocks.userDataPath, 'model')

const modelPath = (modelId: string): string => path.join(modelRootPath(), modelId)

const stagingPath = (modelId: string): string => path.join(modelRootPath(), '.staging', modelId)

const write = (relativePath: string, content = ''): string => {
  const filePath = path.join(mocks.userDataPath, relativePath)
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  fs.writeFileSync(filePath, content)

  return filePath
}

const append = async (filePath: string, chunk: string): Promise<void> => {
  const stream = dal.createAppendStream({ filePath })
  const closed = once(stream, 'close')
  stream.end(chunk)
  await closed
}

// every test gets its own user data folder, so that nothing it writes outlives it
beforeEach(() => {
  mocks.userDataPath = fs.mkdtempSync(path.join(os.tmpdir(), 'message-assistant-mac-native-model-'))
})

afterEach(() => {
  fs.rmSync(mocks.userDataPath, { force: true, recursive: true })
})

describe('MacNativeModelDal model detection', () => {
  it('lists a folder as a model only when it holds a root-level GGUF file that is not the vision projector', () => {
    write('model/alpha/model.gguf', 'G') // plain weights
    write('model/beta/mmproj-model.gguf', 'G') // projector only
    write('model/gamma/MMPROJ-f16.gguf', 'G') // projector only, whatever the letter case
    write('model/delta/nested/model.gguf', 'G') // weights only in a sub folder
    write('model/epsilon/.hidden.gguf', 'G') // hidden weight file
    write('model/zeta/model.gguf.bak', 'G') // not a GGUF file
    write('model/eta/MODEL.GGUF', 'G') // upper case extension
    write('model/iota/commmproj.gguf', 'G') // merely contains the letters of the projector token
    write('model/kappa/model.json', '{}') // manifest only
    write('model/theta/mmproj.gguf', 'G') // projector next to the weights
    write('model/theta/weights.q4_k_m.gguf', 'G')
    write('model/lamba/gemma-4-E4B-it-mmproj.gguf', 'G') // the projector named after its model, as Gemma ships it
    write('model/mu/model_mmproj_f16.gguf', 'G') // projector behind an underscore
    write('model/nu/vision.mmproj.f16.gguf', 'G') // projector behind a dot
    write('model/xi/mmprojx.gguf', 'G') // merely starts with the projector token

    expect(dal.listModelIds()).toEqual(['alpha', 'eta', 'iota', 'theta', 'xi'])
  })

  it('finds no models while the model folder does not exist yet', () => {
    expect(dal.modelRootPath()).toBe(modelRootPath())
    expect(dal.listModelIds()).toEqual([])
    expect(dal.hasModel({ modelId: 'alpha' })).toBe(false)
    expect(dal.resolveModelFilePath({ modelId: 'alpha' })).toBeNull()
  })

  it('ignores hidden folders and loose files at the model root', () => {
    write('model/.staging/alpha/model.gguf', 'G')
    write('model/.trash/model.gguf', 'G')
    write('model/loose.gguf', 'G')

    expect(dal.listModelIds()).toEqual([])
  })

  it('lists the models in name order and points at the first weight file in name order', () => {
    write('model/zeta/b.gguf', 'G')
    write('model/alpha/model.gguf', 'G')
    write('model/zeta/a.gguf', 'G')
    write('model/zeta/mmproj.gguf', 'G')
    write('model/zeta/notes.txt', 'n')

    expect(dal.listModelIds()).toEqual(['alpha', 'zeta'])
    expect(dal.hasModel({ modelId: 'zeta' })).toBe(true)
    expect(dal.resolveModelFilePath({ modelId: 'zeta' })).toBe(path.join(modelPath('zeta'), 'a.gguf'))
  })

  it('builds the model folder path under the user data folder', () => {
    expect(dal.resolveModelPath({ modelId: 'some.model_id-1' })).toBe(
      path.join(mocks.userDataPath, 'model', 'some.model_id-1'),
    )
  })

  it('ignores a folder whose name is not a valid model id', () => {
    write('model/Upper Case/model.gguf', 'G')
    write('model/-leading-hyphen/model.gguf', 'G')
    write('model/valid/model.gguf', 'G')

    expect(dal.listModelIds()).toEqual(['valid'])
  })
})

describe('MacNativeModelDal model id validation', () => {
  it.each(['a', 'abc', '0', 'a.b', 'a_b', 'a-b', 'model.q4_k_m', 'gemma-4-e4b_q4_0-it'])(
    'accepts the model id "%s"',
    (modelId) => {
      expect(dal.isValidModelId({ modelId })).toBe(true)
    },
  )

  it.each(['', '.', '..', '.hidden', '-lead', 'A', 'model A', 'a/b', 'a\\b', 'a:b', 'a+b', 'ä'])(
    'rejects the model id "%s"',
    (modelId) => {
      expect(dal.isValidModelId({ modelId })).toBe(false)
    },
  )

  it('refuses to build a path for an invalid model id, for the model folder and the staging folder alike', () => {
    expect(() => dal.resolveModelPath({ modelId: 'Upper Case' })).toThrow(
      `Invalid local model id "Upper Case". ${invalidIdMessage}`,
    )
    expect(() => dal.resolveStagingPath({ modelId: 'a/b' })).toThrow(
      `Invalid local model id "a/b". ${invalidIdMessage}`,
    )
  })

  it('refuses the ids "." and "..", which would point outside the model folders', () => {
    expect(() => dal.resolveModelPath({ modelId: '.' })).toThrow(`Invalid local model id ".". ${invalidIdMessage}`)
    expect(() => dal.resolveModelPath({ modelId: '..' })).toThrow(`Invalid local model id "..". ${invalidIdMessage}`)
    expect(() => dal.resolveStagingPath({ modelId: '..' })).toThrow(`Invalid local model id "..". ${invalidIdMessage}`)
  })

  it('reports an invalid model id as no model instead of throwing', () => {
    expect(dal.hasModel({ modelId: '..' })).toBe(false)
    expect(dal.hasModel({ modelId: 'a/b' })).toBe(false)
  })
})

describe('MacNativeModelDal manifest', () => {
  it('round trips the manifest of a model and creates its folder', async () => {
    await dal.writeManifest({ manifest, modelId: 'alpha' })

    const manifestPath = path.join(modelPath('alpha'), 'model.json')
    expect(JSON.parse(fs.readFileSync(manifestPath, 'utf8'))).toEqual(manifest)
    expect(await dal.readManifest({ modelId: 'alpha' })).toEqual(manifest)
  })

  it('reports a missing manifest as undefined', async () => {
    write('model/alpha/model.gguf', 'G')

    expect(await dal.readManifest({ modelId: 'alpha' })).toBeUndefined()
    expect(await dal.readManifest({ modelId: 'ghost' })).toBeUndefined()
  })

  it('rejects a manifest that is not JSON, so the caller can fall back', async () => {
    write('model/alpha/model.gguf', 'G')
    write('model/alpha/model.json', '{ not json')

    await expect(dal.readManifest({ modelId: 'alpha' })).rejects.toBeInstanceOf(SyntaxError)
  })

  it('does not count a manifest alone as a model', async () => {
    await dal.writeManifest({ manifest, modelId: 'alpha' })

    expect(dal.listModelIds()).toEqual([])
  })

  it('keeps the verification flag of a staged manifest', async () => {
    await dal.writeStagingManifest({ manifest: { ...manifest, isVerified: false }, modelId: 'alpha' })

    expect(JSON.parse(fs.readFileSync(path.join(stagingPath('alpha'), 'model.json'), 'utf8'))).toEqual({
      ...manifest,
      isVerified: false,
    })
  })
})

describe('MacNativeModelDal verification', () => {
  it('counts a model as installed while its manifest says nothing about verification, as earlier builds wrote it', () => {
    write('model/legacy/model.gguf', 'G')
    write('model/legacy/model.json', JSON.stringify(manifest))
    write('model/plain/model.gguf', 'G')
    write('model/confirmed/model.gguf', 'G')
    write('model/confirmed/model.json', JSON.stringify({ ...manifest, isVerified: true }))

    expect(dal.listModelIds()).toEqual(['confirmed', 'legacy', 'plain'])
    expect(dal.isModelUnverified({ modelId: 'legacy' })).toBe(false)
    expect(dal.isModelInstalled({ modelId: 'plain' })).toBe(true)
  })

  it('ignores a model whose manifest says it is not verified, while its file still counts as on disk', () => {
    write('model/pending/model.gguf', 'G')
    write('model/pending/model.json', JSON.stringify({ ...manifest, isVerified: false }))

    expect(dal.listModelIds()).toEqual([])
    expect(dal.isModelUnverified({ modelId: 'pending' })).toBe(true)
    expect(dal.isModelInstalled({ modelId: 'pending' })).toBe(false)
    expect(dal.hasModel({ modelId: 'pending' })).toBe(true)
    expect(dal.resolveModelFilePath({ modelId: 'pending' })).toBe(path.join(modelPath('pending'), 'model.gguf'))
  })

  it('treats a manifest that is missing, unreadable or of the wrong kind as verified', () => {
    write('model/broken/model.gguf', 'G')
    write('model/broken/model.json', '{ not json')
    write('model/is-list/model.gguf', 'G')
    write('model/is-list/model.json', '[]')
    write('model/is-null/model.gguf', 'G')
    write('model/is-null/model.json', 'null')
    write('model/is-text/model.gguf', 'G')
    write('model/is-text/model.json', '"text"')

    expect(dal.listModelIds()).toEqual(['broken', 'is-list', 'is-null', 'is-text'])
    expect(dal.isModelUnverified({ modelId: 'broken' })).toBe(false)
    expect(dal.isModelUnverified({ modelId: 'ghost' })).toBe(false)
    expect(dal.isModelUnverified({ modelId: '..' })).toBe(false)
    expect(dal.isModelInstalled({ modelId: '..' })).toBe(false)
  })

  it('leaves a model verified unless the flag is exactly false', () => {
    write('model/text-flag/model.gguf', 'G')
    write('model/text-flag/model.json', JSON.stringify({ ...manifest, isVerified: 'false' }))
    write('model/zero-flag/model.gguf', 'G')
    write('model/zero-flag/model.json', JSON.stringify({ ...manifest, isVerified: 0 }))

    expect(dal.listModelIds()).toEqual(['text-flag', 'zero-flag'])
  })

  it('marks a model as verified by rewriting its manifest, keeping what it already said', async () => {
    write('model/alpha/model.gguf', 'G')
    write('model/alpha/model.json', JSON.stringify({ ...manifest, isVerified: false }))

    await dal.markModelVerified({ modelId: 'alpha' })

    expect(JSON.parse(fs.readFileSync(path.join(modelPath('alpha'), 'model.json'), 'utf8'))).toEqual({
      ...manifest,
      isVerified: true,
    })
    expect(dal.listModelIds()).toEqual(['alpha'])
  })

  it('refuses to mark a model without a manifest as verified', async () => {
    write('model/alpha/model.gguf', 'G')

    await expect(dal.markModelVerified({ modelId: 'alpha' })).rejects.toThrow(
      'The local model "alpha" has no manifest to mark as verified.',
    )
  })
})

describe('MacNativeModelDal staging', () => {
  it('keeps staging in a hidden folder next to the models, and never lists it as a model', async () => {
    const staging = path.join(modelRootPath(), '.staging', 'alpha')

    expect(dal.resolveStagingPath({ modelId: 'alpha' })).toBe(staging)
    expect(dal.resolveStagingFilePath({ fileName: 'model.gguf', modelId: 'alpha' })).toBe(
      path.join(staging, 'model.gguf'),
    )
    expect(dal.resolveStagingFilePath({ fileName: 'sub/model.gguf', modelId: 'alpha' })).toBe(
      path.join(staging, 'sub', 'model.gguf'),
    )
    expect(dal.resolveStagingMarkerPath({ modelId: 'alpha' })).toBe(path.join(staging, 'revision.json'))
    expect(dal.resolvePartFilePath({ filePath: path.join(staging, 'model.gguf') })).toBe(
      path.join(staging, 'model.gguf.part'),
    )

    await dal.writeStagingManifest({ manifest, modelId: 'alpha' })
    write('model/.staging/alpha/model.gguf', 'G')
    expect(dal.listModelIds()).toEqual([])
  })

  it('round trips the revision marker and the staging manifest, creating the staging folder', async () => {
    const marker = { repoId: 'owner/repo', revision: 'rev-1' }

    expect(await dal.readStagingMarker({ modelId: 'alpha' })).toBeUndefined()

    await dal.writeStagingManifest({ manifest, modelId: 'alpha' })
    expect(fs.existsSync(path.join(stagingPath('alpha'), 'model.json'))).toBe(true)
    expect(await dal.readStagingMarker({ modelId: 'alpha' })).toBeUndefined()

    await dal.writeStagingMarker({ marker, modelId: 'alpha' })
    expect(await dal.readStagingMarker({ modelId: 'alpha' })).toEqual(marker)
  })

  it('moves the staging folder into place as the model folder', async () => {
    await dal.writeStagingManifest({ manifest, modelId: 'alpha' })
    write('model/.staging/alpha/model.gguf', 'G')

    await dal.moveStagingToModel({ modelId: 'alpha' })

    expect(dal.listModelIds()).toEqual(['alpha'])
    expect(await dal.readManifest({ modelId: 'alpha' })).toEqual(manifest)
    expect(fs.existsSync(stagingPath('alpha'))).toBe(false)
  })

  it('refuses to move staging over a model folder that already exists', async () => {
    write('model/alpha/model.gguf', 'old')
    await dal.writeStagingManifest({ manifest, modelId: 'alpha' })

    await expect(dal.moveStagingToModel({ modelId: 'alpha' })).rejects.toThrow(
      'A folder for the local model "alpha" already exists.',
    )
    expect(fs.readFileSync(path.join(modelPath('alpha'), 'model.gguf'), 'utf8')).toBe('old')
    expect(fs.existsSync(stagingPath('alpha'))).toBe(true)
  })

  it('removes the staging folder and tolerates one that is already gone', async () => {
    await dal.writeStagingManifest({ manifest, modelId: 'alpha' })

    await dal.removeStagingDir({ modelId: 'alpha' })
    await dal.removeStagingDir({ modelId: 'alpha' })

    expect(fs.existsSync(stagingPath('alpha'))).toBe(false)
  })
})

describe('MacNativeModelDal file helpers', () => {
  it('lists the file paths of a folder, nested ones included, in order', async () => {
    write('model/.staging/alpha/b.txt')
    write('model/.staging/alpha/a/c.txt')
    write('model/.staging/alpha/a/d.txt')

    expect(await dal.listFilePaths({ dirPath: stagingPath('alpha') })).toEqual(['a/c.txt', 'a/d.txt', 'b.txt'])
    expect(await dal.listFilePaths({ dirPath: stagingPath('ghost') })).toEqual([])
  })

  it('sums the size of every file in a folder, nested ones included', async () => {
    write('model/alpha/model.gguf', 'GG')
    write('model/alpha/model.json', '{}')
    write('model/alpha/extra/note.txt', 'abc')

    expect(await dal.listFileSizeBytes({ dirPath: modelPath('alpha') })).toBe(7)
  })

  it('reports the size of a file, or null when the file is missing', async () => {
    const filePath = write('model/alpha/model.gguf', 'GGG')

    expect(await dal.readFileSizeBytes({ filePath })).toBe(3)
    expect(await dal.readFileSizeBytes({ filePath: `${filePath}.part` })).toBeNull()
  })

  it('renames a file, and removes one only when it exists', async () => {
    const fromPath = write('model/alpha/a.part', 'abc')
    const toPath = path.join(modelPath('alpha'), 'a.gguf')

    await dal.renameFile({ fromPath, toPath })
    expect(fs.readFileSync(toPath, 'utf8')).toBe('abc')

    await dal.removeFileIfExists({ filePath: toPath })
    await dal.removeFileIfExists({ filePath: toPath })
    expect(fs.existsSync(toPath)).toBe(false)
  })

  it('creates a folder with its parents and tolerates one that exists', async () => {
    const dirPath = path.join(mocks.userDataPath, 'model', '.staging', 'alpha')

    await dal.ensureDir({ dirPath })
    await dal.ensureDir({ dirPath })

    expect(fs.existsSync(dirPath)).toBe(true)
  })

  it('opens an append stream that adds to what the file already holds', async () => {
    const filePath = path.join(mocks.userDataPath, 'model.gguf.part')

    await append(filePath, 'abcd')
    await append(filePath, 'efgh')

    expect(fs.readFileSync(filePath, 'utf8')).toBe('abcdefgh')
  })

  it('removes a folder with everything in it, and tolerates one that is missing', async () => {
    write('model/alpha/nested/model.gguf', 'GG')

    await dal.removeDir({ dirPath: modelPath('alpha') })
    await dal.removeDir({ dirPath: modelPath('ghost') })

    expect(fs.existsSync(modelPath('alpha'))).toBe(false)
  })
})
