// Supplements: no mac-native-model-manager.contract.yaml exists on purpose: MacNativeModelManager is
// a React component, which contract yaml cannot render. Covered here through server rendering, the
// way provider-card.test.ts does it, with the store module mocked because a zustand store hands a
// server render its initial state only. The repository has no DOM test environment, so clicks
// cannot be simulated: ReactSsrHarness captures the element tree the component returns, keeps its
// state and effects alive between renders and lets a test call the handlers it finds in that tree.
// Handlers are read again from every fresh render, because each render creates its own ones.
// Covered: which line a catalog model gets (on disk over an active or a failed download, then an
// active download, a failed download and finally the plain download offer), the custom models and
// downloads, also a failed one that stays listed with its id and its message, with a Retry only
// while the start is remembered, the start, cancel and remove actions with their arguments and the
// messages they show with the IPC prefix stripped, the allow-list toggling and confirmation before
// a removal, and the model a download started here ticks by itself once it shows up on disk.
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { reactSsrHarnessSingleton } from '#src/renderer/src/component/settings/__tests__/react-ssr-harness'
import {
  type RenderedElement,
  type RenderedNode,
  renderedTreeUtil,
} from '#src/renderer/src/component/settings/__tests__/rendered-tree-util'
import { MacNativeDownloadProgress } from '#src/renderer/src/component/settings/mac-native-download-progress'
import { MacNativeModelManager } from '#src/renderer/src/component/settings/mac-native-model-manager'
import { MacNativeModelRow } from '#src/renderer/src/component/settings/mac-native-model-row'
import { MacNativeModelSourceForm } from '#src/renderer/src/component/settings/mac-native-model-source-form'
import { ConfirmDialog } from '#src/renderer/src/component/ui/confirm-dialog'
import { MAC_NATIVE_MODEL_CATALOG } from '#src/shared/llm/mac-native-model-catalog'
import type {
  MacNativeCatalogModel,
  MacNativeModel,
  MacNativeModelDownloadOption,
  MacNativeModelDownloadProgress,
} from '#src/shared/types'

const storeMock = vi.hoisted(() => ({
  cancelDownload: vi.fn(),
  downloadCatalogModel: vi.fn(),
  downloadRepoModel: vi.fn(),
  downloads: [] as MacNativeModelDownloadProgress[],
  inspectRepo: vi.fn(),
  models: null as MacNativeModel[] | null,
  removeModel: vi.fn(),
}))

vi.mock('react', async (importOriginal) => {
  const { reactSsrHarnessSingleton } = await import('#src/renderer/src/component/settings/__tests__/react-ssr-harness')

  return reactSsrHarnessSingleton().toTrackedReact({ importOriginal })
})

vi.mock('#src/renderer/src/store/mac-native-model', () => ({
  useMacNativeModelStore: (selector: (state: unknown) => unknown) => {
    return selector(storeMock)
  },
}))

type ManagerProps = {
  allowedModels: string[]
  onChange: (allowedModels: string[]) => void
  providerName: string
}

type DialogProps = {
  confirmLabel?: string
  message: string
  onCancel: () => void
  onConfirm: () => void
  title: string
}

type RenderedView = { html: string; tree: ReactNode }

type RowProps = { isChecked: boolean; model: MacNativeModel; onRemove: () => void; onToggle: () => void }

type SourceFormProps = {
  onDownload: (params: { option: MacNativeModelDownloadOption; repoId: string }) => Promise<void>
}

const onChangeMock = vi.fn()

const flushPromises = async (): Promise<void> => {
  await new Promise((resolve) => {
    setTimeout(resolve, 0)
  })
}

const toOnDiskModel = (model: MacNativeCatalogModel): MacNativeModel => {
  return { id: model.id, repoId: model.repoId, sizeBytes: model.sizeBytes, title: model.title }
}

const toDownload = (
  modelId: string,
  overrides: Partial<MacNativeModelDownloadProgress> = {},
): MacNativeModelDownloadProgress => {
  return { errorMessage: null, modelId, receivedBytes: 0, state: 'queued', totalBytes: 0, ...overrides }
}

const renderManager = (overrides: Partial<ManagerProps> = {}): RenderedView => {
  return reactSsrHarnessSingleton().render({
    component: MacNativeModelManager,
    props: { allowedModels: [], onChange: onChangeMock, providerName: 'This Mac', ...overrides },
  })
}

