plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
}

val commitCount: Int = runCatching {
    providers.exec {
        commandLine("git", "rev-list", "--count", "HEAD")
        workingDir = rootDir.parentFile
        isIgnoreExitValue = true
    }.standardOutput.asText.get().trim().toInt()
}.getOrDefault(1)

// Same KEYSTORE secret as tablet CI so phone updates keep app data.
val releaseKeystore: File? = System.getenv("ANDROID_KEYSTORE_PATH")?.let { file(it) }?.takeIf { it.isFile }

android {
    namespace = "com.rohanw.kulasatchel"
    compileSdk = 37

    defaultConfig {
        applicationId = "com.rohanw.kulasatchel"
        minSdk = 29
        targetSdk = 36
        // versionCode only has to go up, from any branch or machine, or Android refuses the update and
        // the phone needs a reinstall. Minutes since 1970 always goes up; a commit count does not if the
        // history is squashed or a build comes from another branch. versionName stays the readable one.
        versionCode = (System.currentTimeMillis() / 60_000L).toInt()
        versionName = "0.1.$commitCount"
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        // yt-dlp ships a Python runtime per CPU (~14 MB each). Phones are arm64; skip the rest.
        ndk { abiFilters += listOf("arm64-v8a") }
    }

    packaging {
        // yt-dlp's Python is shipped as libpython.zip.so and must be extracted to disk.
        jniLibs { useLegacyPackaging = true }
    }

    signingConfigs {
        if (releaseKeystore != null) {
            create("release") {
                storeFile = releaseKeystore
                storePassword = System.getenv("ANDROID_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("ANDROID_KEY_ALIAS")
                keyPassword = System.getenv("ANDROID_KEY_PASSWORD") ?: System.getenv("ANDROID_KEYSTORE_PASSWORD")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            if (releaseKeystore != null) signingConfig = signingConfigs.getByName("release")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildFeatures {
        compose = true
    }

}

dependencies {
    implementation(project(":format"))
    implementation(project(":syncthing"))
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.lifecycle.runtime.ktx)
    implementation(libs.androidx.lifecycle.viewmodel.compose)
    implementation(libs.androidx.activity.compose)
    implementation(platform(libs.androidx.compose.bom))
    implementation(libs.androidx.compose.ui)
    implementation(libs.androidx.compose.ui.graphics)
    implementation(libs.androidx.compose.ui.tooling.preview)
    implementation(libs.androidx.compose.material3)
    implementation(libs.androidx.compose.material.icons)
    implementation(libs.androidx.compose.material3.window)
    implementation(libs.kotlinx.coroutines.android)
    implementation(libs.androidx.work.runtime)
    implementation(libs.androidx.security.crypto)
    implementation(libs.play.code.scanner)
    implementation(libs.zxing.embedded)
    implementation(libs.okhttp)
    implementation(libs.youtubedl.android)
    debugImplementation(libs.androidx.compose.ui.tooling)
}
