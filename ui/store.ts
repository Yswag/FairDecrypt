import { inspectIPA, openIPA, type IpaEntries } from "../lib"
import { parseMachO } from "../lib/inspect/macho"
import { readP12, type P12Identity } from "../lib/p12read"
import { parseProvisioningProfile, type ProvisioningProfile } from "../lib/sign"
import { readBytes } from "../lib/sign/bundle"
import { asDict, parsePlist, type PlistDict } from "../lib/util"
import { t } from "./i18n"

const PASSWORD_KEY = "p12-password"
const SIGN_KEY = "sign-output"
const CERT_NAME_KEY = "certificate-name"
const META_KEY = "ipa-meta"

const P12_NAME = "signing.p12"
const PROFILE_NAME = "signing.mobileprovision"
const FALLBACK_IDENTIFIER = "com.fairplay.decrypt"

// --- locations ------------------------------------------------------------------------------

export function sourcesDirectory(): string {
  return FileManager.documentsDirectory + "/app-temp"
}

/** 解密成品與簽名憑證共用這個資料夾；清單只挑 `.ipa`。 */
export function libraryDirectory(): string {
  return FileManager.documentsDirectory + "/FairDecrypt"
}

function iconDirectory(): string {
  return FileManager.appGroupDocumentsDirectory + "/FairDecrypt/icons"
}