const listElements = (node: RenderedNode): RenderedElement[] => {
  return renderedTreeUtil.listElements({ node })
}

const getCatalogLine = (tree: RenderedNode, model: MacNativeCatalogModel): RenderedNode => {
  const entry = listElements(tree).find((element) => {
    const children = element.props.children

    return Array.isArray(children) && children[1]?.props?.children === model.description
  })
  if (entry === undefined) {
    throw new Error(`No line was rendered for the catalog model "${model.title}"`)
  }

  return (entry.props.children as ReactNode[])[0]
}

const getCatalogButton = (
  tree: RenderedNode,
  model: MacNativeCatalogModel,
): RenderedElement<{ onClick: () => void }> => {
  const button = listElements(getCatalogLine(tree, model)).find((element) => {
    return element.type === 'button'
  })
  if (button === undefined) {
    throw new Error(`No button was rendered for the catalog model "${model.title}"`)
  }

  return button as RenderedElement<{ onClick: () => void }>
}

const getCatalogError = (tree: RenderedNode, model: MacNativeCatalogModel): unknown => {
  const message = listElements(getCatalogLine(tree, model)).find((element) => {
    return element.type === 'p'
  })

  return message?.props.children
}

const getCatalogProgress = (tree: RenderedNode, model: MacNativeCatalogModel): RenderedElement | undefined => {
  return listElements(getCatalogLine(tree, model)).find((element) => {
    return element.type === MacNativeDownloadProgress
  })
}

const getProgressCancel = (tree: RenderedNode, model: MacNativeCatalogModel): (() => void) => {
  const progress = renderedTreeUtil.getRequiredElement<{ onCancel: () => void }>({
    node: getCatalogLine(tree, model),
    type: MacNativeDownloadProgress,
  })

  return progress.props.onCancel
}

const getRow = (tree: RenderedNode, modelId: string): RenderedElement<RowProps> | undefined => {
  return listElements(tree).find((element) => {
    return element.type === MacNativeModelRow && (element.props.model as MacNativeModel | undefined)?.id === modelId
  }) as RenderedElement<RowProps> | undefined
}

const getConfirmDialog = (tree: RenderedNode): RenderedElement<DialogProps> | undefined => {
  return renderedTreeUtil.findElement<DialogProps>({ node: tree, type: ConfirmDialog })
}

const getAmberMessages = (tree: RenderedNode): unknown[] => {
  return listElements(tree)
    .filter((element) => {
      return element.type === 'p' && String(element.props.className).includes('amber')
    })
    .map((element) => {
      return element.props.children
    })
}

const isElementWithProps = (value: unknown): value is { props: unknown } => {
  return typeof value === 'object' && value !== null && 'props' in value
}

const getContainerOf = (tree: RenderedNode, childProps: unknown): RenderedElement | undefined => {
  return listElements(tree).find((element) => {
    const children = element.props.children
    if (!Array.isArray(children)) {
      return false
    }

    return (children as unknown[]).some((child) => {
      return isElementWithProps(child) && child.props === childProps
    })
  })
}

const getCustomDownloadLine = (tree: RenderedNode, modelId: string): RenderedElement => {
  const idSpan = listElements(tree).find((element) => {
    return element.type === 'span' && element.props.children === modelId
  })
  const line = idSpan === undefined ? undefined : getContainerOf(tree, idSpan.props)
  if (line === undefined) {
    throw new Error(`No download line was rendered for the custom model "${modelId}"`)
  }

  return line
}

const getCustomDownloadEntry = (tree: RenderedNode, modelId: string): RenderedElement => {
  const entry = getContainerOf(tree, getCustomDownloadLine(tree, modelId).props)
  if (entry === undefined) {
    throw new Error(`No download entry was rendered for the custom model "${modelId}"`)
  }

  return entry
}

const getCustomDownloadError = (tree: RenderedNode, modelId: string): unknown => {
  const message = listElements(getCustomDownloadEntry(tree, modelId)).find((element) => {
    return element.type === 'p'
  })

  return message?.props.children
}

