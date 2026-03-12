# Compatibility Matrix

This project is verified against a narrow real-device setup first. Treat the matrix below as the current
support baseline, not as a broad promise across all Android environments.

## Verified Baseline

| Surface | Status | Verified detail |
| --- | --- | --- |
| Host OS | Verified | macOS with `adb` in `PATH` |
| Host runtime | Verified | Node.js `v24.5.0`, npm `11.5.1` |
| Device type | Verified | Real rooted Android phone |
| Device model | Verified | Google Pixel 4 |
| Android version | Verified | Android 10 / API 29 |
| Root path | Verified | `su 0 sh -c ...` works reliably |
| Root manager | Verified | Magisk-style `uid=0(root)` shell |
| LSPosed backend | Verified | CLI at `/data/adb/lspd/bin/cli` |
| LSPosed version | Verified | `1.9.3_mod(7296)` |
| Injection interface | Verified | Zygisk |
| AlgorithmAide package | Verified | `com.junge.algorithmAidePro` |
| Target app sample | Verified | `com.mb.hawkeye` |
| AppSwitch storage | Verified | `/data/system/junge/AppSwitch.json` |
| Runtime enable list | Verified | `/data/system/junge/logList.json` |
| Config path | Verified | `/sdcard/Android/data/com.junge.algorithmAidePro/files/config/<pkg>.json` |
| Runtime sqlite path | Verified | `/sdcard/Android/media/<pkg>/database/algorithmAidePro.db` |
| Runtime Frida log path | Verified | `/sdcard/Android/media/<pkg>/database/frida.log` |
| Real-device smoke CLI | Verified | `npm run device:smoke -- --target-package com.mb.hawkeye` |
| Real-device smoke suite CLI | Verified workflow contract | `npm run device:smoke:suite -- --target-package com.mb.hawkeye` |

## Expected But Not Broadly Re-verified

| Surface | Expected status | Notes |
| --- | --- | --- |
| Other rooted Android devices | Likely | Only if AlgorithmAide uses the same on-device paths |
| Other Android versions | Likely | Re-verify LSPosed CLI behavior and runtime storage paths |
| Other target apps | Likely | Requires the app to be installed on the same device and able to emit logs |
| Plain `su -c ...` | Unreliable | Prefer `su 0 sh -c ...` |
| Provider readback | Mixed | `projection=config` can be empty or stale even when file state is correct |
| Legacy Frida export html | Secondary only | Not part of the main acceptance chain |
| Legacy exported hook logs | Secondary only | Compatibility artifact only |

## Required Host Dependencies

- `adb`
- `node`
- `npm`
- `sqlite3` for some local log-query tests

## Required Device Conditions

- rooted device with working `su`
- `com.junge.algorithmAidePro` installed
- LSPosed installed and CLI-accessible
- target app installed on the same device
- access to:
  - `/sdcard/Android/data/com.junge.algorithmAidePro/files/config`
  - `/data/system/junge`
  - `/sdcard/Android/media/<targetPackage>/database`

## Fast Fit Check

If all of the following pass, the environment is a strong candidate fit:

1. `npm run device:preflight -- --target-package <targetPackage>`
2. `npm run device:smoke -- --target-package <targetPackage>`
3. `npm run device:smoke:suite -- --target-package <targetPackage>`
4. `read_target_state` shows:
   - readable `configState`
   - readable `appSwitchState`
   - readable `logListState`
   - reachable runtime log sources

Interpret failures by the smoke JSON `diagnosis` field:

1. `failureType=environment_prerequisite_missing`: environment is not ready, fix preflight checks first.
2. `failureType=smoke_step_failed`: preflight passed and a smoke step failed, regression candidate (or runtime flake) that needs investigation.

Do not classify a failed smoke run as tool regression when preflight checks already show unmet prerequisites.