function credentialPath(name: string): string {
  return libraryDirectory() + "/" + name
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

/** 成品檔名：`App 1.2.3-decrypted.ipa`／`-signed.ipa`。 */
export function outputPath(meta: IpaMeta, signed: boolean): string {
  const base = [meta.name, meta.shortVersion].filter(Boolean).join(" ").replace(/[\/:\\]/g, "_").trim()
  return `${libraryDirectory()}/${base}${signed ? "-signed" : "-decrypted"}.ipa`
}

export function isSignedOutput(file: IpaFile): boolean {
  return /-signed\.ipa$/i.test(file.fileName)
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

// --- signing --------------------------------------------------------------------------------

export function signingEnabled(): boolean {
  return Storage.get<boolean>(SIGN_KEY) ?? true
}

export function setSigningEnabled(value: boolean): void {
  Storage.set(SIGN_KEY, value)
}

export interface Credentials {
  certificate: boolean
  certificateName: string | null
  profile: ProfileSummary | null
}

export interface ProfileSummary {
  name: string | null
  identifier: string
  teamIdentifier: string | null
  expires: number | null
}

/** 簽名用的 bundle id：描述檔的 `application-identifier` 去掉 TeamID。 */
function bundleIdentifier(profile: ProvisioningProfile): string {
  const application = profile.applicationIdentifier
  if (!application) return FALLBACK_IDENTIFIER
  const suffix = application.slice(application.indexOf(".") + 1)
  if (!suffix || suffix.includes("*")) return FALLBACK_IDENTIFIER
  return suffix
}

function readProfile(): ProvisioningProfile | null {
  const path = credentialPath(PROFILE_NAME)
  if (!FileManager.existsSync(path)) return null
  try {
    return parseProvisioningProfile(readBytes(path))
  } catch {
    return null
  }
}

function summarize(profile: ProvisioningProfile): ProfileSummary {
  return {
    name: profile.name,
    identifier: bundleIdentifier(profile),
    teamIdentifier: profile.teamIdentifier,
    expires: profile.expirationDate?.getTime() ?? null,
  }
}

export function loadCredentials(): Credentials {
  const certificate = FileManager.existsSync(credentialPath(P12_NAME))
  const profile = readProfile()
  return {
    certificate,
    certificateName: certificate ? Storage.get<string>(CERT_NAME_KEY) ?? null : null,
    profile: profile ? summarize(profile) : null,
  }
}

export function canSign(credentials: Credentials): boolean {
  return credentials.certificate && credentials.profile !== null
}

/** 憑證 subject 裡的 commonName（OID 2.5.4.3）；只為了顯示，找不到就算了。 */
function commonName(certificate: Uint8Array): string | null {
  for (let index = 0; index + 6 < certificate.length; index++) {
    if (certificate[index] !== 0x06 || certificate[index + 1] !== 0x03) continue
    if (certificate[index + 2] !== 0x55 || certificate[index + 3] !== 0x04 || certificate[index + 4] !== 0x03) continue
    const tag = certificate[index + 5]
    const length = certificate[index + 6]
    if ((tag !== 0x0c && tag !== 0x13) || length >= 0x80) continue
    const start = index + 7
    const value = new TextDecoder().decode(certificate.slice(start, start + length))
    if (value) return value
  }
  return null
}

function askPassword(): Promise<string | null | undefined> {
  return Dialog.prompt({
    title: t("password.title"),
    message: t("password.message"),
    obscureText: true,
    confirmLabel: t("common.confirm"),
  })
}

/** 回傳 false 表示使用者取消。 */
export async function importCertificate(): Promise<boolean> {
  const picked = await DocumentPicker.pickFiles({ types: ["com.rsa.pkcs-12"], shouldShowFileExtensions: true })
  const source = picked[0]
  if (!source) return false

  const password = await askPassword()
  if (typeof password !== "string" || !password) return false

  let identity: P12Identity
  try {
    identity = readP12(readBytes(source), password)
  } catch (problem) {
    throw new Error(t("password.wrong", { error: String(problem) }))
  }

  await FileManager.createDirectory(libraryDirectory(), true)
  const target = credentialPath(P12_NAME)
  if (FileManager.existsSync(target)) await FileManager.remove(target)
  await FileManager.copyFile(source, target)
  Keychain.set(PASSWORD_KEY, password)
  const name = commonName(identity.certificate)
  if (name) Storage.set(CERT_NAME_KEY, name)
  else Storage.remove(CERT_NAME_KEY)
  return true
}

/** 回傳描述檔的 bundle id；取消回 null。 */
export async function importProfile(): Promise<string | null> {
  const picked = await DocumentPicker.pickFiles({ types: ["public.data"], shouldShowFileExtensions: true })
  const source = picked[0]
  if (!source) return null

  let profile: ProvisioningProfile
  try {
    profile = parseProvisioningProfile(readBytes(source))
  } catch (problem) {
    throw new Error(t("toast.profileUnreadable", { error: String(problem) }))
  }

  await FileManager.createDirectory(libraryDirectory(), true)
  const target = credentialPath(PROFILE_NAME)
  if (FileManager.existsSync(target)) await FileManager.remove(target)
  await FileManager.copyFile(source, target)
  return bundleIdentifier(profile)
}

export async function removeCertificate(): Promise<void> {
  const path = credentialPath(P12_NAME)
  if (FileManager.existsSync(path)) await FileManager.remove(path)
  Keychain.remove(PASSWORD_KEY)
  Storage.remove(CERT_NAME_KEY)
}

export async function removeProfile(): Promise<void> {
  const path = credentialPath(PROFILE_NAME)
  if (FileManager.existsSync(path)) await FileManager.remove(path)
}

/** 密碼只放 Keychain；Storage 裡若還有明文的就搬過去並刪掉。 */
function savedPassword(): string | null {
  const plain = Storage.get<string>(PASSWORD_KEY)
  if (plain) {
    Keychain.set(PASSWORD_KEY, plain)
    Storage.remove(PASSWORD_KEY)
  }
  return Keychain.get(PASSWORD_KEY) ?? null
}

/** 用存著的密碼解 p12；解不開就清掉，請使用者重新輸入。 */
async function loadIdentity(): Promise<P12Identity | null> {
  const bytes = readBytes(credentialPath(P12_NAME))
  const saved = savedPassword()
  if (saved) {
    try {
      return readP12(bytes, saved)
    } catch {
      Keychain.remove(PASSWORD_KEY)
    }
  }
  const entered = await askPassword()
  if (typeof entered !== "string" || !entered) return null
  const identity = readP12(bytes, entered)
  Keychain.set(PASSWORD_KEY, entered)
  return identity
}

export interface SignMaterial {
  profile: ProvisioningProfile
  certificate: Uint8Array
  privateKey: P12Identity["privateKey"]
  identifier: string
}

export async function signMaterial(): Promise<SignMaterial> {
  const identity = await loadIdentity()
  if (!identity) throw new Error(t("password.required"))
  const profile = parseProvisioningProfile(readBytes(credentialPath(PROFILE_NAME)))
  return {
    profile,
    certificate: identity.certificate,
    privateKey: identity.privateKey,
    identifier: bundleIdentifier(profile),
  }
}
