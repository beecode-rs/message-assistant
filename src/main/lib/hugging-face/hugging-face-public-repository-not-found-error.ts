export class HuggingFacePublicRepositoryNotFoundError extends Error {
  constructor(params: { repoId: string }) {
    const { repoId } = params
    super(
      `No public Hugging Face repository named "${repoId}" was found. Check the spelling. Private and gated repositories need a login and are not supported.`,
    )
    this.name = 'HuggingFacePublicRepositoryNotFoundError'
  }
}