const getCustomRetryButton = (
  tree: RenderedNode,
  modelId: string,
): RenderedElement<{ onClick: () => void }> | undefined => {
  return listElements(getCustomDownloadLine(tree, modelId)).find((element) => {
    return element.type === 'button'
  }) as RenderedElement<{ onClick: () => void }> | undefined
}

const startCustomDownload = async (): Promise<void> => {
  const sourceForm = renderedTreeUtil.getRequiredElement<SourceFormProps>({
    node: renderManager().tree,
    type: MacNativeModelSourceForm,
  })

  await sourceForm.props.onDownload({ option: customOption, repoId: customRepoId })
}

const [largeModel, smallModel] = MAC_NATIVE_MODEL_CATALOG

const customOption: MacNativeModelDownloadOption = {
  modelId: 'qwen2.5-7b-instruct',
  sizeBytes: 4670482121,
  title: 'qwen2.5-7b-instruct-q4_k_m.gguf',
  weightPath: 'qwen2.5-7b-instruct-q4_k_m.gguf',
}

const customRepoId = 'Qwen/Qwen2.5-7B-Instruct-GGUF'

const customModel: MacNativeModel = {
  id: customOption.modelId,
  repoId: customRepoId,
  sizeBytes: customOption.sizeBytes,
  title: 'qwen2.5-7b-instruct',
}

beforeEach(() => {
  reactSsrHarnessSingleton().reset()
  storeMock.cancelDownload.mockReset()
  storeMock.downloadCatalogModel.mockReset()
  storeMock.downloadRepoModel.mockReset()
  storeMock.removeModel.mockReset()
  storeMock.cancelDownload.mockResolvedValue(undefined)
  storeMock.downloadCatalogModel.mockResolvedValue(undefined)
  storeMock.downloadRepoModel.mockResolvedValue(undefined)
  storeMock.removeModel.mockResolvedValue(undefined)
  storeMock.downloads = []
  storeMock.models = null
})

describe('MacNativeModelManager catalog model line', () => {
  it('groups the models under the provider name', () => {
    const view = renderManager()

    expect(view.html).toContain('aria-label="This Mac models"')
  })

  it('offers every catalog model for download, with its size, while nothing is on disk', () => {
    const view = renderManager()

    expect(view.html).toContain('Download (6.5 GB)')
    expect(view.html).toContain('Download (4.8 GB)')
    expect(view.html).not.toContain('Retry')
    expect(view.html).not.toContain('title="Allowed"')
  })

  it('shows a catalog model that is on disk as an allow-list row, ticked or not by the allow list', () => {
    storeMock.models = [toOnDiskModel(largeModel)]

    const untickedRow = getRow(renderManager().tree, largeModel.id)
    const tickedRow = getRow(renderManager({ allowedModels: [largeModel.id] }).tree, largeModel.id)

    expect(untickedRow?.props).toMatchObject({ detail: null, isChecked: false, model: toOnDiskModel(largeModel) })
    expect(tickedRow?.props).toMatchObject({ isChecked: true })
    expect(getCatalogButton(renderManager().tree, smallModel)).toBeDefined()
  })

  it('prefers the copy on disk over a download that is still tracked', () => {
    storeMock.models = [toOnDiskModel(largeModel)]
    storeMock.downloads = [toDownload(largeModel.id, { state: 'downloading' })]

    const tree = renderManager().tree

    expect(getRow(tree, largeModel.id)).toBeDefined()
    expect(getCatalogProgress(tree, largeModel)).toBeUndefined()
  })

  it('prefers the copy on disk over a failed download, hiding its message', () => {
    storeMock.models = [toOnDiskModel(largeModel)]
    storeMock.downloads = [toDownload(largeModel.id, { errorMessage: 'Disk full', state: 'error' })]

    const tree = renderManager().tree

    expect(getRow(tree, largeModel.id)).toBeDefined()
    expect(renderManager().html).not.toContain('Disk full')
  })

  it.each(['queued', 'downloading', 'verifying'] as const)(
    'shows the progress of a catalog model that is %s, instead of the download offer',
    (state) => {
      const reported = toDownload(largeModel.id, { receivedBytes: 10, state, totalBytes: 100 })
      storeMock.downloads = [reported]

      const view = renderManager()
      const lineElements = listElements(getCatalogLine(view.tree, largeModel))
      const progress = lineElements.find((element) => {
        return element.type === MacNativeDownloadProgress
      })

      expect(progress?.props.progress).toBe(reported)
      expect(lineElements.some((element) => element.type === MacNativeModelRow)).toBe(false)
      expect(lineElements.some((element) => element.type === 'button')).toBe(false)
      expect(view.html).not.toContain('Download (6.5 GB)')
      expect(view.html).toContain('Download (4.8 GB)')
    },
  )

  it('offers a retry and shows the message of a download that failed', () => {
    storeMock.downloads = [toDownload(largeModel.id, { errorMessage: 'Disk full', state: 'error' })]

    const tree = renderManager().tree

    expect(getCatalogButton(tree, largeModel)).toBeDefined()
    expect(getCatalogError(tree, largeModel)).toBe('Disk full')
    expect(renderManager().html).toContain('Retry')
    expect(renderManager().html).not.toContain('Download (6.5 GB)')
  })

  it('offers a retry with a generic message when a failed download carries none', () => {
    storeMock.downloads = [toDownload(largeModel.id, { state: 'error' })]

    expect(getCatalogError(renderManager().tree, largeModel)).toBe('The download failed.')
  })

  it('offers the plain download again after a download was cancelled', () => {
    storeMock.downloads = [toDownload(largeModel.id, { state: 'cancelled' })]

    const tree = renderManager().tree

    expect(getCatalogProgress(tree, largeModel)).toBeUndefined()
    expect(getCatalogButton(tree, largeModel)).toBeDefined()
    expect(getCatalogError(tree, largeModel)).toBeUndefined()
  })
})

