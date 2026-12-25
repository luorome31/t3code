import { requireNativeModule } from "expo";
import { useEffect, useMemo, useState } from "react";
import { AppState, Platform } from "react-native";
import { formatMessageTimestamp } from "@t3tools/shared/messageTimestamp";
import { useDisplayTimeZone } from "../../state/displayTimezone";
import { useFormattingLocale } from "../../i18n/formattingLocale";

function systemUses24HourClock() {
  if (Platform.OS !== "android") return undefined;
  return requireNativeModule<{ is24HourFormat(): boolean }>("T3NativeControls").is24HourFormat();
}

function createZonedMessageTimeFormatter(
  is24Hour: boolean | undefined,
  locale: string,
  timeZone: string | undefined,
) {
  let cached: { timeZone: string; format: (input: string, nowMs?: number) => string } | null = null;
  return (input: string, nowMs?: number): string => {
    const activeZone = timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (cached?.timeZone !== activeZone) {
      const make = (options: Intl.DateTimeFormatOptions) =>
        new Intl.DateTimeFormat(locale, { ...options, timeZone: activeZone });
      const formatters = {
        timeZone: activeZone,
        time: make({
          hour: "numeric",
          minute: "2-digit",
          ...(is24Hour === undefined ? {} : { hourCycle: is24Hour ? "h23" : "h12" }),
        }),
        date: make({ month: "numeric", day: "numeric" }),
        dateWithYear: make({ month: "numeric", day: "numeric", year: "numeric" }),
        year: make({ year: "numeric" }),
      };
      cached = {
        timeZone: activeZone,
        format: (value, now) => formatMessageTimestamp(value, now, formatters),
      };
    }
    return cached.format(input, nowMs);
  };
}

export function useMessageTimeFormatter() {
  const locale = useFormattingLocale();
  const [is24Hour, setIs24Hour] = useState(systemUses24HourClock);
  const displayTimeZone = useDisplayTimeZone();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Refresh the native clock preference when Android returns to the foreground.
  useEffect(() => {
    if (Platform.OS !== "android") return;
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") setIs24Hour(systemUses24HourClock());
    });
    return () => subscription.remove();
  }, []);
  return useMemo(
    () => createZonedMessageTimeFormatter(is24Hour, locale, displayTimeZone),
    [is24Hour, locale, displayTimeZone],
  );
}
