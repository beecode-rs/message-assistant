import net from 'node:net'

import { constant } from '#src/main/util/constants'

export class LlamaCppPortUtil {
  async resolveFreePort(): Promise<number> {
    const server = net.createServer()
    const port = await this._listen({ server })
    await this._close({ server })

    return port
  }

  protected _close(params: { server: net.Server }): Promise<void> {
    const { server } = params

    return new Promise((resolve, reject) => {
      server.close((error) => {
        if (error) {
          reject(error)

          return
        }
        resolve()
      })
    })
  }

  protected _listen(params: { server: net.Server }): Promise<number> {
    const { server } = params

    return new Promise((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, constant().macNativeLlm.host, () => {
        const address = server.address()
        if (address === null || typeof address === 'string') {
          reject(new Error('The local port check returned no port.'))

          return
        }
        resolve(address.port)
      })
    })
  }
}
