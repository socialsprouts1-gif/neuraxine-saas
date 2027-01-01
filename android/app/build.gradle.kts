plugins {
    id("com.android.application")
}

// The Android side of Neura Chat is a Trusted Web Activity: a launcher
// that opens https://www.neurachat.in full-screen in the phone's own
// Chrome. There is no app code here, deliberately. Everything the user
// sees is the website, so every fix shipped to the site reaches the app
// the same minute, with no store review in between.

android {
    namespace = "in.neurachat.app"
    compileSdk = 36

    defaultConfig {
        // Permanent. Google Play identifies the app by this for ever;
        // it cannot be changed after the first upload.
        applicationId = "in.neurachat.app"

        // Android 7.0. The site is built with Tailwind 4, which needs
        // Chrome 111 or newer, and Android 6 cannot update Chrome past
        // 106 — so on those phones the app would open to a broken page.
        // Better that the store does not offer it there at all.
        minSdk = 24

        // Google Play's floor for new apps and updates from August 2026.
        targetSdk = 36

        // Raise versionCode by one for every upload to Play; it refuses
        // a number it has already seen. versionName is what people read.
        versionCode = 1
        versionName = "1.0.0"
    }

    signingConfigs {
        create("release") {
            // Read from the environment so the key and its password are
            // never written into this repository. See android/README.md.
            val keystore = System.getenv("NEURA_UPLOAD_KEYSTORE")
            if (keystore != null) {
                storeFile = file(keystore)
                storePassword = System.getenv("NEURA_UPLOAD_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("NEURA_UPLOAD_KEY_ALIAS") ?: "upload"
                keyPassword = System.getenv("NEURA_UPLOAD_KEYSTORE_PASSWORD")
            }
        }
    }

    buildTypes {
        getByName("release") {
            // Nothing to shrink: there is no app code, only the library
            // that opens Chrome, and shrinking that is the kind of
            // optimisation that saves 200KB and costs a crash.
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName("release")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

dependencies {
    // Google's own library for opening a site as an app. It is what
    // Bubblewrap and PWABuilder generate around too.
    implementation("com.google.androidbrowserhelper:androidbrowserhelper:2.8.0")
}
