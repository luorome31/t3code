import { Pressable } from "react-native";

import { AppText } from "../../../components/ui/AppText";
import { cn } from "../../../lib/cn";

/** A compact selectable pill for enum and weekday choices in settings forms. */
export function SettingsChoiceChip(props: {
  readonly label: string;
  readonly selected: boolean;
  readonly disabled?: boolean;
  readonly onPress: () => void;
  readonly accessibilityLabel?: string;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      accessibilityState={{ selected: props.selected, disabled: Boolean(props.disabled) }}
      disabled={props.disabled}
      onPress={props.onPress}
      hitSlop={6}
      className={cn(
        "min-h-8 items-center justify-center rounded-full px-3 py-1.5 active:opacity-70",
        props.selected ? "bg-primary" : "bg-subtle",
        props.disabled && "opacity-45",
      )}
    >
      <AppText
        textRole="footnote"
        className={cn(
          "shrink font-t3-medium",
          props.selected ? "text-primary-foreground" : "text-foreground-muted",
        )}
      >
        {props.label}
      </AppText>
    </Pressable>
  );
}
