/**
 * 借用 Loopback 的原生 RSD 隧道。
 *
 * 預設**不啟動**任何 VPN：使用者常駐著外部的本機反射，這裡只 attach 句柄。
 * 只有在明確要它開的時候，才叫 Loopback 走一次 ensureTunnel。
 */

export type RSDTunnel = NonNullable<
  Awaited<ReturnType<typeof VPN.localDevVPN.attachRSDTunnel>>
>

export interface TunnelOptions {
  /**
   * 現成隧道不能用時，是否請 Loopback 走一次 ensureTunnel。
   *
   * 它會不會拉起 Scripting 的 VPN，取決於 Loopback 自己的設定：
   * 「代理工具提供」不碰 VPN，「Scripting 自身」才會。
   */
  startTunnel?: boolean
  timeout?: number
}

/** 由這裡請 Loopback 開的隧道；用完要請它放掉，別人開的不碰。 */
const openedByLoopback = new WeakSet<RSDTunnel>()

const LOOPBACK_IMPORT_URL =
  "scripting://import_scripts?urls=%5B%22https:%5C/%5C/github.com%5C/ScriptingApp%5C/scripts%5C/tree%5C/main%5C/Loopback%22%5D"

async function askLoopback(): Promise<void> {
  let state: { status: string; ready?: boolean; message?: string }
  try {
    state = await ScriptSession.call({
      name: "Loopback",
      message: { command: "ensureTunnel" },
      timeout: 180000,
    })
  } catch (problem) {
    if ((problem as { code?: string })?.code !== "SCRIPT_SESSION_SCRIPT_NOT_FOUND") throw problem
    await Safari.openURL(LOOPBACK_IMPORT_URL)
    throw new Error("需要 Loopback 腳本，已開啟匯入頁；裝好並配對後再試一次")
  }
  if (state.status !== "tunnel_open" || state.ready !== true) {
    throw new Error(state.message ?? `Loopback 未就緒：${state.status}`)
  }
}

async function tryAttach(): Promise<RSDTunnel | null> {
  try {
    return await VPN.localDevVPN.attachRSDTunnel()
  } catch {
    // 沒有 ready 的隧道時這個呼叫是「丟錯」而不是回 null。
    return null
  }
}

async function usable(tunnel: RSDTunnel): Promise<boolean> {
  try {
    await tunnel.listServices({ refresh: true })
    return true
  } catch {
    return false
  }
}

export async function attachTunnel(options: TunnelOptions = {}): Promise<RSDTunnel> {
  const startTunnel = options.startTunnel ?? true

  const direct = await tryAttach()
  if (direct) {
    if (await usable(direct)) return direct
    await direct.close().catch(() => undefined)
  }

  if (!startTunnel) {
    throw new Error("沒有可用的 RSD 隧道（外部反射沒開，或 Loopback 未就緒）")
  }

  await askLoopback()
  const tunnel = await tryAttach()
  if (!tunnel) throw new Error("Loopback 說好了，但 attach 不到隧道")
  openedByLoopback.add(tunnel)
  return tunnel
}

/** 關掉自己的句柄；隧道若是這次請 Loopback 開的，也請它放掉（VPN 本身不動）。 */
export async function releaseTunnel(tunnel: RSDTunnel): Promise<void> {
  await tunnel.close().catch(() => undefined)
  if (!openedByLoopback.has(tunnel)) return
  openedByLoopback.delete(tunnel)
  await ScriptSession.call({
    name: "Loopback",
    message: { command: "releaseTunnel" },
    timeout: 10000,
  }).catch(problem => console.log(`Loopback 放不掉隧道：${String(problem)}`))
}
