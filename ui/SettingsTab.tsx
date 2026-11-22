import {
  Button,
  HStack,
  Image,
  List,
  NavigationStack,
  Picker,
  ProgressView,
  Script,
  Section,
  type ShapeStyle,
  Spacer,
  Text,
  Toggle,
  VStack,
  useState,
} from "scripting"
import { LANGUAGE_NAMES, languageChoice, t, type Language, type LanguageChoice } from "./i18n"
import { IconTile, InfoRow } from "./parts"
import {
  importCertificate,
  importProfile,
  loadCredentials,
  removeCertificate,
  removeProfile,
  setSigningEnabled,
  signingEnabled,
  type Credentials,
} from "./store"

const LANGUAGES: Language[] = ["zh-Hant", "zh-Hans", "en"]

function scriptVersion(): string {
  try {
    const manifest = JSON.parse(FileManager.readAsStringSync(Script.directory + "/script.json")) as { version?: string }
    return manifest.version ?? "—"
  } catch {
    return "—"
  }
}

function CredentialRow({ title, systemName, color, detail, detailColor, imported, busy, disabled, action, onRemove }: {
  title: string
  systemName: string
  color: ShapeStyle
  detail: string | null
  detailColor?: ShapeStyle
  imported: boolean
  busy: boolean
  disabled: boolean
  action: () => void
  onRemove: () => void
}) {
  return (
    <Button
      action={action}
      disabled={disabled}
      contextMenu={
        imported
          ? {
              menuItems: (
                <Button title={t("settings.remove")} systemImage="trash" role="destructive" action={onRemove} />
              ),
            }
          : undefined
      }
    >
      <HStack spacing={12}>
        <IconTile systemName={systemName} color={color} />
        <VStack alignment="leading" spacing={2}>
          <Text foregroundStyle="label">{title}</Text>
          {detail ? (
            <Text font="caption" foregroundStyle={detailColor ?? "secondaryLabel"} lineLimit={1} truncationMode="middle">
              {detail}
            </Text>
          ) : null}
        </VStack>
        <Spacer />
        {busy ? (
          <ProgressView />
        ) : imported ? (
          <Image systemName="checkmark.circle.fill" foregroundStyle="systemGreen" />
        ) : (
          <Text foregroundStyle="accentColor">{t("settings.import")}</Text>
        )}
      </HStack>
    </Button>
  )
}

export function SettingsTab({ onClose, onLanguageChange }: {
  onClose: () => void
  onLanguageChange: (choice: LanguageChoice) => void
}) {
  const [credentials, setCredentials] = useState<Credentials>(loadCredentials)
  const [signing, setSigning] = useState<boolean>(signingEnabled)
  const [working, setWorking] = useState<"certificate" | "profile" | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const [version] = useState<string>(scriptVersion)

  async function guard(kind: "certificate" | "profile", work: () => Promise<string | null>): Promise<void> {
    setWorking(kind)
    try {
      const message = await work()
      setCredentials(loadCredentials())
      if (message) setToast(message)
    } catch (problem) {
      setToast(String(problem instanceof Error ? problem.message : problem))
    } finally {
      setWorking(null)
    }
  }

  const profile = credentials.profile
  const expired = profile?.expires !== null && profile?.expires !== undefined && profile.expires < Date.now()
  const profileDetail = profile ? (expired ? t("settings.expired") : profile.identifier) : null

  return (
    <NavigationStack>
      <List
        navigationTitle={t("tab.settings")}
        navigationBarTitleDisplayMode="large"
        listStyle="insetGroup"
        onAppear={() => setCredentials(loadCredentials())}
        toast={{
          message: toast ?? "",
          isPresented: toast !== null,
          onChanged: (shown: boolean) => !shown && setToast(null),
          position: "bottom",
        }}
        toolbar={{
          topBarLeading: <Button title={t("common.close")} systemImage="xmark" action={onClose} />,
        }}
      >
        <Section header={<Text>{t("settings.signing")}</Text>}>
          <Toggle
            value={signing}
            onChanged={(next: boolean) => {
              setSigning(next)
              setSigningEnabled(next)
            }}
          >
            <HStack spacing={12}>
              <IconTile systemName="signature" color="systemIndigo" />
              <Text>{t("settings.resign")}</Text>
            </HStack>
          </Toggle>
          <CredentialRow
            title={t("settings.certificate")}
            systemName="key.fill"
            color="systemOrange"
            detail={credentials.certificateName}
            imported={credentials.certificate}
            busy={working === "certificate"}
            disabled={working !== null}
            action={() =>
              void guard("certificate", async () => ((await importCertificate()) ? t("toast.certificate") : null))
            }
            onRemove={() => void guard("certificate", async () => (await removeCertificate(), null))}
          />
          <CredentialRow
            title={t("settings.profile")}
            systemName="doc.badge.gearshape.fill"
            color="systemBlue"
            detail={profileDetail}
            detailColor={expired ? "systemRed" : undefined}
            imported={profile !== null}
            busy={working === "profile"}
            disabled={working !== null}
            action={() =>
              void guard("profile", async () => {
                const identifier = await importProfile()
                return identifier === null ? null : t("toast.profile", { id: identifier })
              })
            }
            onRemove={() => void guard("profile", async () => (await removeProfile(), null))}
          />
        </Section>

        <Section header={<Text>{t("settings.language")}</Text>}>
          <Picker
            label={
              <HStack spacing={12}>
                <IconTile systemName="globe" color="systemTeal" />
                <Text>{t("settings.language")}</Text>
              </HStack>
            }
            value={languageChoice()}
            onChanged={(value: string) => onLanguageChange(value as LanguageChoice)}
            pickerStyle="menu"
          >
            <Text tag="system">{t("settings.system")}</Text>
            {LANGUAGES.map(language => (
              <Text key={language} tag={language}>
                {LANGUAGE_NAMES[language]}
              </Text>
            ))}
          </Picker>
        </Section>

        <Section header={<Text>{t("settings.about")}</Text>}>
          <InfoRow title={t("settings.version")} value={version} />
        </Section>
      </List>
    </NavigationStack>
  )
}