describe('MacNativeModelManager custom models', () => {
  it('lists a model that is not in the catalog with its repository as detail', () => {
    storeMock.models = [customModel]

    const row = getRow(renderManager({ allowedModels: [customModel.id] }).tree, customModel.id)

    expect(row?.props).toMatchObject({ detail: customModel.repoId, isChecked: true, model: customModel })
  })

  it('shows the progress of a custom model that is still downloading, with a way to cancel', () => {
    const reported = toDownload(customModel.id, { state: 'downloading' })
    storeMock.downloads = [reported]

    const view = renderManager()
    const progress = listElements(view.tree).find((element) => {
      return element.type === MacNativeDownloadProgress && element.props.progress === reported
    })

    expect(progress).toBeDefined()
    expect(view.html).toContain(customModel.id)
    expect(view.html).not.toContain('title="Allowed"')
    expect(view.html).not.toContain('Retry')
  })

  it('does not list a cancelled custom download', () => {
    storeMock.downloads = [toDownload(customModel.id, { state: 'cancelled' })]

    const view = renderManager()

    expect(view.html).not.toContain(customModel.id)
    expect(view.html).not.toContain('Retry')
  })
})

describe('MacNativeModelManager failed custom download', () => {
  it('keeps a failed custom download listed, with its id and its message, but offers no retry when its start is not remembered', () => {
    storeMock.downloads = [toDownload(customModel.id, { errorMessage: 'Not enough space', state: 'error' })]

    const view = renderManager()

    expect(view.html).toContain(customModel.id)
    expect(getCustomDownloadError(view.tree, customModel.id)).toBe('Not enough space')
    expect(getCustomRetryButton(view.tree, customModel.id)).toBeUndefined()
    expect(view.html).not.toContain('Retry')
  })

  it('shows a generic message when a failed custom download carries none', () => {
    storeMock.downloads = [toDownload(customModel.id, { state: 'error' })]

    expect(getCustomDownloadError(renderManager().tree, customModel.id)).toBe('The download failed.')
  })

  it('shows the message of a failed custom download without the IPC prefix', () => {
    storeMock.downloads = [
      toDownload(customModel.id, {
        errorMessage: "Error invoking remote method 'macNative:download': Error: Disk full",
        state: 'error',
      }),
    ]

    const view = renderManager()

    expect(getCustomDownloadError(view.tree, customModel.id)).toBe('Disk full')
    expect(view.html).not.toContain('Error invoking remote method')
  })

  it('drops the failure line once the model shows up on disk', () => {
    storeMock.models = [customModel]
    storeMock.downloads = [toDownload(customModel.id, { errorMessage: 'Not enough space', state: 'error' })]

    const view = renderManager()

    expect(getRow(view.tree, customModel.id)).toBeDefined()
    expect(view.html).not.toContain('Not enough space')
  })

  it('lists a failed catalog download once, on its own catalog line', () => {
    storeMock.downloads = [toDownload(largeModel.id, { errorMessage: 'Disk full', state: 'error' })]

    const view = renderManager()

    expect(getCatalogError(view.tree, largeModel)).toBe('Disk full')
    expect(view.html.match(/Disk full/g)).toHaveLength(1)
  })

  it('shows the message of a failed catalog download without the IPC prefix', () => {
    storeMock.downloads = [
      toDownload(largeModel.id, {
        errorMessage: "Error invoking remote method 'macNative:download': Error: Disk full",
        state: 'error',
      }),
    ]

    const view = renderManager()

    expect(getCatalogError(view.tree, largeModel)).toBe('Disk full')
    expect(view.html).not.toContain('Error invoking remote method')
  })
})

