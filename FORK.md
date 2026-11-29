# OpenBot (WLTW) — We Live This Way fork

This is a fork of [nightly-labs/openbot](https://github.com/nightly-labs/openbot), kept for a
personal, non-commercial Android build. The upstream license (PolyForm Noncommercial 1.0.0, see
`LICENSE` and `NOTICE`) applies unchanged. Required Notice: Copyright Norbert Bodziony and the
OpenBot contributors.

Base: `android-v1.4.15` (commit `0ac8eccc3a11205d37323309dd2895b6a3e23ab6`), branch
`forge/token-meter`. Only the phone app (`apps/mobile`) is changed.

## Changes

- **Token meter in every agent chat and task thread** (`apps/mobile/src/features/chat/model/token-meter.ts`,
  `components/composer-token-meter.tsx`, wired in `components/chat-composer.tsx`).
  - Reads like `8% · 81k/1000k` with a fill bar that turns orange at 75% and red at 90%.
  - When the composer rests as a narrow centered pill, the percent and fill bar sit in the left gap
    and the token count in the right gap. When the composer expands (typing, a draft, dictation, a
    reply), the meter becomes a thin full-width strip directly above it. If a gap is too narrow
    (long agent name) the strip shows instead.
  - Always visible. A figure the host has not sent shows as a dash (`—%`, `—/—`); nothing is
    estimated by the app.
  - While the agent is mid-turn and the host has not sent a new reading since the turn began, the
    figures read as a floor (`≥15k/1000k`, slightly dimmed). Some providers report usage only when a
    turn ends: opencode's ACP bridge sends its single `usage_update` after each prompt finishes, so an
    opencode agent's meter stays on the last finished turn's figure until the current turn ends.
  - **Data source:** the live context state the OpenBot desktop host pushes for each agent and each
    task thread (`contextStates` / `threadContextStates` in the `runtime-snapshot` event, team
    protocol capability `context-usage-v1`): `usedTokens` = tokens the conversation fills now,
    `windowTokens` = context window of the agent's model. A `~` marks a figure the host flags as
    estimated. This is the same data the upstream app's composer context ring uses.
- **Installs beside the official app** (`apps/mobile/app.config.js`): application id
  `com.welivethisway.openbot`, label "OpenBot (WLTW)", no Firebase file (so no push notifications),
  and over-the-air updates turned off so the official update server never replaces the fork's code.
  Set `OPENBOT_WLTW_FORK=0` to build the upstream configuration.

## Build (Android, phone)

```sh
bun install --ignore-scripts
cd apps/mobile
EXPO_PUBLIC_APP_ENV=production bunx expo prebuild --platform android --no-install
cd android && NODE_ENV=production EXPO_PUBLIC_APP_ENV=production ./gradlew assembleRelease
# then zipalign + apksigner with the fork's own release key (not in this repo)
```
