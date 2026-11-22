import { Script } from "scripting"
import { signBundle } from "../sign"
import type { ProvisioningProfile, RsaPrivateKey } from "../sign"
import type { Bytes } from "../util"

/**
 * 在裝置內直接解密 App Store IPA，可選擇用 .p12 重新簽名。
 *
 * 解密核心是 `mremap_encrypted`：只有在 **共享 App Group 容器**裡的檔案，
 * `mmap(PROT_READ)` + `mremap_encrypted(…, cryptid: 2, …)` 才會被核心放行；
 * 放在 App 自己的 Data 容器會直接回 ENOMEM。實作在 resources/decrypt.py。
 */

export type DecryptStage = "unpack" | "decrypt" | "sign" | "pack"

export interface SignOptions {
  profile: ProvisioningProfile
  certificate: Bytes
  chain?: Bytes[]
  privateKey: RsaPrivateKey
  identifier: string
}

export interface DecryptOptions {
  /** 來源 IPA（App Store 下載物，含 SC_Info）。 */
  ipaPath: string
  /** 輸出的 IPA。 */
  outputPath: string
  /** 給了就簽名；解密完、打包前執行。 */
  sign?: SignOptions
  onStage?: (stage: DecryptStage) => void
  /** Python 每寫一行進度就回呼一次。 */
  onLog?: (line: string) => void
}

export interface DecryptResult {
  ipaPath: string
  appName: string
  decrypted: number
  plain: number
  failed: string[]
  identifier: string | null
}

interface PythonResult {
  ok: boolean
  decrypted: number
  plain: number
  failed: string[]
}

function sessionRoot(): string {
  return FileManager.appGroupDocumentsDirectory + "/FairDecrypt/session"
}

function sleep(milliseconds: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, milliseconds))
}

function outputDirectory(path: string): string {
  return path.slice(0, path.lastIndexOf("/"))
}

function findAppName(unzipped: string): string {
  const payload = unzipped + "/Payload"
  if (!FileManager.existsSync(payload)) throw new Error("IPA 裡沒有 Payload/")
  const name = FileManager.readDirectorySync(payload).find(entry => entry.endsWith(".app"))
  if (!name) throw new Error("Payload/ 裡沒有 .app")
  return name
}

/** 只取最後一行，畫面一次只顯示一件事。 */
function lastLine(path: string): string | null {
  if (!FileManager.existsSync(path)) return null
  const lines = FileManager.readAsStringSync(path).split("\n").filter(line => line.trim().length > 0)
  return lines.length === 0 ? null : lines[lines.length - 1]
}

function parseResult(path: string): PythonResult {
  if (!FileManager.existsSync(path)) throw new Error("解密程式沒有寫出結果")
  const parsed = JSON.parse(FileManager.readAsStringSync(path)) as PythonResult
  if (!Array.isArray(parsed.failed)) parsed.failed = []
  return parsed
}

export async function decryptIPA(options: DecryptOptions): Promise<DecryptResult> {
  const session = sessionRoot()
  if (FileManager.existsSync(session)) await FileManager.remove(session)
  await FileManager.createDirectory(session + "/unzipped", true)

  const logPath = session + "/progress.log"
  const resultPath = session + "/result.json"
  const scriptPath = session + "/decrypt.py"
  FileManager.copyFileSync(Script.directory + "/resources/decrypt.py", scriptPath)

  try {
    options.onStage?.("unpack")
    await FileManager.unzip(options.ipaPath, session + "/unzipped")
    const appName = findAppName(session + "/unzipped")
    const appPath = `${session}/unzipped/Payload/${appName}`

    options.onStage?.("decrypt")
    let finished = false
    let last = ""
    const job = Python.runFile(scriptPath, {
      cwd: session,
      queryParameters: { app: appPath, log: logPath, result: resultPath },
    }).then(result => {
      finished = true
      return result
    })

    while (!finished) {
      await sleep(320)
      const line = lastLine(logPath)
      if (line !== null && line !== last) {
        last = line
        options.onLog?.(line)
      }
    }

    const execution = await job
    const outcome = parseResult(resultPath)
    if (!outcome.ok) throw new Error(outcome.failed[0] ?? (execution.output || "解密失敗"))

    let identifier: string | null = null
    if (options.sign) {
      options.onStage?.("sign")
      await nextTick()
      const signed = signBundle(appPath, options.sign)
      identifier = signed.identifier
    }

    options.onStage?.("pack")
    if (FileManager.existsSync(options.outputPath)) await FileManager.remove(options.outputPath)
    await FileManager.createDirectory(outputDirectory(options.outputPath), true)
    await FileManager.zip(session + "/unzipped", options.outputPath, false)

    return {
      ipaPath: options.outputPath,
      appName,
      decrypted: outcome.decrypted,
      plain: outcome.plain,
      failed: outcome.failed,
      identifier,
    }
  } finally {
    if (FileManager.existsSync(session)) await FileManager.remove(session)
  }
}

/** 簽名是同步且很久，先讓畫面把狀態畫出來。 */
function nextTick(): Promise<void> {
  return sleep(0)
}
