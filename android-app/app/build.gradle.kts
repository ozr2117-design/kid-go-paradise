plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "com.kidgo.paradise"
    compileSdk = 34

    defaultConfig {
        applicationId = "com.kidgo.paradise"
        minSdk = 26
        targetSdk = 34
        versionCode = 973
        versionName = "9.73"

        ndk {
            abiFilters += listOf("arm64-v8a")
        }
    }

    signingConfigs {
        create("release") {
            storeFile = file("../keystore/default_release.keystore")
            storePassword = System.getenv("KEYSTORE_PASSWORD") ?: "antigravity123"
            keyAlias = System.getenv("KEY_ALIAS") ?: "antigravity"
            keyPassword = System.getenv("KEY_PASSWORD") ?: "antigravity123"
        }
    }

    buildTypes {
        getByName("debug") {
            signingConfig = signingConfigs.getByName("release")
        }
        getByName("release") {
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName("release")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    packaging {
        jniLibs {
            useLegacyPackaging = true
        }
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.appcompat:appcompat:1.7.0")
}
