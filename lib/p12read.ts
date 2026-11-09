import type { Bytes } from "./util"
import { bytesToBigInt, pbkdf2HmacSha256, utf8 } from "./util"
import { derChildren, derContent, derOidString, derRead, type DerElement } from "./sign/asn1"
import type { RsaPrivateKey } from "./sign/rsa"

/**
 * 讀 PKCS#12（.p12 / .pfx）裡的開發憑證與 RSA 私鑰。
 *
 * 只支援 PBES2（PBKDF2 + AES-CBC）。舊的 3DES/RC2 在這條執行期做不了，
 * 會明確報錯而不是解出垃圾。
 */

const OID_DATA = "1.2.840.113549.1.7.1"
const OID_ENCRYPTED_DATA = "1.2.840.113549.1.7.6"
const OID_KEY_BAG = "1.2.840.113549.1.12.10.1.1"
const OID_SHROUDED_KEY_BAG = "1.2.840.113549.1.12.10.1.2"
const OID_CERT_BAG = "1.2.840.113549.1.12.10.1.3"
const OID_X509_CERTIFICATE = "1.2.840.113549.1.9.22.1"
const OID_PBES2 = "1.2.840.113549.1.5.13"

const AES_BY_OID: Record<string, { name: string; keyLength: number }> = {
  "2.16.840.1.101.3.4.1.2": { name: "aes-128-cbc", keyLength: 16 },
  "2.16.840.1.101.3.4.1.22": { name: "aes-192-cbc", keyLength: 24 },
  "2.16.840.1.101.3.4.1.42": { name: "aes-256-cbc", keyLength: 32 },
}

export class P12Error extends Error {
  constructor(message: string) {
    super(message)
    this.name = "P12Error"
  }
}

export interface P12Identity {
  /** 簽名者的憑證（DER）。 */
  certificate: Bytes
  /** 其他憑證，建鏈用。 */
  chain: Bytes[]
  privateKey: RsaPrivateKey
}

function children(bytes: Bytes, element: DerElement): DerElement[] {
  return derChildren(bytes, element)
}

function oid(bytes: Bytes, element: DerElement | undefined): string | null {
  if (!element || element.tag !== 0x06) return null
  return derOidString(bytes, element)
}

function integer(bytes: Bytes, element: DerElement): number {
  const content = derContent(bytes, element)
  let value = 0
  for (const byte of content) value = value * 256 + byte
  return value
}

/** `[0]` 或 `[0] { OCTET STRING }` 都吃。 */
function explicitValue(bytes: Bytes, element: DerElement): Bytes {
  const inner = children(bytes, element)
  if (inner.length === 1 && inner[0].tag === 0x04) return derContent(bytes, inner[0])
  return derContent(bytes, element)
}

function pbes2Decrypt(
  algorithm: DerElement,
  bytes: Bytes,
  ciphertext: Bytes,
  password: string
): Bytes {
  const fields = children(bytes, algorithm)
  if (oid(bytes, fields[0]) !== OID_PBES2) {
    throw new P12Error(`不支援的加密方式：${oid(bytes, fields[0]) ?? "?"}（只支援 PBES2）`)
  }
  const params = fields[1]
  if (!params || params.tag !== 0x30) throw new P12Error("PBES2 沒有參數")

  const parts = children(bytes, params)
  const kdf = parts[0]
  const scheme = parts[1]
  if (!kdf || !scheme) throw new P12Error("PBES2 參數不完整")

  const kdfParams = children(bytes, kdf)[1]
  if (!kdfParams) throw new P12Error("PBKDF2 沒有參數")

  let salt: Bytes | null = null
  let iterations = 0
  for (const item of children(bytes, kdfParams)) {
    if (item.tag === 0x04) salt = derContent(bytes, item)
    else if (item.tag === 0x02) iterations = integer(bytes, item)
  }
  if (!salt || iterations <= 0) throw new P12Error("PBKDF2 參數讀不出來")

  const schemeFields = children(bytes, scheme)
  const cipherOid = oid(bytes, schemeFields[0])
  const cipher = cipherOid ? AES_BY_OID[cipherOid] : undefined
  if (!cipher) {
    throw new P12Error(
      `不支援的加密演算法：${cipherOid ?? "?"}（請用 PBES2/AES 重新匯出 .p12）`
    )
  }
  const ivElement = schemeFields[1]
  if (!ivElement || ivElement.tag !== 0x04) throw new P12Error("缺少 IV")
  const iv = derContent(bytes, ivElement)

  const node: any = require("node:crypto")
  const key = new Uint8Array(
    pbkdf2HmacSha256(utf8(password), salt, iterations, cipher.keyLength)
  )
  const decipher = node.createDecipheriv(cipher.name, key, iv)
  const head = new Uint8Array(decipher.update(ciphertext))
  const tail = new Uint8Array(decipher.final())
  const plain = new Uint8Array(head.length + tail.length)
  plain.set(head)
  plain.set(tail, head.length)
  return plain
}

