import { attachTunnel, type TunnelOptions } from "./tunnel"

/**
 * 讀另一個 App 的容器：house_arrest 只能指定一個 scope（Documents 或整個容器），
 * vend 完同一條連線就是 AFC，所以「先送 plist、再 openAFC」。
 */

const HOUSE_ARREST_SERVICE = "com.apple.mobile.house_arrest.shim.remote"

export type ContainerScope = "documents" | "container"

export interface ContainerOptions extends TunnelOptions {
  bundleId: string
  scope?: ContainerScope
  timeout?: number
}

export async function withAppContainer<T>(
  options: ContainerOptions,
  body: (afc: DeviceServices.AFCClient) => Promise<T>
): Promise<T> {
  const timeout = options.timeout ?? 30000
  const tunnel = await attachTunnel(options)
  const session = await DeviceServices.openRSDSession(tunnel)
  try {
    const service = await session.openService({
      serviceName: HOUSE_ARREST_SERVICE,
      timeout,
    })
    try {
      await service.connection.writePlist({
        Command: options.scope === "container" ? "VendContainer" : "VendDocuments",
        Identifier: options.bundleId,
      })
      const reply = (await service.connection.readPlist({ timeout })) as Record<string, any> | null
      if (reply === null) throw new Error("house_arrest 沒有回覆")
      if (typeof reply.Error === "string") {
        throw new Error(`house_arrest 拒絕：${reply.Error}`)
      }

      const afc = await service.connection.openAFC({ timeout })
      try {
        return await body(afc)
      } finally {
        await afc.close()
      }
    } finally {
      await service.close()
    }
  } finally {
    await session.close()
    await tunnel.close()
  }
}

/** 把容器裡的一個檔案抓到本機，回傳新的路徑。 */
export async function downloadFromContainer(
  options: ContainerOptions,
  remotePath: string,
  localPath: string
): Promise<string> {
  if (FileManager.existsSync(localPath)) FileManager.removeSync(localPath)
  return withAppContainer(options, async afc => {
    const task = afc.download({ localPath, remotePath })
    await task.result
    return localPath
  })
}
