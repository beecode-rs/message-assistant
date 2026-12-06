export class HuggingFaceRepoUtil {
  protected readonly _fileNameTokenSeparatorRegex = /[-_. ]+/

  protected readonly _filePathRegex = /\/(?:tree|blob|resolve)\/[^/]+\/(.+)$/

  protected readonly _ggufExtension = '.gguf'

  protected readonly _huggingFaceHostRegex =
    /^https?:\/\/(?:www\.)?huggingface\.co\/([A-Za-z0-9][A-Za-z0-9._-]*)\/([A-Za-z0-9][A-Za-z0-9._-]*)(\/.*)?$/

  protected readonly _projectorToken = 'mmproj'

  protected readonly _queryOrHashRegex = /[#?].*$/

  protected readonly _repoIdRegex = /^([A-Za-z0-9][A-Za-z0-9._-]*)\/([A-Za-z0-9][A-Za-z0-9._-]*)$/

  buildModelId(params: { name: string }): string {
    const { name } = params

    return name
      .toLowerCase()
      .replaceAll(/[^a-z0-9._-]+/g, '-')
      .replaceAll(/^-+|-+$/g, '')
  }

  isProjectorFileName(params: { fileName: string }): boolean {
    const { fileName } = params

    return this.resolveFileStem({ filePath: fileName })
      .toLowerCase()
      .split(this._fileNameTokenSeparatorRegex)
      .includes(this._projectorToken)
  }

  listGgufWeightPaths(params: { paths: string[] }): string[] {
    const { paths } = params

    return paths.filter((filePath) => {
      return this._isGgufWeightPath({ filePath })
    })
  }

  parseInput(params: { input: string }): { filePath: string | null; repoId: string } | undefined {
    const { input } = params
    const trimmedInput = input.trim().replace(this._queryOrHashRegex, '')
    const hostMatch = this._huggingFaceHostRegex.exec(trimmedInput)
    if (hostMatch !== null) {
      return this._parseHostMatch({ hostMatch })
    }

    return this._parseRepoId({ input: trimmedInput })
  }

  resolveFileStem(params: { filePath: string }): string {
    const { filePath } = params
    const fileName = filePath.slice(filePath.lastIndexOf('/') + 1)
    if (!this._hasGgufExtension({ fileName })) {
      return fileName
    }

    return fileName.slice(0, -this._ggufExtension.length)
  }

  protected _hasGgufExtension(params: { fileName: string }): boolean {
    const { fileName } = params

    return fileName.toLowerCase().endsWith(this._ggufExtension)
  }

  protected _isGgufWeightPath(params: { filePath: string }): boolean {
    const { filePath } = params
    const fileName = filePath.slice(filePath.lastIndexOf('/') + 1)
    if (filePath.includes('/') || !this._hasGgufExtension({ fileName })) {
      return false
    }

    return !this.isProjectorFileName({ fileName })
  }

  protected _parseHostMatch(params: { hostMatch: RegExpExecArray }): { filePath: string | null; repoId: string } {
    const { hostMatch } = params
    const repoId = `${hostMatch[1]}/${hostMatch[2]}`
    const filePathMatch = this._filePathRegex.exec(hostMatch[3])
    if (filePathMatch === null) {
      return { filePath: null, repoId }
    }

    return { filePath: this._decodeFilePath({ filePath: filePathMatch[1] }), repoId }
  }

  protected _decodeFilePath(params: { filePath: string }): string | null {
    const { filePath } = params
    try {
      return decodeURIComponent(filePath)
    } catch {
      return null
    }
  }

  protected _parseRepoId(params: { input: string }): { filePath: null; repoId: string } | undefined {
    const { input } = params
    const repoIdMatch = this._repoIdRegex.exec(input)
    if (repoIdMatch === null) {
      return undefined
    }

    return { filePath: null, repoId: `${repoIdMatch[1]}/${repoIdMatch[2]}` }
  }
}
