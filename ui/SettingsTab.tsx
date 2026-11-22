import { Button, HStack, List, NavigationStack, Picker, Script, Section, Text, useState } from "scripting"
import { LANGUAGE_NAMES, languageChoice, t, type Language, type LanguageChoice } from "./i18n"
import { IconTile, InfoRow } from "./parts"

const LANGUAGES: Language[] = ["zh-Hant", "zh-Hans", "en"]

function scriptVersion(): string {
  try {
    const manifest = JSON.parse(FileManager.readAsStringSync(Script.directory + "/script.json")) as { version?: string }
    return manifest.version ?? "—"
  } catch {
    return "—"
  }
}

export function SettingsTab({ onClose, onLanguageChange }: {
  onClose: () => void
  onLanguageChange: (choice: LanguageChoice) => void
}) {
  const [version] = useState<string>(scriptVersion)

  return (
    <NavigationStack>
      <List
        navigationTitle={t("tab.settings")}
        navigationBarTitleDisplayMode="large"
        listStyle="insetGroup"
        toolbar={{
          topBarLeading: <Button title={t("common.close")} systemImage="xmark" action={onClose} />,
        }}
      >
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
