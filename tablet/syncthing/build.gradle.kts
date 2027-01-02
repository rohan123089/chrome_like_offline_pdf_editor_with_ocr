import java.net.URI
import java.security.MessageDigest
import java.util.zip.ZipFile

plugins {
    alias(libs.plugins.android.library)
}

// The engine binary comes from the Syncthing-Fork release that wraps the same Syncthing version as
// the PC (Projects/_Shared/Device-Sync/Shared-Sync-Engine.md pins v2.1.5). Only the .so is used;
// Fork's app is not. arm64 only: x86_64 emulator builds run without sync.
val forkApkUrl =
    "https://github.com/researchxxl/syncthing-android/releases/download/v2.1.5.0/" +
        "com.github.catfriend1.syncthingfork_release_v2.1.5.0_arm64-v8a.apk"
val forkApkSha256 = "221c05d1b6db9788e7112a6293a230ef0e7bc676d8523a96db5ff176be94582c"

android {
    namespace = "com.rohanw.pdfeditor.syncthing"
    compileSdk = 37

    defaultConfig {
        minSdk = 29
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

dependencies {
    implementation(libs.androidx.core.ktx)
    implementation(libs.kotlinx.coroutines.android)
    implementation(libs.play.code.scanner)
    testImplementation(libs.junit)
    testImplementation(libs.orgjson)
}

abstract class FetchSyncthingNative : DefaultTask() {
    @get:Input abstract val url: Property<String>
    @get:Input abstract val sha256: Property<String>
    @get:Internal abstract val cacheFile: RegularFileProperty
    @get:OutputDirectory abstract val outputDir: DirectoryProperty

    @TaskAction
    fun fetch() {
        val apk = cacheFile.get().asFile
        if (!apk.isFile || sha256Of(apk) != sha256.get()) {
            apk.parentFile.mkdirs()
            val part = File(apk.path + ".part")
            URI(url.get()).toURL().openStream().use { input -> part.outputStream().use { input.copyTo(it) } }
            val got = sha256Of(part)
            if (got != sha256.get()) {
                part.delete()
                throw GradleException("Syncthing-Fork APK checksum mismatch: got $got")
            }
            apk.delete()
            if (!part.renameTo(apk)) throw GradleException("Couldn't move ${part.name} into the cache")
        }
        val abiDir = outputDir.get().asFile.resolve("arm64-v8a").apply { mkdirs() }
        ZipFile(apk).use { zip ->
            val entry = zip.getEntry("lib/arm64-v8a/libsyncthingnative.so")
                ?: throw GradleException("libsyncthingnative.so is missing from ${apk.name}")
            zip.getInputStream(entry).use { input ->
                abiDir.resolve("libsyncthingnative.so").outputStream().use { input.copyTo(it) }
            }
        }
    }

    private fun sha256Of(file: File): String {
        val digest = MessageDigest.getInstance("SHA-256")
        file.inputStream().use { stream ->
            val buffer = ByteArray(1 shl 16)
            while (true) {
                val n = stream.read(buffer)
                if (n < 0) break
                digest.update(buffer, 0, n)
            }
        }
        return digest.digest().joinToString("") { "%02x".format(it) }
    }
}

val forkCache = File(gradle.gradleUserHomeDir, "caches/ope-syncthing/syncthingfork-v2.1.5.0-arm64-v8a.apk")

androidComponents {
    onVariants { variant ->
        val fetch = tasks.register<FetchSyncthingNative>(
            "fetchSyncthingNative" + variant.name.replaceFirstChar { it.uppercase() },
        ) {
            url.set(forkApkUrl)
            sha256.set(forkApkSha256)
            cacheFile.set(forkCache)
        }
        variant.sources.jniLibs?.addGeneratedSourceDirectory(fetch, FetchSyncthingNative::outputDir)
    }
}
