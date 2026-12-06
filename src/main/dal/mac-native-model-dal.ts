import fs from 'node:fs'
import path from 'node:path'

import { pathUtil } from '#src/main/util/path-util'
import { HuggingFaceRepoUtil } from '#src/shared/llm/hugging-face-repo-util'

export type MacNativeModelManifest = { isVerified?: boolean; repoId: string; weightPath: string }

export type MacNativeStagingMarker = { repoId: string; revision: string }

export class MacNativeModelDal {
  protected readonly _ggufExtension = '.gguf'

  protected readonly _manifestFileName = 'model.json'

  protected readonly _markerFileName = 'revision.json'

  protected readonly _modelIdRegex = /^[a-z0-9_][a-z0-9._-]*$/

  protected readonly _partFileSuffix = '.part'

  protected readonly _repoUtil = new HuggingFaceRepoUtil()

  protected readonly _stagingFolderName = '.staging'

  modelRootPath(): string {
    return pathUtil.userDataFile('model')
  }

  resolveModelPath(params: { modelId: string }): string {
    const { modelId } = params
    this._assertModelIdIsValid({ modelId })

    return this._resolveChildPath({ folderPath: this.modelRootPath(), name: modelId })
  }

  listModelIds(): string[] {
    return this._listSubdirectoryNames().filter((modelId) => {
      return this.isModelInstalled({ modelId })
    })
  }

  hasModel(params: { modelId: string }): boolean {
    const { modelId } = params
    if (!this.isValidModelId({ modelId })) {
      return false
    }

    return this._listWeightFileNames({ modelId }).length > 0
  }

  resolveModelFilePath(params: { modelId: string }): string | null {
    const { modelId } = params
    const weightFileName = this._listWeightFileNames({ modelId }).at(0)
    if (weightFileName === undefined) {
      return null
    }

    return path.join(this.resolveModelPath({ modelId }), weightFileName)
  }

  async readManifest(params: { modelId: string }): Promise<MacNativeModelManifest | undefined> {
    const { modelId } = params
    const manifestPath = this._resolveManifestPath({ modelId })
    if (!fs.existsSync(manifestPath)) {
      return undefined
    }
    const rawManifest = await fs.promises.readFile(manifestPath, 'utf8')

    return JSON.parse(rawManifest) as MacNativeModelManifest
  }

  async writeManifest(params: { manifest: MacNativeModelManifest; modelId: string }): Promise<void> {
    const { manifest, modelId } = params
    await fs.promises.mkdir(this.resolveModelPath({ modelId }), { recursive: true })
    await this._writeJsonFile({ filePath: this._resolveManifestPath({ modelId }), value: manifest })
  }

  async listFileSizeBytes(params: { dirPath: string }): Promise<number> {
    const { dirPath } = params
    const entries = await fs.promises.readdir(dirPath, { withFileTypes: true })
    const entrySizeBytes = await Promise.all(
      entries.map((entry) => {
        return this._listEntrySizeBytes({ dirPath, entry })
      }),
    )

    return entrySizeBytes.reduce((totalSizeBytes, sizeBytes) => {
      return totalSizeBytes + sizeBytes
    }, 0)
  }

  async removeDir(params: { dirPath: string }): Promise<void> {
    const { dirPath } = params

    await fs.promises.rm(dirPath, { force: true, recursive: true })
  }

  createAppendStream(params: { filePath: string }): fs.WriteStream {
    const { filePath } = params

    return fs.createWriteStream(filePath, { flags: 'a' })
  }

  async ensureDir(params: { dirPath: string }): Promise<void> {
    const { dirPath } = params

    await fs.promises.mkdir(dirPath, { recursive: true })
  }

  isModelInstalled(params: { modelId: string }): boolean {
    const { modelId } = params

    return this.hasModel({ modelId }) && !this.isModelUnverified({ modelId })
  }

