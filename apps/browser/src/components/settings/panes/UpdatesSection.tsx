import { View } from "react-native";
import { systemInfo } from "../../../state/app/system";
import { openUrls } from "../../../state/browser/actions";
import { runCommand } from "../../../state/commands/commands";
import { settingsBrowserWindow } from "../../../state/settings/settingsWindows";
import { focusWindow } from "../../../state/windows/nativeWindow";
import { consentToken } from "../../../state/telemetry/client";
import { Button, lineHeight, space, Text } from "../../ui";
import { perLook } from "../../ui/tokens";
import { engineVersion } from "../../../state/settings/paneData";
import { useResource } from "../../../state/settings/resources";
import { Group, Row, SectionHeader } from "../Form";

const APP = "Ard";
const REPOSITORY = "https://github.com/Fredyco/ardia";

function openUpdatesPanel() {
  const windowId = settingsBrowserWindow();
  if (!windowId) return;
  void focusWindow(windowId);
  runCommand({ command: "openUpdatesPanel", arg: null, windowId }, { user: { consent: consentToken() } });
}

export function UpdatesSection() {
  return (
    <>
      <SectionHeader title="Updates" />
      <Group>
        <Row anchor="general.version" title={`${APP} ${systemInfo().appVersion}`} description={<VersionDetails />}>
          <Button title="Open Update Ard" onPress={openUpdatesPanel} />
        </Row>
      </Group>
    </>
  );
}

function VersionDetails() {
  const [info] = useResource(engineVersion);
  const engines = `Chromium ${info?.chromiumVersion ?? "…"}`;
  return (
    <View>
      <Text selectable size="caption" tone="textSecondary" style={DETAIL()}>
        {engines}
      </Text>
      <View style={LINKS}>
        <Button variant="text" look="link" pad="none" title="Source code" onPress={() => openUrls([`${REPOSITORY}/tree/v${systemInfo().appVersion}`])} />
        <Button variant="text" look="link" pad="none" title="Licenses" onPress={() => openUrls(["chrome://credits"])} />
      </View>
    </View>
  );
}

const DETAIL = perLook(() => ({ marginTop: space.xxs, lineHeight: lineHeight.caption }) as const);
const LINKS = { flexDirection: "row", gap: space.ml, marginTop: space.xs } as const;
