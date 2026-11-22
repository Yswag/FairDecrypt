import { Button, HStack, Image, List, Section, Spacer, Text, VStack, useState } from "scripting"
import { DecryptCancelled, cancelDecrypt, decryptIPA, type DecryptStage } from "../lib/ipa"
import { t, type StringKey } from "./i18n"
import {
  AppIcon,
  CLEAR_ROW,
  Chip,
  EncryptionChip,
  IconTile,
  InfoRow,
  CancelButton,
  PrimaryButton,
  ProgressCard,
  StatusLine,
  nextFrame,
  useMeta,
  type Status,
  type Tone,
} from "./parts"
import { fileName, formatSize, outputPath, type IpaFile } from "./store"

const STAGE_KEY: Record<DecryptStage, StringKey> = {
  unpack: "stage.unpack",
  decrypt: "stage.decrypt",
  pack: "stage.pack",
}

interface Produced {
  path: string
  bytes: number
}

export function SourceDetail({ file, onShowLibrary }: { file: IpaFile; onShowLibrary: () => void }) {
  const meta = useMeta(file)
  const [status, setStatusState] = useState<Status | null>(null)
  const [busy, setBusy] = useState<boolean>(false)
  const [produced, setProduced] = useState<Produced | null>(null)
  const [stage, setStage] = useState<DecryptStage>("unpack")
  const [detail, setDetail] = useState<string | null>(null)
  const [fraction, setFraction] = useState<number>(0)
  const [cancelling, setCancelling] = useState<boolean>(false)

  function setStatus(text: string, tone: Tone = "progress"): void {
    setStatusState({ text, tone })
  }

  const encrypted = meta?.encrypted ?? null

  let title = t("action.decrypt")
  let blocked = meta === null
  if (encrypted === false) {
    title = t("action.plain")
    blocked = true
  }

  async function run(): Promise<void> {
    if (!meta) return
    setBusy(true)
    setProduced(null)
    setStatusState(null)
    setStage("unpack")
    setDetail(null)
    setFraction(0)
    setCancelling(false)
    try {
      await nextFrame()
      const result = await decryptIPA({
        ipaPath: file.path,
        outputPath: outputPath(meta),
        onStage: setStage,
        onLog: setDetail,
        onProgress: setFraction,
      })
      const bytes = FileManager.statSync(result.ipaPath)?.size ?? 0
      setProduced({ path: result.ipaPath, bytes })
      setStatus(t("result.decrypted", { n: result.decrypted }), "success")
    } catch (problem) {
      if (problem instanceof DecryptCancelled) setStatus(t("result.cancelled"), "cancelled")
      else setStatus(problem instanceof Error ? problem.message : String(problem), "error")
    } finally {
      setBusy(false)
    }
  }

  const name = meta?.name ?? file.fileName.replace(/\.ipa$/i, "")

  return (
    <List
      navigationTitle={name}
      navigationBarTitleDisplayMode="inline"
      listStyle="insetGroup"
      navigationBarBackButtonHidden={busy}
      interactiveDismissDisabled={busy}
    >
      <Section>
        <VStack
          spacing={14}
          padding={{ top: 8, bottom: 4 }}
          frame={{ maxWidth: "infinity" }}
          listRowBackground={CLEAR_ROW}
          listRowInsets={0}
        >
          <VStack shadow={{ color: "rgba(0,0,0,0.18)", radius: 14, y: 6 }}>
            <AppIcon path={meta?.iconPath ?? null} size={96} />
          </VStack>
          <VStack spacing={4}>
            <Text font="title2" fontWeight="bold" lineLimit={2} multilineTextAlignment="center">
              {name}
            </Text>
            <Text font="subheadline" foregroundStyle="secondaryLabel" lineLimit={1}>
              {meta?.bundleId ?? " "}
            </Text>
          </VStack>
          <HStack spacing={6}>
            {meta?.shortVersion ? <Chip text={meta.shortVersion} color="secondaryLabel" fill="tertiarySystemFill" /> : null}
            <Chip text={formatSize(file.bytes)} color="secondaryLabel" fill="tertiarySystemFill" />
            <EncryptionChip encrypted={encrypted} />
          </HStack>
        </VStack>
      </Section>

      <Section header={<Text>{t("detail.info")}</Text>}>
        <InfoRow title={t("detail.bundleId")} value={meta?.bundleId ?? "—"} />
        <InfoRow title={t("detail.version")} value={meta?.shortVersion ? `${meta.shortVersion} (${meta.build})` : "—"} />
        <InfoRow title={t("detail.size")} value={formatSize(file.bytes)} />
        <InfoRow title={t("detail.file")} value={file.fileName} />
      </Section>

      {busy ? (
        <Section>
          <ProgressCard title={t(STAGE_KEY[stage])} detail={detail} fraction={fraction} />
        </Section>
      ) : null}

      <Section>
        <VStack listRowBackground={CLEAR_ROW} listRowInsets={0} listRowSeparator="hidden">
          {busy ? (
            <CancelButton
              cancelling={cancelling}
              onCancel={() => {
                setCancelling(true)
                cancelDecrypt()
              }}
            />
          ) : (
            <PrimaryButton title={title} systemImage="lock.open.fill" busy={false} disabled={blocked} action={run} />
          )}
        </VStack>
        {status !== null && !busy ? (
          <VStack
            listRowBackground={CLEAR_ROW}
            listRowInsets={{ top: 12, leading: 8, bottom: 0, trailing: 8 }}
            listRowSeparator="hidden"
          >
            <StatusLine status={status} />
          </VStack>
        ) : null}
      </Section>

      {produced !== null ? (
        <Section header={<Text>{t("detail.output")}</Text>}>
          <Button action={() => void ShareSheet.present([produced.path])} disabled={busy}>
            <HStack spacing={12}>
              <IconTile systemName="shippingbox.fill" color="systemGreen" />
              <VStack alignment="leading" spacing={2}>
                <Text foregroundStyle="label" lineLimit={1}>
                  {fileName(produced.path)}
                </Text>
                <Text font="caption" foregroundStyle="secondaryLabel">
                  {formatSize(produced.bytes)}
                </Text>
              </VStack>
              <Spacer />
              <Image systemName="square.and.arrow.up" foregroundStyle="accentColor" />
            </HStack>
          </Button>
          <Button action={onShowLibrary} disabled={busy}>
            <HStack spacing={12}>
              <IconTile systemName="tray.full.fill" color="systemIndigo" />
              <Text foregroundStyle="label">{t("action.showLibrary")}</Text>
              <Spacer />
              <Image systemName="chevron.right" font="footnote" fontWeight="semibold" foregroundStyle="tertiaryLabel" />
            </HStack>
          </Button>
        </Section>
      ) : null}
    </List>
  )
}
