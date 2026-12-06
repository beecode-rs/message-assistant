import type { ReactNode } from 'react'

export type RenderedElement<Props extends object = Record<string, unknown>> = {
  props: Props
  type: unknown
}

export type RenderedNode = ReactNode | RenderedElement

type ElementLike = { props: unknown; type: unknown }

const toElementLike = (node: RenderedNode): ElementLike | undefined => {
  if (typeof node !== 'object' || node === null || !('type' in node) || !('props' in node)) {
    return undefined
  }

  return node as ElementLike
}

export const renderedTreeUtil = {
  findElement<Props extends object = Record<string, unknown>>(params: {
    node: RenderedNode
    type: unknown
  }): RenderedElement<Props> | undefined {
    return this.listElements({ node: params.node }).find((candidate) => {
      return candidate.type === params.type
    }) as RenderedElement<Props> | undefined
  },

  getRequiredElement<Props extends object = Record<string, unknown>>(params: {
    node: RenderedNode
    type: unknown
  }): RenderedElement<Props> {
    const element = this.findElement<Props>(params)
    if (element === undefined) {
      throw new Error(`No element of type "${String(params.type)}" was rendered`)
    }

    return element
  },

  listElements(params: { node: RenderedNode }): RenderedElement[] {
    const { node } = params
    if (Array.isArray(node)) {
      return (node as ReactNode[]).flatMap((child) => {
        return this.listElements({ node: child })
      })
    }
    const element = toElementLike(node)
    if (element === undefined) {
      return []
    }
    const props = element.props as Record<string, unknown>
    const children = this.listElements({ node: props.children as RenderedNode | undefined })
    const renderedElement: RenderedElement = { props, type: element.type }

    return [renderedElement, ...children]
  },
}