function rsaFromPrivateKeyInfo(der: Bytes): RsaPrivateKey {
  const root = derRead(der)
  const fields = children(der, root)
  const version = fields[0]
  const algorithm = fields[1]
  const inner = fields[2]
  if (!version || version.tag !== 0x02 || !algorithm || !inner || inner.tag !== 0x04) {
    throw new P12Error("私鑰不是 PKCS#8 的形式")
  }

  const keyDer = derContent(der, inner)
  const keyRoot = derRead(keyDer)
  const keyFields = children(keyDer, keyRoot)
  if (keyFields.length < 4) throw new P12Error("RSA 私鑰欄位不足")
  if (keyFields[0].tag !== 0x02) throw new P12Error("RSA 私鑰版本格式不對")

  return {
    modulus: bytesToBigInt(derContent(keyDer, keyFields[1])),
    privateExponent: bytesToBigInt(derContent(keyDer, keyFields[3])),
  }
}

function certificateFromBag(value: Bytes): Bytes | null {
  const root = derRead(value)
  const fields = children(value, root)
  if (oid(value, fields[0]) !== OID_X509_CERTIFICATE) return null
  const certValue = fields[1]
  if (!certValue) return null
  return explicitValue(value, certValue)
}

interface Bags {
  certificates: Bytes[]
  privateKey: RsaPrivateKey | null
}

function collectBags(contents: Bytes, password: string, into: Bags): void {
  const root = derRead(contents)
  for (const bag of children(contents, root)) {
    if (bag.tag !== 0x30) continue
    const fields = children(contents, bag)
    const bagId = oid(contents, fields[0])
    const value = fields[1]
    if (!bagId || !value) continue
    const body = explicitValue(contents, value)

    if (bagId === OID_CERT_BAG) {
      const certificate = certificateFromBag(body)
      if (certificate) into.certificates.push(certificate)
    } else if (bagId === OID_SHROUDED_KEY_BAG) {
      const info = derRead(body)
      const infoFields = children(body, info)
      const algorithm = infoFields[0]
      const ciphertext = infoFields[1]
      if (!algorithm || !ciphertext || ciphertext.tag !== 0x04) continue
      const plain = pbes2Decrypt(algorithm, body, derContent(body, ciphertext), password)
      into.privateKey = rsaFromPrivateKeyInfo(plain)
    } else if (bagId === OID_KEY_BAG) {
      into.privateKey = rsaFromPrivateKeyInfo(body)
    }
  }
}

/** 每個 ContentInfo 的內容：`data` 直接拿，`encryptedData` 先解。 */
function contentInfoPayload(outer: Bytes, password: string): Bytes | null {
  const root = derRead(outer)
  const fields = children(outer, root)
  const type = oid(outer, fields[0])
  const content = fields[1]
  if (!type || !content) return null

  if (type === OID_DATA) return explicitValue(outer, content)

  if (type === OID_ENCRYPTED_DATA) {
    const encryptedData = derRead(explicitValue(outer, content))
    const encryptedFields = children(explicitValue(outer, content), encryptedData)
    const encryptedContentInfo = encryptedFields[1]
    if (!encryptedContentInfo) return null
    const infoFields = children(explicitValue(outer, content), encryptedContentInfo)
    const algorithm = infoFields[1]
    const ciphertext = infoFields[2]
    if (!algorithm || !ciphertext) return null
    return pbes2Decrypt(algorithm, explicitValue(outer, content), derContent(explicitValue(outer, content), ciphertext), password)
  }

  return null
}

export function readP12(bytes: Bytes, password: string): P12Identity {
  const root = derRead(bytes)
  const fields = children(bytes, root)
  const authSafeInfo = fields[1]
  if (!authSafeInfo) throw new P12Error("不是 PFX 檔")

  const authSafeField = children(bytes, authSafeInfo)[1]
  if (!authSafeField) throw new P12Error("PFX 沒有 authSafe")
  const authSafeBytes = explicitValue(bytes, authSafeField)
  const contentsRoot = derRead(authSafeBytes)
  const bags: Bags = { certificates: [], privateKey: null }

  for (const entry of children(authSafeBytes, contentsRoot)) {
    const payload = contentInfoPayload(entrySlice(authSafeBytes, entry), password)
    if (payload) collectBags(payload, password, bags)
  }

  if (!bags.privateKey) throw new P12Error("p12 裡沒有可用的私鑰")
  if (bags.certificates.length === 0) throw new P12Error("p12 裡沒有憑證")

  // 憑證一定不止一張時，挑那個跟私鑰配對的：先用第一張，之後由呼叫端對 profile 驗。
  return {
    certificate: bags.certificates[0],
    chain: bags.certificates.slice(1),
    privateKey: bags.privateKey,
  }
}

/** 把一個子元素裁成獨立的 DER，方便交給只吃整段的解析器。 */
function entrySlice(bytes: Bytes, element: DerElement): Bytes {
  return bytes.subarray(element.start, element.end)
}
