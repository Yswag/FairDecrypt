import { Navigation, Script, Tab, TabView, useObservable, useState } from "scripting"
import { currentLanguage, setLanguageChoice, t, type Language, type LanguageChoice } from "./ui/i18n"
import { LibraryTab } from "./ui/LibraryTab"
import { SettingsTab } from "./ui/SettingsTab"
import { SourcesTab } from "./ui/SourcesTab"
import { pruneMetaCache } from "./ui/store"

const SOURCES = 0
const LIBRARY = 1
const SETTINGS = 2

function App() {
  const dismiss = Navigation.useDismiss()
  const tab = useObservable<number>(SOURCES)
  const [language, setLanguage] = useState<Language>(currentLanguage)

  function changeLanguage(choice: LanguageChoice): void {
    setLanguage(setLanguageChoice(choice))
  }

  // 換語言時以 key 重建整棵分頁，每個畫面重新取字串；選中的分頁存在 observable 裡不會跑掉。
  return (
    <TabView key={language} selection={tab} tint="rgba(88,86,214,1)">
      <Tab title={t("tab.sources")} systemImage="shippingbox.fill" value={SOURCES}>
        <SourcesTab onClose={dismiss} onShowLibrary={() => tab.setValue(LIBRARY)} />
      </Tab>
      <Tab title={t("tab.library")} systemImage="lock.open.fill" value={LIBRARY}>
        <LibraryTab onClose={dismiss} />
      </Tab>
      <Tab title={t("tab.settings")} systemImage="gearshape.fill" value={SETTINGS}>
        <SettingsTab onClose={dismiss} onLanguageChange={changeLanguage} />
      </Tab>
    </TabView>
  )
}

async function runPage(): Promise<void> {
  // 在任何列開始讀資訊之前清，才不會刪到正在寫的圖示。
  try {
    pruneMetaCache()
  } catch {}
  await Navigation.present({ element: <App />, modalPresentationStyle: "fullScreen" })
  Script.exit()
}

void runPage()
