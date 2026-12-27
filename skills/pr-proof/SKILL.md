---
name: pr-proof
description: Make before and after pictures of the screens a pull request changes in a native Android or iOS app, with a report. Use when the user asks for visual proof, before/after screenshots or a screenshot report for a branch or pull request.
argument-hint: "[base branch, default: main]"
allowed-tools: Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/screens.mjs" *), Read, Grep, Glob
---

# Before and after proof

Base branch requested: `$ARGUMENTS` (use `main` if that is empty). If the
request also names a platform, pass it as `--platform android` or `--platform ios` to
`proof.mjs`. Without it, the platform in the settings is used, Android first. When the
settings have both and the user named none, say which one you ran and offer the other.

Rules that always hold:
- The app's repository is read-only, except for files the user has approved (steps 2 and 4).
- Passwords come from environment variables starting with `PR_PROOF_`. Never ask for a
  password in chat, and never write one to a file. Flows refer to them as `${PR_PROOF_PASSWORD}`.
- Only emulators and simulators the script starts. Never a phone.
- Do not upload, push or post anything.

## 1. Find the screens

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/screens.mjs" find --repo . --base "<base>"
```

The first line of output is the result file. If nothing is affected, say so and stop.
If the base branch is missing, report the error; do not pick another branch yourself.

Then read the diff (`git diff <merge base>`) and check the medium, low and unsure rows.
Drop a screen only when you can say why nothing drawn on it changes, and never add one
on a hunch. If you change anything, write your decisions to a temporary file, each with
a reason, and render again. The reviewed result is saved next to the result file, ending
in `.reviewed.json`:

```json
{ "drop": [{ "name": "HomeView", "reason": "only adds an analytics call" }],
  "add": [{ "name": "PayView", "file": "App/Pay.kt", "line": 12, "confidence": "medium", "reason": "Pay.kt:40 changes the total it shows" }],
  "resolve": [{ "file": "app/build.gradle.kts", "reason": "only changes the version" }] }
```

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/screens.mjs" render <result file> --review <review file>
```

With nothing to change, use the result file as it is.

## 2. Settings

If the project has a `.pr-proof.yml`, use it as it is. If not, draft one in a temporary folder:

```yaml
android:
  avd: Pixel_8_API_35        # from `emulator -list-avds`
  build: ./gradlew :app:assembleDebug
  apk: app/build/outputs/apk/debug/*.apk
  copy:                      # files git ignores that the build needs
    - app/google-services.json
  replace:                   # applied to the temporary copies only
    - file: app/src/main/java/com/example/Config.kt
      find: "LIVE_URL"
      with: "TEST_URL"
ios:
  simulator: iPhone 17       # a model name from Xcode; `version: 18` picks an older iOS
  build: xcodebuild -quiet -scheme App -configuration Debug -destination "generic/platform=iOS Simulator" -derivedDataPath build CODE_SIGNING_ALLOWED=NO
  app: build/Build/Products/Debug-iphonesimulator/*.app
start:                       # runs after each fresh start, such as skipping onboarding
  - tapOn: "Skip"
```

Leave out the platform the project does not have. `copy` and `replace` belong to one
platform, so list them under each. With CocoaPods, put `LANG=en_US.UTF-8 pod install`
before `xcodebuild` and use `-workspace`. A Kotlin Multiplatform app first needs
`./gradlew :shared:podspec :shared:generateDummyFramework`.

Check whether the debug build talks to live data. If it does, say so and use `replace`
to point the copies at test data; if there is no test data, ask before going on.
Show the draft and ask before saving it in the project. Until then pass `--config <draft>`.

## 3. Steps for each screen

A screen needs a deep link or a flow. For each one without, draft
`<ScreenName>.yaml` in a temporary folder from its "Reach" line:

```yaml
appId: com.example.app
---
- launchApp
- tapOn: "Cart"
- assertVisible: "Your cart"
```

Supported steps: `tapOn` (text, id, index, optional, point), `assertVisible`,
`extendedWaitUntil` (visible, timeout), `inputText`, `back`, `hideKeyboard`, `scroll`,
`scrollUntilVisible` (element), `waitForAnimationToEnd`. End with a check for text found
only on that screen. Never write steps that buy, send, delete or publish something.

The same flow is used on Android and iOS. Where the two differ, save the iOS one as
`.pr-proof/flows/ios/<ScreenName>.yaml`. An iPhone has no Back key: `back` presses the
Back button in the bar, or swipes from the left edge. Its full keyboard can cover
what you wait for: ending `inputText` with `\n` presses Return and usually puts it away. Questions from iOS, such as
notifications, are answered for you.

To see what is on screen while drafting:

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/proof.mjs" look --repo . --base "<base>" --config <file> --flow <file>
```

If a screen needs a login and no credentials are set, leave it out and say so.

## 4. Run

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/proof.mjs" run --repo . --base "<base>" --result <result file>
```

Add `--config <draft>` or `--flows <folder>` only for drafts that are not saved in the project yet.

This takes several minutes. Run it in the background and wait for it to finish before
you answer. Then open the side-by-side
pictures yourself. Check that each shows the right screen, fully loaded, and that the
outlined area fits the code change. If one is wrong, fix its steps and run it again
with `--only <ScreenName>`.

Show new flows and ask before saving them to `.pr-proof/flows/`.

## 5. Report

Give the counts for Failed, Changed, Unchanged and Not reached, one line on each screen
in Failed or Changed, and the path to `report.html`. Name every screen that was not
reached and why. Say if a picture was still loading or moving. Never call the change
safe because the pictures match.
