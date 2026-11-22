import { inspectIPA, openIPA, type IpaEntries } from "../lib"
import { parseMachO } from "../lib/inspect/macho"
import { asDict, parsePlist, type PlistDict } from "../lib/util"
import { t } from "./i18n"

const META_KEY = "ipa-meta"

// --- locations ------------------------------------------------------------------------------

export function sourcesDirectory(): string {
  return FileManager.documentsDirectory + "/app-temp"
}

export function libraryDirectory(): string {
  return FileManager.documentsDirectory + "/FairDecrypt"
}

function iconDirectory(): string {
  return FileManager.appGroupDocumentsDirectory + "/FairDecrypt/icons"
}

// --- files ----------------------------------------------------------------------------------

export interface IpaFile {
  path: string
  fileName: string
  bytes: number
  modified: number
}

export function fileName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1)
}

export function formatSize(bytes: number): string {
  if (bytes >= 1_073_741_824) return `${(bytes / 1_073_741_824).toFixed(1)} GB`
  return `${Math.max(1, Math.round(bytes / 1_048_576))} MB`
}

/** 新的在前；大小與時間在列清單時讀一次，不要在繪製時 stat。 */
function listIPA(dir: string): IpaFile[] {
  if (!FileManager.existsSync(dir)) return []
  return FileManager.readDirectorySync(dir)
    .filter(name => name.toLowerCase().endsWith(".ipa"))
    .map(name => {
      const path = dir + "/" + name
      const stat = FileManager.statSync(path)
      return { path, fileName: name, bytes: stat?.size ?? 0, modified: stat?.modificationDate ?? 0 }
    })
    .sort((a, b) => b.modified - a.modified)
}

export function listSources(): IpaFile[] {
  return listIPA(sourcesDirectory())
}

export function listLibrary(): IpaFile[] {
  return listIPA(libraryDirectory())
}

/** 從「檔案」挑 IPA 複製進 app-temp；回傳複製了幾份。 */
export async function importSources(): Promise<number> {
  const picked = await DocumentPicker.pickFiles({
    types: ["public.data"],
    allowsMultipleSelection: true,
    shouldShowFileExtensions: true,
  })
  const ipas = picked.filter(path => path.toLowerCase().endsWith(".ipa"))
  if (picked.length > 0 && ipas.length === 0) throw new Error(t("sources.noneSelected"))

  const dir = sourcesDirectory()
  await FileManager.createDirectory(dir, true)
  for (const source of ipas) {
    const target = dir + "/" + fileName(source)
    if (FileManager.existsSync(target)) await FileManager.remove(target)
    await FileManager.copyFile(source, target)
  }
  return ipas.length
}

export async function removeFile(file: IpaFile): Promise<void> {
  if (FileManager.existsSync(file.path)) await FileManager.remove(file.path)
  forgetMeta(file)
}

/** 成品檔名：`App 1.2.3-decrypted.ipa`。 */
export function outputPath(meta: IpaMeta): string {
  const base = [meta.name, meta.shortVersion].filter(Boolean).join(" ").replace(/[\/:\\]/g, "_").trim()
  return `${libraryDirectory()}/${base}-decrypted.ipa`
}

// --- metadata -------------------------------------------------------------------------------

export interface IpaMeta {
  name: string
  bundleId: string
  shortVersion: string
  build: string
  iconPath: string | null
  /** 只看主程式；完整的逐檔狀態在詳細頁用 `inspectFully`。 */
  encrypted: boolean | null
}

function metaKey(file: IpaFile): string {
  return `${file.path}|${file.bytes}|${file.modified}`
}

function hashOf(text: string): string {
  let hash = 5381
  for (let index = 0; index < text.length; index++) hash = (hash * 33 + text.charCodeAt(index)) | 0
  return (hash >>> 0).toString(16)
}

/** 讀法改了就加版本，舊版的表整張丟掉重讀。 */
const META_VERSION = 2

function metaTable(): Record<string, IpaMeta> {
  const stored = Storage.get<{ version: number; entries: Record<string, IpaMeta> }>(META_KEY)
  return stored?.version === META_VERSION ? stored.entries : {}
}

function saveMetaTable(entries: Record<string, IpaMeta>): void {
  Storage.set(META_KEY, { version: META_VERSION, entries })
}

/** 同一個路徑的舊紀錄一起丟掉，表才不會一直長。 */
function storeMeta(file: IpaFile, meta: IpaMeta): void {
  const table = metaTable()
  for (const key of Object.keys(table)) {
    if (key.startsWith(file.path + "|")) delete table[key]
  }
  table[metaKey(file)] = meta
  saveMetaTable(table)
}

function forgetMeta(file: IpaFile): void {
  const table = metaTable()
  const meta = table[metaKey(file)]
  if (meta?.iconPath && FileManager.existsSync(meta.iconPath)) FileManager.removeSync(meta.iconPath)
  delete table[metaKey(file)]
  saveMetaTable(table)
}

export function cachedMeta(file: IpaFile): IpaMeta | null {
  const meta = metaTable()[metaKey(file)]
  if (!meta) return null
  if (meta.iconPath && !FileManager.existsSync(meta.iconPath)) return null
  return meta
}

