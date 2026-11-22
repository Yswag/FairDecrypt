import { Button, List, Menu, NavigationLink, NavigationStack, Picker, Section, Text, VStack, useState } from "scripting"
import { LANGUAGE_MENU, LANGUAGE_NAMES, languageChoice, t, type Language, type LanguageChoice } from "./i18n"
import { EmptyState, EncryptionChip, IpaRow, useMeta, type Status } from "./parts"
import { SourceDetail } from "./SourceDetail"
import { formatSize, importSources, listSources, removeFile, type IpaFile } from "./store"

function SourceRow({ file, onShowLibrary, onRemove }: {
  file: IpaFile
  onShowLibrary: () => void
  onRemove: (file: IpaFile) => void
}) {
  const meta = useMeta(file)
  const subtitle = [meta?.shortVersion, formatSize(file.bytes)].filter(Boolean).join(" · ")
  return (
    <VStack
      contextMenu={{
        menuItems: (
          <Button title={t("common.delete")} systemImage="trash" role="destructive" action={() => onRemove(file)} />
        ),
      }}
    >
      <NavigationLink destination={<SourceDetail file={file} onShowLibrary={onShowLibrary} />}>
        <IpaRow
          file={file}
          meta={meta}
          subtitle={subtitle}
          trailing={<EncryptionChip encrypted={meta?.encrypted ?? null} />}
        />
      </NavigationLink>
    </VStack>
  )
}

const LANGUAGES: Language[] = ["zh-Hant", "zh-Hans", "en"]

export function SourcesTab({ onClose, onShowLibrary, onLanguageChange }: {
  onClose: () => void
  onShowLibrary: () => void
  onLanguageChange: (choice: LanguageChoice) => void
}) {
  const [files, setFiles] = useState<IpaFile[]>(listSources)
  const [busy, setBusy] = useState<boolean>(false)
  const [error, setError] = useState<Status | null>(null)

  function refresh(): void {
    setFiles(listSources())
  }

  async function importIPA(): Promise<void> {
    setBusy(true)
    try {
      await importSources()
      refresh()
    } catch (problem) {
      setError({ text: String(problem), tone: "error" })
    } finally {
      setBusy(false)
    }
  }

  async function remove(file: IpaFile): Promise<void> {
    const confirmed = await Dialog.confirm({
      title: t("sources.deleteTitle"),
      message: file.fileName,
      confirmLabel: t("common.delete"),
    })
    if (!confirmed) return
    await removeFile(file)
    refresh()
  }

  const languageMenu = (
    <Menu key="language" title={t("settings.language")} systemImage="globe">
      <Picker
        title={t("settings.language")}
        value={languageChoice()}
        onChanged={(value: string) => onLanguageChange(value as LanguageChoice)}
        pickerStyle="inline"
      >
        <Text tag="system">{t("settings.system")}</Text>
        {LANGUAGES.map(language => (
          <Text key={language} tag={language}>
            {LANGUAGE_NAMES[language]}
          </Text>
        ))}
      </Picker>
    </Menu>
  )

  return (
    <NavigationStack>
      <List
        navigationTitle={t("tab.sources")}
        navigationBarTitleDisplayMode="large"
        listStyle="insetGroup"
        refreshable={async () => refresh()}
        onAppear={refresh}
        toast={{
          message: error?.text ?? "",
          isPresented: error !== null,
          onChanged: (shown: boolean) => !shown && setError(null),
          position: "bottom",
        }}
        toolbar={{
          topBarLeading: <Button title={t("common.close")} systemImage="xmark" action={onClose} />,
          topBarTrailing: [
            ...(LANGUAGE_MENU ? [languageMenu] : []),
            <Button key="import" title={t("sources.import")} systemImage="plus" action={importIPA} disabled={busy} />,
          ],
        }}
      >
        {files.length === 0 ? (
          <EmptyState
            systemName="square.and.arrow.down.on.square"
            title={t("sources.empty")}
            actionTitle={t("sources.import")}
            action={importIPA}
          />
        ) : (
          <Section>
            {files.map(file => (
              <SourceRow
                key={file.path}
                file={file}
                onShowLibrary={onShowLibrary}
                onRemove={file => void remove(file)}
              />
            ))}
          </Section>
        )}
      </List>
    </NavigationStack>
  )
}
