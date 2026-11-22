import {
  Button,
  HStack,
  Image,
  ProgressView,
  Rectangle,
  type ShapeStyle,
  Spacer,
  Text,
  VStack,
  useEffect,
  useState,
} from "scripting"
import { t } from "./i18n"
import { cachedMeta, loadMeta, type IpaFile, type IpaMeta } from "./store"

export const CLEAR_ROW = <Rectangle fill="clear" />

/** 讓出 JS 執行緒一格，讓已排入的狀態更新先畫出來。 */
export function nextFrame(): Promise<void> {
  return new Promise<void>(resolve => setTimeout(resolve, 16))
}

export type Tone = "progress" | "success" | "error" | "cancelled"

export interface Status {
  text: string
  tone: Tone
}

const TONE_COLOR: Record<Tone, ShapeStyle> = {
  progress: "secondaryLabel",
  success: "systemGreen",
  error: "systemRed",
  cancelled: "secondaryLabel",
}

const TONE_ICON: Record<Tone, string> = {
  progress: "hourglass",
  success: "checkmark.circle.fill",
  error: "exclamationmark.triangle.fill",
  cancelled: "xmark.circle.fill",
}

/** 列表裡每列自己讀 metadata；快取命中就第一幀直接畫出來。 */
export function useMeta(file: IpaFile): IpaMeta | null {
  const key = `${file.path}|${file.bytes}|${file.modified}`
  const [loaded, setLoaded] = useState<{ key: string; meta: IpaMeta | null }>(() => ({ key, meta: cachedMeta(file) }))
  const meta = loaded.key === key ? loaded.meta : cachedMeta(file)
  useEffect(() => {
    let alive = true
    if (meta === null) void loadMeta(file).then(next => alive && setLoaded({ key, meta: next }))
    return () => {
      alive = false
    }
  }, [key])
  return meta
}

export function Chip({ text, systemImage, color, fill }: {
  text: string
  systemImage?: string
  color: ShapeStyle
  fill: ShapeStyle
}) {
  return (
    <VStack spacing={0} clipShape="capsule">
      <HStack spacing={4} padding={{ horizontal: 8, vertical: 4 }} background={fill}>
        {systemImage ? <Image systemName={systemImage} font="caption2" fontWeight="semibold" foregroundStyle={color} /> : null}
        <Text font="caption" fontWeight="semibold" foregroundStyle={color} lineLimit={1}>
          {text}
        </Text>
      </HStack>
    </VStack>
  )
}

export function EncryptionChip({ encrypted }: { encrypted: boolean | null }) {
  if (encrypted === null) return null
  if (encrypted) {
    return (
      <Chip
        text={t("state.encrypted")}
        systemImage="lock.fill"
        color="systemOrange"
        fill="rgba(255,149,0,0.15)"
      />
    )
  }
  return <Chip text={t("state.plain")} systemImage="lock.open.fill" color="systemGreen" fill="rgba(52,199,89,0.15)" />
}

/** 圖示檔的路徑帶有檔案大小與時間的雜湊，內容變了路徑就變，可以放心快取。 */
const images = new Map<string, UIImage | null>()

function loadImage(path: string): UIImage | null {
  if (!images.has(path)) images.set(path, UIImage.fromFile(path))
  return images.get(path) ?? null
}

export function AppIcon({ path, size }: { path: string | null; size: number }) {
  const radius = size * 0.225
  const shape = { type: "rect", cornerRadius: radius, style: "continuous" } as const
  const image = path ? loadImage(path) : null
  return (
    <VStack frame={{ width: size, height: size }} clipShape={shape}>
      {image ? (
        <Image image={image} resizable frame={{ width: size, height: size }} />
      ) : (
        <VStack frame={{ width: size, height: size }} background="tertiarySystemFill">
          <Image
            systemName="app.dashed"
            resizable
            aspectRatio={{ contentMode: "fit" }}
            frame={{ width: size * 0.42, height: size * 0.42 }}
            foregroundStyle="tertiaryLabel"
          />
        </VStack>
      )}
    </VStack>
  )
}

/** 設定頁風格的彩色方塊圖示。 */
export function IconTile({ systemName, color, size = 30 }: { systemName: string; color: ShapeStyle; size?: number }) {
  return (
    <VStack spacing={0} clipShape={{ type: "rect", cornerRadius: size * 0.24, style: "continuous" }}>
      <VStack frame={{ width: size, height: size }} background={color}>
        <Image systemName={systemName} font={size > 34 ? "title3" : "subheadline"} fontWeight="semibold" foregroundStyle="white" />
      </VStack>
    </VStack>
  )
}

/** 一列 IPA：圖示、名稱、副標，右側放各頁自己的配件。 */
export function IpaRow({ file, meta, subtitle, trailing }: {
  file: IpaFile
  meta: IpaMeta | null
  subtitle: string
  trailing: JSX.Element | null
}) {
  return (
    <HStack spacing={14} padding={{ vertical: 4 }} frame={{ maxWidth: "infinity", alignment: "leading" }} contentShape="rect">
      <AppIcon path={meta?.iconPath ?? null} size={50} />
      <VStack alignment="leading" spacing={3}>
        <Text font="body" fontWeight="semibold" foregroundStyle="label" lineLimit={1}>
          {meta?.name ?? file.fileName.replace(/\.ipa$/i, "")}
        </Text>
        <Text font="caption" foregroundStyle="secondaryLabel" lineLimit={1}>
          {subtitle}
        </Text>
      </VStack>
      <Spacer minLength={8} />
      {meta === null ? <ProgressView controlSize="small" /> : trailing}
    </HStack>
  )
}

