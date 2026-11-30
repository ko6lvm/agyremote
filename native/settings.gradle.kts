import java.util.Properties

rootProject.name = "AgyRemoteNative"
enableFeaturePreview("TYPESAFE_PROJECT_ACCESSORS")

pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}

dependencyResolutionManagement {
    repositories {
        google()
        mavenCentral()
    }
}

fun hasAndroidSdk(rootDir: File): Boolean {
    val explicit = providers.gradleProperty("enableAndroid").orNull?.lowercase()
    if (explicit == "true") return true
    if (explicit == "false") return false
    val envHome = System.getenv("ANDROID_HOME")?.takeIf { it.isNotBlank() }
        ?: System.getenv("ANDROID_SDK_ROOT")?.takeIf { it.isNotBlank() }
    if (envHome != null && File(envHome).isDirectory) return true
    val localProps = File(rootDir, "local.properties")
    if (localProps.isFile) {
        val props = Properties().apply { localProps.inputStream().use { load(it) } }
        val sdkDir = props.getProperty("sdk.dir")
        if (!sdkDir.isNullOrBlank() && File(sdkDir).isDirectory) return true
    }
    return false
}

include(":shared")
include(":desktopApp")
if (hasAndroidSdk(rootDir)) {
    include(":androidApp")
}
