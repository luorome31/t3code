import { expect, it } from "vite-plus/test";

import {
  scheduledTaskMissedRunGraceSupported,
  scheduledTaskPrecheckSupported,
  scheduledTaskSkipPrecheckSupported,
} from "./scheduledTaskCapabilities.ts";

it("treats missing or false scheduled task capabilities as unsupported", () => {
  expect(scheduledTaskPrecheckSupported(null)).toBe(false);
  expect(scheduledTaskPrecheckSupported(undefined)).toBe(false);
  expect(scheduledTaskPrecheckSupported({})).toBe(false);
  expect(scheduledTaskPrecheckSupported({ scheduledTaskPrecheck: false })).toBe(false);

  expect(scheduledTaskMissedRunGraceSupported(null)).toBe(false);
  expect(scheduledTaskMissedRunGraceSupported(undefined)).toBe(false);
  expect(scheduledTaskMissedRunGraceSupported({})).toBe(false);
  expect(scheduledTaskMissedRunGraceSupported({ scheduledTaskMissedRunGrace: false })).toBe(false);

  expect(scheduledTaskSkipPrecheckSupported(null)).toBe(false);
  expect(scheduledTaskSkipPrecheckSupported(undefined)).toBe(false);
  expect(scheduledTaskSkipPrecheckSupported({})).toBe(false);
  expect(scheduledTaskSkipPrecheckSupported({ scheduledTaskSkipPrecheck: false })).toBe(false);
});

it("advertises scheduled task capabilities when the server sends them", () => {
  expect(scheduledTaskPrecheckSupported({ scheduledTaskPrecheck: true })).toBe(true);
  expect(scheduledTaskMissedRunGraceSupported({ scheduledTaskMissedRunGrace: true })).toBe(true);
  expect(scheduledTaskSkipPrecheckSupported({ scheduledTaskSkipPrecheck: true })).toBe(true);
});
