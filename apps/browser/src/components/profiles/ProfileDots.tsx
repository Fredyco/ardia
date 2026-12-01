import { useRef, useState } from "react";
import { Animated, Pressable, View, type PanResponderInstance } from "react-native";
import { useShallow } from "zustand/react/shallow";
import { switchProfile } from "../../state/browser/actions";
import { noteSwitcherPress } from "../../state/telemetry/switcherPresses";
import { layout, useTheme } from "../ui/theme";
import { useIsIncognito, useProfile, useSettings } from "../../state/browser/hooks";
import { useProfileOrder, useProfileRecords } from "../../state/profiles/hooks";
import { useNativePagerPosition, usePagerPages, type PagerPage } from "../../state/windows/profilePager";
import { ContextMenuArea, useHover } from "../ui";
import { TooltipAbove } from "../ui/TooltipAbove";
import { SIDEBAR_FOOTER_DOWNLOADS } from "../sidebar/geometry";
import { switcherCellWidth, switcherIcons, SwitcherMark } from "./ProfileIcons";
import { openProfileItemMenu } from "./profileMenu";
import { switcherIconOf } from "../../state/profiles/switcherMark";
import { profileSwitcher } from "./tokens";
import { buttonMotion, usePressScaleMotion } from "../ui/motion";
import { useProfileHold, useProfileTarget } from "../sidebar/DragProvider";
import { useSidebarTokens } from "../sidebar/tokens";
import { useDotReorder } from "./useDotReorder";
import { dotsRowLeftInset } from "./dotsRow";
import { runCommand } from "../../state/commands/commands";

export const PROFILE_DOTS_HEIGHT = profileSwitcher.height;
const { band: BAND, dotTooltipLift, holdPlate } = profileSwitcher;
const SIDE_ROOM = layout.sidebarInset;
const SIDE_ROOM_BESIDE_DOWNLOADS = SIDEBAR_FOOTER_DOWNLOADS.left + SIDEBAR_FOOTER_DOWNLOADS.size + 4;

export function useProfileDotsShown() {
  const incognito = useIsIncognito();
  const count = useProfileOrder((o) => o.length);
  const enabled = useSettings((s) => s.showProfileDots);
  return enabled && !incognito && count >= 1;
}

export function ProfileDots({ windowId, width, besideDownloads }: { windowId: string; width: number; besideDownloads: boolean }) {
  const ids = useProfileOrder(useShallow((o) => o));
  const saved = useProfileRecords(useShallow((profiles) => ids.map((id) => switcherIconOf(profiles[id]))));
  const icons = switcherIcons(saved, width - 2 * (besideDownloads ? SIDE_ROOM_BESIDE_DOWNLOADS : SIDE_ROOM));
  const { pages, pager } = usePagerPages(windowId);
  const cells = ids.map((_, i) => switcherCellWidth(icons[i] ?? null));
  const reorder = useDotReorder(ids, cells);
  const rowWidth = cells.reduce((sum, cell) => sum + cell, 0) + ADD_CELL;
  return (
    <View style={{ height: PROFILE_DOTS_HEIGHT, alignItems: "center", paddingLeft: besideDownloads ? dotsRowLeftInset(width, rowWidth, SIDE_ROOM_BESIDE_DOWNLOADS) : 0 }}>
      <View style={{ marginTop: (PROFILE_DOTS_HEIGHT - 3 - BAND) / 2, height: BAND, flexDirection: "row" }}>
        {ids.map((id, i) => (
          <Dot
            key={id}
            id={id}
            windowId={windowId}
            icon={icons[i] ?? null}
            page={pages.find((p) => p.id === id)}
            pos={pager.pos}
            offset={reorder.offsetOf(id)}
            pan={reorder.panFor(id)}
            lifted={reorder.dragging === id}
            reordering={reorder.dragging !== null}
          />
        ))}
        <AddSpace windowId={windowId} />
      </View>
    </View>
  );
}

const ADD_CELL = 22;

