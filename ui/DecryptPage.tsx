import { Navigation, NavigationStack, useEffect, useState } from "scripting"
import { DecryptCancelled, type DecryptResult } from "../lib/ipa"
import type { DecryptJob } from "../lib/service"
import { DecryptView, type ActionSpec } from "./DecryptView"
import { t } from "./i18n"
import { useMeta } from "./parts"
import { filesLocation, formatSize, statFile, versionLine, type IpaFile } from "./store"
import { useDecrypt } from "./useDecrypt"

interface Settle {
  resolve: (result: DecryptResult) => void
  reject: (error: unknown) => void
}

function DecryptPage({ job, settle }: { job: DecryptJob; settle: Settle }) {
  const dismiss = Navigation.useDismiss()
  const [file] = useState<IpaFile>(() => statFile(job.ipa))
  const meta = useMeta(file)
  const run = useDecrypt("prepare")

  useEffect(() => {
    run.start(job.ipa, job.output).then(settle.resolve, error => {
      settle.reject(error)
      if (error instanceof DecryptCancelled) dismiss()
    })
  }, [])

  return (
    <NavigationStack>
      <DecryptView
        name={meta?.name ?? file.fileName.replace(/\.ipa$/i, "")}
        facts={versionLine(meta)}
        size={formatSize(file.bytes)}
        iconPath={meta?.iconPath ?? null}
        encrypted={meta?.encrypted ?? null}
        phase={run.phase}
        steps={run.steps}
        reached={run.reached}
        fraction={run.fraction}
        elapsed={run.elapsed}
        timed
        caption={run.caption ?? " "}
        savedTo={filesLocation(job.output)}
        cancelling={run.cancelling}
        actions={run.phase === "done" ? [{ key: "share", title: t("common.share"), systemImage: "square.and.arrow.up", kind: "primary", action: () => void ShareSheet.present([job.output]) } satisfies ActionSpec] : []}
        onCancel={run.cancel}
        onClose={dismiss}
      />
    </NavigationStack>
  )
}

export function presentDecrypt(job: DecryptJob): Promise<DecryptResult> {
  return new Promise<DecryptResult>((resolve, reject) => {
    let settled = false
    const settle: Settle = {
      resolve: result => {
        if (settled) return
        settled = true
        resolve(result)
      },
      reject: error => {
        if (settled) return
        settled = true
        reject(error)
      },
    }
    Navigation.present({
      element: <DecryptPage job={job} settle={settle} />,
      modalPresentationStyle: "pageSheet",
      isModalInPresentation: true,
    }).then(() => settle.reject(new DecryptCancelled()), settle.reject)
  })
}
