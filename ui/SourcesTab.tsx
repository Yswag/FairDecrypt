import { Button, List, Menu, NavigationLink, NavigationStack, Picker, Section, Text, VStack, useState } from "scripting"
import { LANGUAGE_MENU, LANGUAGE_NAMES, languageChoice, t, type Language, type LanguageChoice } from "./i18n"
import { EmptyState, EncryptionBadge, IpaCard, ROW_INSETS, RowSurface, useMeta } from "./parts"
import { SourceDetail } from "./SourceDetail"
import { factsLine, importSources, listSources, removeFile, type IpaFile } from "./store"

function SourceRow({ file, onRemove }: {
  file: IpaFile
  onRemove: (file: IpaFile) => void
}) {
  const meta = useMeta(file)
  return (
    <Section>
      <VStack
        listRowBackground={<RowSurface iconPath={meta?.iconPath ?? null} />}
        listRowInsets={ROW_INSETS}
        contextMenu={{
          menuItems: <Button title={t("common.delete")} systemImage="trash" role="destructive" action={() => onRemove(file)} />,
        }}
      >
        <NavigationLink destination={<SourceDetail file={file} />}>
          <IpaCard
            file={file}
            meta={meta}
            subtitle={factsLine(meta, file.bytes)}
            trailing={<EncryptionBadge encrypted={meta?.encrypted ?? null} />}
          />
        </NavigationLink>
      </VStack>
    </Section>
  )
}

const LANGUAGES: Language[] = ["zh-Hant", "zh-Hans", "en"]

export function SourcesTab({ onClose, onLanguageChange }: {
  onClose: () => void
  onLanguageChange: (choice: LanguageChoice) => void
}) {
  const [files, setFiles] = useState<IpaFile[]>(listSources)
  const [busy, setBusy] = useState<boolean>(false)
  const [error, setError] = useState<string | null>(null)

  function refresh(): void {
    setFiles(listSources())
  }

  async function importIPA(): Promise<void> {
    setBusy(true)
    try {
      await importSources()
      refresh()
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : String(problem))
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
        listSectionSpacing={12}
        refreshable={async () => refresh()}
        onAppear={refresh}
        toast={{
          message: error ?? "",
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
          files.map(file => (
            <SourceRow key={file.path} file={file} onRemove={file => void remove(file)} />
          ))
        )}
      </List>
    </NavigationStack>
  )
}
