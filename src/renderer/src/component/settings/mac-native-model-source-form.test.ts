// Supplements: no mac-native-model-source-form.contract.yaml exists on purpose:
// MacNativeModelSourceForm is a React component, which contract yaml cannot render. Covered here
// through server rendering with the store module mocked, as mac-native-model-manager.test.ts does
// it: the repository has no DOM test environment, so ReactSsrHarness captures the element tree the
// component returns, keeps its state between renders and lets a test call the handlers it finds in
// that tree. Handlers are read again from every fresh render, because each render creates its own
// ones. Covered: when Check is offered and what it sends to the main process, the three ways a
// check can end (the only model downloaded straight away, a choice between several, a message for
// the user), which model that choice starts on (the one a file link points at, otherwise the
// first), picking and downloading a model, the messages of failures without the IPC prefix, and a
// late check: one that lands after the input changed or a newer check was issued is ignored, while
// one that lands while its input is unchanged still applies.
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { reactSsrHarnessSingleton } from '#src/renderer/src/component/settings/__tests__/react-ssr-harness'
import {
  type RenderedElement,
  renderedTreeUtil,
} from '#src/renderer/src/component/settings/__tests__/rendered-tree-util'
import { MacNativeModelSourceForm } from '#src/renderer/src/component/settings/mac-native-model-source-form'
import { Select } from '#src/renderer/src/component/ui/select'
import type { MacNativeModelDownloadOption, MacNativeModelRepo } from '#src/shared/types'

const storeMock = vi.hoisted(() => ({ inspectRepo: vi.fn() }))

vi.mock('react', async (importOriginal) => {
  const { reactSsrHarnessSingleton } = await import('#src/renderer/src/component/settings/__tests__/react-ssr-harness')

  return reactSsrHarnessSingleton().toTrackedReact({ importOriginal })
})

vi.mock('#src/renderer/src/store/mac-native-model', () => ({
  useMacNativeModelStore: (selector: (state: unknown) => unknown) => {
    return selector(storeMock)
  },
}))

type RenderedView = { html: string; tree: ReactNode }

type RepositoryInputProps = {
  onChange: (event: { target: { value: string } }) => void
  onKeyDown: (event: { key: string; preventDefault: () => void }) => void
  value: string
}

type ButtonProps = { children: unknown[]; disabled: boolean; onClick: () => void }

type PickerProps = {
  ariaLabel?: string
  onChange: (weightPath: string) => void
  options: { label: string; value: string }[]
  value: string
}

const onDownloadMock = vi.fn()

const flushPromises = async (): Promise<void> => {
  await new Promise((resolve) => {
    setTimeout(resolve, 0)
  })
}

type Deferred<Value> = {
  promise: Promise<Value>
  reject: (error: unknown) => void
  resolve: (value: Value) => void
}

const deferred = <Value>(): Deferred<Value> => {
  const holder: { reject?: (error: unknown) => void; resolve?: (value: Value) => void } = {}
  const promise = new Promise<Value>((resolvePromise, rejectPromise) => {
    holder.reject = rejectPromise
    holder.resolve = resolvePromise
  })

  return {
    promise,
    reject: (error) => {
      holder.reject?.(error)
    },
    resolve: (value) => {
      holder.resolve?.(value)
    },
  }
}

const smallOption: MacNativeModelDownloadOption = {
  modelId: 'qwen2.5-7b-instruct',
  sizeBytes: 4670482121,
  title: 'qwen2.5-7b-instruct-q4_k_m.gguf',
  weightPath: 'qwen2.5-7b-instruct-q4_k_m.gguf',
}

const largeOption: MacNativeModelDownloadOption = {
  modelId: 'qwen2.5-14b-instruct',
  sizeBytes: 8988125530,
  title: 'qwen2.5-14b-instruct-q4_k_m.gguf',
  weightPath: 'qwen2.5-14b-instruct-q4_k_m.gguf',
}

