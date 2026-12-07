// Copyright (c) 2025 WSO2 LLC. (https://www.wso2.com).
//
// WSO2 LLC. licenses this file to you under the Apache License,
// Version 2.0 (the "License"); you may not use this file except
// in compliance with the License.
// You may obtain a copy of the License at
//
// http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing,
// software distributed under the License is distributed on an
// "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
// KIND, either express or implied.  See the License for the
// specific language governing permissions and limitations
// under the License.
import { radius, soraFamily } from "@/constants/brand";
import { useBrandTheme } from "@/hooks/useBrandTheme";
import React from "react";
import {
  ActivityIndicator,
  type Insets,
  Platform,
  StyleSheet,
  Text,
  TouchableOpacity,
} from "react-native";

/**
 * primary: filled accent. secondary: tinted (the default). destructive: tinted with the
 * theme's danger colour. plain: text only, no fill.
 */
export type ActionButtonVariant = "primary" | "secondary" | "destructive" | "plain";

interface ActionButtonProps {
  label: string;
  onPress: () => void;
  /** Defaults to secondary. */
  variant?: ActionButtonVariant;
  /** Overrides the variant's label colour (and the tint derived from it). */
  textColor?: string;
  backgroundColor?: string;
  downloading?: boolean;
  fixedSize?: boolean;
  /** Greys the pill out and ignores taps. */
  disabled?: boolean;
  /**
   * A status, not a call to act (e.g. done, expired): its colours already read as inert, so
   * a disabled pill keeps full opacity instead of being dimmed a second time.
   */
  muted?: boolean;
  /** Lets the label follow the system text size. Off by default (store pills stay fixed). */
  allowFontScaling?: boolean;
  /** Caps the label's growth when allowFontScaling is on. */
  maxFontSizeMultiplier?: number;
  /** Extends the touch target beyond the pill. */
  hitSlop?: Insets;
  testID?: string;
  /** Defaults to the label. */
  accessibilityLabel?: string;
  accessibilityHint?: string;
}

// iOS "tinted" button: the label colour at low opacity. Labels are #RRGGBB tokens.
const TINT_ALPHA = "26"; // ~15%

const FONT_SIZE = 14;
/** Smallest a label may shrink to (iOS only; Android has no floor, so it wraps instead). */
export const MIN_LABEL_FONT_SIZE = 12;
/**
 * A long label (e.g. "Acknowledged by <email>") wraps to this many lines; the pill grows. Android
 * gets a third line because it can't shrink the text to fit.
 */
export const maxLabelLines = () => (Platform.OS === "android" ? 3 : 2);

/** Store pill, tinted, radius 999; shows a spinner while downloading. */
const ActionButton: React.FC<ActionButtonProps> = ({
  label,
  onPress,
  variant = "secondary",
  textColor,
  backgroundColor,
  downloading = false,
  fixedSize = false,
  disabled = false,
  muted = false,
  allowFontScaling = false,
  maxFontSizeMultiplier,
  hitSlop,
  testID,
  accessibilityLabel,
  accessibilityHint,
}) => {
  const { colors } = useBrandTheme();
  const tint =
    textColor ??
    (variant === "primary"
      ? colors.primaryText
      : variant === "destructive"
        ? colors.error
        : colors.cobalt);
  const fill =
    backgroundColor ??
    (variant === "primary"
      ? colors.primaryFill
      : variant === "plain"
        ? "transparent"
        : `${tint}${TINT_ALPHA}`);

  return (
    <TouchableOpacity
      style={[
        styles.button,
        fixedSize && styles.fixedSize,
        // After fixedSize, so a text-only button keeps its own minWidth.
        variant === "plain" && styles.plain,
        { backgroundColor: fill },
        disabled && !muted && styles.disabled,
      ]}
      onPress={onPress}
      disabled={disabled}
      hitSlop={hitSlop}
      activeOpacity={0.6}
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled, busy: downloading }}
    >
      {downloading ? (
        <ActivityIndicator size="small" color={tint} />
      ) : (
        <Text
          style={[styles.buttonText, { color: tint }]}
          allowFontScaling={allowFontScaling}
          maxFontSizeMultiplier={maxFontSizeMultiplier}
          // A long label (e.g. "Acknowledged by <email>") wraps to a second line and the
          // pill grows. iOS may also shrink it, but never below MIN_LABEL_FONT_SIZE;
          // Android ignores minimumFontScale, so it never shrinks there.
          numberOfLines={maxLabelLines()}
          adjustsFontSizeToFit={Platform.OS === "ios"}
          minimumFontScale={
            Platform.OS === "ios" ? MIN_LABEL_FONT_SIZE / FONT_SIZE : undefined
          }
        >
          {label}
        </Text>
      )}
    </TouchableOpacity>
  );
};

export default ActionButton;

const styles = StyleSheet.create({
  button: {
    minWidth: 84,
    // Never wider than the row, so a long label wraps instead of running off.
    maxWidth: "100%",
    minHeight: 36,
    paddingHorizontal: 16,
    paddingVertical: 6,
    justifyContent: "center",
    alignItems: "center",
    borderRadius: radius.pill,
    flexDirection: "row",
  },
  buttonText: {
    fontFamily: soraFamily[600],
    fontSize: FONT_SIZE,
    lineHeight: 18,
    textAlign: "center",
    flexShrink: 1,
  },
  // Text-only: no fill, and less inset so it lines up like a link.
  plain: {
    minWidth: 0,
    paddingHorizontal: 8,
  },
  // A Get pill keeps its width while the spinner replaces the label.
  fixedSize: {
    minWidth: 84,
  },
  disabled: {
    opacity: 0.6,
  },
});
