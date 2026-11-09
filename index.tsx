import {
  Button,
  HStack,
  Image,
  List,
  Navigation,
  NavigationStack,
  Picker,
  ProgressView,
  Rectangle,
  Script,
  Section,
  type ShapeStyle,
  Spacer,
  Text,
  VStack,
  useEffect,
  useState,
} from "scripting"
import { inspectIPA, openIPA, type InspectReport, type IpaEntries } from "./lib"
import { installIPA } from "./lib/install"
import { buildHelper, type PackStage } from "./lib/pack"
import { readP12, type P12Identity } from "./lib/p12read"
import { parseProvisioningProfile, type ProvisioningProfile } from "./lib/sign"
import { readBytes } from "./lib/sign/bundle"
import { asDict, nextFrame, parsePlist } from "./lib/util"

const FALLBACK_IDENTIFIER = "com.fairplay.decrypt"
const PASSWORD_KEY = "p12-password"
const MODE_KEY = "output-mode"
const TEMP_DIR_NAME = "app-temp"
const HELPER_ZIP = Script.directory + "/resources/FairDecryptHelper.zip"
const SIGNED_OUTPUT = FileManager.documentsDirectory + "/FairDecrypt-helper.ipa"
const UNSIGNED_OUTPUT = FileManager.documentsDirectory + "/FairDecrypt-helper-unsigned.ipa"

const P12_NAME = "signing.p12"
const PROFILE_NAME = "signing.mobileprovision"

type OutputMode = "package" | "certificate"

type Tone = "progress" | "success" | "error"

interface Status {
  text: string
  tone: Tone
}

function signingDir(): string {
  return FileManager.documentsDirectory + "/FairDecrypt"
}

function credentialPath(name: string): string {
  return signingDir() + "/" + name
}

function credentialState(): { p12: boolean; profile: boolean } {
  return {
    p12: FileManager.existsSync(credentialPath(P12_NAME)),
    profile: FileManager.existsSync(credentialPath(PROFILE_NAME)),
  }
}

/** 簽名用的 bundle id：描述檔的 `application-identifier` 去掉 TeamID。 */
function bundleIdentifier(profile: ProvisioningProfile | null): string {
  if (!profile?.applicationIdentifier) return FALLBACK_IDENTIFIER
  const application = profile.applicationIdentifier
  const suffix = application.slice(application.indexOf(".") + 1)
  if (!suffix || suffix.includes("*")) return FALLBACK_IDENTIFIER
  return suffix
}

function fileSize(path: string): string {
  const size = FileManager.statSync(path)?.size ?? 0
  if (size >= 1_073_741_824) return `${(size / 1_073_741_824).toFixed(1)} GB`
  return `${Math.max(1, Math.round(size / 1_048_576))} MB`
}

interface Candidate {
  path: string
  size: string
}

/** 大小在列清單時讀一次；上傳進度每跳一格就重繪，不要在繪製時 stat。 */
function listTempIPA(): Candidate[] {
  const dir = FileManager.documentsDirectory + "/" + TEMP_DIR_NAME
  if (!FileManager.existsSync(dir)) return []
  return FileManager.readDirectorySync(dir)
    .filter(name => name.toLowerCase().endsWith(".ipa"))
    .sort()
    .map(name => ({ path: dir + "/" + name, size: fileSize(dir + "/" + name) }))
}

interface AppInfo {
  name: string
  bundleId: string
  version: string
  iconPath: string | null
}

const ICON_CANDIDATES = ["AppIcon60x60@2x.png", "AppIcon76x76@2x~ipad.png", "AppIcon60x60@3x.png"]

/** 讓每份 IPA 的 icon 落在不同路徑：同一個檔案路徑換內容，`Image` 不會重新載入。 */
function iconFilePath(ipaPath: string): string {
  let hash = 5381
  for (let index = 0; index < ipaPath.length; index++) hash = (hash * 33 + ipaPath.charCodeAt(index)) | 0
  return FileManager.temporaryDirectory + "/fairdecrypt-icon-" + (hash >>> 0).toString(16) + ".png"
}