  isModelUnverified(params: { modelId: string }): boolean {
    const { modelId } = params
    if (!this.isValidModelId({ modelId })) {
      return false
    }
    const parsedManifest = this._parseManifestFileSync({ modelId })
    if (typeof parsedManifest !== 'object' || parsedManifest === null) {
      return false
    }

    return 'isVerified' in parsedManifest && parsedManifest.isVerified === false
  }

  isValidModelId(params: { modelId: string }): boolean {
    const { modelId } = params

    return this._modelIdRegex.test(modelId)
  }

  async listFilePaths(params: { dirPath: string }): Promise<string[]> {
    const { dirPath } = params
    if (!fs.existsSync(dirPath)) {
      return []
    }
    const entries = await fs.promises.readdir(dirPath, { withFileTypes: true })
    const childPaths = await Promise.all(
      entries.map((entry) => {
        return this._listEntryFilePaths({ dirPath, entry })
      }),
    )

    return childPaths.flat().sort()
  }

  async markModelVerified(params: { modelId: string }): Promise<void> {
    const { modelId } = params
    const manifest = await this.readManifest({ modelId })
    if (manifest === undefined) {
      throw new Error(`The local model "${modelId}" has no manifest to mark as verified.`)
    }
    await this._writeJsonFile({
      filePath: this._resolveManifestPath({ modelId }),
      value: { ...manifest, isVerified: true },
    })
  }

  async moveStagingToModel(params: { modelId: string }): Promise<void> {
    const { modelId } = params
    const modelPath = this.resolveModelPath({ modelId })
    if (fs.existsSync(modelPath)) {
      throw new Error(`A folder for the local model "${modelId}" already exists.`)
    }

    await fs.promises.rename(this.resolveStagingPath({ modelId }), modelPath)
  }

  async readFileSizeBytes(params: { filePath: string }): Promise<number | null> {
    const { filePath } = params
    if (!fs.existsSync(filePath)) {
      return null
    }
    const stats = await fs.promises.stat(filePath)

    return stats.size
  }

  async readStagingMarker(params: { modelId: string }): Promise<MacNativeStagingMarker | undefined> {
    const { modelId } = params
    const markerPath = this.resolveStagingMarkerPath({ modelId })
    if (!fs.existsSync(markerPath)) {
      return undefined
    }
    const rawMarker = await fs.promises.readFile(markerPath, 'utf8')

    return JSON.parse(rawMarker) as MacNativeStagingMarker
  }

  async removeFileIfExists(params: { filePath: string }): Promise<void> {
    const { filePath } = params

    await fs.promises.rm(filePath, { force: true })
  }

  async removeStagingDir(params: { modelId: string }): Promise<void> {
    const { modelId } = params

    await this.removeDir({ dirPath: this.resolveStagingPath({ modelId }) })
  }

  async renameFile(params: { fromPath: string; toPath: string }): Promise<void> {
    const { fromPath, toPath } = params

    await fs.promises.rename(fromPath, toPath)
  }

  resolvePartFilePath(params: { filePath: string }): string {
    const { filePath } = params

    return `${filePath}${this._partFileSuffix}`
  }

  resolveStagingFilePath(params: { fileName: string; modelId: string }): string {
    const { fileName, modelId } = params

    return path.join(this.resolveStagingPath({ modelId }), fileName)
  }

  resolveStagingMarkerPath(params: { modelId: string }): string {
    const { modelId } = params

    return path.join(this.resolveStagingPath({ modelId }), this._markerFileName)
  }

  resolveStagingPath(params: { modelId: string }): string {
    const { modelId } = params
    this._assertModelIdIsValid({ modelId })

    return this._resolveChildPath({
      folderPath: path.join(this.modelRootPath(), this._stagingFolderName),
      name: modelId,
    })
  }

  async writeStagingManifest(params: { manifest: MacNativeModelManifest; modelId: string }): Promise<void> {
    const { manifest, modelId } = params
    await this.ensureDir({ dirPath: this.resolveStagingPath({ modelId }) })
    await this._writeJsonFile({ filePath: this._resolveStagingManifestPath({ modelId }), value: manifest })
  }

