import { Button, HStack, Image, List, Section, Spacer, Text, VStack, useEffect, useState } from "scripting"
import { decryptIPA, type DecryptStage } from "../lib/decrypt/index"
import { nextFrame } from "../lib/util"
import { t, type StringKey } from "./i18n"
import {
  AppIcon,
  CLEAR_ROW,
  Chip,
  EncryptionChip,
  IconTile,
  InfoRow,
  PrimaryButton,
  StatusLine,
  useMeta,
  type Status,
  type Tone,
} from "./parts"
import {
  canSign,
  fileName,
  formatSize,
  inspectFully,
  loadCredentials,
  outputPath,
  signMaterial,
  signingEnabled,
  type FullReport,
  type IpaFile,
} from "./store"

const STAGE_KEY: Record<DecryptStage, StringKey> = {
  unpack: "stage.unpack",
  decrypt: "stage.decrypt",
  sign: "stage.sign",
  pack: "stage.pack",
}

interface Produced {
  path: string
  bytes: number
}

export function SourceDetail({ file, onShowLibrary }: { file: IpaFile; onShowLibrary: () => void }) {
  const meta = useMeta(file)
  const [report, setReport] = useState<FullReport | null>(null)
  const [status, setStatusState] = useState<Status | null>(null)
  const [busy, setBusy] = useState<boolean>(false)
  const [produced, setProduced] = useState<Produced | null>(null)
  const [credentials, setCredentials] = useState(loadCredentials)
  const [signing, setSigning] = useState<boolean>(signingEnabled)

  // 設定在另一個分頁，切回來時重讀。
  function refreshSigning(): void {
    setCredentials(loadCredentials())
    setSigning(signingEnabled())
  }

  function setStatus(text: string, tone: Tone = "progress"): void {
    setStatusState({ text, tone })
  }

  useEffect(() => {
    let alive = true
    inspectFully(file)
      .then(next => alive && setReport(next))
      .catch((problem: unknown) => alive && setStatus(String(problem), "error"))
    return () => {
      alive = false
    }
  }, [])

  const willSign = signing && canSign(credentials)
  const encrypted = report ? report.encryptedSlices > 0 : meta?.encrypted ?? null

  let title = willSign ? t("action.decryptSign") : t("action.decrypt")
  let blocked = meta === null
  if (busy) title = t("action.working")
  else if (encrypted === false) {
    title = t("action.plain")
    blocked = true
  } else if (signing && !canSign(credentials)) {
    title = t("action.needCredentials")
    blocked = true
  }

  async function run(): Promise<void> {
    if (!meta) return
    setBusy(true)
    setProduced(null)
    try {
      await nextFrame()
      let sign: Parameters<typeof decryptIPA>[0]["sign"]
      if (willSign) {
        setStatus(t("stage.credentials"))
        await nextFrame()
        sign = await signMaterial()
      }
      setStatus(t("stage.unpack"))
      const result = await decryptIPA({
        ipaPath: file.path,
        outputPath: outputPath(meta, willSign),
        sign,
        onStage: stage => setStatus(t(STAGE_KEY[stage])),
        onLog: line => setStatus(line),
      })
      const bytes = FileManager.statSync(result.ipaPath)?.size ?? 0
      setProduced({ path: result.ipaPath, bytes })
      setStatus(
        result.identifier === null
          ? t("result.decrypted", { n: result.decrypted })
          : t("result.signed", { n: result.decrypted, id: result.identifier }),
        "success"
      )
    } catch (problem) {
      setStatus(String(problem), "error")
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
      onAppear={refreshSigning}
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
            <EncryptionChip encrypted={encrypted} count={report?.encryptedSlices} />
          </HStack>
        </VStack>
      </Section>

      <Section header={<Text>{t("detail.info")}</Text>}>
        <InfoRow title={t("detail.bundleId")} value={meta?.bundleId ?? "—"} />
        <InfoRow title={t("detail.version")} value={meta?.shortVersion ? `${meta.shortVersion} (${meta.build})` : "—"} />
        <InfoRow title={t("detail.size")} value={formatSize(file.bytes)} />
        <InfoRow title={t("detail.binaries")} value={report ? String(report.machos) : t("state.reading")} />
        <InfoRow title={t("detail.file")} value={file.fileName} />
      </Section>

      <Section>
        <VStack listRowBackground={CLEAR_ROW} listRowInsets={0} listRowSeparator="hidden">
          <PrimaryButton title={title} systemImage="lock.open.fill" busy={busy} disabled={blocked} action={run} />
        </VStack>
        {status !== null ? (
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
          <Button action={() => void ShareSheet.present([produced.path])}>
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
          <Button action={onShowLibrary}>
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
