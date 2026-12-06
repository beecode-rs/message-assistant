import type { LocalCatalogModel } from '#src/shared/types'

export const LOCAL_MODEL_CATALOG: LocalCatalogModel[] = [
  {
    description:
      'The best quality that fits 18 GB of memory. Around 16 tokens per second on an M3 Pro. On Linux the engine runs on the processor only, which is much slower.',
    id: 'gemma-4-12b-it-qat-q4_0',
    repoId: 'google/gemma-4-12B-it-qat-q4_0-gguf',
    sizeBytes: 6975879296,
    title: 'Gemma 4 12B (QAT 4-bit)',
    weightPath: 'gemma-4-12b-it-qat-q4_0.gguf',
  },
  {
    description: 'Faster than 12B and weaker on hard questions.',
    id: 'gemma-4-e4b_q4_0-it',
    repoId: 'google/gemma-4-E4B-it-qat-q4_0-gguf',
    sizeBytes: 5154941280,
    title: 'Gemma 4 E4B (QAT 4-bit)',
    weightPath: 'gemma-4-E4B_q4_0-it.gguf',
  },
]
