# Troubleshooting

## No Device Or Unauthorized Device

Symptoms:

- `adb` commands fail
- tools return device communication errors

Checks:

```bash
adb devices -l
```

Fix:

- reconnect the cable
- accept the RSA prompt on device
- restart `adb` if needed

## Root Commands Fail

Symptoms:

- writes to `/data/system/junge` fail
- LSPosed CLI calls fail

Checks:

```bash
adb shell su 0 sh -c id
```

Fix:

- confirm the device is rooted
- confirm the shell can become `uid=0(root)`
- prefer `su 0 sh -c ...` on devices where plain `su -c ...` is unreliable

## AlgorithmAide Not Installed

Check:

```bash
adb shell pm path com.junge.algorithmAidePro
```

Fix:

- install the app on the device before using this MCP

## LSPosed CLI Missing Or Broken

Checks:

```bash
adb shell su 0 sh -c 'test -x /data/adb/lspd/bin/cli && echo OK'
adb shell su 0 sh -c '/data/adb/lspd/bin/cli status'
```

Fix:

- reinstall or repair LSPosed
- ensure the CLI is executable and root-accessible

## Config Write Succeeded But Readback Looks Wrong

Symptoms:

- config file exists but provider readback is empty or stale

Checks:

```bash
adb shell content query --uri content://algorithmAidePro/<targetPackage> --projection config
```

Fix:

- restart AlgorithmAide after the config write
- use `apply_algorithm_aide_config` or `run_verified_workflow` instead of manual writes
- verify the real config file path under `files/config/<targetPackage>.json`

## AppSwitch Looks Enabled In One Place And Disabled In Another

Symptoms:

- `AppSwitch.json=true`
- `logList.json=false`
- or the reverse

Fix:

- trust `AppSwitch.json` plus `logList.json` for verification
- do not use `projection=AppSwitch` as the acceptance source
- rerun `sync_appswitch_state` and re-read state with `read_target_state`

## Frida Script Write Is Rejected

Symptoms:

- `replace_frida_script` throws because no structured logger call was found

Fix:

- add at least one `__aaLog(...)` or `__aaLogHit(...)` call
- keep plain `console.log` to a minimum because it pollutes `frida.log`

Minimal valid body:

```javascript
Java.perform(function () {
  __aaLogHit("com.example.app.MainActivity", "onResume", "entered");
});
```

## Script Name Exists On Disk But Does Not Run

Symptoms:

- the file was replaced
- no Frida logs appear

Fix:

- make sure `enableScript` points to the same file name
- check whether `/data/system/junge/<targetPackage>/script_data.json` includes the script name
- follow the verified order exactly:
  - `force-stop` AlgorithmAide
  - replace `/data/system/junge/<targetPackage>/frida/<script>.js`
  - start AlgorithmAide
  - wait a few seconds
  - `force-stop` the target app
  - launch the target app again
- if you only `monkey` the target without killing the old process first, Frida verification can look stale even when the script file changed

Check:

```bash
npm run device:smoke -- --target-package <targetPackage>
npm run device:smoke:suite -- --target-package <targetPackage>
```

## No Structured Hook Logs Found

Symptoms:

- `query_hook_logs` or `search_hook_logs` reports no sqlite DB

Checks:

- reproduce the target flow again
- inspect `/sdcard/Android/media/<targetPackage>/database/`

Fix:

- prefer `collect_runtime_logs` or `query_agent_logs` after reproducing the action
- remember that `frida.log` is secondary evidence; the main source is `algorithmAidePro.db`

## Time Filters Work For SQLite But Not For Frida

Symptoms:

- `timeFrom` and `timeTo` filter sqlite rows
- Frida results still look unfiltered

Fix:

- this is expected when the current `frida.log` lines do not carry usable timestamps
- rely on sqlite time filtering first
- use Frida logs as supplemental evidence
