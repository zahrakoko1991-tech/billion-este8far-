# Android build and Arabic RTL readiness

## Android packaging review

### Current checked-in/workspace configuration

- `capacitor.config.json`: app ID `com.zahrakoko.billioneste8far`, app name `BILLION ESTE8FAR`, web output `dist`, Android scheme `https`, cleartext and mixed content disabled.
- `package.json`: `android:sync` and `validate:android` scripts exist. The package manifest currently pins a Capacitor CLI 8 range, while the existing APK workflows explicitly install CLI/core/Android 9.1.1 for their generated-project build; use the workflow's aligned versions rather than mixing a generated Gradle project with a different CLI major.
- `resources/android/res/`: brand launcher/splash/theme resources are present. `scripts/android-brand.mjs`, `scripts/check-android-id.mjs`, and `scripts/validate-android.mjs` prepare/inspect a generated project.
- No `android/` Gradle project or wrapper exists in this workspace. Java, javac, Gradle, adb, sdkmanager, and emulator are absent; `ANDROID_HOME` and `ANDROID_SDK_ROOT` are unset.
- `npm run validate:android` was run and returned 11 checks passed / 35 failed, specifically because generated Gradle/manifest/resources are absent. This is not an APK build. No APK was produced.
- No Chrome/Chromium/Firefox binary is installed or available on `PATH`. Although `puppeteer-core@26.1.0` is installed, it is a driver only and does not bundle a browser. No headless layout or visual screenshot test was possible.

### Existing GitHub Actions path (reviewed, not run or modified)

`.github/workflows/build-apk.yml` contains the existing debug APK path: Node 24, a required HTTPS `api_base` input or `API_BASE_URL` repository variable, Java 21, install of Capacitor 9.1.1, generated Android project, brand + sync + static validators, then Gradle `assembleDebug` and an artifact upload. It is also configured for pushes to `main` (artifact build only; it does not deploy). `deploy-staging.yml` is manual/callable, `ci.yml` only calls it when its manual `deploy_staging` input is true, and signed release workflows are manual/secrets-gated. None was invoked; no deployment or workflow edit was made.

The workflow files visible in this working tree include uncommitted edits/new files and are not yet present on the remote branch, so this checkout cannot start those Actions runs while Git refs remain untouched. A local build also cannot be completed until an Android SDK/JDK is installed.

### Reproducible local debug-APK plan

Run only on a trusted development machine/CI runner with Node 24, Java 21, Android SDK/build-tools, and a **real approved HTTPS Staging API origin**. Do not use localhost, a sandbox preview host, or a production URL for a staging build.

```sh
npm ci
VITE_API_BASE='https://<approved-staging-api-origin>' ANDROID_BUILD=1 npm run build
npm run validate:pwa
npm install --no-save '@capacitor/core@^9.1.1' '@capacitor/cli@^9.1.1' '@capacitor/android@^9.1.1'
npx cap add android
node scripts/android-brand.mjs
npx cap sync android
node scripts/check-android-id.mjs
node scripts/validate-android.mjs
cd android
chmod +x gradlew
./gradlew assembleDebug --no-daemon
```

The documented GitHub Actions equivalent is a **manual** dispatch of `Build Android APK (debug)` with its HTTPS `api_base` input (or a preconfigured repository variable). The current branch's workflow changes are local/unpublished, so this is a plan, not a claim that GitHub Actions is currently runnable from this branch. No workflow was edited to change triggers or enable deployment.

## RTL and language audit

### Locale/direction status

- `index.html` declares `<html lang="ar" dir="rtl">`; both standalone legal pages also declare Arabic/RTL. Embedded English legal text is explicitly `lang="en"`/LTR.
- The PWA manifest previously declared English/automatic direction. It is now corrected to `"lang": "ar"`, `"dir": "rtl"`; `scripts/validate-pwa.mjs` asserts those values.
- The service worker now caches only the shell/static assets. Account-scoped API responses are not stored, and activation purges the previous `royal-istighfar-*` cache namespace to remove earlier cached API data. A PWA test asserts this behavior.
- Login email/password, account emails, invite/friend codes, and other machine identifiers use explicit `dir="ltr"` where inspected. This is intentional to keep Latin IDs/addresses readable inside the RTL UI.