describe('MacNativeModelManager custom download retry', () => {
  it('offers a retry on a failed custom download that was started here, and retries with the same option and repository', async () => {
    await startCustomDownload()
    storeMock.downloads = [toDownload(customModel.id, { errorMessage: 'Not enough space', state: 'error' })]

    expect(getCustomRetryButton(renderManager().tree, customModel.id)).toBeDefined()

    getCustomRetryButton(renderManager().tree, customModel.id)?.props.onClick()
    await flushPromises()

    expect(storeMock.downloadRepoModel).toHaveBeenCalledTimes(2)
    expect(storeMock.downloadRepoModel).toHaveBeenLastCalledWith({ option: customOption, repoId: customRepoId })
  })

  it('shows the message of a rejected retry, without the IPC prefix, in the line at the top of the section', async () => {
    await startCustomDownload()
    storeMock.downloads = [toDownload(customModel.id, { errorMessage: 'Not enough space', state: 'error' })]
    storeMock.downloadRepoModel.mockRejectedValueOnce(
      new Error("Error invoking remote method 'macNative:download': Error: Disk full"),
    )

    getCustomRetryButton(renderManager().tree, customModel.id)?.props.onClick()
    await flushPromises()

    const rejectedView = renderManager()
    expect(getAmberMessages(rejectedView.tree)).toEqual(['Disk full', 'Not enough space'])
    expect(rejectedView.html).not.toContain('Error invoking remote method')
    expect(getCustomRetryButton(rejectedView.tree, customModel.id)).toBeDefined()

    getCustomRetryButton(rejectedView.tree, customModel.id)?.props.onClick()
    await flushPromises()

    expect(getAmberMessages(renderManager().tree)).toEqual(['Not enough space'])
  })

  it('passes a start the main process refused on to the source form and lists nothing for it', async () => {
    const refusedError = new Error('The download could not be started.')
    storeMock.downloadRepoModel.mockRejectedValueOnce(refusedError)
    const sourceForm = renderedTreeUtil.getRequiredElement<SourceFormProps>({
      node: renderManager().tree,
      type: MacNativeModelSourceForm,
    })

    await expect(sourceForm.props.onDownload({ option: customOption, repoId: customRepoId })).rejects.toBe(refusedError)

    const view = renderManager()
    expect(view.html).not.toContain(customModel.id)
    expect(view.html).not.toContain('Retry')
    expect(getAmberMessages(view.tree)).toEqual([])
  })

  it('ticks a custom model by itself once a download started here shows up on disk', async () => {
    await startCustomDownload()

    expect(onChangeMock).not.toHaveBeenCalled()

    storeMock.models = [customModel]
    renderManager()

    expect(onChangeMock).toHaveBeenCalledTimes(1)
    expect(onChangeMock).toHaveBeenLastCalledWith([customModel.id])
  })

  it('keeps ticking the model by itself after a retry', async () => {
    await startCustomDownload()
    storeMock.downloads = [toDownload(customModel.id, { errorMessage: 'Not enough space', state: 'error' })]
    getCustomRetryButton(renderManager().tree, customModel.id)?.props.onClick()
    await flushPromises()

    storeMock.models = [customModel]
    renderManager()

    expect(onChangeMock).toHaveBeenCalledTimes(1)
    expect(onChangeMock).toHaveBeenLastCalledWith([customModel.id])
  })
})