/** 沒有 Pro 時 `openIPA` 會解到同一個 tmp 資料夾，所有讀 IPA 的工作排成一列。 */
let queue: Promise<unknown> = Promise.resolve()

function serial<T>(work: () => Promise<T>): Promise<T> {
  const next = queue.then(work, work)
  queue = next.catch(() => undefined)
  return next
}

function dictOf(value: unknown): PlistDict | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null
  if (value instanceof Uint8Array || value instanceof Date) return null
  return value as PlistDict
}

/** `CFBundlePrimaryIcon` 可能是字典或單純的圖示名稱；舊式 App 還有頂層的 `CFBundleIconFiles`。 */
function iconBases(info: PlistDict): string[] {
  const bases: string[] = ["AppIcon"]
  const add = (value: unknown): void => {
    if (typeof value === "string") bases.push(value.replace(/\.png$/i, ""))
    else if (Array.isArray(value)) value.forEach(add)
  }
  for (const key of ["CFBundleIcons", "CFBundleIcons~ipad"]) {
    const primary = dictOf(info[key])?.["CFBundlePrimaryIcon"]
    const primaryDict = dictOf(primary)
    if (primaryDict) {
      add(primaryDict["CFBundleIconFiles"])
      add(primaryDict["CFBundleIconName"])
    } else {
      add(primary)
    }
  }
  add(info["CFBundleIconFiles"])
  add(info["CFBundleIconFile"])
  return bases
}

/** 在 .app 根目錄找名稱對得上的 PNG，尺寸與倍率最大的優先。只在 Assets.car 裡的圖示讀不到。 */
function iconEntry(entries: IpaEntries, appDir: string, info: PlistDict): string | null {
  const bases = iconBases(info).map(base => base.toLowerCase())
  const score = (name: string): number => {
    const scale = Number(/@(\d)x/.exec(name)?.[1] ?? 1)
    const size = Number(/(\d+(?:\.\d+)?)x\1/.exec(name)?.[1] ?? 60)
    return scale * size
  }
  const candidates = entries.paths
    .filter(path => path.startsWith(appDir) && path.toLowerCase().endsWith(".png") && !path.slice(appDir.length).includes("/"))
    .map(path => path.slice(appDir.length))
    .filter(name => bases.some(base => name.toLowerCase().startsWith(base)))
    .sort((a, b) => score(b) - score(a))
  return candidates.length === 0 ? null : appDir + candidates[0]
}

async function readMeta(file: IpaFile): Promise<IpaMeta> {
  const entries = await openIPA(file.path)
  try {
    const plistEntry = entries.paths.find(path => /^Payload\/[^/]+\.app\/Info\.plist$/.test(path))
    if (!plistEntry) throw new Error("Info.plist")
    const appDir = plistEntry.slice(0, plistEntry.length - "Info.plist".length)
    const info = asDict(parsePlist(await entries.read(plistEntry)))

    // 圖示與加密狀態讀不到就留空，名稱與 bundle id 照樣顯示。
    let iconPath: string | null = null
    try {
      const icon = iconEntry(entries, appDir, info)
      if (icon) {
        await FileManager.createDirectory(iconDirectory(), true)
        const target = `${iconDirectory()}/${hashOf(metaKey(file))}.png`
        FileManager.writeAsBytesSync(target, await entries.read(icon))
        iconPath = target
      }
    } catch {}

    let encrypted: boolean | null = null
    try {
      const executable = info["CFBundleExecutable"]
      if (typeof executable === "string" && entries.paths.includes(appDir + executable)) {
        const macho = parseMachO(await entries.read(appDir + executable))
        encrypted = macho ? macho.slices.some(slice => slice.encrypted) : null
      }
    } catch {}

    return {
      name:
        (info["CFBundleDisplayName"] as string) ??
        (info["CFBundleName"] as string) ??
        appDir.slice("Payload/".length, -1).replace(/\.app$/, ""),
      bundleId: (info["CFBundleIdentifier"] as string) ?? "—",
      shortVersion: (info["CFBundleShortVersionString"] as string) ?? "",
      build: (info["CFBundleVersion"] as string) ?? "",
      iconPath,
      encrypted,
    }
  } finally {
    await entries.dispose()
  }
}

/** 讀不出來的 IPA 也給一份檔名當名字的資料，列才不會一直轉圈。 */
export function loadMeta(file: IpaFile): Promise<IpaMeta> {
  const cached = cachedMeta(file)
  if (cached) return Promise.resolve(cached)
  return serial(async () => {
    let meta: IpaMeta
    try {
      meta = await readMeta(file)
    } catch {
      meta = {
        name: file.fileName.replace(/\.ipa$/i, ""),
        bundleId: "—",
        shortVersion: "",
        build: "",
        iconPath: null,
        encrypted: null,
      }
    }
    storeMeta(file, meta)
    return meta
  })
}

export interface FullReport {
  machos: number
  encryptedSlices: number
}

export function inspectFully(file: IpaFile): Promise<FullReport> {
  return serial(async () => {
    const report = await inspectIPA(file.path)
    return { machos: report.machos.length, encryptedSlices: report.encryptedSlices }
  })
}
