# Neura Chat for Android

The Play Store app. It is a **Trusted Web Activity**: a small launcher that
opens `https://www.neurachat.in` full-screen in the phone's own Chrome.

There is no app code. Every screen is the website, so:

- a fix to the site reaches the app the moment it deploys — no Play review;
- sign-in with Google and Meta, cookies, uploads, payments and `wa.me` links
  all behave exactly as on the website, because they *are* the website.

The app only needs rebuilding when something in this folder changes: the
name, the icon, the colours, the start page, or Android's yearly
target-version requirement.

| | |
|---|---|
| Package name | `in.neurachat.app` — permanent, cannot change after the first upload |
| Opens | `https://www.neurachat.in/overview` (signed out: the site sends people to log in) |
| Android | 7.0 and newer (`minSdk 24`). The site needs Chrome 111+, which Android 6 cannot install |
| Target | Android 16 (`targetSdk 36`), Google Play's requirement from August 2026 |
| Built with | Android Gradle Plugin 9.5.3, Gradle 9.9.4 (wrapper), JDK 17+ |

## The one thing that goes wrong: the address bar

The app opens full-screen **only** when the website vouches for it, in
`public/.well-known/assetlinks.json`, by listing the SHA-256 fingerprint of
the key the installed copy was signed with. If the fingerprint is missing
the app still works, but with a browser address bar across the top.

There are **two** keys, and the file must list both:

1. **The upload key** — the one in the keystore, which signs the APK and AAB
   built here. Already listed:
   `36:65:B5:49:90:6B:2B:EE:28:03:E8:86:93:17:00:85:CA:5B:36:00:C2:4B:99:49:AC:DC:FB:D8:1E:10:4E:B0`
2. **Google's app signing key** — Google re-signs every app it delivers from
   the Play Store with a key of its own, which does not exist until the first
   AAB is uploaded. After that upload:
   Play Console → the app → **Test and release → App integrity → App signing**
   → copy the **SHA-256 certificate fingerprint** under *App signing key
   certificate*, and add it to the list in `assetlinks.json` next to the
   first. Deploy the site.

Until step 2 is done, copies installed **from the Play Store** show the
address bar; the APK installed by hand does not. So do step 2 while the app
is in internal testing, before it reaches anybody else.

The file now lists four fingerprints, sent by the app developer for the Play
review: the upload key above, and three more. Each should appear in Play
Console → App integrity (app signing key, upload key or internal app
sharing key) or be a key the developer can name. Any that is neither should
be removed: every key listed counts as the official app. The file also
carries `get_login_creds`, which lets Google Password Manager offer a
password saved on www.neurachat.in inside the app.

`tests/android-app.test.ts` checks that the file and this app agree on the
package name, that every fingerprint is well-formed, and that the start page
exists. It cannot check that Google's fingerprint has been added — only the
Play Console knows it.

## Building a release

Needs the Android SDK (`platforms;android-36`, `build-tools;36.1.0`) and the
upload keystore. The keystore and its password are **never** in this
repository; they come from the environment:

```bash
cd android
export ANDROID_HOME=/path/to/android-sdk
export NEURA_UPLOAD_KEYSTORE=/path/to/neura-chat-upload.jks
export NEURA_UPLOAD_KEYSTORE_PASSWORD='…'      # from the key package
./gradlew :app:bundleRelease :app:assembleRelease
```

Out come:

- `app/build/outputs/bundle/release/app-release.aab` — upload this to Play
- `app/build/outputs/apk/release/app-release.apk` — install this on a phone to test

Before every upload, raise `versionCode` by one in `app/build.gradle.kts`
(Play refuses a number it has seen) and set `versionName` to what people
should read.

## The icons

All drawn from the website's own logo, `src/app/icon.svg`:

```bash
node android/tools/icons.cjs
```

The script measures the logo's drawn pixels and refuses to write an image
where the logo is not the size asked for — the first version trusted the
SVG's own measurements, which ignore stroke width, and every launcher
cropped the logo.

## If the keystore is lost

Play App Signing means a lost upload key is recoverable: the account owner
asks Google for an upload key reset (Play Console → App integrity → App
signing → *Request upload key reset*), generates a new keystore, and Google
accepts uploads from the new one after a short wait. Then replace fingerprint
1 in `assetlinks.json` with the new key's. Losing it is an inconvenience
measured in days, not the end of the app — but keep it safe anyway.
