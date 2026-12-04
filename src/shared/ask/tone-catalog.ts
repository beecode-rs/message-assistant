import { singletonPattern } from '@beecode/msh-util/singleton/pattern'

import { AskTone } from '#src/shared/types'

export interface AskToneOption {
  label: string
  systemPromptFragment: string
  tone: AskTone
}

export class ToneCatalog {
  protected readonly _options: readonly AskToneOption[]

  constructor() {
    this._options = [
      {
        label: '💼 Professional',
        systemPromptFragment: 'Write the reply in a professional, workplace-appropriate tone.',
        tone: AskTone.PROFESSIONAL,
      },
      {
        label: '🙏 Polite',
        systemPromptFragment: 'Write the reply in a polite, courteous tone.',
        tone: AskTone.POLITE,
      },
      {
        label: '😊 Friendly',
        systemPromptFragment: 'Write the reply in a friendly, warm tone.',
        tone: AskTone.FRIENDLY,
      },
      {
        label: '😎 Casual',
        systemPromptFragment: 'Write the reply in a casual, relaxed tone.',
        tone: AskTone.CASUAL,
      },
      {
        label: '🎯 Direct',
        systemPromptFragment: 'Write the reply in a direct, concise, to-the-point tone.',
        tone: AskTone.DIRECT,
      },
      {
        label: '💚 Empathetic',
        systemPromptFragment: 'Write the reply in an empathetic, understanding tone.',
        tone: AskTone.EMPATHETIC,
      },
    ]
  }

  list(): readonly AskToneOption[] {
    return this._options
  }

  systemPromptFragment(params: { tone?: AskTone }): string {
    if (params.tone === undefined) {
      return ''
    }
    const match = this._options.find((option) => {
      return option.tone === params.tone
    })

    return match?.systemPromptFragment ?? ''
  }
}

export const toneCatalogSingleton = singletonPattern(() => {
  return new ToneCatalog()
})