const singleOptionRepo: MacNativeModelRepo = { options: [smallOption], repoId: 'Qwen/Qwen2.5-7B-Instruct-GGUF' }

const multiOptionRepo: MacNativeModelRepo = {
  options: [smallOption, largeOption],
  repoId: 'Qwen/Qwen2.5-7B-Instruct-GGUF',
}

const pickerOptions = [
  { label: 'qwen2.5-7b-instruct-q4_k_m.gguf · 4.3 GB', value: smallOption.weightPath },
  { label: 'qwen2.5-14b-instruct-q4_k_m.gguf · 8.4 GB', value: largeOption.weightPath },
]

const renderForm = (): RenderedView => {
  return reactSsrHarnessSingleton().render({
    component: MacNativeModelSourceForm,
    props: { onDownload: onDownloadMock },
  })
}

const listElements = (node: ReactNode): RenderedElement[] => {
  return renderedTreeUtil.listElements({ node })
}

const getRepositoryInput = (view: RenderedView): RenderedElement<RepositoryInputProps> => {
  return renderedTreeUtil.getRequiredElement<RepositoryInputProps>({ node: view.tree, type: 'input' })
}

const getButtons = (view: RenderedView): RenderedElement<ButtonProps>[] => {
  return listElements(view.tree)
    .filter((element) => {
      return element.type === 'button'
    })
    .map((element) => {
      return element as RenderedElement<ButtonProps>
    })
}

const getCheckButton = (view: RenderedView): RenderedElement<ButtonProps> => {
  const checkButton = getButtons(view).at(0)
  if (checkButton === undefined) {
    throw new Error('No Check button was rendered')
  }

  return checkButton
}

const getDownloadButton = (view: RenderedView): RenderedElement<ButtonProps> | undefined => {
  const buttons = getButtons(view)

  return buttons.length > 1 ? buttons[buttons.length - 1] : undefined
}

const getPicker = (view: RenderedView): RenderedElement<PickerProps> | undefined => {
  return renderedTreeUtil.findElement<PickerProps>({ node: view.tree, type: Select })
}

const getErrorMessages = (view: RenderedView): unknown[] => {
  return listElements(view.tree)
    .filter((element) => {
      return element.type === 'p' && String(element.props.className).includes('amber')
    })
    .map((element) => {
      return element.props.children
    })
}

const typeRepository = (view: RenderedView, input: string): RenderedView => {
  getRepositoryInput(view).props.onChange({ target: { value: input } })

  return renderForm()
}

const checkRepository = async (input: string): Promise<RenderedView> => {
  const typedView = typeRepository(renderForm(), input)

  getCheckButton(typedView).props.onClick()
  await flushPromises()

  return renderForm()
}

const leaveCheckPending = (input: string): Deferred<MacNativeModelRepo> => {
  const inspection = deferred<MacNativeModelRepo>()
  storeMock.inspectRepo.mockReturnValueOnce(inspection.promise)
  getCheckButton(typeRepository(renderForm(), input)).props.onClick()

  return inspection
}

beforeEach(() => {
  reactSsrHarnessSingleton().reset()
  onDownloadMock.mockReset()
  storeMock.inspectRepo.mockReset()
  onDownloadMock.mockResolvedValue(undefined)
  storeMock.inspectRepo.mockResolvedValue(multiOptionRepo)
})

