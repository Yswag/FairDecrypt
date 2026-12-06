import { Navigation, NavigationStack, useEffect, useState } from "scripting"
import { DecryptCancelled, cancelDecrypt, decryptIPA, type DecryptResult, type DecryptStage } from "../lib/ipa"
import type { DecryptJob } from "../lib/service"
import { DecryptView, STEPS, isBusy, type Phase } from "./DecryptView"
import { nextFrame, useMeta } from "./parts"
import { fileName, filesLocation, formatSize, type IpaFile } from "./store"

interface Settle {
  resolve: (result: DecryptResult) => void
  reject: (error: unknown) => void
}

function sourceFile(path: string): IpaFile {
  const stat = FileManager.statSync(path)
  return { path, fileName: fileName(path), bytes: stat?.size ?? 0, modified: stat?.modificationDate ?? 0 }
}

function errorText(problem: unknown): string {
  return problem instanceof Error ? problem.message : String(problem)
}

function DecryptPage({ job, settle }: { job: DecryptJob; settle: Settle }) {
  const dismiss = Navigation.useDismiss()
  const [file] = useState<IpaFile>(() => sourceFile(job.ipa))
  const meta = useMeta(file)
  const [phase, setPhase] = useState<Phase>("prepare")
  const [reached, setReached] = useState<number>(0)
  const [fraction, setFraction] = useState<number>(0)
  const [detail, setDetail] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [started] = useState<number>(() => Date.now())
  const [elapsed, setElapsed] = useState<number>(0)
  const [cancelling, setCancelling] = useState<boolean>(false)
  const busy = isBusy(phase)

  function enter(stage: DecryptStage): void {
    setPhase(stage)
    setReached(STEPS.findIndex(step => step.stage === stage))
  }

  async function run(): Promise<void> {
    await nextFrame()
    try {
      const result = await decryptIPA({
        ipaPath: job.ipa,
        outputPath: job.output,
        onStage: enter,
        onLog: setDetail,
        onProgress: setFraction,
      })
      setFraction(1)
      setPhase("done")
      settle.resolve(result)
    } catch (error) {
      settle.reject(error)
      if (error instanceof DecryptCancelled) {
        setPhase("cancelled")
        dismiss()
        return
      }
      setProblem(errorText(error))
      setPhase("failed")
    }
  }

  useEffect(() => {
    void run()
  }, [])

  useEffect(() => {
    if (!busy) return
    const timer = setInterval(() => setElapsed(Math.floor((Date.now() - started) / 1000)), 1000)
    return () => clearInterval(timer)
  }, [busy])

  return (
    <NavigationStack>
      <DecryptView
        name={meta?.name ?? file.fileName.replace(/\.ipa$/i, "")}
        facts={[meta?.shortVersion ? `v${meta.shortVersion}` : null, formatSize(file.bytes)].filter(Boolean).join("  ·  ")}
        iconPath={meta?.iconPath ?? null}
        phase={phase}
        reached={reached}
        fraction={fraction}
        elapsed={elapsed}
        caption={problem ?? detail ?? " "}
        savedTo={filesLocation(job.output)}
        cancelling={cancelling}
        onCancel={() => {
          setCancelling(true)
          cancelDecrypt()
        }}
        onShare={() => void ShareSheet.present([job.output])}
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
