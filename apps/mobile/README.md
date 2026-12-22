# Stem VS Studio Mobile (Android)

Capacitor 8 Android shell for the shared `apps/web` Vue application.

## Why Capacitor 8

Capacitor 9 requires Node 24. This repository currently uses Node 22, so the
maintenance release Capacitor 8.7.2 is pinned. Move to Capacitor 9 after the
repository's Node toolchain is upgraded.

## Prerequisites

- Node 22+
- JDK 17 or newer (JDK 21 tested)
- Android SDK (API 36 installed by the Gradle build on this machine)

Set the toolchain for the current PowerShell session:

```powershell
$env:JAVA_HOME = "C:\Program Files\Microsoft\jdk-21.0.13.103-hotspot"
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
$env:ANDROID_SDK_ROOT = $env:ANDROID_HOME
```

## Build

```powershell
cd apps/mobile
npm install
npm run sync
cd android
.\gradlew.bat assembleDebug --no-daemon
```

The debug APK is written to:

`apps/mobile/android/app/build/outputs/apk/debug/app-debug.apk`

## Install on a device

Enable USB debugging on the Android device, then:

```powershell
& "$env:ANDROID_HOME\platform-tools\adb.exe" devices
& "$env:ANDROID_HOME\platform-tools\adb.exe" install -r apps/mobile/android/app/build/outputs/apk/debug/app-debug.apk
```

The real-device audio test script is in
[`docs/mobile-audio-spike.md`](../../docs/mobile-audio-spike.md).

## Scope

Windows desktop and Android mobile only. No iOS or macOS project is generated.
