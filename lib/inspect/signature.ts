import { parseDerEntitlements, type EntitlementValue } from "./der"
import { parseXmlPlist } from "./xmlplist"

/**
 * 讀 Mach-O 內嵌簽章裡的 CodeDirectory 與 entitlements。
 */

const CSMAGIC_EMBEDDED_SIGNATURE = 0xfade0cc0
const CSMAGIC_CODEDIRECTORY = 0xfade0c02

const CSSLOT_CODEDIRECTORY = 0
const CSSLOT_ENTITLEMENTS = 5
const CSSLOT_DER_ENTITLEMENTS = 7

export interface SignatureInfo {
  identifier: string | null
  teamId: string | null
  flags: number
  /** 來自 DER 或 XML slot；兩者都沒有就 null */
  entitlements: { [key: string]: EntitlementValue } | null
  entitlementsSource: "der" | "xml" | null
  entitlementsXmlLength: number
}

function u32be(b: Uint8Array, o: number): number {
  return ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0
}

function cstring(b: Uint8Array, o: number): string | null {
  if (o <= 0 || o >= b.length) return null
  let end = o
  while (end < b.length && b[end] !== 0) end++
  return new TextDecoder().decode(b.subarray(o, end))
}

function fillFromCodeDirectory(
  blob: Uint8Array,
  codeDirectory: number,
  info: SignatureInfo
): void {
  if (codeDirectory + 64 > blob.length) return
  if (u32be(blob, codeDirectory) !== CSMAGIC_CODEDIRECTORY) return

  const version = u32be(blob, codeDirectory + 8)
  info.flags = u32be(blob, codeDirectory + 12)
  info.identifier = cstring(blob, codeDirectory + u32be(blob, codeDirectory + 20))
  if (version >= 0x20200) {
    const teamOffset = u32be(blob, codeDirectory + 60)
    if (teamOffset !== 0) info.teamId = cstring(blob, codeDirectory + teamOffset)
  }
}

export function parseSignature(
  bytes: Uint8Array,
  offset: number,
  size: number
): SignatureInfo | null {
  if (offset <= 0 || size <= 12 || offset + size > bytes.length) return null

  const blob = bytes.subarray(offset, offset + size)
  const magic = u32be(blob, 0)
  const info: SignatureInfo = {
    identifier: null,
    teamId: null,
    flags: 0,
    entitlements: null,
    entitlementsSource: null,
    entitlementsXmlLength: 0,
  }

  // 有些簡化的簽名器只寫一個裸 CodeDirectory，沒有外層 SuperBlob。
  if (magic === CSMAGIC_CODEDIRECTORY) {
    fillFromCodeDirectory(blob, 0, info)
    return info
  }
  if (magic !== CSMAGIC_EMBEDDED_SIGNATURE) return null

  const count = u32be(blob, 8)
  let codeDirectory: number | null = null
  let xmlSlot: number | null = null
  let derSlot: number | null = null

  for (let i = 0; i < count; i++) {
    const base = 12 + i * 8
    if (base + 8 > blob.length) break
    const type = u32be(blob, base)
    const slot = u32be(blob, base + 4)
    if (slot + 8 > blob.length) continue
    if (type === CSSLOT_CODEDIRECTORY) codeDirectory = slot
    else if (type === CSSLOT_ENTITLEMENTS) xmlSlot = slot
    else if (type === CSSLOT_DER_ENTITLEMENTS) derSlot = slot
  }

  if (codeDirectory !== null) fillFromCodeDirectory(blob, codeDirectory, info)

  if (xmlSlot !== null) {
    const length = u32be(blob, xmlSlot + 4)
    info.entitlementsXmlLength = length
    if (info.entitlements === null && xmlSlot + length <= blob.length) {
      const xml = new TextDecoder().decode(blob.subarray(xmlSlot + 8, xmlSlot + length))
      const parsed = parseXmlPlist(xml)
      if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
        info.entitlements = parsed as { [key: string]: EntitlementValue }
      }
      info.entitlementsSource = "xml"
    }
  }

  if (derSlot !== null) {
    const length = u32be(blob, derSlot + 4)
    if (derSlot + length <= blob.length) {
      const parsed = parseDerEntitlements(blob.subarray(derSlot + 8, derSlot + length))
      if (parsed) {
        info.entitlements = parsed
        info.entitlementsSource = "der"
      }
    }
  }

  return info
}