/** 從 IPA 讀 Info.plist，順手把 icon 寫到 tmp 給畫面用。 */
async function readAppInfo(entries: IpaEntries): Promise<AppInfo | null> {
  const plistEntry = entries.paths.find(path => /^Payload\/[^/]+\.app\/Info\.plist$/.test(path))
  if (!plistEntry) return null
  const appDir = plistEntry.slice(0, plistEntry.length - "Info.plist".length)
  const appDirName = appDir.slice("Payload/".length, -1)
  const info = asDict(parsePlist(await entries.read(plistEntry)))

  const iconName = ICON_CANDIDATES.find(name => entries.paths.includes(appDir + name))
  const iconPath = iconFilePath(entries.ipaPath)
  if (iconName) {
    if (FileManager.existsSync(iconPath)) FileManager.removeSync(iconPath)
    FileManager.writeAsBytesSync(iconPath, await entries.read(appDir + iconName))
    for (const name of FileManager.readDirectorySync(FileManager.temporaryDirectory)) {
      if (name.startsWith("fairdecrypt-icon-") && name !== iconPath.slice(iconPath.lastIndexOf("/") + 1)) {
        FileManager.removeSync(FileManager.temporaryDirectory + "/" + name)
      }
    }
  }

  return {
    name:
      (info["CFBundleDisplayName"] as string) ??
      (info["CFBundleName"] as string) ??
      appDirName.replace(/\.app$/, ""),
    bundleId: (info["CFBundleIdentifier"] as string) ?? "—",
    version: `${(info["CFBundleShortVersionString"] as string) ?? "?"} (${(info["CFBundleVersion"] as string) ?? "?"})`,
    iconPath: iconName ? iconPath : null,
  }
}

function fileName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1)
}

function profileIdentifier(): string | null {
  const path = credentialPath(PROFILE_NAME)
  if (!FileManager.existsSync(path)) return null
  try {
    return bundleIdentifier(parseProvisioningProfile(readBytes(path)))
  } catch {
    return null
  }
}

/** 密碼只放 Keychain；Storage 裡若還有明文的就搬過去並刪掉。 */
function savedPassword(): string | null {
  const plain = Storage.get<string>(PASSWORD_KEY)
  if (plain) {
    Keychain.set(PASSWORD_KEY, plain)
    Storage.remove(PASSWORD_KEY)
  }
  return Keychain.get(PASSWORD_KEY)
}

/** 用存著的密碼解 p12；解不開就清掉，請使用者重新輸入。 */
async function loadIdentity(): Promise<P12Identity | null> {
  const bytes = readBytes(credentialPath(P12_NAME))
  const saved = savedPassword()
  if (saved) {
    try {
      return readP12(bytes, saved)
    } catch {
      Keychain.remove(PASSWORD_KEY)
    }
  }
  const entered = await Dialog.prompt({
    title: "憑證密碼",
    message: "輸入 .p12 的密碼。",
    obscureText: true,
    confirmLabel: "確認",
  })
  if (!entered) return null
  const identity = readP12(bytes, entered)
  Keychain.set(PASSWORD_KEY, entered)
  return identity
}

const STAGE_TEXT: Record<PackStage, string> = {
  unpack: "解壓中…",
  embed: "內嵌 App…",
  sign: "簽名中…",
  zip: "壓縮中…",
}

const TONE_COLOR: Record<Tone, ShapeStyle> = {
  progress: "secondaryLabel",
  success: "systemGreen",
  error: "systemRed",
}

const TONE_ICON: Record<Tone, string> = {
  progress: "hourglass",
  success: "checkmark.circle.fill",
  error: "exclamationmark.triangle.fill",
}

function Chip({ text, systemImage, color, fill }: {
  text: string
  systemImage?: string
  color: ShapeStyle
  fill: ShapeStyle
}) {
  return (
    <VStack spacing={0} clipShape="capsule">
      <HStack
        spacing={4}
        padding={{ horizontal: 9, vertical: 5 }}
        background={fill}
      >
        {systemImage ? <Image systemName={systemImage} font="caption2" foregroundStyle={color} /> : null}
        <Text font="caption" fontWeight="medium" foregroundStyle={color} lineLimit={1}>
          {text}
        </Text>
      </HStack>
    </VStack>
  )
}

function AppIcon({ path, size }: { path: string | null; size: number }) {
  const radius = size * 0.225
  const image = path ? UIImage.fromFile(path) : null
  if (image) {
    return (
      <VStack
        frame={{ width: size, height: size }}
        clipShape={{ type: "rect", cornerRadius: radius, style: "continuous" }}
      >
        <Image image={image} resizable frame={{ width: size, height: size }} />
      </VStack>
    )
  }
  return (
    <VStack
      frame={{ width: size, height: size }}
      clipShape={{ type: "rect", cornerRadius: radius, style: "continuous" }}
    >
      <VStack frame={{ width: size, height: size }} background="tertiarySystemFill">
        <Image
          systemName="app.dashed"
          resizable
          aspectRatio={{ contentMode: "fit" }}
          frame={{ width: size * 0.45, height: size * 0.45 }}
          foregroundStyle="tertiaryLabel"
        />
      </VStack>
    </VStack>
  )
}

