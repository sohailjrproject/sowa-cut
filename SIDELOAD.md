# Sowa Cut on iPhone — sideload the unsigned IPA

`SowaCut.ipa` is an **unsigned device build** (arm64, bundle ID
`com.sohailjr.sowacut`, Expo SDK 58). It is not signed by Apple and not a
simulator build. AltStore or SideStore re-signs it with **your own Apple ID**
when you install it, so you do **not** need a paid Apple Developer account.

## Get the IPA

- GitHub repo **sohailjrproject/sowa-cut** → **Releases** → latest
  “Sowa Cut iOS unsigned IPA” → download `SowaCut.ipa`.
- Or repo → **Actions** → “iOS unsigned IPA (AltStore / SideStore)” → latest
  run → artifact `SowaCut-unsigned-ipa` (a zip containing `SowaCut.ipa`).

To build a fresh one: repo → **Actions** → that workflow → **Run workflow**.
It also runs automatically when the app source changes on `main`.

## Install with SideStore (no computer after setup)

1. Follow the official setup once: https://sidestore.io — it needs a computer
   for the first install, then refreshes over Wi-Fi.
2. Download `SowaCut.ipa` to the iPhone (Files app).
3. Open SideStore → **My Apps** → **+** → pick `SowaCut.ipa`.
4. Sign in with your Apple ID when SideStore asks. That Apple ID is what signs
   the app; use an account you control. An app-specific password may be
   required if your account has two-factor authentication.
5. First launch: iPhone **Settings → General → VPN & Device Management** →
   trust your developer profile if iOS asks.

## Install with AltStore (computer on same Wi-Fi)

1. Install AltServer on your Windows PC or Mac from https://altstore.io and
   install AltStore on the iPhone through it (USB the first time).
2. Download `SowaCut.ipa` to the iPhone.
3. Open AltStore → **My Apps** → **+** → pick `SowaCut.ipa`, sign in with your
   Apple ID when asked.
4. Trust the profile under **Settings → General → VPN & Device Management**
   if iOS asks.

## Free Apple ID limits (Apple's rules, not the app's)

- The signed app **expires after 7 days**. Open AltStore/SideStore and tap
  **Refresh** before it expires (SideStore can refresh over Wi-Fi; AltStore
  needs AltServer reachable on the same Wi-Fi). Refreshing keeps your data.
- Max **3 sideloaded apps** at once, and 10 app IDs per 7 days, per Apple ID.
- AltStore/SideStore may change the bundle ID slightly (adds a suffix tied to
  your team). That's normal for free signing.
- If it already expired: refresh/reinstall from AltStore/SideStore; don't
  delete the app first or you'll lose its local projects.

## If install fails

- “Unable to install / integrity could not be verified”: the IPA was signed
  with a different/expired profile — reinstall through AltStore/SideStore so
  it re-signs, and trust the profile in Settings.
- SideStore/AltStore says the app ID limit is hit: wait out the 7-day window
  or remove another sideloaded app.
- App opens then closes instantly: refresh it (expired), then reinstall the
  newest IPA from Releases if it still crashes.
- iOS version: the app needs **iOS 16.4 or newer** (Expo SDK 58 minimum).

## How this IPA is built

`.github/workflows/ios-unsigned-ipa.yml` on a GitHub-hosted Mac
(`xcode-27` runner, Xcode 27.1): `npm ci` → `npx expo prebuild --platform ios`
→ `pod install` → `xcodebuild -sdk iphoneos -configuration Release` with
`CODE_SIGNING_ALLOWED=NO` → package `Payload/SowaCut.app` into `SowaCut.ipa`.
The workflow verifies before publishing: bundle ID is
`com.sohailjr.sowacut`, the binary is arm64, the Mach-O platform is iOS
device (not simulator), and `main.jsbundle` is embedded. No certificates,
tokens, or secrets are used.