  async writeStagingMarker(params: { marker: MacNativeStagingMarker; modelId: string }): Promise<void> {
    const { marker, modelId } = params
    await this.ensureDir({ dirPath: this.resolveStagingPath({ modelId }) })
    await this._writeJsonFile({ filePath: this.resolveStagingMarkerPath({ modelId }), value: marker })
  }

  protected _assertModelIdIsValid(params: { modelId: string }): void {
    const { modelId } = params
    if (!this.isValidModelId({ modelId })) {
      throw new Error(
        `Invalid local model id "${modelId}". It must start with a lowercase letter, digit or "_", and may then contain lowercase letters, digits, ".", "_" and "-".`,
      )
    }
  }

  protected _isWeightFileName(params: { fileName: string }): boolean {
    const { fileName } = params

    return (
      !fileName.startsWith('.') &&
      fileName.toLowerCase().endsWith(this._ggufExtension) &&
      !this._repoUtil.isProjectorFileName({ fileName })
    )
  }

  protected async _listEntryFilePaths(params: { dirPath: string; entry: fs.Dirent }): Promise<string[]> {
    const { dirPath, entry } = params
    if (entry.isDirectory()) {
      const childPaths = await this.listFilePaths({ dirPath: path.join(dirPath, entry.name) })

      return childPaths.map((childPath) => {
        return path.join(entry.name, childPath)
      })
    }
    if (entry.isFile()) {
      return [entry.name]
    }

    return []
  }

  protected async _listEntrySizeBytes(params: { dirPath: string; entry: fs.Dirent }): Promise<number> {
    const { dirPath, entry } = params
    const entryPath = path.join(dirPath, entry.name)
    if (entry.isDirectory()) {
      return await this.listFileSizeBytes({ dirPath: entryPath })
    }
    if (!entry.isFile()) {
      return 0
    }
    const stats = await fs.promises.stat(entryPath)

    return stats.size
  }

  protected _listSubdirectoryNames(): string[] {
    const modelRootPath = this.modelRootPath()
    if (!fs.existsSync(modelRootPath)) {
      return []
    }

    return fs
      .readdirSync(modelRootPath, { withFileTypes: true })
      .filter((entry) => {
        return entry.isDirectory() && !entry.name.startsWith('.')
      })
      .map((entry) => {
        return entry.name
      })
      .sort()
  }

  protected _listWeightFileNames(params: { modelId: string }): string[] {
    const { modelId } = params
    const modelPath = this.resolveModelPath({ modelId })
    if (!fs.existsSync(modelPath)) {
      return []
    }

    return fs
      .readdirSync(modelPath, { withFileTypes: true })
      .filter((entry) => {
        return entry.isFile() && this._isWeightFileName({ fileName: entry.name })
      })
      .map((entry) => {
        return entry.name
      })
      .sort()
  }

  protected _parseManifestFileSync(params: { modelId: string }): unknown {
    const { modelId } = params
    try {
      return JSON.parse(fs.readFileSync(this._resolveManifestPath({ modelId }), 'utf8'))
    } catch {
      return undefined
    }
  }

  protected _resolveChildPath(params: { folderPath: string; name: string }): string {
    const { folderPath, name } = params
    const childPath = path.join(folderPath, name)
    if (path.dirname(childPath) !== folderPath) {
      throw new Error(`"${name}" does not name a direct child of ${folderPath}.`)
    }

    return childPath
  }

  protected _resolveManifestPath(params: { modelId: string }): string {
    const { modelId } = params

    return path.join(this.resolveModelPath({ modelId }), this._manifestFileName)
  }

  protected _resolveStagingManifestPath(params: { modelId: string }): string {
    const { modelId } = params

    return path.join(this.resolveStagingPath({ modelId }), this._manifestFileName)
  }

  protected async _writeJsonFile(params: { filePath: string; value: unknown }): Promise<void> {
    const { filePath, value } = params

    await fs.promises.writeFile(filePath, JSON.stringify(value, null, 2), 'utf8')
  }
}
