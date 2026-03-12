# Device Model

This project is built around a verified on-device model of how AlgorithmAide stores configuration,
runtime state, Frida scripts, and logs.

## Verified Paths

| Concern | Verified path | Notes |
| --- | --- | --- |
| Target config | `/sdcard/Android/data/com.junge.algorithmAidePro/files/config/<targetPackage>.json` | Main writable config source for each target package |
| Config provider readback | `content://algorithmAidePro/<targetPackage> --projection config` | Used to verify config readback |
| AppSwitch storage | `/data/system/junge/AppSwitch.json` | Primary enable/disable storage for current devices |
| Runtime enable list | `/data/system/junge/logList.json` | Secondary verification for effective enablement |
| Frida script index | `/data/system/junge/<targetPackage>/script_data.json` | Tracks known script names |
| Frida script content | `/data/system/junge/<targetPackage>/frida/<scriptName>.js` | Real script body location |
| Structured hook DB | `/sdcard/Android/media/<targetPackage>/database/algorithmAidePro.db` | Primary runtime evidence source |
| Frida runtime log | `/sdcard/Android/media/<targetPackage>/database/frida.log` | Supporting evidence source |
| Legacy Frida export | `/sdcard/Android/data/com.junge.algorithmAidePro/files/files/fridaLog.html` | Export/UI artifact, not the main source |
| Legacy exported hook logs | `/sdcard/Android/data/com.junge.algorithmAidePro/files/Log/*.log` | Compatibility only |

## State Priorities

Config state:

- Source of truth: `files/config/<pkg>.json`
- Verification: `projection=config`

Target enabled state:

- Source of truth: `AppSwitch.json`
- Secondary verification: `logList.json`
- Non-goal: `projection=AppSwitch` is not part of the acceptance chain

Frida state:

- `enableScript` selects the active script name
- `script_data.json` indexes available script names
- `/data/system/junge/<pkg>/frida/*.js` stores the actual script content

Runtime evidence:

- Primary: `algorithmAidePro.db`
- Secondary: `frida.log`
- Legacy exports are last-resort evidence only

## Operating Rules

- For AppSwitch-related writes, follow: `force-stop -> modify -> start -> verify`.
- After replacing a Frida script, start AlgorithmAide first and give it a few seconds before launching the target.
- Treat "the target did not emit logs" as a runtime observation, not as proof that AppSwitch is off.
- Prefer `su 0 sh -c ...` on devices where plain `su -c ...` is unstable.

## How The Tooling Maps To This Model

`read_target_state` returns these surfaces separately:

- `configState`
- `appSwitchState`
- `logListState`
- `providerState`
- `lsposedState`
- `fridaState`
- `logSources`

That split is intentional. These surfaces can disagree temporarily, and the tooling should report the disagreement
instead of collapsing it into a single boolean.
