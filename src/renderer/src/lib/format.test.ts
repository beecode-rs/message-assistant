// Supplements: no format.contract.yaml exists on purpose: the Format constructor reads
// `navigator.platform`, so the state a constructor term asserts differs between a Mac and the CI
// runner. Covered here: how a duration in milliseconds is written for the response time in the
// popups, whole milliseconds under a second, one decimal of a second up to a minute, and minutes
// and seconds from a minute on. The value is rounded before its unit is chosen, so nothing ever
// rounds up into "60.0 s" or "1 m 60 s".
import { describe, expect, it } from 'vitest'

import { Format } from '#src/renderer/src/lib/format'

const cases: [number, string][] = [
  [0, '0 ms'],
  [1, '1 ms'],
  [842, '842 ms'],
  [949, '949 ms'],
  [950, '1.0 s'],
  [3400, '3.4 s'],
  [12530, '12.5 s'],
  [59940, '59.9 s'],
  [59950, '1 m 00 s'],
  [119960, '2 m 00 s'],
  [125300, '2 m 05 s'],
  [600000, '10 m 00 s'],
]

describe('Format.formatDurationMs', () => {
  it.each(cases)('writes %i ms as "%s"', (durationMs, expected) => {
    expect(new Format().formatDurationMs(durationMs)).toBe(expected)
  })
})
