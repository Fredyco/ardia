import { useState } from "react";
import { View } from "react-native";
import { displayHost } from "@ardia/core";
import { Button, DialogActions, PANEL, PanelHeader, Popover, POPOVER_WIDTH, space, Text, TextField } from "../ui";
import { Favicon } from "../favicon/Favicon";
import { useSettings, useTab } from "../../state/browser/hooks";
import { setPopover } from "../../state/tabs/pageState";
import { dismissPopoverByPress } from "../../state/tabs/popoverDismiss";
import type { SitePanelPlace } from "./ZoomControls";
import { MAX_SITE_STYLE_LENGTH, removeSiteStyle, saveSiteStyle, siteStyleHost, siteStyleOf } from "../../state/site/siteStyles";

export const SITE_STYLE_WIDTH = POPOVER_WIDTH.l;
const EDITOR_HEIGHT = 220;

export function SiteStylePanel({ tabId, right, left, top, closing, onClosed }: SitePanelPlace & { closing: boolean; onClosed: () => void }) {
  const tab = useTab(tabId);
  const url = tab?.url ?? "";
  const host = siteStyleHost(url);
  if (!tab) return null;
  return (
    <Popover width={SITE_STYLE_WIDTH} top={top} right={right} left={left} onDismiss={() => dismissPopoverByPress(tabId)} fitHeight glass closing={closing} onClosed={onClosed}>
      <View style={{ paddingTop: PANEL.inset, paddingBottom: PANEL.inset }}>
        <PanelHeader
          icon={<Favicon url={url} favicon={tab.favicon} size={PANEL.iconSlot} profileId={tab.profileId} />}
          title={host ? `Style ${displayHost(host)}` : "Style This Site"}
          subtitle={host ? "CSS added to every page of this site" : "This page can't be styled"}
        />
        {host ? <SiteStyleEditor key={host} tabId={tabId} url={url} host={host} /> : null}
      </View>
    </Popover>
  );
}

function SiteStyleEditor({ tabId, url, host }: { tabId: string; url: string; host: string }) {
  const saved = useSettings((s) => siteStyleOf(s.siteStyles, host));
  const [text, setText] = useState(saved ?? "");
  const [problem, setProblem] = useState<string | null>(null);
  const close = () => setPopover(tabId, null);
  const tooLong = text.length > MAX_SITE_STYLE_LENGTH;
  const save = () => {
    const result = saveSiteStyle(url, text);
    if ("problem" in result) setProblem(result.problem);
    else close();
  };
  const remove = () => {
    removeSiteStyle(url);
    close();
  };
  return (
    <View style={{ paddingHorizontal: PANEL.inset, gap: space.m }}>
      <TextField
        multiline
        mono
        autoFocus
        height={EDITOR_HEIGHT}
        invalid={tooLong || !!problem}
        value={text}
        onChangeText={(next) => {
          setText(next);
          setProblem(null);
        }}
        onEscape={close}
        placeholder={"body {\n  font-size: 18px;\n}"}
      />
      {problem ? (
        <Text size="caption" tone="textSecondary">
          {problem}
        </Text>
      ) : null}
      <DialogActions leading={saved !== null ? <Button variant="pill" title="Remove" onPress={remove} /> : undefined}>
        <Button variant="pill" title="Save" primary onPress={save} />
      </DialogActions>
    </View>
  );
}
