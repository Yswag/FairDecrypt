import type { Bytes } from "./util"
import { asDict, nextFrame, parsePlist } from "./util"
import { OPAQUE_PAYLOAD, signBundle } from "./sign"
import type { ProvisioningProfile } from "./sign"
import type { RsaPrivateKey } from "./sign"

/**
 * 把「CI 編好的 helper」＋「要解的 App」＋「簽名身分」組成一支可安裝的 IPA。
 *
 * 關鍵順序：payload 必須在簽名**之前**放進 bundle，這樣信封才會蓋到它；
 * 但 payload 裡的 Mach-O 不能重簽（Apple 的簽章一改，FairPlay 就解不開）。
 */

export interface PackOptions {
  /** CI 產出的 FairDecryptHelper.zip */
  helperZip: string
  /** 要解的 App（App Store 下載物，含 SC_Info） */
  payloadIPA: string
  /** helper 的 bundle id，必須等於描述檔綁定的 App ID */
  identifier: string
  /** 不給就簽名；給 `false` 表示只打包，留給外部簽章器（SideStore 等）。 */
  sign?: boolean
  profile?: ProvisioningProfile
  certificate?: Bytes
  /** 簽名證書的鏈（描述檔裡除了自己那張以外的 DER）。 */
  chain?: Bytes[]
  privateKey?: RsaPrivateKey
  /** 產出的 .ipa 路徑 */
  outputPath: string
  workDirectory?: string
  log?: (line: string) => void
  /** 進入下一個階段前呼叫，給畫面更新狀態。 */
  onStage?: (stage: PackStage) => void
}

export type PackStage = "unpack" | "embed" | "sign" | "zip"

export interface PackResult {
  ipaPath: string
  helperAppName: string
  payloadAppName: string
  nested: number
  resources: number
}

/** `SC_Info` 只會帶主執行緒的 sinf；其餘二進位的要靠 SinfReplicationPaths 在安裝時複製。 */
export function replicateSinfs(appPath: string): number {
  const manifestPath = `${appPath}/SC_Info/Manifest.plist`
  if (!FileManager.existsSync(manifestPath)) return 0

  const manifest = asDict(parsePlist(readBytes(manifestPath)))
  const targets = (manifest.SinfReplicationPaths ?? []) as string[]
  const sources = (manifest.SinfPaths ?? []) as string[]
  if (sources.length === 0 || targets.length === 0) return 0

  const sinfPath = `${appPath}/${sources[0]}`
  let copied = 0
  for (const relative of targets) {
    const destination = `${appPath}/${relative}`
    const directory = destination.slice(0, destination.lastIndexOf("/"))
    FileManager.createDirectorySync(directory, true)
    FileManager.writeAsDataSync(destination, FileManager.readAsDataSync(sinfPath))
    copied += 1
  }
  return copied
}

function readBytes(path: string): Bytes {
  const raw: any = FileManager.readAsBytesSync(path)
  return raw instanceof Uint8Array ? raw : new Uint8Array(raw)
}

function say(options: PackOptions, line: string): void {
  options.log?.(line)
}

function findApp(root: string): string {
  const payloadRoot = `${root}/Payload`
  if (!FileManager.existsSync(payloadRoot)) {
    throw new Error(`zip 裡沒有 Payload/：${root}`)
  }
  const names = FileManager.readDirectorySync(payloadRoot)
  const app = names.find(name => name.endsWith(".app"))
  if (!app) throw new Error(`Payload/ 裡沒有 .app：${root}`)
  return app
}

async function enter(options: PackOptions, stage: PackStage): Promise<void> {
  options.onStage?.(stage)
  await nextFrame()
}

/** 工作目錄會是 payload 的兩倍大，成功或失敗都當場清掉。 */
export async function buildHelper(options: PackOptions): Promise<PackResult> {
  const work = options.workDirectory ?? `${FileManager.temporaryDirectory}/fairdecrypt-build`

  await enter(options, "unpack")
  if (FileManager.existsSync(work)) await FileManager.remove(work)
  FileManager.createDirectorySync(work, true)
  try {
    return await assemble(options, work)
  } finally {
    if (FileManager.existsSync(work)) await FileManager.remove(work)
  }
}

async function assemble(options: PackOptions, work: string): Promise<PackResult> {
  const started = Date.now()
  say(options, `work: ${work}`)

  const helperRoot = `${work}/helper`
  const payloadRoot = `${work}/payload`
  FileManager.createDirectorySync(helperRoot, true)
  FileManager.createDirectorySync(payloadRoot, true)

  await FileManager.unzip(options.helperZip, helperRoot)
  say(options, `helper 解開：${Date.now() - started} ms`)

  await FileManager.unzip(options.payloadIPA, payloadRoot)
  say(options, `payload 解開：${Date.now() - started} ms`)

  const helperAppName = findApp(helperRoot)
  const payloadAppName = findApp(payloadRoot)
  const helperApp = `${helperRoot}/Payload/${helperAppName}`
  const payloadApp = `${payloadRoot}/Payload/${payloadAppName}`

  await enter(options, "embed")
  const embedded = `${helperApp}/${OPAQUE_PAYLOAD}`
  FileManager.createDirectorySync(embedded, true)
  // payload 一定要是簽名涵蓋範圍內的實體 .app；解壓到 tmp 的檔案不在信封內，
  // mremap_encrypted 會直接拒絕。
  await FileManager.copyFile(payloadApp, `${embedded}/${payloadAppName}`)
  const sinfs = replicateSinfs(`${embedded}/${payloadAppName}`)
  say(options, `payload 已內嵌：${payloadAppName}（sinf ×${sinfs}，${Date.now() - started} ms）`)

  let signed: ReturnType<typeof signBundle> | null = null
  if (options.sign === false) {
    say(options, `未簽名（${Date.now() - started} ms）`)
  } else {
    const { profile, certificate, privateKey } = options
    if (profile === undefined || certificate === undefined || privateKey === undefined) {
      throw new Error("簽名需要描述檔、證書與私鑰")
    }
    await enter(options, "sign")
    signed = signBundle(helperApp, {
      profile,
      certificate,
      chain: options.chain,
      privateKey,
      identifier: options.identifier,
    })
    say(options, `已簽名：${signed.identifier} cdhash=${signed.cdhash}（${Date.now() - started} ms）`)
  }

  await enter(options, "zip")
  if (FileManager.existsSync(options.outputPath)) await FileManager.remove(options.outputPath)
  await FileManager.zip(`${helperRoot}/Payload`, options.outputPath, true)
  say(options, `打包完成：${Date.now() - started} ms`)

  return {
    ipaPath: options.outputPath,
    helperAppName,
    payloadAppName,
    nested: signed?.nested.length ?? 0,
    resources: 0,
  }
}