function AppHeader({ info, report, size }: {
  info: AppInfo
  report: InspectReport | null
  size: string
}) {
  const encrypted = (report?.encryptedSlices ?? 0) > 0
  return (
    <VStack spacing={12} padding={{ vertical: 14 }} frame={{ maxWidth: "infinity" }}>
      <AppIcon path={info.iconPath} size={76} />
      <VStack spacing={3}>
        <Text font="title3" fontWeight="semibold" lineLimit={1}>
          {info.name}
        </Text>
        <Text font="footnote" foregroundStyle="secondaryLabel" lineLimit={1}>
          {info.bundleId}
        </Text>
      </VStack>
      <HStack spacing={6}>
        <Chip text={info.version} color="secondaryLabel" fill="tertiarySystemFill" />
        <Chip text={size} color="secondaryLabel" fill="tertiarySystemFill" />
        {encrypted ? (
          <Chip
            text={`加密 ×${report?.encryptedSlices ?? 0}`}
            systemImage="lock.fill"
            color="systemOrange"
            fill="rgba(255,149,0,0.16)"
          />
        ) : (
          <Chip
            text="明文"
            systemImage="lock.open.fill"
            color="systemGreen"
            fill="rgba(52,199,89,0.16)"
          />
        )}
      </HStack>
    </VStack>
  )
}

function EmptyHeader({ onImport, disabled }: { onImport: () => void; disabled: boolean }) {
  return (
    <Button action={onImport} disabled={disabled} buttonStyle="plain">
      <VStack spacing={10} padding={{ vertical: 26 }} frame={{ maxWidth: "infinity" }} contentShape="rect">
        <Image
          systemName="square.and.arrow.down.on.square"
          resizable
          aspectRatio={{ contentMode: "fit" }}
          frame={{ width: 40, height: 40 }}
          foregroundStyle="accentColor"
        />
        <Text font="headline">導入 IPA</Text>
      </VStack>
    </Button>
  )
}

function PrimaryButton({ title, systemImage, busy, disabled, action }: {
  title: string
  systemImage: string
  busy: boolean
  disabled: boolean
  action: () => void
}) {
  const active = !busy && !disabled
  return (
    <Button action={action} disabled={busy || disabled} buttonStyle="plain">
      <VStack spacing={0} clipShape={{ type: "rect", cornerRadius: 14, style: "continuous" }}>
        <HStack
          spacing={8}
          frame={{ maxWidth: "infinity", height: 52 }}
          background={active ? "accentColor" : "tertiarySystemFill"}
        >
          <Spacer minLength={0} />
          {busy ? <ProgressView /> : <Image systemName={systemImage} />}
          <Text font="headline">{title}</Text>
          <Spacer minLength={0} />
        </HStack>
      </VStack>
    </Button>
  )
}

function StatusLine({ status, progress }: { status: Status; progress: number | null }) {
  return (
    <VStack spacing={8} frame={{ maxWidth: "infinity" }}>
      {progress !== null ? <ProgressView value={progress} total={100} /> : null}
      <HStack spacing={6}>
        <Image systemName={TONE_ICON[status.tone]} font="footnote" foregroundStyle={TONE_COLOR[status.tone]} />
        <Text
          font="footnote"
          foregroundStyle={status.tone === "error" ? "systemRed" : "secondaryLabel"}
          multilineTextAlignment="center"
        >
          {status.text}
        </Text>
      </HStack>
    </VStack>
  )
}

function SettingsIcon({ systemName, color }: { systemName: string; color: ShapeStyle }) {
  return (
    <VStack spacing={0} clipShape={{ type: "rect", cornerRadius: 7, style: "continuous" }}>
      <VStack frame={{ width: 29, height: 29 }} background={color}>
        <Image systemName={systemName} font="subheadline" foregroundStyle="white" />
      </VStack>
    </VStack>
  )
}

