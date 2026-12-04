export function hasShortcutConflict(params: { accelerators: string[]; value: string }): boolean {
  const { accelerators, value } = params
  if (value === '') {
    return false
  }

  const sameCount = accelerators.filter((accel) => {
    return accel === value
  }).length

  return sameCount > 1
}
