import { useState } from "scripting"
import { DecryptView } from "./DecryptView"
import { useMeta } from "./parts"
import { factsLine, filesLocation, outputPath, type IpaFile } from "./store"
import { useDecrypt } from "./useDecrypt"

export function SourceDetail({ file }: { file: IpaFile }) {
  const meta = useMeta(file)
  const run = useDecrypt()
  const [output, setOutput] = useState<string | null>(null)

  function start(): void {
    if (!meta) return
    const target = outputPath(meta)
    setOutput(target)
    void run.start(file.path, target).catch(() => undefined)
  }

  return (
    <DecryptView
      name={meta?.name ?? file.fileName.replace(/\.ipa$/i, "")}
      facts={factsLine(meta, file.bytes)}
      iconPath={meta?.iconPath ?? null}
      encrypted={meta?.encrypted ?? null}
      phase={run.phase}
      reached={run.reached}
      fraction={run.fraction}
      elapsed={run.elapsed}
      caption={run.caption ?? meta?.bundleId ?? " "}
      savedTo={output ? filesLocation(output) : ""}
      cancelling={run.cancelling}
      canStart={meta !== null && meta.encrypted !== false}
      onStart={start}
      onCancel={run.cancel}
      onShare={() => output && void ShareSheet.present([output])}
    />
  )
}
