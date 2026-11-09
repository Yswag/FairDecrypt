/**
 * 把簽好的 IPA 裝到這台裝置：Loopback 的原生 tunnel → AFC 上傳 → installation_proxy。
 *
 * 完全不碰配對資料：tunnel 由 Loopback 持有，這裡只是借用一個句柄。
 */

const AFC_SERVICE = "com.apple.afc.shim.remote"
const INSTALL_SERVICE = "com.apple.mobile.installation_proxy.shim.remote"

import { attachTunnel, releaseTunnel } from "./tunnel"

export interface InstallOptions {
  ipaPath: string
  /** 上傳進度的百分比（0–100）。 */
  onUpload?: (percent: number) => void
  /** 安裝階段的一行狀態。 */
  onStatus?: (line: string) => void
  /** 單一操作的等待上限。 */
  timeout?: number
  /** 沒有現成隧道時，是否讓 Loopback 拉起 VPN（預設 false：不碰使用者的反射）。 */
  startTunnel?: boolean
}

export interface InstallResult {
  installed: boolean
  message: string
}

type RSDSession = Awaited<ReturnType<typeof DeviceServices.openRSDSession>>

/** 上傳的 IPA 有幾百 MB；裝完、被拒或上傳一半都清掉。已經不在就算了。 */
async function removeStaged(session: RSDSession, remotePath: string, timeout: number): Promise<void> {
  try {
    const afcSession = await session.openService({ serviceName: AFC_SERVICE, timeout })
    try {
      const afc = await afcSession.connection.openAFC({ timeout })
      try {
        await afc.stat(remotePath)
      } catch {
        await afc.close()
        console.log(`staging 已不在：${remotePath}`)
        return
      }
      await afc.remove(remotePath)
      await afc.close()
      console.log(`staging 已刪除：${remotePath}`)
    } finally {
      await afcSession.close()
    }
  } catch (problem) {
    console.log(`staging 清不掉：${String(problem)}`)
  }
}

export async function installIPA(options: InstallOptions): Promise<InstallResult> {
  const timeout = options.timeout ?? 60000
  const remotePath = `/PublicStaging/${options.ipaPath.slice(options.ipaPath.lastIndexOf("/") + 1)}`

  const tunnel = await attachTunnel({ startTunnel: options.startTunnel })

  const session = await DeviceServices.openRSDSession(tunnel)
  try {
    // 1. 上傳
    const afcSession = await session.openService({ serviceName: AFC_SERVICE, timeout })
    try {
      const afc = await afcSession.connection.openAFC({ timeout })
      try {
        const task = afc.upload({
          localPath: options.ipaPath,
          remotePath,
          onProgress: progress => {
            if (progress.totalBytes > 0) {
              options.onUpload?.(Math.floor((progress.bytesTransferred / progress.totalBytes) * 100))
            }
          },
        })
        const result = await task.result
        options.onStatus?.(`上傳完成 ${result.bytesTransferred} bytes（${result.seconds.toFixed(1)}s）`)
      } finally {
        await afc.close()
      }
    } finally {
      await afcSession.close()
    }

    // 2. 安裝
    const installSession = await session.openService({ serviceName: INSTALL_SERVICE, timeout })
    try {
      const connection = installSession.connection
      await connection.writePlist({
        Command: "Install",
        PackagePath: remotePath,
        ClientOptions: { PackageType: "Developer" },
      })

      const deadline = Date.now() + Math.max(timeout, 180000)
      while (Date.now() < deadline) {
        const message = (await connection.readPlist({ timeout })) as Record<string, any> | null
        if (!message) break

        const status = String(message.Status ?? "")
        if (status === "Complete") {
          return { installed: true, message: "已安裝" }
        }
        if (message.Error || status === "Error") {
          const description = String(message.ErrorDescription ?? message.Error ?? "未知錯誤")
          throw new Error(`安裝被拒絕：${description}`)
        }
        const percent = typeof message.PercentComplete === "number" ? message.PercentComplete : undefined
        options.onStatus?.(percent === undefined ? status : `${status} ${percent}%`)
      }
      return { installed: false, message: "等到逾時，沒有收到 Complete" }
    } finally {
      await installSession.close()
    }
  } finally {
    await removeStaged(session, remotePath, timeout)
    await session.close()
    await releaseTunnel(tunnel)
  }
}