describe('MacNativeModelManager download actions', () => {
  it('asks the store to download the catalog model whose button was clicked', async () => {
    getCatalogButton(renderManager().tree, largeModel).props.onClick()
    await flushPromises()

    expect(storeMock.downloadCatalogModel).toHaveBeenCalledTimes(1)
    expect(storeMock.downloadCatalogModel).toHaveBeenCalledWith({ model: largeModel })
  })

  it('asks the store to retry a catalog model whose download failed', async () => {
    storeMock.downloads = [toDownload(smallModel.id, { errorMessage: 'Disk full', state: 'error' })]

    getCatalogButton(renderManager().tree, smallModel).props.onClick()
    await flushPromises()

    expect(storeMock.downloadCatalogModel).toHaveBeenCalledWith({ model: smallModel })
  })

  it('asks the store to cancel the download of the model in progress', async () => {
    storeMock.downloads = [toDownload(largeModel.id, { state: 'downloading' })]

    getProgressCancel(renderManager().tree, largeModel)()
    await flushPromises()

    expect(storeMock.cancelDownload).toHaveBeenCalledTimes(1)
    expect(storeMock.cancelDownload).toHaveBeenCalledWith({ modelId: largeModel.id })
  })

  it('shows the message of a download that could not start, without the IPC prefix, and offers a retry', async () => {
    storeMock.downloadCatalogModel.mockRejectedValueOnce(
      new Error("Error invoking remote method 'macNative:download': Error: Disk full"),
    )

    getCatalogButton(renderManager().tree, largeModel).props.onClick()
    await flushPromises()

    const view = renderManager()
    expect(getCatalogError(view.tree, largeModel)).toBe('Disk full')
    expect(view.html).not.toContain('Error invoking remote method')
    expect(getCatalogButton(view.tree, largeModel)).toBeDefined()
    expect(getCatalogError(view.tree, smallModel)).toBeUndefined()
  })

  it('prefers its own start failure over an error the main process reported for the same model', async () => {
    storeMock.downloads = [toDownload(largeModel.id, { errorMessage: 'Reported by the main process', state: 'error' })]
    storeMock.downloadCatalogModel.mockRejectedValueOnce(new Error('The download could not be started.'))

    getCatalogButton(renderManager().tree, largeModel).props.onClick()
    await flushPromises()

    expect(getCatalogError(renderManager().tree, largeModel)).toBe('The download could not be started.')
  })

  it('forgets a start failure once a new download starts', async () => {
    storeMock.downloadCatalogModel.mockRejectedValueOnce(new Error('The download could not be started.'))
    getCatalogButton(renderManager().tree, largeModel).props.onClick()
    await flushPromises()

    getCatalogButton(renderManager().tree, largeModel).props.onClick()
    await flushPromises()

    const tree = renderManager().tree
    expect(getCatalogError(tree, largeModel)).toBeUndefined()
    expect(getCatalogButton(tree, largeModel)).toBeDefined()
    expect(storeMock.downloadCatalogModel).toHaveBeenCalledTimes(2)
  })

  it('shows the message of a cancel request that failed, without the IPC prefix', async () => {
    storeMock.downloads = [toDownload(largeModel.id, { state: 'downloading' })]
    storeMock.cancelDownload.mockRejectedValueOnce(
      new Error("Error invoking remote method 'macNative:cancelDownload': Error: Engine busy"),
    )

    getProgressCancel(renderManager().tree, largeModel)()
    await flushPromises()

    expect(renderManager().html).toContain('>Engine busy</p>')
    expect(renderManager().html).not.toContain('Error invoking remote method')
  })

  it('hands a model chosen in the source form to the store with its repository', async () => {
    await startCustomDownload()

    expect(storeMock.downloadRepoModel).toHaveBeenCalledTimes(1)
    expect(storeMock.downloadRepoModel).toHaveBeenCalledWith({ option: customOption, repoId: customRepoId })
  })
})