### CSS scan and local fixes

A source scan of `src/**/*.css`, JSX, and JS looked for physical `left`/`right`, margin/padding, border, float, and text-alignment declarations, and for logical inline/start/end declarations.

Updated the active RTL stylesheet to use logical placement/alignment for: centered fixed bottom navigation, section-title arch placement, progress-bar fill/caps, toggle thumb, ribbon dividers, member-role spacing, status margins, and group-card text alignment. The switch now starts at inline-start and moves in the RTL direction. Group cards use `text-align: start` rather than physical left alignment.

Remaining physical-direction references in the app stylesheet are intentional or need a visual check rather than blind replacement:

- `safe-area-inset-left/right` and corresponding physical side padding map each physical device notch edge; do not swap these based on text direction.
- The medallion's specular highlight is deliberately at a fixed physical light source position.
- The app shell's left/right borders are symmetric frame edges.
- `MedallionCounter.jsx` positions transient ripple elements using measured physical pointer coordinates.
- English legal copy uses left alignment inside its explicit LTR block.

No general source-wide `text-align:left/right`, `float:left/right`, or physical margin-left/right remains in the app CSS after the corrections. Static analysis cannot establish actual layout, font shaping, clipping, or touch behavior.

## Required visual RTL checklist (not yet executed)

Use a real browser/device and test at **320×568**, **360×800**, **390×844**, and **412×915** portrait; also inspect one landscape phone size and a 768px tablet. At each narrow width check horizontal overflow, safe areas, browser zoom/text scaling, fixed bottom-nav overlap, keyboard/form scrolling, modal scrolling, tap targets, and Arabic line wrapping. Confirm names/codes/numbers remain readable with mixed Arabic/Latin bidi ordering.

1. **App shell / Header / navigation:** Arabic reading order; brand and sync pill do not overlap; offline/error/retry banners wrap without pushing controls off-screen; selected tab marker and all five nav labels remain centered/legible; nav never covers the last action.
2. **Home:** counter medallion stays centered; Arabic label and long totals do not clip; status/goal cards and progress bar fill from the intended RTL origin; small-screen number wrapping is sensible.
3. **Sebha:** preset chips scroll in the intended direction; Arabic phrase, tap ripple, counter, haptic/sound toggles, and target controls remain aligned.
4. **Community:** totals, contributor information, charts/cards, empty states, and links do not expose private group data or overflow at small widths.
5. **Achievements:** milestone labels, progress, heatmap/calendar ordering, sharing controls, and long numbers align correctly.
6. **Groups — list/discovery:** group names and Arabic roles are start-aligned; join/create controls, status badges, progress, and long names wrap; invitation codes remain LTR.
7. **Groups — details/actions:** member totals, role pills, management menus, requests, invitations, confirmations, and error banners fit; RTL logical progress is verified; no private invite code is shown to non-owners.
8. **Friends panel:** friend codes/forms are LTR where appropriate; request/friend/block rows and action buttons do not collide with Arabic names.
9. **Competitions/rankings:** competition cards, dates/status, score lists, filters, and join/leave controls remain legible with Arabic labels and numeric values.
10. **Notifications:** read/unread state, timestamps, long message text, empty state, and action controls have correct ordering and scroll.
11. **Profile/settings:** toggle thumb direction and labels, privacy controls, export link, long account identifiers, and profile form labels align; verify focus/keyboard behavior.
12. **Backup Center:** file chooser, restore/add-only warnings, JSON/filename LTR text, confirmation and progress panels remain scrollable and unambiguous; no data-destructive action is triggered during visual review.
13. **Account:** registration/login/password validation, email LTR, Arabic explanatory copy, session details, and sign-out state remain visible when the keyboard is open.
14. **Admin:** authorization error, dashboard tables/charts, filters, audit details, and action confirmations are usable at phone width and do not expose secret values.

Visual RTL, Android APK, install/launch, native keyboard, and Android back-navigation checks remain manual blockers. Static PWA validation is not visual verification.
