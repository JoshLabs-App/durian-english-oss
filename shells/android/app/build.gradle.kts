import java.io.File
import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

val signingEnvFile = File(System.getProperty("user.home"), ".config/android/durian-release.signing.env")
val signingProps = Properties().apply {
    if (signingEnvFile.exists()) {
        signingEnvFile.readLines().forEach { line ->
            val trimmed = line.trim()
            if (trimmed.isNotEmpty() && !trimmed.startsWith("#") && trimmed.contains("=")) {
                val idx = trimmed.indexOf('=')
                val k = trimmed.substring(0, idx).trim()
                val v = trimmed.substring(idx + 1).trim().trim('"', '\'')
                setProperty(k, v)
            }
        }
    }
}

android {
    namespace = "com.durianenglish.app"
    compileSdk = 36

    defaultConfig {
        applicationId = "com.durianenglish.app"
        minSdk = 26
        targetSdk = 36
        versionCode = 4
        versionName = "2.0.1"
    }

    androidResources {
        ignoreAssetsPattern = "!.svn:!.git:!.ds_store:!*.scc:!CVS:!thumbs.db:!picasa.ini:!*~"
    }

    signingConfigs {
        create("release") {
            val ks = File(System.getProperty("user.home"), ".config/android/durian-release.keystore")
            if (ks.exists()) {
                storeFile = ks
                storePassword = signingProps.getProperty("DURIAN_STORE_PASSWORD")
                    ?: signingProps.getProperty("STORE_PASSWORD")
                    ?: signingProps.getProperty("storePassword") ?: ""
                keyAlias = signingProps.getProperty("DURIAN_KEY_ALIAS")
                    ?: signingProps.getProperty("KEY_ALIAS")
                    ?: signingProps.getProperty("keyAlias") ?: "durian"
                keyPassword = signingProps.getProperty("DURIAN_KEY_PASSWORD")
                    ?: signingProps.getProperty("KEY_PASSWORD")
                    ?: signingProps.getProperty("keyPassword") ?: storePassword
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            val rel = signingConfigs.getByName("release")
            if (rel.storeFile != null && rel.storeFile!!.exists()) {
                signingConfig = rel
            }
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.16.0")
    implementation("androidx.activity:activity-ktx:1.10.1")
    implementation("androidx.webkit:webkit:1.12.1")
    implementation("androidx.media3:media3-exoplayer:1.6.1")
    implementation("androidx.media3:media3-session:1.6.1")
    implementation("androidx.media3:media3-common:1.6.1")
}