describe('MacNativeModelManager allow list', () => {
  it('adds a ticked model to the allow list and drops an unticked one', () => {
    storeMock.models = [toOnDiskModel(largeModel)]

    getRow(renderManager().tree, largeModel.id)?.props.onToggle()
    expect(onChangeMock).toHaveBeenLastCalledWith([largeModel.id])

    getRow(renderManager({ allowedModels: [largeModel.id, 'other'] }).tree, largeModel.id)?.props.onToggle()
    expect(onChangeMock).toHaveBeenLastCalledWith(['other'])
  })

  it('ticks a model by itself once a download it started shows up on disk', async () => {
    getCatalogButton(renderManager().tree, largeModel).props.onClick()
    await flushPromises()

    expect(onChangeMock).not.toHaveBeenCalled()

    storeMock.models = [toOnDiskModel(largeModel)]
    renderManager()
    expect(onChangeMock).toHaveBeenCalledTimes(1)
    expect(onChangeMock).toHaveBeenLastCalledWith([largeModel.id])

    renderManager({ allowedModels: [largeModel.id] })
    renderManager({ allowedModels: [largeModel.id] })
    expect(onChangeMock).toHaveBeenCalledTimes(1)
  })

  it('does not tick a model again once the user unticks it afterwards', async () => {
    getCatalogButton(renderManager().tree, largeModel).props.onClick()
    await flushPromises()
    storeMock.models = [toOnDiskModel(largeModel)]
    renderManager()

    getRow(renderManager({ allowedModels: [largeModel.id] }).tree, largeModel.id)?.props.onToggle()
    renderManager({ allowedModels: [] })

    expect(onChangeMock).toHaveBeenCalledTimes(2)
    expect(onChangeMock).toHaveBeenNthCalledWith(1, [largeModel.id])
    expect(onChangeMock).toHaveBeenNthCalledWith(2, [])
  })
})

describe('MacNativeModelManager remove action', () => {
  const allowedModels = [largeModel.id, 'other']

  it('asks for confirmation before removing a model, then removes it and unticks it', async () => {
    storeMock.models = [toOnDiskModel(largeModel)]

    getRow(renderManager({ allowedModels }).tree, largeModel.id)?.props.onRemove()

    const view = renderManager({ allowedModels })
    const dialog = getConfirmDialog(view.tree)
    expect(dialog?.props).toMatchObject({
      confirmLabel: 'Remove',
      message:
        'The model "Gemma 4 12B (QAT 4-bit)" is deleted from this Mac and stops being available. This cannot be undone.',
      title: 'Remove "Gemma 4 12B (QAT 4-bit)"?',
    })
    expect(view.html).toContain('This cannot be undone.')
    expect(storeMock.removeModel).not.toHaveBeenCalled()

    dialog?.props.onConfirm()
    await flushPromises()

    expect(storeMock.removeModel).toHaveBeenCalledTimes(1)
    expect(storeMock.removeModel).toHaveBeenCalledWith({ modelId: largeModel.id })
    expect(onChangeMock).toHaveBeenLastCalledWith(['other'])
    expect(getConfirmDialog(renderManager({ allowedModels }).tree)).toBeUndefined()
  })

  it('keeps the model when the removal is cancelled', () => {
    storeMock.models = [toOnDiskModel(largeModel)]
    getRow(renderManager({ allowedModels }).tree, largeModel.id)?.props.onRemove()

    getConfirmDialog(renderManager({ allowedModels }).tree)?.props.onCancel()

    expect(getConfirmDialog(renderManager({ allowedModels }).tree)).toBeUndefined()
    expect(storeMock.removeModel).not.toHaveBeenCalled()
    expect(onChangeMock).not.toHaveBeenCalled()
  })

  it('shows the message of a removal that failed, without the IPC prefix', async () => {
    storeMock.models = [toOnDiskModel(largeModel)]
    storeMock.removeModel.mockRejectedValueOnce(
      new Error("Error invoking remote method 'macNative:remove': Error: File is busy"),
    )
    getRow(renderManager({ allowedModels }).tree, largeModel.id)?.props.onRemove()

    getConfirmDialog(renderManager({ allowedModels }).tree)?.props.onConfirm()
    await flushPromises()

    expect(renderManager({ allowedModels }).html).toContain('>File is busy</p>')
    expect(renderManager({ allowedModels }).html).not.toContain('Error invoking remote method')
    expect(onChangeMock).not.toHaveBeenCalled()
  })
})
