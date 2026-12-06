import { Button, Group, List, NavigationStack, Section, useState } from "scripting"
import { formatDate, t } from "./i18n"
import { EmptyState, IpaCard, ROW_INSETS, RoundGlyph, RowSurface, deleteSwipe, rowTint, useMeta } from "./parts"
import { factsLine, listLibrary, removeFile, type IpaFile } from "./store"

function share(file: IpaFile): void {
  void ShareSheet.present([file.path])
}

function LibraryRow({ file, onRemove }: { file: IpaFile; onRemove: (file: IpaFile) => void }) {
  const meta = useMeta(file)
  return (
    <Section>
      <Button
        action={() => share(file)}
        buttonStyle="plain"
        listRowBackground={<RowSurface iconPath={meta?.iconPath ?? null} />}
        listRowInsets={ROW_INSETS}
        trailingSwipeActions={deleteSwipe(() => onRemove(file))}
        contextMenu={{
          menuItems: (
            <Group>
              <Button title={t("common.share")} systemImage="square.and.arrow.up" action={() => share(file)} />
              <Button title={t("common.delete")} systemImage="trash" role="destructive" action={() => onRemove(file)} />
            </Group>
          ),
        }}
      >
        <IpaCard
          file={file}
          meta={meta}
          subtitle={factsLine(meta, file.bytes)}
          note={formatDate(file.modified)}
          trailing={<RoundGlyph systemName="square.and.arrow.up" tint={rowTint(meta)} />}
        />
      </Button>
    </Section>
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
    void withAnimation(refresh)
  }

  return (
    <NavigationStack>
      <List
        navigationTitle={t("tab.library")}
        navigationBarTitleDisplayMode="large"
        listStyle="insetGroup"
        listSectionSpacing={12}
        refreshable={async () => refresh()}
        onAppear={refresh}
        toolbar={{
          topBarLeading: <Button title={t("common.close")} systemImage="xmark" action={onClose} />,
        }}
      >
        {files.length === 0 ? (
          <EmptyState systemName="tray.full" title={t("library.empty")} />
        ) : (
          files.map(file => <LibraryRow key={file.path} file={file} onRemove={file => void remove(file)} />)
        )}
      </List>
    </NavigationStack>
  )
}
