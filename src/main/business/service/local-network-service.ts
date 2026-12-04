import { singletonPattern } from '@beecode/msh-util/singleton/pattern'
import { createSocket } from 'node:dgram'
import { type NetworkInterfaceInfo, networkInterfaces } from 'node:os'

import { constant } from '#src/main/util/constants'
import { logger } from '#src/main/util/logger'

interface ProbeTarget {
  address: string
  family: 'udp4' | 'udp6'
}

interface InterfaceAddress {
  info: NetworkInterfaceInfo
  name: string
}

export class LocalNetworkService {
  async requestPermissionOnLaunch(): Promise<void> {
    if (process.platform !== 'darwin') {
      return
    }
    const targets = [...this._linkLocalTargets(), ...this._broadcastTargets()]
    const results = await Promise.allSettled(
      targets.map((target) => {
        return this._probeTarget({ target })
      }),
    )
    const rejectedCount = results.filter((result) => {
      return result.status === 'rejected'
    }).length
    if (rejectedCount > 0) {
      logger().warn(`Local network probe: ${String(rejectedCount)} of ${String(targets.length)} probes failed`)

      return
    }
    logger().info(`Local network probe finished (${String(targets.length)} target(s))`)
  }

  protected _probeTarget(params: { target: ProbeTarget }): Promise<void> {
    const { target } = params
    const { probePort, probeTimeoutMs } = constant().localNetwork
    const socket = createSocket(target.family)

    return new Promise((resolve) => {
      const closeQuietly = (): void => {
        try {
          socket.close()
        } catch {
          return undefined
        }

        return undefined
      }
      const timeout = setTimeout(() => {
        closeQuietly()
        resolve()
      }, probeTimeoutMs)
      socket.on('error', () => {
        clearTimeout(timeout)
        closeQuietly()
        resolve()
      })
      socket.on('connect', () => {
        socket.send('', () => {
          clearTimeout(timeout)
          closeQuietly()
          resolve()
        })
      })
      if (target.family === 'udp4') {
        socket.setBroadcast(true)
      }
      socket.connect(probePort, target.address)
    })
  }

  protected _linkLocalTargets(): ProbeTarget[] {
    return this._interfaceAddresses()
      .filter(({ info }) => {
        return info.family === 'IPv6' && info.address.startsWith('fe80:')
      })
      .map(({ info, name }) => {
        return { address: `${info.address}%${name}`, family: 'udp6' as const }
      })
  }

  protected _broadcastTargets(): ProbeTarget[] {
    return this._interfaceAddresses()
      .filter(({ info }) => {
        return info.family === 'IPv4' && !info.internal
      })
      .map(({ info }) => {
        return { address: this._broadcastAddress({ info }), family: 'udp4' as const }
      })
  }

  protected _broadcastAddress(params: { info: NetworkInterfaceInfo }): string {
    const { info } = params
    const addressParts = info.address.split('.').map((part) => {
      return Number(part)
    })
    const netmaskParts = info.netmask.split('.').map((part) => {
      return Number(part)
    })

    return addressParts
      .map((addressPart, index) => {
        return String(addressPart | (~netmaskParts[index] & 0xff))
      })
      .join('.')
  }

  protected _interfaceAddresses(): InterfaceAddress[] {
    return Object.entries(networkInterfaces()).flatMap(([name, infos]) => {
      return (infos ?? []).map((info) => {
        return { info, name }
      })
    })
  }
}

export const localNetworkServiceSingleton = singletonPattern(() => {
  return new LocalNetworkService()
})
