export type Language = "en" | "zh-Hant" | "zh-Hans"
export type LanguageChoice = "system" | Language

export const LANGUAGE_MENU = false

const LANGUAGE_KEY = "language"

const EN = {
  "tab.sources": "Sources",
  "tab.library": "Decrypted",

  "common.close": "Close",
  "common.delete": "Delete",
  "common.share": "Share",

  "sources.import": "Import IPA",
  "sources.empty": "No IPAs Yet",
  "sources.deleteTitle": "Delete this IPA?",
  "sources.noneSelected": "None of the selected files is an .ipa",

  "state.encrypted": "Encrypted",
  "state.plain": "Not Encrypted",

  "detail.info": "Info",
  "detail.bundleId": "Bundle ID",
  "detail.version": "Version",
  "detail.size": "Size",
  "detail.file": "File",
  "detail.output": "Output",

  "action.decrypt": "Decrypt",
  "action.plain": "Not Encrypted",
  "action.showLibrary": "Show in Decrypted",

  "stage.prepare": "Preparing…",
  "stage.unpack": "Unpacking…",
  "stage.decrypt": "Decrypting…",
  "stage.pack": "Packing…",

  "result.decrypted": "{n} binaries decrypted",
  "result.cancelled": "Cancelled",
  "action.cancel": "Cancel",

  "page.done": "Done",
  "page.failed": "Failed",
  "step.unpack": "Unpack",
  "step.decrypt": "Decrypt",
  "step.pack": "Pack",
  "page.savedTo": "Saved to {path}",
  "place.iphone": "On My iPhone",
  "place.ipad": "On My iPad",
  "place.icloud": "iCloud Drive",

  "library.empty": "Nothing Decrypted Yet",
  "library.deleteTitle": "Delete this IPA?",

  "settings.language": "Language",
  "settings.system": "System",

} as const

export type StringKey = keyof typeof EN
type Table = Record<StringKey, string>

const ZH_HANT: Table = {
  "tab.sources": "來源",
  "tab.library": "已解密",

  "common.close": "關閉",
  "common.delete": "刪除",
  "common.share": "分享",

  "sources.import": "導入 IPA",
  "sources.empty": "還沒有 IPA",
  "sources.deleteTitle": "刪除這份 IPA？",
  "sources.noneSelected": "選取的檔案裡沒有 .ipa",

  "state.encrypted": "已加密",
  "state.plain": "未加密",

  "detail.info": "資訊",
  "detail.bundleId": "Bundle ID",
  "detail.version": "版本",
  "detail.size": "大小",
  "detail.file": "檔案",
  "detail.output": "輸出",

  "action.decrypt": "解密",
  "action.plain": "未加密",
  "action.showLibrary": "前往「已解密」",

  "stage.prepare": "準備中…",
  "stage.unpack": "解壓中…",
  "stage.decrypt": "解密中…",
  "stage.pack": "打包中…",

  "result.decrypted": "已解密 {n} 個二進位",
  "result.cancelled": "已取消",
  "action.cancel": "取消",

  "page.done": "完成",
  "page.failed": "失敗",
  "step.unpack": "解壓",
  "step.decrypt": "解密",
  "step.pack": "打包",
  "page.savedTo": "已保存到 {path}",
  "place.iphone": "我的 iPhone",
  "place.ipad": "我的 iPad",
  "place.icloud": "iCloud 雲碟",

  "library.empty": "還沒有解密過的 IPA",
  "library.deleteTitle": "刪除這份 IPA？",

  "settings.language": "語言",
  "settings.system": "跟隨系統",

}

const ZH_HANS: Table = {
  "tab.sources": "来源",
  "tab.library": "已解密",

  "common.close": "关闭",
  "common.delete": "删除",
  "common.share": "分享",

  "sources.import": "导入 IPA",
  "sources.empty": "还没有 IPA",
  "sources.deleteTitle": "删除这个 IPA？",
  "sources.noneSelected": "所选文件中没有 .ipa",

  "state.encrypted": "已加密",
  "state.plain": "未加密",

  "detail.info": "信息",
  "detail.bundleId": "Bundle ID",
  "detail.version": "版本",
  "detail.size": "大小",
  "detail.file": "文件",
  "detail.output": "输出",

  "action.decrypt": "解密",
  "action.plain": "未加密",
  "action.showLibrary": "前往“已解密”",

  "stage.prepare": "准备中…",
  "stage.unpack": "解压中…",
  "stage.decrypt": "解密中…",
  "stage.pack": "打包中…",

  "result.decrypted": "已解密 {n} 个二进制文件",
  "result.cancelled": "已取消",
  "action.cancel": "取消",

  "page.done": "完成",
  "page.failed": "失败",
  "step.unpack": "解压",
  "step.decrypt": "解密",
  "step.pack": "打包",
  "page.savedTo": "已保存到 {path}",
  "place.iphone": "我的 iPhone",
  "place.ipad": "我的 iPad",
  "place.icloud": "iCloud 云盘",

  "library.empty": "还没有解密过的 IPA",
  "library.deleteTitle": "删除这个 IPA？",

  "settings.language": "语言",
  "settings.system": "跟随系统",

}

const TABLES: Record<Language, Table> = { en: EN, "zh-Hant": ZH_HANT, "zh-Hans": ZH_HANS }

export const LANGUAGE_NAMES: Record<Language, string> = {
  en: "English",
  "zh-Hant": "繁體中文",
  "zh-Hans": "简体中文",
}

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
  if (!LANGUAGE_MENU) return "system"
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
