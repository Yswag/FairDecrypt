import { Navigation, Script, Tab, TabView, useObservable, useState } from "scripting"
import { serveDecrypt } from "./lib/service"
import { presentDecrypt } from "./ui/DecryptPage"
import { currentLanguage, setLanguageChoice, t, type Language, type LanguageChoice } from "./ui/i18n"
import { LibraryTab } from "./ui/LibraryTab"
import { SourcesTab } from "./ui/SourcesTab"
import { pruneMetaCache } from "./ui/store"

const SOURCES = 0
const LIBRARY = 1

function App() {
  const dismiss = Navigation.useDismiss()
  const tab = useObservable<number>(SOURCES)
  const [language, setLanguage] = useState<Language>(currentLanguage)

  function changeLanguage(choice: LanguageChoice): void {
    setLanguage(setLanguageChoice(choice))
  }

  return (
    <TabView key={language} selection={tab} tint="rgba(88,86,214,1)">
      <Tab title={t("tab.sources")} systemImage="shippingbox.fill" value={SOURCES}>
        <SourcesTab onClose={dismiss} onShowLibrary={() => tab.setValue(LIBRARY)} onLanguageChange={changeLanguage} />
      </Tab>
      <Tab title={t("tab.library")} systemImage="lock.open.fill" value={LIBRARY}>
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
