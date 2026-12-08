import org.jetbrains.compose.desktop.application.dsl.TargetFormat
import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    alias(libs.plugins.kotlinMultiplatform)
    alias(libs.plugins.kotlinSerialization)
    alias(libs.plugins.composeMultiplatform)
    alias(libs.plugins.composeCompiler)
}

kotlin {
    jvm("desktop") {
        compilerOptions {
            jvmTarget.set(JvmTarget.JVM_17)
        }
    }

    sourceSets {
        val desktopMain by getting {
            dependencies {
                implementation(projects.shared)
                implementation(compose.desktop.currentOs)
                implementation(libs.kotlinx.coroutines.swing)
                implementation(libs.kotlinx.serialization.json)
            }
        }
    }
}

compose.desktop {
    application {
        mainClass = "org.ko6lvm.agyremote.desktop.MainKt"
        val desktopVersion = "0.5.0"
        val macPackageVersion = if (desktopVersion.startsWith("0.")) "1.0.0" else desktopVersion
        nativeDistributions {
            targetFormats(TargetFormat.Dmg, TargetFormat.Msi, TargetFormat.Deb)
            packageName = "AgyRemote"
            packageVersion = desktopVersion
            description = "Native desktop client for AgyRemote"
            vendor = "AgyRemote"
            modules(
                "java.instrument",
                "java.management",
                "java.naming",
                "java.net.http",
                "java.security.jgss",
                "jdk.charsets",
                "jdk.crypto.ec",
                "jdk.unsupported",
            )
            windows {
                menu = true
                menuGroup = "AgyRemote"
                shortcut = true
                dirChooser = true
                perUserInstall = true
                upgradeUuid = "b8c4e7f1-3c9a-4d2e-9b1a-7f6e5d4c3b2a"
                iconFile.set(project.file("icons/icon.ico"))
            }
            macOS {
                bundleID = "org.ko6lvm.agyremote"
                packageVersion = macPackageVersion
                dmgPackageVersion = macPackageVersion
                packageBuildVersion = "16"
                dmgPackageBuildVersion = "16"
                iconFile.set(project.file("icons/icon.icns"))
            }
            linux {
                packageName = "agyremote"
                menuGroup = "Development"
                shortcut = true
                iconFile.set(project.file("icons/icon.png"))
            }
        }
    }
}
