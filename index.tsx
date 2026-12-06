import { Navigation, Script, Tab, TabView, useState } from "scripting"
import { serveDecrypt } from "./lib/service"
import { presentDecrypt } from "./ui/DecryptPage"
import { currentLanguage, setLanguageChoice, t, type Language, type LanguageChoice } from "./ui/i18n"
import { LibraryTab } from "./ui/LibraryTab"
import { SourcesTab } from "./ui/SourcesTab"
import { pruneMetaCache } from "./ui/store"

function App() {
  const dismiss = Navigation.useDismiss()
  const [language, setLanguage] = useState<Language>(currentLanguage)

  function changeLanguage(choice: LanguageChoice): void {
    setLanguage(setLanguageChoice(choice))
  }

  return (
    <TabView key={language} tint="rgba(88,86,214,1)">
      <Tab title={t("tab.sources")} systemImage="shippingbox.fill">
        <SourcesTab onClose={dismiss} onLanguageChange={changeLanguage} />
      </Tab>
      <Tab title={t("tab.library")} systemImage="lock.open.fill">
        <LibraryTab onClose={dismiss} />
      </Tab>
    </TabView>
  )
}

let presented: boolean = false

async function runPage(): Promise<void> {
  presented = true
  try {
    pruneMetaCache()
  } catch {}
  await Navigation.present({ element: <App />, modalPresentationStyle: "fullScreen" })
  Script.exit()
}

serveDecrypt({ canQuit: () => !presented, presentDecrypt })

if (Script.invocation.source === "scriptSessionCall") {
  const stop = Script.onResume(() => {
    stop()
    void runPage()
  })
} else {
  void runPage()
}
