import { parseMachO, type MachOSlice } from "./macho"
import { parseSignature, type SignatureInfo } from "./signature"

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

function toBytes(data: Data): Uint8Array {
  return new Uint8Array(data.toArrayBuffer())
}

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

async function readEntry(archive: Archive, path: string, limit: number): Promise<Uint8Array> {
  const chunks: Uint8Array[] = []
  let total = 0
  await archive.extract(path, chunk => {
    if (total > limit) return
    const bytes = toBytes(chunk)
    total += bytes.length
    chunks.push(bytes)
  })
  if (total > limit) throw new Error(`超過讀取上限：${path}`)

  const out = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.length
  }
  return out
}

/**
 * 掃一個 IPA：列出所有 Mach-O 的 FairPlay 狀態，不動檔案。
 */
export async function inspectIPA(
  ipaPath: string,
  limit: number = DEFAULT_LIMIT
): Promise<InspectReport> {
  const report: InspectReport = {
    ipaPath,
    appBundle: null,
    fileCount: 0,
    hasSCInfo: false,
    encryptedSlices: 0,
    machos: [],
    problems: [],
  }

  let archive: Archive
  try {
    archive = Archive.openForMode(ipaPath, "read")
  } catch (error) {
    report.problems.push(`開不了壓縮檔：${String(error)}`)
    return report
  }

  let paths: string[] = []
  try {
    paths = archive.getEntryPaths()
  } catch (error) {
    report.problems.push(`讀不到壓縮檔目錄：${String(error)}`)
    return report
  }

  const files = paths.filter(path => !path.endsWith("/"))
  report.fileCount = files.length
  report.hasSCInfo = files.some(path => path.includes("/SC_Info/"))

  const appEntry = paths.find(
    path => path.startsWith("Payload/") && path.indexOf(".app/") > 0
  )
  if (!appEntry) {
    report.problems.push("壓縮檔裡找不到 Payload/*.app/")
    return report
  }
  const start = "Payload/".length
  report.appBundle = appEntry.slice(start, appEntry.indexOf(".app/", start) + 4)

  for (const path of files) {
    if (!path.startsWith("Payload/")) continue
    if (!isCandidate(path)) continue
    try {
      const bytes = await readEntry(archive, path, limit)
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

  return report
}
