import {
  Button,
  Circle,
  HStack,
  Image,
  ProgressView,
  Rectangle,
  Spacer,
  Text,
  VStack,
  ZStack,
  gradient,
  type Color,
  type ShapeStyle,
} from "scripting"
import type { DecryptStage } from "../lib/ipa"
import { AccentWash, accentColor, iconColors } from "./accent"
import { t, type StringKey } from "./i18n"
import { AppIcon, loadImage } from "./parts"

export type Phase = "prepare" | DecryptStage | "done" | "failed" | "cancelled"

type StepState = "pending" | "active" | "done" | "failed"

export interface DecryptViewProps {
  name: string
  facts: string
  iconPath: string | null
  phase: Phase
  reached: number
  fraction: number
  elapsed: number
  caption: string
  savedTo: string
  cancelling: boolean
  onCancel: () => void
  onShare: () => void
  onClose: () => void
}

const FALLBACK_TINT: Color = "systemIndigo"
const RING_SIZE = 184
const RING_WIDTH = 7
const ICON_SIZE = 116
const BUTTON_HEIGHT = 56
const GLASS = Number.parseInt(Device.systemVersion, 10) >= 26
const CARD_SHAPE = { type: "rect", cornerRadius: 28, style: "continuous" } as const
const SMOOTH = Animation.smooth({ duration: 0.35 })

export const STEPS: { stage: DecryptStage; label: StringKey; icon: string }[] = [
  { stage: "unpack", label: "step.unpack", icon: "archivebox.fill" },
  { stage: "decrypt", label: "step.decrypt", icon: "lock.open.fill" },
  { stage: "pack", label: "step.pack", icon: "shippingbox.fill" },
]

const PHASE_KEY: Record<Phase, StringKey> = {
  prepare: "stage.prepare",
  unpack: "stage.unpack",
  decrypt: "stage.decrypt",
  pack: "stage.pack",
  done: "page.done",
  failed: "page.failed",
  cancelled: "result.cancelled",
}

export function isBusy(phase: Phase): boolean {
  return phase === "prepare" || phase === "unpack" || phase === "decrypt" || phase === "pack"
}

function stepState(index: number, reached: number, phase: Phase): StepState {
  if (phase === "done") return "done"
  if (index < reached) return "done"
  if (index > reached) return "pending"
  if (phase === "failed") return "failed"
  return phase === "prepare" ? "pending" : "active"
}