describe('MacNativeModelSourceForm check button', () => {
  it('waits for a repository before it lets the user check anything', () => {
    const view = renderForm()

    expect(view.html).toContain('aria-label="Hugging Face repository"')
    expect(view.html).toContain('placeholder="https://huggingface.co/owner/repo or owner/repo"')
    expect(getRepositoryInput(view).props.value).toBe('')
    expect(getCheckButton(view).props.disabled).toBe(true)
    expect(getCheckButton(view).props.children[1]).toBe('Check')
    expect(getPicker(view)).toBeUndefined()
  })

  it('enables the check for any text and remembers what was typed', () => {
    const view = typeRepository(renderForm(), '  owner/repo ')

    expect(getRepositoryInput(view).props.value).toBe('  owner/repo ')
    expect(getCheckButton(view).props.disabled).toBe(false)
  })

  it('checks the repository when Enter is pressed in the input', async () => {
    const preventDefault = vi.fn()
    const typedView = typeRepository(renderForm(), 'owner/repo')

    getRepositoryInput(typedView).props.onKeyDown({ key: 'Enter', preventDefault })
    await flushPromises()

    expect(preventDefault).toHaveBeenCalledTimes(1)
    expect(storeMock.inspectRepo).toHaveBeenCalledTimes(1)
    expect(storeMock.inspectRepo).toHaveBeenCalledWith({ input: 'owner/repo' })
  })

  it('leaves other keys alone', () => {
    const preventDefault = vi.fn()
    const typedView = typeRepository(renderForm(), 'owner/repo')

    getRepositoryInput(typedView).props.onKeyDown({ key: 'Escape', preventDefault })

    expect(preventDefault).not.toHaveBeenCalled()
    expect(storeMock.inspectRepo).not.toHaveBeenCalled()
  })

  it('checks through the button too, passing the text exactly as it was typed', async () => {
    const typedView = typeRepository(renderForm(), '  owner/repo ')

    getCheckButton(typedView).props.onClick()
    await flushPromises()

    expect(storeMock.inspectRepo).toHaveBeenCalledWith({ input: '  owner/repo ' })
  })

  it('does not check an empty repository when Enter is pressed', async () => {
    getRepositoryInput(renderForm()).props.onKeyDown({ key: 'Enter', preventDefault: vi.fn() })
    await flushPromises()

    expect(storeMock.inspectRepo).not.toHaveBeenCalled()
  })
})

describe('MacNativeModelSourceForm check outcome', () => {
  it('shows that it is checking and closes the form until the answer arrives', async () => {
    const inspection = deferred<MacNativeModelRepo>()
    storeMock.inspectRepo.mockReturnValue(inspection.promise)
    const typedView = typeRepository(renderForm(), 'owner/repo')

    getCheckButton(typedView).props.onClick()
    await flushPromises()

    const pendingView = renderForm()
    expect(getCheckButton(pendingView).props.children[1]).toBe('Checking…')
    expect(getCheckButton(pendingView).props.disabled).toBe(true)
    expect(getPicker(pendingView)).toBeUndefined()

    inspection.resolve(multiOptionRepo)
    await flushPromises()
    expect(getPicker(renderForm())).toBeDefined()
  })

  it('downloads the only model of a repository straight away and clears the form', async () => {
    storeMock.inspectRepo.mockResolvedValue(singleOptionRepo)

    const view = await checkRepository('owner/repo')

    expect(onDownloadMock).toHaveBeenCalledTimes(1)
    expect(onDownloadMock).toHaveBeenCalledWith({ option: smallOption, repoId: singleOptionRepo.repoId })
    expect(getRepositoryInput(view).props.value).toBe('')
    expect(getCheckButton(view).props.disabled).toBe(true)
    expect(getPicker(view)).toBeUndefined()
    expect(getErrorMessages(view)).toEqual([])
  })

  it('waits for the download to start before it clears the form', async () => {
    const start = deferred<undefined>()
    storeMock.inspectRepo.mockResolvedValue(singleOptionRepo)
    onDownloadMock.mockReturnValue(start.promise)
    const typedView = typeRepository(renderForm(), 'owner/repo')

    getCheckButton(typedView).props.onClick()
    await flushPromises()
    expect(getRepositoryInput(renderForm()).props.value).toBe('owner/repo')

    start.resolve(undefined)
    await flushPromises()
    expect(getRepositoryInput(renderForm()).props.value).toBe('')
  })

  it('tells the user when the repository offers no model to download', async () => {
    storeMock.inspectRepo.mockResolvedValue({ options: [], repoId: multiOptionRepo.repoId })

    const view = await checkRepository('owner/repo')

    expect(getErrorMessages(view)).toEqual(['The repository offers no GGUF model.'])
    expect(onDownloadMock).not.toHaveBeenCalled()
    expect(getCheckButton(view).props.disabled).toBe(false)
    expect(getRepositoryInput(view).props.value).toBe('owner/repo')
  })

  it('shows the message of a failed check without the IPC prefix', async () => {
    storeMock.inspectRepo.mockRejectedValueOnce(
      new Error(
        'Error invoking remote method \'macNative:inspectRepo\': Error: Enter a Hugging Face repository link such as "https://huggingface.co/owner/repo" or "owner/repo".',
      ),
    )

    const view = await checkRepository('owner/repo')

    expect(getErrorMessages(view)).toEqual([
      'Enter a Hugging Face repository link such as "https://huggingface.co/owner/repo" or "owner/repo".',
    ])
    expect(view.html).not.toContain('Error invoking remote method')
    expect(getCheckButton(view).props.disabled).toBe(false)
  })

  it('drops the message as soon as the input changes', async () => {
    storeMock.inspectRepo.mockRejectedValueOnce(new Error('Not found'))
    const failedView = await checkRepository('owner/repo')
    expect(getErrorMessages(failedView)).toEqual(['Not found'])

    expect(getErrorMessages(typeRepository(failedView, 'other/repo'))).toEqual([])
  })
})

