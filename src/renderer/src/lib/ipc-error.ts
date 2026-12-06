const IPC_ERROR_PREFIX_REGEX = /^Error invoking remote method '[^']*': (Error: )?/

export const ipcError = {
  getMessage(params: { error: unknown }): string {
    if (params.error instanceof Error) {
      return params.error.message.replace(IPC_ERROR_PREFIX_REGEX, '')
    }
    if (typeof params.error === 'string') {
      return params.error.replace(IPC_ERROR_PREFIX_REGEX, '')
    }

    return String(params.error)
  },
}