function CredentialRow({ title, systemName, color, detail, imported, disabled, action }: {
  title: string
  systemName: string
  color: ShapeStyle
  detail: string | null
  imported: boolean
  disabled: boolean
  action: () => void
}) {
  return (
    <Button action={action} disabled={disabled}>
      <HStack spacing={12}>
        <SettingsIcon systemName={systemName} color={color} />
        <Text foregroundStyle="label">{title}</Text>
        <Spacer />
        {imported ? (
          <HStack spacing={5}>
            {detail ? (
              <Text font="footnote" foregroundStyle="secondaryLabel" lineLimit={1}>
                {detail}
              </Text>
            ) : null}
            <Image systemName="checkmark.circle.fill" foregroundStyle="systemGreen" />
          </HStack>
        ) : (
          <Text foregroundStyle="accentColor">匯入</Text>
        )}
      </HStack>
    </Button>
  )
}

function View() {
  const dismiss = Navigation.useDismiss()
  const [ipaPath, setIpaPath] = useState<string | null>(null)
  const [pending, setPending] = useState<string | null>(null)
  const [candidates, setCandidates] = useState<Candidate[]>([])
  const [report, setReport] = useState<InspectReport | null>(null)
  const [info, setInfo] = useState<AppInfo | null>(null)
  const [status, setStatusState] = useState<Status | null>(null)
  const [progress, setProgress] = useState<number | null>(null)
  const [busy, setBusy] = useState<boolean>(false)
  const [creds, setCreds] = useState(credentialState())
  const [profileId, setProfileId] = useState<string | null>(profileIdentifier())
  const [produced, setProduced] = useState<string | null>(null)
  const [mode, setMode] = useState<OutputMode>(Storage.get<OutputMode>(MODE_KEY) ?? "package")

  function setStatus(text: string | null, tone: Tone = "progress"): void {
    setStatusState(text === null ? null : { text, tone })
  }

  async function guard(work: () => Promise<void>): Promise<void> {
    setBusy(true)
    try {
      await nextFrame()
      await work()
    } catch (problem) {
      setStatus(String(problem), "error")
    } finally {
      setBusy(false)
      setPending(null)
      setProgress(null)
    }
  }

  useEffect(() => {
    setCandidates(listTempIPA())
  }, [])

  function tempDirectory(): string {
    return FileManager.documentsDirectory + "/" + TEMP_DIR_NAME
  }

  async function importIPA(): Promise<void> {
    await guard(async () => {
      const picked = await DocumentPicker.pickFiles({
        types: ["public.data"],
        allowsMultipleSelection: true,
        shouldShowFileExtensions: true,
      })
      if (picked.length === 0) return

      const dir = tempDirectory()
      FileManager.createDirectorySync(dir, true)
      let last: string | null = null
      for (const source of picked) {
        const name = fileName(source)
        if (!name.toLowerCase().endsWith(".ipa")) continue
        const target = dir + "/" + name
        if (FileManager.existsSync(target)) FileManager.removeSync(target)
        FileManager.copyFileSync(source, target)
        last = target
      }
      setCandidates(listTempIPA())
      if (last !== null) await select(last)
    })
  }

  async function select(path: string): Promise<void> {
    await guard(async () => {
      setProduced(null)
      setStatus(null)
      setPending(path)
      const entries = await openIPA(path)
      try {
        const nextReport = await inspectIPA(entries)
        const nextInfo = await readAppInfo(entries)
        setIpaPath(path)
        setReport(nextReport)
        setInfo(nextInfo)
      } finally {
        await entries.dispose()
      }
    })
  }

  async function remove(path: string): Promise<void> {
    const confirmed = await Dialog.confirm({
      title: "移除這份 IPA？",
      message: fileName(path),
      confirmLabel: "移除",
    })
    if (!confirmed) return
    if (FileManager.existsSync(path)) FileManager.removeSync(path)
    if (path === ipaPath) {
      setIpaPath(null)
      setReport(null)
      setInfo(null)
      setProduced(null)
      setStatus(null)
    }
    setCandidates(listTempIPA())
  }

  async function importP12(): Promise<void> {
    await guard(async () => {
      const picked = await DocumentPicker.pickFiles({
        types: ["com.rsa.pkcs-12"],
        shouldShowFileExtensions: true,
      })
      const source = picked[0]
      if (!source) return

      const password = await Dialog.prompt({
        title: "憑證密碼",
        message: "輸入 .p12 的密碼。",
        obscureText: true,
        confirmLabel: "確認",
      })
      if (!password) return

      try {
        readP12(readBytes(source), password)
      } catch (problem) {
        setStatus("密碼不正確：" + String(problem), "error")
        return
      }

      FileManager.createDirectorySync(signingDir(), true)
      const target = credentialPath(P12_NAME)
      if (FileManager.existsSync(target)) FileManager.removeSync(target)
      FileManager.copyFileSync(source, target)
      Keychain.set(PASSWORD_KEY, password)
      setCreds(credentialState())
      setStatus("憑證已匯入", "success")
    })
  }

  async function importProfile(): Promise<void> {
    await guard(async () => {
      const picked = await DocumentPicker.pickFiles({
        types: ["public.data"],
        shouldShowFileExtensions: true,
      })
      const source = picked[0]
      if (!source) return

      FileManager.createDirectorySync(signingDir(), true)
      const target = credentialPath(PROFILE_NAME)
      if (FileManager.existsSync(target)) FileManager.removeSync(target)
      FileManager.copyFileSync(source, target)
      setCreds(credentialState())

      try {
        const identifier = bundleIdentifier(parseProvisioningProfile(readBytes(target)))
        setProfileId(identifier)
        setStatus(`描述檔：${identifier}`, "success")
      } catch (problem) {
        setProfileId(null)
        setStatus("描述檔讀不出來：" + String(problem), "error")
      }
    })
  }

  function showStage(stage: PackStage): void {
    setStatus(STAGE_TEXT[stage])
  }

  /** 打包；證書模式再簽名並安裝，其餘只交出一份未簽名的 IPA。 */
  async function run(): Promise<void> {
    if (!ipaPath) return
    await guard(async () => {
      setProduced(null)
      if (mode === "package") {
        const result = await buildHelper({
          helperZip: HELPER_ZIP,
          payloadIPA: ipaPath,
          identifier: FALLBACK_IDENTIFIER,
          sign: false,
          outputPath: UNSIGNED_OUTPUT,
          log: line => console.log(line),
          onStage: showStage,
        })
        setProduced(result.ipaPath)
        setStatus(`已產出 ${fileSize(result.ipaPath)}`, "success")
        await ShareSheet.present([result.ipaPath])
        return
      }

      const current = credentialState()
      setCreds(current)
      if (!current.p12 || !current.profile) throw new Error("先匯入憑證與描述檔")

      setStatus("讀取憑證…")
      await nextFrame()
      const identity = await loadIdentity()
      if (!identity) throw new Error("需要 .p12 密碼才能簽名")
      const profile = parseProvisioningProfile(readBytes(credentialPath(PROFILE_NAME)))
      const identifier = bundleIdentifier(profile)

      const result = await buildHelper({
        helperZip: HELPER_ZIP,
        payloadIPA: ipaPath,
        identifier,
        profile,
        certificate: identity.certificate,
        privateKey: identity.privateKey,
        outputPath: SIGNED_OUTPUT,
        log: line => console.log(line),
        onStage: showStage,
      })

      setStatus("安裝中…")
      const outcome = await installIPA({
        ipaPath: result.ipaPath,
        startTunnel: true,
        onUpload: percent => {
          setProgress(percent)
          setStatus(`上傳中 ${percent}%`)
        },
        onStatus: line => {
          setProgress(null)
          setStatus(line)
        },
      })
      if (!outcome.installed) throw new Error("安裝失敗：" + outcome.message)

      await FileManager.remove(result.ipaPath)
      setStatus(`已安裝 ${identifier}`, "success")
    })
  }

  const encrypted = (report?.encryptedSlices ?? 0) > 0
  const credsReady = creds.p12 && creds.profile
  const working = busy && pending === null

  let actionTitle: string = mode === "package" ? "產生 IPA" : "簽名並安裝"
  let actionBlocked = false
  if (working) actionTitle = mode === "package" ? "打包中" : "處理中"
  else if (ipaPath === null) {
    actionTitle = "先選一份 IPA"
    actionBlocked = true
  } else if (!encrypted) {
    actionTitle = "已是明文"
    actionBlocked = true
  } else if (mode === "certificate" && !credsReady) {
    actionTitle = "先匯入憑證與描述檔"
    actionBlocked = true
  }

  const clearRow = <Rectangle fill="clear" />

  return (
    <NavigationStack>
      <List
        navigationTitle="FairDecrypt"
        navigationBarTitleDisplayMode="inline"
        listStyle="insetGroup"
        refreshable={async () => setCandidates(listTempIPA())}
        toolbar={{
          topBarLeading: <Button title="關閉" systemImage="xmark" action={dismiss} />,
          topBarTrailing: (
            <Button title="導入 IPA" systemImage="plus" action={importIPA} disabled={busy} />
          ),
        }}
      >
        {info && ipaPath ? (
          <Section>
            <AppHeader
              info={info}
              report={report}
              size={candidates.find(candidate => candidate.path === ipaPath)?.size ?? ""}
            />
          </Section>
        ) : candidates.length === 0 ? (
          <Section>
            <EmptyHeader onImport={importIPA} disabled={busy} />
          </Section>
        ) : null}

        {candidates.length > 0 ? (
          <Section header={<Text>IPA</Text>}>
            {candidates.map(({ path, size }) => {
              const chosen = path === ipaPath
              const loading = path === pending
              return (
                <Button
                  key={path}
                  action={() => select(path)}
                  disabled={busy}
                  contextMenu={{
                    menuItems: (
                      <Button
                        title="移除"
                        systemImage="trash"
                        role="destructive"
                        action={() => remove(path)}
                      />
                    ),
                  }}
                >
                  <HStack spacing={12}>
                    <Image
                      systemName="doc.zipper"
                      font="title3"
                      foregroundStyle={chosen ? "accentColor" : "secondaryLabel"}
                      frame={{ width: 28 }}
                    />
                    <VStack alignment="leading" spacing={2}>
                      <Text foregroundStyle="label" lineLimit={1}>
                        {fileName(path).replace(/\.ipa$/i, "")}
                      </Text>
                      <Text font="caption" foregroundStyle="secondaryLabel">
                        {size}
                      </Text>
                    </VStack>
                    <Spacer />
                    {loading ? (
                      <ProgressView />
                    ) : chosen ? (
                      <Image systemName="checkmark" fontWeight="semibold" foregroundStyle="accentColor" />
                    ) : null}
                  </HStack>
                </Button>
              )
            })}
          </Section>
        ) : null}

        <Section header={<Text>輸出</Text>}>
          <Picker
            title="輸出"
            pickerStyle="segmented"
            value={mode}
            onChanged={(next: string) => {
              setMode(next as OutputMode)
              Storage.set(MODE_KEY, next)
            }}
            listRowBackground={clearRow}
            listRowInsets={0}
          >
            <Text tag="package">產生 IPA</Text>
            <Text tag="certificate">憑證安裝</Text>
          </Picker>
        </Section>

        {mode === "certificate" ? (
          <Section>
            <CredentialRow
              title="憑證"
              systemName="key.fill"
              color="systemOrange"
              detail={null}
              imported={creds.p12}
              disabled={busy}
              action={importP12}
            />
            <CredentialRow
              title="描述檔"
              systemName="doc.badge.gearshape.fill"
              color="systemBlue"
              detail={profileId}
              imported={creds.profile}
              disabled={busy}
              action={importProfile}
            />
          </Section>
        ) : null}

        <Section>
          <VStack listRowBackground={clearRow} listRowInsets={0} listRowSeparator="hidden">
            <PrimaryButton
              title={actionTitle}
              systemImage={mode === "package" ? "shippingbox.fill" : "arrow.down.app.fill"}
              busy={working}
              disabled={actionBlocked}
              action={run}
            />
          </VStack>
          {status !== null ? (
            <VStack
              listRowBackground={clearRow}
              listRowInsets={{ top: 14, leading: 0, bottom: 0, trailing: 0 }}
              listRowSeparator="hidden"
            >
              <StatusLine status={status} progress={progress} />
            </VStack>
          ) : null}
        </Section>

        {produced !== null ? (
          <Section>
            <Button action={() => ShareSheet.present([produced])} disabled={busy}>
              <HStack spacing={12}>
                <SettingsIcon systemName="shippingbox.fill" color="systemGreen" />
                <VStack alignment="leading" spacing={2}>
                  <Text foregroundStyle="label" lineLimit={1}>
                    {fileName(produced)}
                  </Text>
                  <Text font="caption" foregroundStyle="secondaryLabel">
                    {fileSize(produced)}
                  </Text>
                </VStack>
                <Spacer />
                <Image systemName="square.and.arrow.up" foregroundStyle="accentColor" />
              </HStack>
            </Button>
          </Section>
        ) : null}
      </List>
    </NavigationStack>
  )
}

async function runPage(): Promise<void> {
  await Navigation.present(<View />)
  Script.exit()
}

void runPage()