describe('MacNativeModelSourceForm picking', () => {
  it('asks which model to take when a repository holds several, the first one chosen', async () => {
    const view = await checkRepository('owner/repo')

    expect(getPicker(view)?.props).toMatchObject({
      ariaLabel: 'Model to download',
      options: pickerOptions,
      value: smallOption.weightPath,
    })
    expect(getDownloadButton(view)?.props.disabled).toBe(false)
    expect(getErrorMessages(view)).toEqual([])
    expect(onDownloadMock).not.toHaveBeenCalled()
  })

  it('starts on the model that a file link points at', async () => {
    const view = await checkRepository(`https://huggingface.co/owner/repo/blob/main/${largeOption.weightPath}`)

    expect(getPicker(view)?.props.value).toBe(largeOption.weightPath)
  })

  it('follows a file link through the resolve view and past a query string', async () => {
    const view = await checkRepository(
      `https://huggingface.co/owner/repo/resolve/main/${largeOption.weightPath}?download=true`,
    )

    expect(getPicker(view)?.props.value).toBe(largeOption.weightPath)
  })

  it('follows a file link through the file browser', async () => {
    const view = await checkRepository(`https://huggingface.co/owner/repo/tree/main/${largeOption.weightPath}`)

    expect(getPicker(view)?.props.value).toBe(largeOption.weightPath)
  })

  it('decodes a percent-encoded file name in a file link', async () => {
    const spacedOption: MacNativeModelDownloadOption = {
      modelId: 'my-model',
      sizeBytes: 1024,
      title: 'my model.gguf',
      weightPath: 'my model.gguf',
    }
    storeMock.inspectRepo.mockResolvedValue({
      options: [smallOption, spacedOption],
      repoId: multiOptionRepo.repoId,
    })

    const view = await checkRepository('https://huggingface.co/owner/repo/blob/main/my%20model.gguf')

    expect(getPicker(view)?.props.value).toBe('my model.gguf')
  })

  it('starts on the first model when the file a link points at is not offered', async () => {
    const view = await checkRepository('https://huggingface.co/owner/repo/blob/main/other.gguf')

    expect(getPicker(view)?.props.value).toBe(smallOption.weightPath)
  })

  it('starts on the first model for a link to the file browser of a revision', async () => {
    const view = await checkRepository('https://huggingface.co/owner/repo/tree/main')

    expect(getPicker(view)?.props.value).toBe(smallOption.weightPath)
  })

  it('moves the choice to the model picked in the list', async () => {
    const view = await checkRepository('owner/repo')

    getPicker(view)?.props.onChange(largeOption.weightPath)
    expect(getPicker(renderForm())?.props.value).toBe(largeOption.weightPath)

    getPicker(renderForm())?.props.onChange(smallOption.weightPath)
    expect(getPicker(renderForm())?.props.value).toBe(smallOption.weightPath)
  })

  it('keeps the current choice when the list reports a model it does not offer', async () => {
    const view = await checkRepository('owner/repo')
    getPicker(view)?.props.onChange(largeOption.weightPath)

    getPicker(renderForm())?.props.onChange('other.gguf')

    expect(getPicker(renderForm())?.props.value).toBe(largeOption.weightPath)
  })

  it('downloads the chosen model with the repository and clears the form', async () => {
    const view = await checkRepository('owner/repo')
    getPicker(view)?.props.onChange(largeOption.weightPath)

    getDownloadButton(renderForm())?.props.onClick()
    await flushPromises()

    expect(onDownloadMock).toHaveBeenCalledTimes(1)
    expect(onDownloadMock).toHaveBeenCalledWith({ option: largeOption, repoId: multiOptionRepo.repoId })
    expect(getRepositoryInput(renderForm()).props.value).toBe('')
    expect(getPicker(renderForm())).toBeUndefined()
  })

  it('keeps a second click out while the download is starting', async () => {
    const start = deferred<undefined>()
    onDownloadMock.mockReturnValue(start.promise)
    const view = await checkRepository('owner/repo')

    getDownloadButton(view)?.props.onClick()
    const startingView = renderForm()
    expect(getDownloadButton(startingView)?.props.disabled).toBe(true)
    expect(getCheckButton(startingView).props.disabled).toBe(true)

    getDownloadButton(startingView)?.props.onClick()
    await flushPromises()
    expect(onDownloadMock).toHaveBeenCalledTimes(1)

    start.resolve(undefined)
    await flushPromises()
    expect(getPicker(renderForm())).toBeUndefined()
  })

  it('shows the message of a download that could not start, without the IPC prefix, and lets the user try again', async () => {
    onDownloadMock.mockRejectedValueOnce(
      new Error("Error invoking remote method 'macNative:download': Error: Disk full"),
    )
    const view = await checkRepository('owner/repo')
    getPicker(view)?.props.onChange(largeOption.weightPath)

    getDownloadButton(renderForm())?.props.onClick()
    await flushPromises()

    const failedView = renderForm()
    expect(getErrorMessages(failedView)).toEqual(['Disk full'])
    expect(failedView.html).not.toContain('Error invoking remote method')
    expect(getDownloadButton(failedView)?.props.disabled).toBe(false)
    expect(getPicker(failedView)?.props.value).toBe(largeOption.weightPath)
    expect(getRepositoryInput(failedView).props.value).toBe('owner/repo')

    getDownloadButton(failedView)?.props.onClick()
    await flushPromises()
    expect(onDownloadMock).toHaveBeenCalledTimes(2)
    expect(onDownloadMock).toHaveBeenLastCalledWith({ option: largeOption, repoId: multiOptionRepo.repoId })
    expect(getPicker(renderForm())).toBeUndefined()
  })
})

