/**
 * Mach-O 讀取：只讀標頭與 load commands，不改任何位元組。
 */

const FAT_MAGIC = 0xcafebabe
const FAT_MAGIC_64 = 0xcafebabf
const MH_MAGIC_64 = 0xfeedfacf
const LC_ENCRYPTION_INFO = 0x21
const LC_ENCRYPTION_INFO_64 = 0x2c
const LC_CODE_SIGNATURE = 0x1d

const CPU_TYPE_ARM64 = 0x0100000c
const CPU_SUBTYPE_ARM64E = 2

export type Arch = "arm64" | "arm64e" | "other"

export interface MachOSlice {
  index: number
  fileOffset: number
  /** fat 目錄裡登記的大小；thin 就是檔案大小 */
  size: number
  /** false：這個 slice 不是 64 位 Mach-O（例如 fat 裡的 32 位切片），只記位置 */
  parsed: boolean
  arch: Arch
  cpuType: number
  cpuSubtype: number
  /** cryptid > 0：這段 __TEXT 還是 FairPlay 加密的 */
  encrypted: boolean
  cryptid: number
  cryptoff: number
  cryptsize: number
  codeSignatureOffset: number | null
  codeSignatureSize: number | null
}

export interface MachOInfo {
  fat: boolean
  slices: MachOSlice[]
}

function u32le(b: Uint8Array, o: number): number {
  return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0
}

function u32be(b: Uint8Array, o: number): number {
  return ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0
}

function u64(b: Uint8Array, o: number): number {
  return u32le(b, o + 4) * 0x100000000 + u32le(b, o)
}

function archOf(cpuType: number, cpuSubtype: number): Arch {
  if (cpuType !== CPU_TYPE_ARM64) return "other"
  return cpuSubtype === CPU_SUBTYPE_ARM64E ? "arm64e" : "arm64"
}

export function isMachO(bytes: Uint8Array): boolean {
  if (bytes.length < 8) return false
  const be = u32be(bytes, 0)
  if (be === FAT_MAGIC || be === FAT_MAGIC_64) return true
  return u32le(bytes, 0) === MH_MAGIC_64
}

interface FatEntry {
  offset: number
  size: number
  cpuType: number
  cpuSubtype: number
}

function fatEntries(bytes: Uint8Array): FatEntry[] {
  const wide = u32be(bytes, 0) === FAT_MAGIC_64
  const count = u32be(bytes, 4)
  const stride = wide ? 32 : 20
  const out: FatEntry[] = []
  for (let i = 0; i < count; i++) {
    const base = 8 + i * stride
    if (base + stride > bytes.length) break
    out.push({
      cpuType: u32be(bytes, base),
      cpuSubtype: u32be(bytes, base + 4),
      offset: wide ? Number(BigInt(u64(bytes, base + 8))) : u32be(bytes, base + 8),
      size: wide ? Number(BigInt(u64(bytes, base + 16))) : u32be(bytes, base + 12),
    })
  }
  return out
}

function parseSlice(
  bytes: Uint8Array,
  base: number,
  index: number,
  size: number
): MachOSlice | null {
  if (base + 32 > bytes.length) return null
  if (u32le(bytes, base) !== MH_MAGIC_64) return null

  const cpuType = u32le(bytes, base + 4)
  const cpuSubtype = u32le(bytes, base + 8) & 0x00ffffff
  const ncmds = u32le(bytes, base + 16)

  const slice: MachOSlice = {
    index,
    fileOffset: base,
    size,
    parsed: true,
    arch: archOf(cpuType, cpuSubtype),
    cpuType,
    cpuSubtype,
    encrypted: false,
    cryptid: 0,
    cryptoff: 0,
    cryptsize: 0,
    codeSignatureOffset: null,
    codeSignatureSize: null,
  }

  let off = base + 32
  for (let i = 0; i < ncmds; i++) {
    if (off + 8 > bytes.length) break
    const cmd = u32le(bytes, off)
    const cmdsize = u32le(bytes, off + 4)
    if (cmdsize < 8) break

    if (cmd === LC_ENCRYPTION_INFO || cmd === LC_ENCRYPTION_INFO_64) {
      slice.cryptoff = u32le(bytes, off + 8)
      slice.cryptsize = u32le(bytes, off + 12)
      slice.cryptid = u32le(bytes, off + 16)
    } else if (cmd === LC_CODE_SIGNATURE) {
      slice.codeSignatureOffset = u32le(bytes, off + 8)
      slice.codeSignatureSize = u32le(bytes, off + 12)
    }
    off += cmdsize
  }

  slice.encrypted = slice.cryptid > 0
  return slice
}

export function parseMachO(bytes: Uint8Array): MachOInfo | null {
  if (!isMachO(bytes)) return null

  const magic = u32be(bytes, 0)
  if (magic === FAT_MAGIC || magic === FAT_MAGIC_64) {
    const slices: MachOSlice[] = []
    const entries = fatEntries(bytes)
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i]
      const slice = parseSlice(bytes, entry.offset, i, entry.size)
      slices.push(
        slice ?? {
          index: i,
          fileOffset: entry.offset,
          size: entry.size,
          parsed: false,
          arch: archOf(entry.cpuType, entry.cpuSubtype & 0x00ffffff),
          cpuType: entry.cpuType,
          cpuSubtype: entry.cpuSubtype & 0x00ffffff,
          encrypted: false,
          cryptid: 0,
          cryptoff: 0,
          cryptsize: 0,
          codeSignatureOffset: null,
          codeSignatureSize: null,
        }
      )
    }
    return { fat: true, slices }
  }

  const slice = parseSlice(bytes, 0, 0, bytes.length)
  return slice ? { fat: false, slices: [slice] } : null
}
