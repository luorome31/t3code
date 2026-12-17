import { expect, it } from "vite-plus/test";

import { scheduledTaskPrecheckSupported } from "./scheduledTaskCapabilities.ts";

it("treats a missing or false precheck capability as unsupported", () => {
  expect(scheduledTaskPrecheckSupported(null)).toBe(false);
  expect(scheduledTaskPrecheckSupported(undefined)).toBe(false);
  expect(scheduledTaskPrecheckSupported({})).toBe(false);
  expect(scheduledTaskPrecheckSupported({ scheduledTaskPrecheck: false })).toBe(false);
});

it("advertises precheck support when the server sends the capability", () => {
  expect(scheduledTaskPrecheckSupported({ scheduledTaskPrecheck: true })).toBe(true);
});