export function EmptyState({ systemName, title, actionTitle, action }: {
  systemName: string
  title: string
  actionTitle?: string
  action?: () => void
}) {
  return (
    <VStack
      spacing={16}
      padding={{ top: 72, bottom: 24 }}
      frame={{ maxWidth: "infinity" }}
      listRowBackground={CLEAR_ROW}
      listRowSeparator="hidden"
    >
      <VStack spacing={0} clipShape={{ type: "rect", cornerRadius: 26, style: "continuous" }}>
        <VStack frame={{ width: 96, height: 96 }} background="rgba(88,86,214,0.12)">
          <Image
            systemName={systemName}
            resizable
            aspectRatio={{ contentMode: "fit" }}
            frame={{ width: 44, height: 44 }}
            foregroundStyle="rgba(88,86,214,1)"
          />
        </VStack>
      </VStack>
      <Text font="title3" fontWeight="semibold" foregroundStyle="label">
        {title}
      </Text>
      {actionTitle && action ? (
        <Button action={action} buttonStyle="borderedProminent" buttonBorderShape="capsule" controlSize="large">
          <Text fontWeight="semibold">{actionTitle}</Text>
        </Button>
      ) : null}
    </VStack>
  )
}

export function PrimaryButton({ title, systemImage, busy, disabled, action }: {
  title: string
  systemImage: string
  busy: boolean
  disabled: boolean
  action: () => void
}) {
  const active = !busy && !disabled
  return (
    <Button action={action} disabled={busy || disabled} buttonStyle="plain">
      <VStack spacing={0} clipShape="capsule">
        <HStack
          spacing={8}
          frame={{ maxWidth: "infinity", height: 54 }}
          background={active ? "accentColor" : "tertiarySystemFill"}
          contentShape="rect"
        >
          <Spacer minLength={0} />
          {busy ? <ProgressView tint="white" /> : <Image systemName={systemImage} fontWeight="semibold" />}
          <Text font="headline">{title}</Text>
          <Spacer minLength={0} />
        </HStack>
      </VStack>
    </Button>
  )
}

/** 工作中的進度卡：階段、百分比、進度條、最新一行紀錄。放在一般的列裡，卡片外觀交給 List。 */
export function ProgressCard({ title, detail, fraction }: {
  title: string
  detail: string | null
  fraction: number
}) {
  return (
      <VStack spacing={8} padding={{ vertical: 6 }} frame={{ maxWidth: "infinity" }}>
        <HStack spacing={8}>
          <Text font="subheadline" fontWeight="semibold" foregroundStyle="label" lineLimit={1}>
            {title}
          </Text>
          <Spacer />
          <Text font="subheadline" fontWeight="semibold" foregroundStyle="secondaryLabel" monospacedDigit>
            {`${Math.round(fraction * 100)}%`}
          </Text>
        </HStack>
        <ProgressView value={fraction} total={1} tint="accentColor" />
        <Text
          font="caption"
          foregroundStyle="secondaryLabel"
          lineLimit={1}
          truncationMode="middle"
          frame={{ maxWidth: "infinity", alignment: "leading" }}
        >
          {detail ?? " "}
        </Text>
      </VStack>
  )
}

/** 跟主按鈕同尺寸的膠囊，紅字。 */
export function CancelButton({ cancelling, onCancel }: { cancelling: boolean; onCancel: () => void }) {
  return (
      <Button action={onCancel} disabled={cancelling} buttonStyle="plain">
        <VStack spacing={0} clipShape="capsule">
          <HStack
            spacing={8}
            frame={{ maxWidth: "infinity", height: 54 }}
            background="tertiarySystemFill"
            contentShape="rect"
          >
            <Spacer minLength={0} />
            {cancelling ? <ProgressView /> : <Image systemName="xmark" fontWeight="semibold" foregroundStyle="systemRed" />}
            <Text font="headline" foregroundStyle={cancelling ? "secondaryLabel" : "systemRed"}>
              {t("action.cancel")}
            </Text>
            <Spacer minLength={0} />
          </HStack>
        </VStack>
      </Button>
  )
}

export function StatusLine({ status }: { status: Status }) {
  return (
    <HStack spacing={6} frame={{ maxWidth: "infinity" }}>
      <Image systemName={TONE_ICON[status.tone]} font="footnote" foregroundStyle={TONE_COLOR[status.tone]} />
      <Text
        font="footnote"
        foregroundStyle={status.tone === "error" ? "systemRed" : "secondaryLabel"}
        lineLimit={3}
        multilineTextAlignment="center"
      >
        {status.text}
      </Text>
    </HStack>
  )
}

/** 名稱在左、值在右的資訊列。 */
export function InfoRow({ title, value }: { title: string; value: string }) {
  return (
    <HStack spacing={12}>
      <Text foregroundStyle="label">{title}</Text>
      <Spacer minLength={12} />
      <Text foregroundStyle="secondaryLabel" lineLimit={1} truncationMode="middle" textSelection>
        {value}
      </Text>
    </HStack>
  )
}
