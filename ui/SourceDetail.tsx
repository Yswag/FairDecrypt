import { HStack, Image, Text, Toggle, useState } from "scripting"
import { DecryptView } from "./DecryptView"
import { t } from "./i18n"
import { useMeta } from "./parts"
import { existingOutput, filesLocation, formatSize, outputPath, patchedOutputPath, versionLine, type IpaFile } from "./store"
import { BRAND, GlassCard } from "./theme"
import { useDecrypt } from "./useDecrypt"

export function SourceDetail({ file }: { file: IpaFile }) {
  const meta = useMeta(file)
  const run = useDecrypt()
  const [output, setOutput] = useState<string | null>(null)
  const [patch, setPatch] = useState<boolean>(false)

  const canPatch = meta?.netflixSdk === true
  const withPatch = canPatch && patch
  const encrypted = meta?.encrypted === true
  const patchOnly = withPatch && !encrypted
  const existing = run.phase === "idle" && !withPatch ? existingOutput(meta) : null
  const product = existing ?? output
  const canStart = meta !== null && (meta.encrypted !== false || withPatch)

  function start(): void {
    if (!meta) return
    const target = withPatch ? patchedOutputPath(meta) : outputPath(meta)
    setOutput(target)
    void run.start(file.path, target, { decrypt: withPatch ? encrypted : true, patch: withPatch }).catch(() => undefined)
  }

  const accessory = canPatch ? (
    <GlassCard padding={16}>
      <Toggle value={patch} onChanged={setPatch} disabled={run.phase !== "idle"}>
        <HStack spacing={10}>
          <Image systemName="wrench.and.screwdriver.fill" foregroundStyle={BRAND} />
          <Text font="subheadline" fontWeight="semibold">
            {t("patch.toggle")}
          </Text>
        </HStack>
      </Toggle>
    </GlassCard>
  ) : null

  return (
    <DecryptView
      name={meta?.name ?? file.fileName.replace(/\.ipa$/i, "")}
      facts={versionLine(meta)}
      size={formatSize(file.bytes)}
      iconPath={meta?.iconPath ?? null}
      encrypted={meta?.encrypted ?? null}
      phase={existing ? "done" : run.phase}
      steps={run.steps}
      reached={existing ? run.steps.length - 1 : run.reached}
      fraction={existing ? 1 : run.fraction}
      elapsed={run.elapsed}
      timed={!existing && run.phase !== "idle"}
      caption={run.caption ?? meta?.bundleId ?? " "}
      savedTo={product ? filesLocation(product) : ""}
      cancelling={run.cancelling}
      canStart={canStart}
      actionLabel={patchOnly ? t("action.patch") : undefined}
      actionIcon={patchOnly ? "wrench.and.screwdriver.fill" : undefined}
      accessory={accessory}
      onStart={start}
      onCancel={run.cancel}
      onShare={() => product && void ShareSheet.present([product])}
    />
  )
}
