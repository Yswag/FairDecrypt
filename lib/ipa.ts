import { Script } from "scripting"

/**
 * 所有讀寫 IPA 的工作都交給 resources/ipa.py（Python zipfile，只解出用得到的檔）。
 *
 * 解密核心是 `mremap_encrypted`：只有在 **共享 App Group 容器**裡的檔案，
 * `mmap(PROT_READ)` + `mremap_encrypted(…, cryptid: 2, …)` 才會被核心放行；
 * 放在 App 自己的 Data 容器會直接回 ENOMEM，所以工作資料夾一律在 App Group。
 */

export type DecryptStage = "unpack" | "decrypt" | "pack"

export interface DecryptOptions {
  /** 來源 IPA（App Store 下載物，含 SC_Info）。 */
  ipaPath: string
  /** 輸出的 IPA；寫完才從 `.part` 改名過來。 */
  outputPath: string
  onStage?: (stage: DecryptStage) => void
  /** Python 每寫一行進度就回呼一次。 */
  onLog?: (line: string) => void
  /** 整體進度 0–1。 */
  onProgress?: (fraction: number) => void
}

/** 使用者取消；不算失敗，畢面只要回到原狀。 */
export class DecryptCancelled extends Error {
  constructor() {
    super("cancelled")
    this.name = "DecryptCancelled"
  }
}

export interface DecryptResult {
  ipaPath: string
  decrypted: number
  plain: number
  failed: string[]
  seconds: Record<string, number>
}

export interface RawMeta {
  name: string
  bundleId: string
  shortVersion: string
  build: string
  /** 圖示有沒有寫到要求的路徑。 */
  icon: boolean
  /** 只看主程式；讀不到是 null。 */
  encrypted: boolean | null
}

interface JobResult {
  ok: boolean
  cancelled?: boolean
  failed?: string[]
}

function jobsRoot(): string {
  return FileManager.appGroupDocumentsDirectory + "/FairDecrypt/jobs"
}

function cancelPath(): string {
  return jobsRoot() + "/cancel"
}

/** 通知正在跑的解密停下；Python 在下一個檢查點收到，清掉半成品後結束。 */
export function cancelDecrypt(): void {
  if (FileManager.existsSync(jobsRoot())) FileManager.writeAsStringSync(cancelPath(), "1")
}

function sleep(milliseconds: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, milliseconds))
}

/** 同一時間只跑一支 Python，工作資料夾也不會互踩。 */
let queue: Promise<unknown> = Promise.resolve()

function serial<T>(work: () => Promise<T>): Promise<T> {
  const next = queue.then(work, work)
  queue = next.catch(() => undefined)
  return next
}

/** 新出現的每一行都回呼一次。 */
function newLines(path: string, seen: number): string[] {
  if (!FileManager.existsSync(path)) return []
  return FileManager.readAsStringSync(path)
    .split("\n")
    .filter(line => line.trim().length > 0)
    .slice(seen)
}

async function runJob<T extends JobResult>(
  params: Record<string, unknown>,
  onLine?: (line: string) => void
): Promise<T> {
  const dir = jobsRoot()
  if (FileManager.existsSync(dir)) await FileManager.remove(dir)
  await FileManager.createDirectory(dir, true)
  const scriptPath = dir + "/ipa.py"
  const logPath = dir + "/progress.log"
  const resultPath = dir + "/result.json"
  FileManager.copyFileSync(Script.directory + "/resources/ipa.py", scriptPath)

  try {
    let finished = false
    let seen = 0
    const job = Python.runFile(scriptPath, {
      cwd: dir,
      queryParameters: { ...params, work: dir + "/work", log: logPath, result: resultPath, cancel: cancelPath() },
    }).then(result => {
      finished = true
      return result
    })

    const drain = (): void => {
      const lines = newLines(logPath, seen)
      seen += lines.length
      if (onLine) lines.forEach(onLine)
    }
    while (!finished) {
      await sleep(250)
      drain()
    }
    const execution = await job
    drain()

    if (!FileManager.existsSync(resultPath)) throw new Error(execution.output || "ipa.py 沒有寫出結果")
    return JSON.parse(FileManager.readAsStringSync(resultPath)) as T
  } finally {
    if (FileManager.existsSync(dir)) await FileManager.remove(dir)
  }
}

export function decryptIPA(options: DecryptOptions): Promise<DecryptResult> {
  return serial(async () => {
    const outcome = await runJob<JobResult & Omit<DecryptResult, "ipaPath">>(
      { command: "decrypt", ipa: options.ipaPath, output: options.outputPath },
      line => {
        if (line.startsWith("@stage ")) options.onStage?.(line.slice(7) as DecryptStage)
        else if (line.startsWith("@progress ")) options.onProgress?.(Number(line.slice(10)) / 100)
        else options.onLog?.(line)
      }
    )
    if (outcome.cancelled) throw new DecryptCancelled()
    const failed = Array.isArray(outcome.failed) ? outcome.failed : []
    if (!outcome.ok) throw new Error(failed[0] ?? "解密失敗")
    return {
      ipaPath: options.outputPath,
      decrypted: outcome.decrypted,
      plain: outcome.plain,
      failed,
      seconds: outcome.seconds ?? {},
    }
  })
}

/** 一次讀多份；讀不出來的那份回 null。 */
export function readMeta(items: { ipa: string; icon: string }[]): Promise<(RawMeta | null)[]> {
  return serial(async () => {
    const outcome = await runJob<JobResult & { items?: (RawMeta | { error: string })[] }>({
      command: "meta",
      items,
    })
    return items.map((_, index) => {
      const item = outcome.items?.[index]
      return item && !("error" in item) ? item : null
    })
  })
}
