---
name: screens
description: List the app screens a git diff affects in a native iOS (SwiftUI, UIKit) or Android (Compose, Views) project, with the reason, confidence and how to reach each one. Use when the user asks which screens a branch or pull request changes.
argument-hint: "[base branch, default: main]"
allowed-tools: Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/screens.mjs" *), Read, Grep, Glob
---

# Find affected screens

Base branch requested: `$ARGUMENTS` (use `main` if that is empty).

The app's repository is read-only here. Do not edit, stash, reset, check out or
commit anything in it. Write your review file to a temporary folder.

## 1. Run the finder

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/screens.mjs" find --repo . --base "<base>"
```

It compares the merge base with the current files, including uncommitted ones.
In a repository with several apps, add `--only <folder>/`. The first line of
output is the result file. If the base branch is missing, tell the user what the
error says; do not pick another branch yourself.

If the project is React Native or Flutter, say that it is out of scope and stop.

## 2. Review what the scripts could not settle

The scripts follow names, not meaning. Read the diff (`git diff <merge base>`),
then check only these:

- **Medium and low rows.** Does the change alter what is drawn? Drop a screen only
  when you can say why, such as "only adds an analytics call". Logic that changes
  displayed data, visibility, order or text does count.
- **High rows whose diff is plainly invisible**, such as an accessibility
  identifier or a new unused property.
- **Unsure rows.** Follow each one in the code. Add the screens you find, resolve
  it with a reason, or leave it unsure. Leaving it is better than guessing.
- **Theme changes.** Keep the full count, unless the changed value is clearly used
  in fewer places.
- **Unknown routes.** Look for a deep link handler (`onOpenURL`, `intent-filter`,
  a router) or navigation call that reaches the screen.

Never add a screen on a hunch. Everything you add is marked "inferred", with low
confidence unless you traced it through the code yourself (then medium).

Write your decisions as JSON. Every key is optional. Every `drop`, `add` and
`resolve` needs a `reason`:

```json
{
  "drop": [{ "name": "HomeView", "reason": "only adds an analytics call" }],
  "add": [{ "name": "PayView", "file": "App/Pay.swift", "line": 12, "confidence": "medium",
            "reason": "PayStore.swift:40 changes the total PayView shows",
            "reach": { "method": "navigation", "value": ["open the app", "Cart", "Pay"], "inferred": true } }],
  "reach": [{ "name": "CartView", "method": "deep link", "value": "shop://cart" }],
  "resolve": [{ "file": "App.xcconfig", "reason": "only changes the bundle version" }]
}
```

Then render the final list:

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/screens.mjs" render <result file> --review <review file>
```

## 3. Report

Show the rendered list as it is. Do not shorten the reasons, drop the unsure
section or raise a confidence. If there is no visual effect, or you are unsure,
say so in the first sentence.
