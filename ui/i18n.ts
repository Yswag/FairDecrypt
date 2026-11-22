export type Language = "en" | "zh-Hant" | "zh-Hans"
export type LanguageChoice = "system" | Language

const LANGUAGE_KEY = "language"

const EN = {
  "tab.sources": "Sources",
  "tab.library": "Decrypted",
  "tab.settings": "Settings",

  "common.close": "Close",
  "common.delete": "Delete",
  "common.share": "Share",

  "sources.import": "Import IPA",
  "sources.empty": "No IPAs Yet",
  "sources.deleteTitle": "Delete this IPA?",
  "sources.noneSelected": "None of the selected files is an .ipa",

  "state.encrypted": "Encrypted",
  "state.encryptedCount": "Encrypted ×{n}",
  "state.plain": "Not Encrypted",
  "state.reading": "Reading…",

  "detail.info": "Info",
  "detail.bundleId": "Bundle ID",
  "detail.version": "Version",
  "detail.size": "Size",
  "detail.binaries": "Mach-O",
  "detail.file": "File",
  "detail.output": "Output",

  "action.decrypt": "Decrypt",
  "action.working": "Working…",
  "action.plain": "Not Encrypted",
  "action.showLibrary": "Show in Decrypted",

  "stage.unpack": "Unpacking…",
  "stage.decrypt": "Decrypting…",
  "stage.pack": "Packing…",

  "result.decrypted": "{n} binaries decrypted",

  "library.empty": "Nothing Decrypted Yet",
  "library.deleteTitle": "Delete this IPA?",


  "settings.language": "Language",
  "settings.system": "System",
  "settings.about": "About",
  "settings.version": "Version",


} as const

export type StringKey = keyof typeof EN
type Table = Record<StringKey, string>

const ZH_HANT: Table = {
  "tab.sources": "來源",
  "tab.library": "已解密",
  "tab.settings": "設定",

  "common.close": "關閉",
  "common.delete": "刪除",
  "common.share": "分享",

  "sources.import": "導入 IPA",
  "sources.empty": "還沒有 IPA",
  "sources.deleteTitle": "刪除這份 IPA？",
  "sources.noneSelected": "選取的檔案裡沒有 .ipa",

  "state.encrypted": "已加密",
  "state.encryptedCount": "加密 ×{n}",
  "state.plain": "未加密",
  "state.reading": "讀取中…",

  "detail.info": "資訊",
  "detail.bundleId": "Bundle ID",
  "detail.version": "版本",
  "detail.size": "大小",
  "detail.binaries": "Mach-O",
  "detail.file": "檔案",
  "detail.output": "輸出",

  "action.decrypt": "解密",
  "action.working": "處理中…",
  "action.plain": "未加密",
  "action.showLibrary": "前往「已解密」",

  "stage.unpack": "解壓中…",
  "stage.decrypt": "解密中…",
  "stage.pack": "打包中…",

  "result.decrypted": "已解密 {n} 個二進位",

  "library.empty": "還沒有解密過的 IPA",
  "library.deleteTitle": "刪除這份 IPA？",


  "settings.language": "語言",
  "settings.system": "跟隨系統",
  "settings.about": "關於",
  "settings.version": "版本",


}

const ZH_HANS: Table = {
  "tab.sources": "来源",
  "tab.library": "已解密",
  "tab.settings": "设置",

  "common.close": "关闭",
  "common.delete": "删除",
  "common.share": "分享",

  "sources.import": "导入 IPA",
  "sources.empty": "还没有 IPA",
  "sources.deleteTitle": "删除这个 IPA？",
  "sources.noneSelected": "所选文件中没有 .ipa",

  "state.encrypted": "已加密",
  "state.encryptedCount": "加密 ×{n}",
  "state.plain": "未加密",
  "state.reading": "读取中…",

  "detail.info": "信息",
  "detail.bundleId": "Bundle ID",
  "detail.version": "版本",
  "detail.size": "大小",
  "detail.binaries": "Mach-O",
  "detail.file": "文件",
  "detail.output": "输出",

  "action.decrypt": "解密",
  "action.working": "处理中…",
  "action.plain": "未加密",
  "action.showLibrary": "前往“已解密”",

  "stage.unpack": "解压中…",
  "stage.decrypt": "解密中…",
  "stage.pack": "打包中…",

  "result.decrypted": "已解密 {n} 个二进制文件",

  "library.empty": "还没有解密过的 IPA",
  "library.deleteTitle": "删除这个 IPA？",


  "settings.language": "语言",
  "settings.system": "跟随系统",
  "settings.about": "关于",
  "settings.version": "版本",


}

const TABLES: Record<Language, Table> = { en: EN, "zh-Hant": ZH_HANT, "zh-Hans": ZH_HANS }

/** 每個語言用自己的名字顯示，切換時才找得到自己看得懂的那一個。 */
export const LANGUAGE_NAMES: Record<Language, string> = {
  en: "English",
  "zh-Hant": "繁體中文",
  "zh-Hans": "简体中文",
}

/** `Device.preferredLanguages` 執行期是 undefined，改讀 systemLocales。 */
export function systemLanguage(): Language {
  const locales: string[] = Device.preferredLanguages ?? Device.systemLocales ?? []
  for (const locale of locales) {
    const lower = locale.toLowerCase()
    if (lower.startsWith("en")) return "en"
    if (!lower.startsWith("zh")) continue
    if (lower.includes("hans") || /-(cn|sg|my)\b/.test(lower)) return "zh-Hans"
    return "zh-Hant"
  }
  return "en"
}

export function languageChoice(): LanguageChoice {
  return Storage.get<LanguageChoice>(LANGUAGE_KEY) ?? "system"
}

function resolve(choice: LanguageChoice): Language {
  return choice === "system" ? systemLanguage() : choice
}

let current: Language = resolve(languageChoice())

export function currentLanguage(): Language {
  return current
}

export function setLanguageChoice(choice: LanguageChoice): Language {
  Storage.set(LANGUAGE_KEY, choice)
  current = resolve(choice)
  return current
}

export function t(key: StringKey, vars: Record<string, string | number> = {}): string {
  const template = TABLES[current][key] ?? EN[key]
  return template.replace(/\{(\w+)\}/g, (match: string, name: string) =>
    name in vars ? String(vars[name]) : match
  )
}

export function formatDate(milliseconds: number): string {
  return new Date(milliseconds).toLocaleDateString(current, { year: "numeric", month: "short", day: "numeric" })
}
