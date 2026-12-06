// Supplements: no llama-cpp-port-util.contract.yaml exists on purpose. LlamaCppPortUtil imports
// `#src/main/util/constants`, which reads `app.isPackaged` from `electron` while the module loads,
// and the contract runner imports its subject through Node's native loader, which cannot resolve the
// extensionless `#src/*` runtime imports. Covered here mostly against the real `net` module, with
// throwaway listeners on 127.0.0.1: the port it hands back is a real port that is free again once
// the check is over, the check asks the operating system for any port on the local engine host, and
// a check that cannot listen, or that comes back without a port, rejects.
import { once } from 'node:events'
import net from 'node:net'
import type { AddressInfo } from 'node:net'
import { EventEmitter } from 'node:stream'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { LlamaCppPortUtil } from '#src/main/lib/llama-cpp/llama-cpp-port-util'

vi.mock('electron', () => ({
  app: {
    getAppPath: (): string => '/tmp/message-assistant-test',
    getPath: (): string => '/tmp/message-assistant-test',
    isPackaged: false,
  },
}))

const close = async (server: net.Server): Promise<void> => {
  await new Promise<void>((resolve) => {
    server.close(() => {
      resolve()
    })
  })
}

const listenOn = async (port: number): Promise<net.Server> => {
  const server = net.createServer()
  server.listen(port, '127.0.0.1')
  await once(server, 'listening')

  return server
}

describe('LlamaCppPortUtil', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('hands back a port that is free again once the check is over', async () => {
    const port = await new LlamaCppPortUtil().resolveFreePort()

    expect(port).toBeGreaterThan(0)
    expect(port).toBeLessThan(65536)

    const server = await listenOn(port)
    expect((server.address() as AddressInfo).port).toBe(port)
    await close(server)
  })

  it('asks the operating system for any port on the local engine host', async () => {
    const createServer = net.createServer
    const created: net.Server[] = []
    vi.spyOn(net, 'createServer').mockImplementation(() => {
      const server = createServer()
      vi.spyOn(server, 'listen')
      created.push(server)

      return server
    })

    await new LlamaCppPortUtil().resolveFreePort()

    expect(created[0]?.listen).toHaveBeenCalledWith(0, '127.0.0.1', expect.any(Function))
  })

  it('rejects when the port check cannot listen', async () => {
    const failing = new EventEmitter() as unknown as net.Server
    Object.assign(failing, {
      listen: (): undefined => undefined,
    })
    vi.spyOn(net, 'createServer').mockReturnValue(failing)

    const pending = new LlamaCppPortUtil().resolveFreePort()
    failing.emit('error', new Error('listen EACCES'))

    await expect(pending).rejects.toThrow('listen EACCES')
  })

  it('rejects when the port check comes back without a port', async () => {
    const odd = new EventEmitter() as unknown as net.Server
    Object.assign(odd, {
      address: (): null => {
        return null
      },
      listen: (_port: number, _host: string, onListening: () => void): void => {
        onListening()
      },
    })
    vi.spyOn(net, 'createServer').mockReturnValue(odd)

    await expect(new LlamaCppPortUtil().resolveFreePort()).rejects.toThrow('The local port check returned no port.')
  })
})
