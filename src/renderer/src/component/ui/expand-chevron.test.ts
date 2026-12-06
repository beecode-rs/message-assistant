// Supplements: no expand-chevron.contract.yaml exists on purpose: ExpandChevron is a React
// component, which contract yaml cannot render. Covered here through a static render: the chevron
// is the one direction standard in the app for anything that expands, pointing right while
// collapsed and down once expanded, turning smoothly in both states and taking the size it is
// given.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { ExpandChevron } from '#src/renderer/src/component/ui/expand-chevron'

const renderChevron = (isExpanded: boolean, size = 16): string => {
  return renderToStaticMarkup(createElement(ExpandChevron, { isExpanded, size }))
}

const listTurnClasses = (html: string): string[] => {
  const className = /class="([^"]*)"/.exec(html)?.[1] ?? ''

  return className.split(' ').filter((name) => {
    return /^-?rotate-\d+$/.test(name)
  })
}

describe('ExpandChevron', () => {
  it('points right while collapsed', () => {
    expect(listTurnClasses(renderChevron(false))).toEqual(['-rotate-90'])
  })

  it('points down once expanded, the way the icon points by itself', () => {
    expect(listTurnClasses(renderChevron(true))).toEqual([])
  })

  it('turns smoothly in both states and takes the size it is given', () => {
    expect(renderChevron(false)).toContain('transition-transform')
    expect(renderChevron(true)).toContain('transition-transform')
    expect(renderChevron(true, 14)).toContain('height="14"')
    expect(renderChevron(true, 14)).toContain('width="14"')
  })
})
