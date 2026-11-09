/**
 * 最小 DER 讀取器：只為了 entitlements（SET { SEQUENCE { key, value } }）。
 */

export type EntitlementValue =
  | string
  | number
  | boolean
  | null
  | EntitlementValue[]
  | { [key: string]: EntitlementValue }
  | { kind: "data"; hex: string }

interface Node {
  tag: number
  valueStart: number
  valueEnd: number
  end: number
}

function readNode(bytes: Uint8Array, offset: number): Node | null {
  if (offset + 2 > bytes.length) return null

  const tag = bytes[offset]
  let cursor = offset + 1
  let length = bytes[cursor]
  cursor++

  if (length & 0x80) {
    const count = length & 0x7f
    if (count === 0 || cursor + count > bytes.length) return null
    length = 0
    for (let i = 0; i < count; i++) {
      length = length * 256 + bytes[cursor]
      cursor++
    }
  }

  const valueEnd = cursor + length
  if (valueEnd > bytes.length) return null
  return { tag, valueStart: cursor, valueEnd, end: valueEnd }
}

function children(bytes: Uint8Array, node: Node): Node[] {
  const out: Node[] = []
  let cursor = node.valueStart
  while (cursor < node.valueEnd) {
    const child = readNode(bytes, cursor)
    if (!child || child.end <= cursor) break
    out.push(child)
    cursor = child.end
  }
  return out
}

function text(bytes: Uint8Array, node: Node): string {
  return new TextDecoder().decode(bytes.subarray(node.valueStart, node.valueEnd))
}

function hex(bytes: Uint8Array, node: Node): string {
  let out = ""
  for (let i = node.valueStart; i < node.valueEnd; i++) {
    out += bytes[i].toString(16).padStart(2, "0")
  }
  return out
}

function integer(bytes: Uint8Array, node: Node): number {
  let value = 0
  let negative = false
  for (let i = node.valueStart; i < node.valueEnd; i++) {
    if (i === node.valueStart && bytes[i] & 0x80) negative = true
    value = value * 256 + bytes[i]
  }
  return negative ? value - 2 ** (8 * (node.valueEnd - node.valueStart)) : value
}

function parseValue(bytes: Uint8Array, node: Node): EntitlementValue {
  switch (node.tag) {
    case 0x01:
      return node.valueEnd > node.valueStart && bytes[node.valueStart] !== 0
    case 0x02:
      return integer(bytes, node)
    case 0x04:
      return { kind: "data", hex: hex(bytes, node) }
    case 0x05:
      return null
    case 0x0c:
      return text(bytes, node)
    case 0x30:
      return children(bytes, node).map(child => parseValue(bytes, child))
    case 0x31:
      return parseDict(bytes, node)
    default:
      return null
  }
}

function parseDict(bytes: Uint8Array, node: Node): { [key: string]: EntitlementValue } {
  const out: { [key: string]: EntitlementValue } = {}
  for (const child of children(bytes, node)) {
    if (child.tag !== 0x30) continue
    const pair = children(bytes, child)
    if (pair.length < 2 || pair[0].tag !== 0x0c) continue
    out[text(bytes, pair[0])] = parseValue(bytes, pair[1])
  }
  return out
}

/** 回傳 null 代表不是預期的 SET 形式。 */
export function parseDerEntitlements(
  bytes: Uint8Array
): { [key: string]: EntitlementValue } | null {
  const root = readNode(bytes, 0)
  if (!root || root.tag !== 0x31) return null
  return parseDict(bytes, root)
}
