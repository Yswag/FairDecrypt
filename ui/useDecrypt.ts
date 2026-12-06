import { useEffect, useState } from "scripting"
import { DecryptCancelled, cancelDecrypt, decryptIPA, type DecryptResult, type DecryptStage } from "../lib/ipa"
import { t } from "./i18n"
import { nextFrame } from "./parts"

export type Phase = "idle" | "prepare" | DecryptStage | "done" | "failed"

export const STAGES: DecryptStage[] = ["unpack", "decrypt", "pack"]

export function isBusy(phase: Phase): boolean {
  return phase === "prepare" || phase === "unpack" || phase === "decrypt" || phase === "pack"
}

export interface DecryptRun {
  phase: Phase
  reached: number
  fraction: number
  elapsed: number
  caption: string | null
  cancelling: boolean
  start: (ipa: string, output: string) => Promise<DecryptResult>
  cancel: () => void
}

function errorText(problem: unknown): string {
  return problem instanceof Error ? problem.message : String(problem)
}

export function useDecrypt(initial: Phase = "idle"): DecryptRun {
  const [phase, setPhase] = useState<Phase>(initial)
  const [reached, setReached] = useState<number>(0)
  const [fraction, setFraction] = useState<number>(0)
  const [caption, setCaption] = useState<string | null>(null)
  const [started, setStarted] = useState<number>(() => Date.now())
  const [elapsed, setElapsed] = useState<number>(0)
  const [cancelling, setCancelling] = useState<boolean>(false)
  const busy = isBusy(phase)

  useEffect(() => {
    if (!busy) return
    const timer = setInterval(() => setElapsed(Math.floor((Date.now() - started) / 1000)), 1000)
    return () => clearInterval(timer)
  }, [busy, started])

  function enter(stage: DecryptStage): void {
    setPhase(stage)
    setReached(STAGES.indexOf(stage))
  }

  async function start(ipa: string, output: string): Promise<DecryptResult> {
    setPhase("prepare")
    setReached(0)
    setFraction(0)
    setCaption(null)
    setStarted(Date.now())
    setElapsed(0)
    setCancelling(false)
    await nextFrame()
    try {
      const result = await decryptIPA({ ipaPath: ipa, outputPath: output, onStage: enter, onLog: setCaption, onProgress: setFraction })
      setFraction(1)
      setPhase("done")
      HapticFeedback.notificationSuccess()
      return result
    } catch (error) {
      if (error instanceof DecryptCancelled) {
        setPhase("idle")
        setReached(0)
        setFraction(0)
        setCaption(t("result.cancelled"))
      } else {
        setCaption(errorText(error))
        setPhase("failed")
        HapticFeedback.notificationError()
      }
      throw error
    }
  }

  function cancel(): void {
    setCancelling(true)
    cancelDecrypt()
  }

  return { phase, reached, fraction, elapsed, caption, cancelling, start, cancel }
}
