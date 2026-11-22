import { Button, Group, Image, List, NavigationStack, Section, useState } from "scripting"
import { formatDate, t } from "./i18n"
import { EmptyState, IpaRow, useMeta } from "./parts"
import { formatSize, listLibrary, removeFile, type IpaFile } from "./store"

function share(file: IpaFile): void {
  void ShareSheet.present([file.path])
}

function LibraryRow({ file, onRemove }: { file: IpaFile; onRemove: (file: IpaFile) => void }) {
  const meta = useMeta(file)
  const subtitle = [meta?.shortVersion, formatSize(file.bytes), formatDate(file.modified)].filter(Boolean).join(" · ")
  return (
    <Button
      action={() => share(file)}
      buttonStyle="plain"
      contextMenu={{
        menuItems: (
          <Group>
            <Button title={t("common.share")} systemImage="square.and.arrow.up" action={() => share(file)} />
            <Button title={t("common.delete")} systemImage="trash" role="destructive" action={() => onRemove(file)} />
          </Group>
        ),
      }}
    >
      <IpaRow
        file={file}
        meta={meta}
        subtitle={subtitle}
        trailing={<Image systemName="square.and.arrow.up" foregroundStyle="accentColor" />}
      />
    </Button>
  )
}

export function LibraryTab({ onClose }: { onClose: () => void }) {
  const [files, setFiles] = useState<IpaFile[]>(listLibrary)

  function refresh(): void {
    setFiles(listLibrary())
  }

  async function remove(file: IpaFile): Promise<void> {
    const confirmed = await Dialog.confirm({
      title: t("library.deleteTitle"),
      message: file.fileName,
      confirmLabel: t("common.delete"),
    })
    if (!confirmed) return
    await removeFile(file)
    refresh()
  }

  return (
    <NavigationStack>
      <List
        navigationTitle={t("tab.library")}
        navigationBarTitleDisplayMode="large"
        listStyle="insetGroup"
        refreshable={async () => refresh()}
        onAppear={refresh}
        toolbar={{
          topBarLeading: <Button title={t("common.close")} systemImage="xmark" action={onClose} />,
        }}
      >
        {files.length === 0 ? (
          <EmptyState systemName="tray.full" title={t("library.empty")} />
        ) : (
          <Section>
            {files.map(file => (
              <LibraryRow key={file.path} file={file} onRemove={file => void remove(file)} />
            ))}
          </Section>
        )}
      </List>
    </NavigationStack>
  )
}
