# pr-proof

A Claude Code plugin that shows what a pull request changes in a native mobile app.

It finds the screens your change affects, builds the app with and without the change,
and takes the same screenshots in both. You get a report with before and after
pictures, with the differences outlined.

Works with native Android (Compose, Views) and iOS (SwiftUI, UIKit) apps, including
Kotlin Multiplatform. React Native and Flutter are not supported.

> **Early version (0.1.0).** Android and iOS have each been tried on one real app so
> far. Expect rough edges, and please open an issue when you hit one.

## Install

In Claude Code:

```
/plugin marketplace add aetherius-solutions/pr-proof
```

```
/plugin install pr-proof@pr-proof
```

## What you need

- macOS, Git, and Node.js 20 or newer
- For Android pictures: the Android SDK with an emulator set up, and whatever your app needs to build
- For iOS pictures: Xcode with an iOS simulator

To only list the affected screens, you need just Git and Node.js.

## Use

Open Claude Code in your app's project, on the branch you want to check.

**List the screens your branch affects.** Nothing is built.

```
/pr-proof:screens develop
```

**Make before and after pictures.**

```
/pr-proof:pr-proof develop
```

`develop` is the branch to compare with. Without it, `main` is used. Changes you have
not committed are included. If your project has both apps, add `--platform ios` or
`--platform android`.

The first time, Claude drafts a `.pr-proof.yml` that says how to build your app, and
short steps for reaching each screen. It shows you both and asks before saving them.
A run takes several minutes, because it builds your app twice.

## Settings

A small `.pr-proof.yml` for Android:

```yaml
android:
  avd: Pixel_8_API_35
  build: ./gradlew :app:assembleDebug
  apk: app/build/outputs/apk/debug/*.apk
```

And for iOS:

```yaml
ios:
  simulator: iPhone 17
  build: xcodebuild -quiet -scheme App -configuration Debug -destination "generic/platform=iOS Simulator" -derivedDataPath build CODE_SIGNING_ALLOWED=NO
  app: build/Build/Products/Debug-iphonesimulator/*.app
```

Steps for a screen go in `.pr-proof/flows/<ScreenName>.yaml`. The format is a small part
of [Maestro](https://maestro.dev)'s, but you do not need Maestro installed:

```yaml
appId: com.example.app
---
- launchApp
- tapOn: "Cart"
- assertVisible: "Your cart"
```

All options are described in [the skill file](skills/pr-proof/SKILL.md).

### Screens behind a login

Use a test account, and set its details as environment variables that start with
`PR_PROOF_` before you start Claude Code. In the steps, write `${PR_PROOF_PASSWORD}`,
never the password itself.

## What it does with your project

- Your working files are not touched. Builds run in temporary copies that are removed afterwards.
- It uses only emulators and simulators it starts itself, never a connected phone.
- It does not upload or post anything. The report stays on your computer.
- It runs the build command in `.pr-proof.yml`, so read that file before using it in a project you do not trust.
- Your app runs for real. If its debug build uses live data, point the copies at test data
  with `replace` in the settings.

## Limits

- It reads code without compiling it, so the list of screens can miss some or include extra ones. Each has a confidence level and a reason.
- Matching pictures do not prove that a change is safe.
- Screens that need a login, or have no steps, are listed as "Not reached".

## Development

```
npm test
```

There is nothing to install first.

## License

[MIT](LICENSE). Bundled parsers are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