function clock(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`
}

function Backdrop({ image, colors }: { image: UIImage | null; colors: RGBAColor[] }) {
  return (
    <ZStack alignment="top" ignoresSafeArea allowsHitTesting={false} accessibilityHidden>
      <Rectangle fill="systemBackground" />
      <AccentWash colors={colors} />
      {image ? (
        <Image
          image={image}
          resizable
          aspectRatio={{ contentMode: "fill" }}
          frame={{ width: 420, height: 420 }}
          blur={90}
          opacity={0.55}
          offset={{ x: 0, y: -120 }}
        />
      ) : null}
      <Rectangle
        fill={gradient("linear", {
          stops: [
            { color: "clear", location: 0.2 },
            { color: "systemBackground", location: 0.78 },
          ],
          startPoint: "top",
          endPoint: "bottom",
        })}
      />
    </ZStack>
  )
}

function ResultMark({ phase }: { phase: Phase }) {
  if (phase !== "done" && phase !== "failed") return null
  const done = phase === "done"
  return (
    <ZStack frame={{ width: 40, height: 40 }} transition={Transition.scale().combined(Transition.opacity())}>
      <Circle fill="systemBackground" />
      <Circle fill={done ? "systemGreen" : "systemRed"} frame={{ width: 32, height: 32 }} />
      <Image systemName={done ? "checkmark" : "exclamationmark"} font="subheadline" fontWeight="heavy" foregroundStyle="white" />
    </ZStack>
  )
}

function ProgressRing({ fraction, tint, phase, iconPath }: {
  fraction: number
  tint: Color
  phase: Phase
  iconPath: string | null
}) {
  const stroke: ShapeStyle = phase === "failed" ? "systemRed" : tint
  return (
    <ZStack
      frame={{ width: RING_SIZE, height: RING_SIZE }}
      overlay={{ alignment: "bottomTrailing", content: <ResultMark phase={phase} /> }}
    >
      <Circle stroke={{ shapeStyle: "quaternarySystemFill", strokeStyle: { lineWidth: RING_WIDTH } }} />
      <Circle
        trim={{ from: 0, to: Math.max(0.001, fraction) }}
        stroke={{ shapeStyle: stroke, strokeStyle: { lineWidth: RING_WIDTH, lineCap: "round" } }}
        rotationEffect={-90}
        animation={{ animation: SMOOTH, value: fraction }}
      />
      <VStack shadow={{ color: "rgba(0,0,0,0.28)", radius: 20, y: 10 }}>
        <AppIcon path={iconPath} size={ICON_SIZE} />
      </VStack>
    </ZStack>
  )
}

function StepDot({ state, icon, tint }: { state: StepState; icon: string; tint: Color }) {
  const fill: ShapeStyle = state === "done" ? tint : state === "failed" ? "systemRed" : "tertiarySystemFill"
  const glyph = state === "done" ? "checkmark" : state === "failed" ? "xmark" : icon
  const glyphStyle: ShapeStyle = state === "done" || state === "failed" ? "white" : state === "active" ? tint : "tertiaryLabel"
  return (
    <ZStack frame={{ width: 40, height: 40 }} animation={{ animation: SMOOTH, value: state }}>
      <Circle fill={fill} />
      {state === "active" ? <Circle stroke={{ shapeStyle: tint, strokeStyle: { lineWidth: 2 } }} /> : null}
      <Image systemName={glyph} font="subheadline" fontWeight="bold" foregroundStyle={glyphStyle} contentTransition="symbolEffectReplace" />
    </ZStack>
  )
}

function StepTrack({ reached, phase, tint }: { reached: number; phase: Phase; tint: Color }) {
  return (
    <HStack alignment="top" spacing={0}>
      {STEPS.map((step, index) => {
        const state = stepState(index, reached, phase)
        return (
          <HStack key={step.stage} alignment="top" spacing={0} frame={{ maxWidth: index === 0 ? undefined : "infinity" }}>
            {index > 0 ? (
              <Rectangle
                fill={state === "pending" ? "tertiarySystemFill" : tint}
                frame={{ height: 2, maxWidth: "infinity" }}
                padding={{ top: 19, horizontal: 6 }}
                animation={{ animation: SMOOTH, value: state }}
              />
            ) : null}
            <VStack spacing={6} frame={{ width: 56 }}>
              <StepDot state={state} icon={step.icon} tint={tint} />
              <Text font="caption" fontWeight="medium" foregroundStyle={state === "pending" ? "tertiaryLabel" : "secondaryLabel"}>
                {t(step.label)}
              </Text>
            </VStack>
          </HStack>
        )
      })}
    </HStack>
  )
}

function StatusCard({ children }: { children: (JSX.Element | null)[] }) {
  return (
    <VStack
      alignment="leading"
      spacing={16}
      padding={20}
      frame={{ maxWidth: "infinity", alignment: "leading" }}
      background={GLASS ? undefined : { style: "thinMaterial", shape: CARD_SHAPE }}
      glassEffect={GLASS ? { glass: UIGlass.regular(), shape: CARD_SHAPE } : undefined}
    >
      {children}
    </VStack>
  )
}

function ActionButton({ title, systemImage, fill, foreground, disabled, busy, action }: {
  title: string
  systemImage: string
  fill: ShapeStyle | null
  foreground: ShapeStyle
  disabled?: boolean
  busy?: boolean
  action: () => void
}) {
  const label = (
    <HStack spacing={8} frame={{ maxWidth: "infinity", height: BUTTON_HEIGHT }} contentShape="capsule">
      {busy ? <ProgressView controlSize="small" /> : <Image systemName={systemImage} fontWeight="semibold" foregroundStyle={foreground} />}
      <Text font="headline" foregroundStyle={foreground}>
        {title}
      </Text>
    </HStack>
  )
  return (
    <Button action={action} disabled={disabled} buttonStyle="plain" frame={{ maxWidth: "infinity" }}>
      {fill ? (
        <VStack frame={{ maxWidth: "infinity" }} background={{ style: fill, shape: "capsule" }}>{label}</VStack>
      ) : (
        <VStack
          frame={{ maxWidth: "infinity" }}
          background={GLASS ? undefined : { style: "thinMaterial", shape: "capsule" }}
          glassEffect={GLASS ? { glass: UIGlass.regular().interactive(true), shape: "capsule" } : undefined}
        >
          {label}
        </VStack>
      )}
    </Button>
  )
}

function Action({ props, tint }: { props: DecryptViewProps; tint: Color }) {
  if (isBusy(props.phase)) {
    return (
      <ActionButton
        title={t("action.cancel")}
        systemImage="xmark"
        fill={null}
        foreground={props.cancelling ? "secondaryLabel" : "systemRed"}
        disabled={props.cancelling}
        busy={props.cancelling}
        action={props.onCancel}
      />
    )
  }
  if (props.phase === "done") {
    return <ActionButton title={t("common.share")} systemImage="square.and.arrow.up" fill={tint} foreground="white" action={props.onShare} />
  }
  return <ActionButton title={t("common.close")} systemImage="xmark" fill={null} foreground="label" action={props.onClose} />
}

export function DecryptView(props: DecryptViewProps) {
  const { phase, fraction } = props
  const busy = isBusy(phase)
  const image = props.iconPath ? loadImage(props.iconPath) : null
  const colors = iconColors(image)
  const tint = accentColor(colors, FALLBACK_TINT)

  return (
    <VStack
      spacing={0}
      padding={{ horizontal: 24, bottom: 12 }}
      background={<Backdrop image={image} colors={colors} />}
      interactiveDismissDisabled={busy}
      toolbar={{
        topBarLeading: <Button title={t("common.close")} systemImage="xmark" disabled={busy} action={props.onClose} />,
      }}
    >
      <Spacer minLength={8} />
      <ProgressRing fraction={fraction} tint={tint} phase={phase} iconPath={props.iconPath} />
      <VStack spacing={6} padding={{ top: 24 }}>
        <Text font="title" fontWeight="bold" lineLimit={2} multilineTextAlignment="center">
          {props.name}
        </Text>
        <Text font="subheadline" foregroundStyle="secondaryLabel" monospacedDigit>
          {props.facts}
        </Text>
      </VStack>
      <Spacer minLength={28} />
      <StatusCard>
        <HStack alignment="lastTextBaseline">
          <VStack alignment="leading" spacing={2}>
            <Text
              font="subheadline"
              fontWeight="semibold"
              foregroundStyle={phase === "failed" ? "systemRed" : phase === "done" ? "systemGreen" : "secondaryLabel"}
              contentTransition="interpolate"
              animation={{ animation: SMOOTH, value: phase }}
            >
              {t(PHASE_KEY[phase])}
            </Text>
            <Text
              font={44}
              fontWeight="bold"
              fontDesign="rounded"
              monospacedDigit
              contentTransition="numericText"
              animation={{ animation: SMOOTH, value: fraction }}
            >
              {`${Math.round(fraction * 100)}%`}
            </Text>
          </VStack>
          <Spacer />
          <HStack spacing={4}>
            <Image systemName="timer" font="footnote" foregroundStyle="tertiaryLabel" />
            <Text
              font="subheadline"
              foregroundStyle="secondaryLabel"
              monospacedDigit
              contentTransition="numericText"
              animation={{ animation: SMOOTH, value: props.elapsed }}
            >
              {clock(props.elapsed)}
            </Text>
          </HStack>
        </HStack>
        <StepTrack reached={props.reached} phase={phase} tint={tint} />
        {phase === "done" ? (
          <HStack
            alignment="firstTextBaseline"
            spacing={6}
            frame={{ maxWidth: "infinity", alignment: "leading" }}
            transition={Transition.opacity()}
          >
            <Image systemName="folder.fill" font="footnote" foregroundStyle="secondaryLabel" />
            <Text font="footnote" foregroundStyle="secondaryLabel" lineLimit={1} truncationMode="middle" textSelection>
              {t("page.savedTo", { path: props.savedTo })}
            </Text>
          </HStack>
        ) : (
          <Text
            font="footnote"
            foregroundStyle={phase === "failed" ? "systemRed" : "tertiaryLabel"}
            lineLimit={phase === "failed" ? 4 : 1}
            truncationMode="middle"
            frame={{ maxWidth: "infinity", alignment: "leading" }}
            transition={Transition.opacity()}
          >
            {props.caption}
          </Text>
        )}
      </StatusCard>
      <VStack padding={{ top: 20 }}>
        <Action props={props} tint={tint} />
      </VStack>
    </VStack>
  )
}
