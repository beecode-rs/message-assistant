import { singletonPattern } from '@beecode/msh-util/singleton/pattern'
import type { DependencyList, Dispatch, EffectCallback, MutableRefObject, ReactNode, SetStateAction } from 'react'
import { jsx } from 'react/jsx-runtime'
import { renderToStaticMarkup } from 'react-dom/server'

type EffectCell = { deps: DependencyList | undefined; effect: EffectCallback }

type RenderedTree = { html: string; tree: ReactNode }

type StateCell = { value: unknown }

const isCallable = (value: unknown): value is (...args: unknown[]) => unknown => {
  return typeof value === 'function'
}

export class ReactSsrHarness {
  protected _effectCells: (EffectCell | undefined)[] = []

  protected _effectCleanups: (() => void)[] = []

  protected _effectCursor = 0

  protected _isEffectFlushActive = false

  protected _isStateWrittenByEffect = false

  protected _pendingEffects: EffectCallback[] = []

  protected readonly _remainingRenderPasses = 5

  protected _stateCells: (StateCell | undefined)[] = []

  protected _stateCursor = 0

  useEffect = (effect: EffectCallback, deps?: DependencyList): void => {
    const index = this._effectCursor
    this._effectCursor += 1
    const previousCell = this._effectCells[index]
    if (this._areDepsEqual({ next: deps, previous: previousCell?.deps })) {
      return
    }

    this._effectCells[index] = { deps, effect }
    this._pendingEffects.push(effect)
  }

  useRef = <Value>(initialValue: Value): MutableRefObject<Value> => {
    const index = this._stateCursor
    this._stateCursor += 1
    const cell = this._resolveStateCell({ index, initialState: { current: initialValue } })

    return cell.value as MutableRefObject<Value>
  }

  useState = <State>(initialState?: State | (() => State)): [State, Dispatch<SetStateAction<State>>] => {
    const index = this._stateCursor
    this._stateCursor += 1
    const cell = this._resolveStateCell({ index, initialState })
    const setState: Dispatch<SetStateAction<State>> = (next) => {
      const previousValue = cell.value
      cell.value = this._resolveNextState({ next, previous: previousValue })
      if (this._isEffectFlushActive && !Object.is(cell.value, previousValue)) {
        this._isStateWrittenByEffect = true
      }
    }

    return [cell.value as State, setState]
  }

  render<Props extends object>(params: { component: (props: Props) => ReactNode; props: Props }): RenderedTree {
    return this._renderUntilSettled({ ...params, remainingPasses: this._remainingRenderPasses })
  }

  reset(): void {
    this._effectCleanups = []
    this._effectCells = []
    this._effectCursor = 0
    this._isEffectFlushActive = false
    this._isStateWrittenByEffect = false
    this._pendingEffects = []
    this._stateCells = []
    this._stateCursor = 0
  }

  unmount(): void {
    this._effectCleanups.forEach((cleanup) => {
      cleanup()
    })
    this._effectCleanups = []
  }

  async toTrackedReact(params: {
    importOriginal: <Module>(mod: string) => Promise<Module>
  }): Promise<typeof import('react')> {
    const actual = await params.importOriginal<typeof import('react')>('react')

    return { ...actual, useEffect: this.useEffect, useRef: this.useRef, useState: this.useState }
  }

  protected _areDepsEqual(params: { next: DependencyList | undefined; previous: DependencyList | undefined }): boolean {
    const { next, previous } = params
    if (next === undefined || previous === undefined) {
      return false
    }
    if (next.length !== previous.length) {
      return false
    }

    return next.every((dep, index) => {
      return Object.is(dep, previous[index])
    })
  }

  protected _flushEffects(): void {
    this._isEffectFlushActive = true
    this._isStateWrittenByEffect = false
    try {
      this._pendingEffects.forEach((effect) => {
        const cleanup = effect()
        if (typeof cleanup === 'function') {
          this._effectCleanups.push(cleanup)
        }
      })
    } finally {
      this._isEffectFlushActive = false
    }
  }

  protected _renderOnce<Props extends object>(params: {
    component: (props: Props) => ReactNode
    props: Props
  }): RenderedTree {
    const { component, props } = params
    const capture: { tree: ReactNode } = { tree: null }
    const probe = (): ReactNode => {
      capture.tree = component(props)

      return capture.tree
    }
    this._effectCursor = 0
    this._pendingEffects = []
    this._stateCursor = 0
    const html = renderToStaticMarkup(jsx(probe, {}))
    this._flushEffects()

    return { html, tree: capture.tree }
  }

  protected _renderUntilSettled<Props extends object>(params: {
    component: (props: Props) => ReactNode
    props: Props
    remainingPasses: number
  }): RenderedTree {
    const renderedTree = this._renderOnce({ component: params.component, props: params.props })
    if (!this._isStateWrittenByEffect || params.remainingPasses === 0) {
      return renderedTree
    }

    return this._renderUntilSettled({
      component: params.component,
      props: params.props,
      remainingPasses: params.remainingPasses - 1,
    })
  }

  protected _resolveNextState(params: { next: unknown; previous: unknown }): unknown {
    const { next, previous } = params
    if (isCallable(next)) {
      return next(previous)
    }

    return next
  }

  protected _resolveStateCell<State>(params: { index: number; initialState: State | (() => State) }): StateCell {
    const { index, initialState } = params
    const existingCell = this._stateCells[index]
    if (existingCell !== undefined) {
      return existingCell
    }
    const cell: StateCell = { value: this._resolveInitialState({ initialState }) }
    this._stateCells[index] = cell

    return cell
  }

  protected _resolveInitialState<State>(params: { initialState: State | (() => State) }): State {
    const { initialState } = params
    if (isCallable(initialState)) {
      return initialState()
    }

    return initialState
  }
}

export const reactSsrHarnessSingleton = singletonPattern(() => {
  return new ReactSsrHarness()
})
