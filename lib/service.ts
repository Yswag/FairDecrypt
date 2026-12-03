import { Script } from "scripting"
import { libraryDirectory } from "../ui/store"
import { decryptIPA } from "./ipa"

const QUIT_DELAY = 300

export interface ServiceOptions {
  canQuit: () => boolean
}

function stringField(message: Record<string, unknown>, key: string): string | undefined {
  const value = message[key]
  if (value === undefined || value === null) return undefined
  if (typeof value !== "string" || value.trim().length === 0) throw new Error(`${key} must be a non-empty string`)
  return value
}

function defaultOutput(ipa: string): string {
  const stem = ipa.slice(ipa.lastIndexOf("/") + 1).replace(/\.ipa$/i, "")
  return `${libraryDirectory()}/${stem}-decrypted.ipa`
}

function status() {
  return {
    ready: typeof Python !== "undefined",
    launch: Script.invocation.source,
    python: typeof Python,
    shell: typeof Shell,
  }
}

async function decrypt(message: Record<string, unknown>) {
  const ipa = stringField(message, "ipa")
  if (!ipa) throw new Error("ipa is required")
  if (!FileManager.existsSync(ipa)) throw new Error(`IPA not found: ${ipa}`)
  const output = stringField(message, "output") ?? defaultOutput(ipa)
  if (output === ipa) throw new Error("output must differ from ipa")
  if (typeof Python === "undefined") throw new Error(`Python is unavailable (launch: ${Script.invocation.source})`)
  await FileManager.createDirectory(output.slice(0, output.lastIndexOf("/")), true)
  const result = await decryptIPA({ ipaPath: ipa, outputPath: output })
  return {
    ipa: result.ipaPath,
    decrypted: result.decrypted,
    plain: result.plain,
    failed: result.failed,
    seconds: result.seconds,
  }
}

function quit(options: ServiceOptions) {
  const allowed = options.canQuit()
  if (allowed) setTimeout(() => Script.exit(), QUIT_DELAY)
  return { quit: allowed }
}

export function serveDecrypt(options: ServiceOptions): string {
  return ScriptSession.serve(async message => {
    if (!message || typeof message !== "object" || Array.isArray(message)) throw new Error("message must be an object")
    const body = message as Record<string, unknown>
    if (body.command === "status") return status()
    if (body.command === "decrypt") return decrypt(body)
    if (body.command === "quit") return quit(options)
    throw new Error(`Unknown command: ${String(body.command)}`)
  })
}
