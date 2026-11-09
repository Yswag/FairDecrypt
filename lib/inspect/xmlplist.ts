import type { EntitlementValue } from "./der"

/**
 * XML plist 的極簡解析：只處理 entitlements 會出現的節點。
 * 遇到不認得的節點回 null，不丟錯。
 */

function unescape(text: string): string {
  return text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&")
}

function tokenize(xml: string): string[] {
  const out: string[] = []
  const pattern = /<[^>]*>|[^<]+/g
  let match: RegExpExecArray | null
  while ((match = pattern.exec(xml)) !== null) {
    const token = match[0]
    if (token.startsWith("<")) {
      out.push(token.trim())
    } else if (token.trim().length > 0) {
      out.push(token)
    }
  }
  return out
}

function parseInteger(text: string): number {
  const value = Number.parseInt(text.trim(), 10)
  return Number.isNaN(value) ? 0 : value
}

const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"

function base64ToHex(input: string): string {
  let bits = 0
  let value = 0
  let out = ""
  for (const char of input.replace(/[^A-Za-z0-9+/]/g, "")) {
    const index = BASE64.indexOf(char)
    if (index < 0) continue
    value = (value << 6) | index
    bits += 6
    if (bits >= 8) {
      bits -= 8
      out += ((value >> bits) & 0xff).toString(16).padStart(2, "0")
    }
  }
  return out
}

function parseNode(tokens: string[], cursor: { index: number }): EntitlementValue {
  const open = tokens[cursor.index]
  if (!open) return null
  cursor.index++

  const readText = (closing: string): string => {
    let text = ""
    while (cursor.index < tokens.length && tokens[cursor.index] !== closing) {
      text += tokens[cursor.index]
      cursor.index++
    }
    cursor.index++
    return unescape(text)
  }

  switch (open) {
    case "<dict>": {
      const dict: { [key: string]: EntitlementValue } = {}
      while (cursor.index < tokens.length && tokens[cursor.index] !== "</dict>") {
        if (tokens[cursor.index] !== "<key>") {
          cursor.index++
          continue
        }
        cursor.index++
        const key = readText("</key>")
        dict[key] = parseNode(tokens, cursor)
      }
      cursor.index++
      return dict
    }
    case "<array>": {
      const list: EntitlementValue[] = []
      while (cursor.index < tokens.length && tokens[cursor.index] !== "</array>") {
        list.push(parseNode(tokens, cursor))
      }
      cursor.index++
      return list
    }
    case "<string>":
      return readText("</string>")
    case "<integer>":
      return parseInteger(readText("</integer>"))
    case "<real>":
      return Number.parseFloat(readText("</real>"))
    case "<data>":
      return { kind: "data", hex: base64ToHex(readText("</data>")) }
    case "<true/>":
      return true
    case "<false/>":
      return false
    case "<dict/>":
      return {}
    case "<array/>":
      return []
    case "<string/>":
      return ""
    default:
      cursor.index++
      return null
  }
}

export function parseXmlPlist(xml: string): EntitlementValue {
  const tokens = tokenize(xml)
  const start = tokens.findIndex(token =>
    /^<(dict|array|string|integer|real|data|true|false)/.test(token)
  )
  const cursor = { index: start >= 0 ? start : 0 }
  return parseNode(tokens, cursor)
}