function AddSpace({ windowId }: { windowId: string }) {
  const theme = useTheme();
  const { hovered, hoverProps } = useHover();
  const create = () => void runCommand({ command: "newProfile", arg: null, windowId });
  return (
    <View {...hoverProps} style={{ width: ADD_CELL, height: BAND, alignItems: "center", justifyContent: "center" }}>
      <Pressable tooltip="New Space" accessibilityRole="button" accessibilityLabel="New Space" onAccessibilityTap={create} onPress={create}>
        {({ pressed }) => (
          <View style={{ width: 18, height: 18, borderRadius: 9, alignItems: "center", justifyContent: "center", opacity: pressed ? 0.6 : 1 }}>
            <View style={{ position: "absolute", width: 10, height: 1.5, borderRadius: 1, backgroundColor: hovered ? theme.textPrimary : theme.textTertiary }} />
            <View style={{ position: "absolute", width: 1.5, height: 10, borderRadius: 1, backgroundColor: hovered ? theme.textPrimary : theme.textTertiary }} />
          </View>
        )}
      </Pressable>
    </View>
  );
}

type DotProps = {
  id: string;
  windowId: string;
  icon: string | null;
  page: PagerPage | undefined;
  pos: Animated.Value;
  offset: Animated.Value;
  pan: PanResponderInstance;
  lifted: boolean;
  reordering: boolean;
};

function Dot({ id, windowId, icon, page, pos, offset, pan, lifted, reordering }: DotProps) {
  const theme = useTheme();
  useNativePagerPosition(windowId);
  const name = useProfile(id, (p) => p?.name ?? "");
  const { hovered, hoverProps } = useHover();
  const holding = useProfileHold(id) || lifted;
  const target = useProfileTarget(id);
  const tokens = useSidebarTokens();
  const pressMotion = usePressScaleMotion(true, buttonMotion.iconPressScale);
  const [pressed, setPressed] = useState(false);
  if (pressed && !hovered) setPressed(false);
  const levels = icon ? profileSwitcher.icons : profileSwitcher.dots;
  const rest = hovered || holding ? levels.hovered : levels.idle;
  const opacity = page
    ? pos.interpolate({ inputRange: [page.slot - 1, page.slot, page.slot + 1], outputRange: [rest, levels.selected, rest], extrapolate: "clamp" })
    : rest;
  const cell = switcherCellWidth(icon);
  const mark = useRef<View>(null);
  return (
    <Animated.View {...hoverProps} {...pan.panHandlers} ref={mark} style={{ zIndex: lifted ? 1 : 0, transform: [{ translateX: offset }] }}>
      <TooltipAbove text={name} active={hovered && !pressed && !reordering} centerX={cell / 2} bottom={BAND / 2 + dotTooltipLift} />
      <ContextMenuArea onContextMenu={() => void openProfileItemMenu(id, "sidebar", windowId, mark.current)}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={name}
          onPressIn={pressMotion.onPressIn}
          onPressOut={pressMotion.onPressOut}
          onPress={() => {
            setPressed(true);
            noteSwitcherPress(windowId, id, !!icon);
            switchProfile(windowId, id, true);
          }}
        >
          <View ref={target} style={{ width: cell, height: BAND, alignItems: "center", justifyContent: "center" }}>
            {holding ? (
              <View
                pointerEvents="none"
                style={{ position: "absolute", width: icon ? cell : holdPlate.dot, height: icon ? holdPlate.icon : holdPlate.dot, borderRadius: icon ? holdPlate.radius : holdPlate.dot / 2, backgroundColor: tokens.multiSelected }}
              />
            ) : null}
            <Animated.View style={[{ opacity }, pressMotion.scale ? { transform: [{ scale: pressMotion.scale }] } : null]}>
              <SwitcherMark icon={icon} color={theme.mark} />
            </Animated.View>
          </View>
        </Pressable>
      </ContextMenuArea>
    </Animated.View>
  );
}
