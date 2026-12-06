import { useState } from "scripting"
import { DecryptView } from "./DecryptView"
import { useMeta } from "./parts"
import { existingOutput, filesLocation, formatSize, outputPath, versionLine, type IpaFile } from "./store"
import { useDecrypt } from "./useDecrypt"

export function SourceDetail({ file }: { file: IpaFile }) {
  const meta = useMeta(file)
  const run = useDecrypt()
  const [output, setOutput] = useState<string | null>(null)
  const existing = run.phase === "idle" ? existingOutput(meta) : null
  const product = existing ?? output

  function start(): void {
    if (!meta) return
    const target = outputPath(meta)
    setOutput(target)
    void run.start(file.path, target).catch(() => undefined)
  }

  return (
    <DecryptView
      name={meta?.name ?? file.fileName.replace(/\.ipa$/i, "")}
      facts={versionLine(meta)}
      size={formatSize(file.bytes)}
      iconPath={meta?.iconPath ?? null}
      encrypted={meta?.encrypted ?? null}
      phase={existing ? "done" : run.phase}
      reached={existing ? 2 : run.reached}
      fraction={existing ? 1 : run.fraction}
      elapsed={run.elapsed}
      timed={!existing && run.phase !== "idle"}
      caption={run.caption ?? meta?.bundleId ?? " "}
      savedTo={product ? filesLocation(product) : ""}
      cancelling={run.cancelling}
      canStart={meta !== null && meta.encrypted !== false}
      onStart={start}
      onCancel={run.cancel}
      onShare={() => product && void ShareSheet.present([product])}
    />
  )
}
