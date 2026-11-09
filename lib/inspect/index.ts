import { parseMachO, type MachOSlice } from "./macho"
import { parseSignature, type SignatureInfo } from "./signature"
import { openIPA, type IpaEntries } from "./entries"

export interface SliceReport extends MachOSlice {
  signature: SignatureInfo | null
}

export interface MachOReport {
  path: string
  fat: boolean
  slices: SliceReport[]
}

export interface InspectReport {
  ipaPath: string
  appBundle: string | null
  fileCount: number
  hasSCInfo: boolean
  encryptedSlices: number
  machos: MachOReport[]
  problems: string[]
}

/** 單一檔案讀進來的上限；超過就記一筆 problem 而不是把整個行程拖垮。 */
const DEFAULT_LIMIT = 512 * 1024 * 1024

function isCandidate(path: string): boolean {
  const base = path.slice(path.lastIndexOf("/") + 1)
  if (!base) return false
  if (base.endsWith(".dylib")) return true
  return !base.includes(".")
}

/** fat 裡的 slice，其 load command 偏向是 slice 相對；先試絕對、再試相對。 */
function signatureFor(bytes: Uint8Array, slice: MachOSlice): SignatureInfo | null {
  if (slice.codeSignatureOffset === null || slice.codeSignatureSize === null) return null
  const absolute = parseSignature(
    bytes,
    slice.codeSignatureOffset,
    slice.codeSignatureSize
  )
  if (absolute || slice.fileOffset === 0) return absolute
  return parseSignature(
    bytes,
    slice.fileOffset + slice.codeSignatureOffset,
    slice.codeSignatureSize
  )
}

/**
 * 掃一個 IPA：列出所有 Mach-O 的 FairPlay 狀態，不動檔案。
 * 傳路徑就自己開、自己關；傳 `IpaEntries` 則由呼叫端負責 `dispose`。
 */
export async function inspectIPA(
  source: string | IpaEntries,
  limit: number = DEFAULT_LIMIT
): Promise<InspectReport> {
  const report: InspectReport = {
    ipaPath: typeof source === "string" ? source : source.ipaPath,
    appBundle: null,
    fileCount: 0,
    hasSCInfo: false,
    encryptedSlices: 0,
    machos: [],
    problems: [],
  }

  let entries: IpaEntries
  try {
    entries = typeof source === "string" ? await openIPA(source) : source
  } catch (error) {
    report.problems.push(`開不了壓縮檔：${String(error)}`)
    return report
  }

  try {
    await scan(entries, report, limit)
  } finally {
    if (typeof source === "string") await entries.dispose()
  }
  return report
}

async function scan(entries: IpaEntries, report: InspectReport, limit: number): Promise<void> {
  const paths = entries.paths
  const files = paths.filter(path => !path.endsWith("/"))
  report.fileCount = files.length
  report.hasSCInfo = files.some(path => path.includes("/SC_Info/"))

  const appEntry = paths.find(
    path => path.startsWith("Payload/") && path.indexOf(".app/") > 0
  )
  if (!appEntry) {
    report.problems.push("壓縮檔裡找不到 Payload/*.app/")
    return
  }
  const start = "Payload/".length
  report.appBundle = appEntry.slice(start, appEntry.indexOf(".app/", start) + 4)

  for (const path of files) {
    if (!path.startsWith("Payload/")) continue
    if (!isCandidate(path)) continue
    try {
      const bytes = await entries.read(path, limit)
      const info = parseMachO(bytes)
      if (!info) continue
      const slices: SliceReport[] = info.slices.map(slice => ({
        ...slice,
        signature: signatureFor(bytes, slice),
      }))
      report.machos.push({ path, fat: info.fat, slices })
      report.encryptedSlices += slices.filter(slice => slice.encrypted).length
    } catch (error) {
      report.problems.push(`${path}：${String(error)}`)
    }
  }
}
