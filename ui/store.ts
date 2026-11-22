import { readMeta, type RawMeta } from "../lib/ipa"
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
  /** 只看主程式。 */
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
const META_VERSION = 3

/** 整張表只從 Storage 讀一次，之後在記憶體裡改、寫回去。 */
let table: Record<string, IpaMeta> | null = null

function metaTable(): Record<string, IpaMeta> {
  if (table === null) {
    const stored = Storage.get<{ version: number; entries: Record<string, IpaMeta> }>(META_KEY)
    table = stored?.version === META_VERSION ? stored.entries : {}
  }
  return table
}

function saveMetaTable(entries: Record<string, IpaMeta>): void {
  table = entries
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
  return metaTable()[metaKey(file)] ?? null
}

/**
 * 丟掉對不上現有檔案的紀錄（在「檔案」裡刪掉或改過的 IPA）與圖示已不見的紀錄，
 * 再刪掉沒有任何紀錄指向的圖示檔。開啟時跑一次。
 */
export function pruneMetaCache(): void {
  const current = new Set([...listSources(), ...listLibrary()].map(metaKey))
  const entries = metaTable()
  const kept: Record<string, IpaMeta> = {}
  for (const [key, meta] of Object.entries(entries)) {
    if (!current.has(key)) continue
    if (meta.iconPath && !FileManager.existsSync(meta.iconPath)) continue
    kept[key] = meta
  }
  if (Object.keys(kept).length !== Object.keys(entries).length) saveMetaTable(kept)

  const dir = iconDirectory()
  if (!FileManager.existsSync(dir)) return
  const used = new Set(Object.values(kept).map(meta => meta.iconPath).filter(Boolean))
  for (const name of FileManager.readDirectorySync(dir)) {
    const path = `${dir}/${name}`
    if (!used.has(path)) FileManager.removeSync(path)
  }
}

function iconPathFor(file: IpaFile): string {
  return `${iconDirectory()}/${hashOf(metaKey(file))}.png`
}

/** 讀不出來的 IPA 也給一份檔名當名字的資料，列才不會一直轉圈。 */
function toMeta(file: IpaFile, raw: RawMeta | null): IpaMeta {
  if (!raw) {
    return {
      name: file.fileName.replace(/\.ipa$/i, ""),
      bundleId: "—",
      shortVersion: "",
      build: "",
      iconPath: null,
      encrypted: null,
    }
  }
  return {
    name: raw.name,
    bundleId: raw.bundleId,
    shortVersion: raw.shortVersion,
    build: raw.build,
    iconPath: raw.icon ? iconPathFor(file) : null,
    encrypted: raw.encrypted,
  }
}

interface Pending {
  file: IpaFile
  resolve: (meta: IpaMeta) => void
}

let pending: Pending[] = []
const inflight = new Map<string, Promise<IpaMeta>>()

/** 同一拍要求的列併成一次 Python 呼叫。 */
async function flush(): Promise<void> {
  const batch = pending
  pending = []
  let raws: (RawMeta | null)[] = []
  try {
    raws = await readMeta(batch.map(({ file }) => ({ ipa: file.path, icon: iconPathFor(file) })))
  } catch {}
  batch.forEach(({ file, resolve }, index) => {
    const meta = toMeta(file, raws[index] ?? null)
    storeMeta(file, meta)
    inflight.delete(metaKey(file))
    resolve(meta)
  })
}

export function loadMeta(file: IpaFile): Promise<IpaMeta> {
  const cached = cachedMeta(file)
  if (cached) return Promise.resolve(cached)
  const key = metaKey(file)
  const running = inflight.get(key)
  if (running) return running
  const request = new Promise<IpaMeta>(resolve => {
    if (pending.length === 0) setTimeout(() => void flush(), 0)
    pending.push({ file, resolve })
  })
  inflight.set(key, request)
  return request
}