describe('MacNativeModelSourceForm stale check', () => {
  it('ignores a check that lands after the input changed: the only model is not downloaded and the new text stays', async () => {
    const staleInspection = leaveCheckPending('owner/repo')
    await flushPromises()
    typeRepository(renderForm(), 'other/repo')

    staleInspection.resolve(singleOptionRepo)
    await flushPromises()

    const view = renderForm()
    expect(onDownloadMock).not.toHaveBeenCalled()
    expect(getRepositoryInput(view).props.value).toBe('other/repo')
    expect(getCheckButton(view).props.disabled).toBe(false)
    expect(getPicker(view)).toBeUndefined()
    expect(getErrorMessages(view)).toEqual([])
  })

  it('keeps the picker of a newer check when a stale one lands afterwards, and downloads nothing', async () => {
    const staleInspection = leaveCheckPending('owner/repo')
    await flushPromises()

    storeMock.inspectRepo.mockResolvedValueOnce(multiOptionRepo)
    getPicker(await checkRepository('other/repo'))?.props.onChange(largeOption.weightPath)
    staleInspection.resolve(singleOptionRepo)
    await flushPromises()

    const view = renderForm()
    expect(onDownloadMock).not.toHaveBeenCalled()
    expect(getPicker(view)?.props.value).toBe(largeOption.weightPath)
    expect(getRepositoryInput(view).props.value).toBe('other/repo')
    expect(getErrorMessages(view)).toEqual([])
  })

  it('keeps the picker of a newer check when a stale one fails afterwards', async () => {
    const staleInspection = leaveCheckPending('owner/repo')
    await flushPromises()

    storeMock.inspectRepo.mockResolvedValueOnce(multiOptionRepo)
    await checkRepository('other/repo')
    staleInspection.reject(new Error('Too late'))
    await flushPromises()

    const view = renderForm()
    expect(getPicker(view)).toBeDefined()
    expect(getErrorMessages(view)).toEqual([])
    expect(getRepositoryInput(view).props.value).toBe('other/repo')
  })

  it('keeps the message of a newer check when a stale one lands afterwards', async () => {
    const staleInspection = leaveCheckPending('owner/repo')
    await flushPromises()

    storeMock.inspectRepo.mockRejectedValueOnce(new Error('Not found'))
    const failedView = await checkRepository('other/repo')
    expect(getErrorMessages(failedView)).toEqual(['Not found'])
    staleInspection.resolve(multiOptionRepo)
    await flushPromises()

    const view = renderForm()
    expect(getPicker(view)).toBeUndefined()
    expect(getErrorMessages(view)).toEqual(['Not found'])
    expect(getRepositoryInput(view).props.value).toBe('other/repo')
  })

  it('still applies a check that lands while its input is unchanged: the only model is downloaded and the form is cleared', async () => {
    const inspection = leaveCheckPending('owner/repo')
    await flushPromises()

    inspection.resolve(singleOptionRepo)
    await flushPromises()

    const view = renderForm()
    expect(onDownloadMock).toHaveBeenCalledTimes(1)
    expect(onDownloadMock).toHaveBeenCalledWith({ option: smallOption, repoId: singleOptionRepo.repoId })
    expect(getRepositoryInput(view).props.value).toBe('')
    expect(getCheckButton(view).props.disabled).toBe(true)
    expect(getErrorMessages(view)).toEqual([])
  })

  it('keeps the text typed while the only model of a repository is starting to download', async () => {
    const start = deferred<undefined>()
    storeMock.inspectRepo.mockResolvedValueOnce(singleOptionRepo)
    onDownloadMock.mockReturnValueOnce(start.promise)
    getCheckButton(typeRepository(renderForm(), 'owner/repo')).props.onClick()
    await flushPromises()
    typeRepository(renderForm(), 'other/repo')

    start.resolve(undefined)
    await flushPromises()

    const view = renderForm()
    expect(onDownloadMock).toHaveBeenCalledTimes(1)
    expect(getRepositoryInput(view).props.value).toBe('other/repo')
    expect(getErrorMessages(view)).toEqual([])
  })

  it('keeps the text typed while a chosen model is starting to download', async () => {
    const start = deferred<undefined>()
    onDownloadMock.mockReturnValueOnce(start.promise)
    const view = await checkRepository('owner/repo')

    getDownloadButton(view)?.props.onClick()
    await flushPromises()
    typeRepository(renderForm(), 'other/repo')

    start.resolve(undefined)
    await flushPromises()

    expect(onDownloadMock).toHaveBeenCalledTimes(1)
    expect(getRepositoryInput(renderForm()).props.value).toBe('other/repo')
  })
})
