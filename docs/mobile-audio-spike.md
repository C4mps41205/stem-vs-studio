# Android audio spike (Phase 3)

- Issue: #143
- Status: APK built; awaiting real-device results
- APK: `apps/mobile/android/app/build/outputs/apk/debug/app-debug.apk`

## Purpose

Measure the existing multitrack playback graph on a real Android device before
building the full mobile layout. Do not infer device behavior from a desktop
browser or emulator.

The current APK contains the full client; use only the workspace player for
this spike. A stripped spike build is not required for the first measurements.

## Test material

- One song of about 5 minutes.
- Five stems: vocals, drums, bass, guitar/piano and other.
- Separate the song normally so all five stems exist.

## Setup

1. Enable USB debugging on the Android device.
2. Install the APK:

```powershell
& "$env:ANDROID_HOME\platform-tools\adb.exe" install -r apps/mobile/android/app/build/outputs/apk/debug/app-debug.apk
```

3. Optional memory sampling:

```powershell
& "$env:ANDROID_HOME\platform-tools\adb.exe" shell dumpsys meminfo com.stemvsstudio.mobile
```

## Procedure

For each check record **Pass / Fail / Blocked** and the observed value.

| # | Check | How to test | Expected |
|---|---|---|---|
| 1 | Login | Sign in with a real account | Workspace loads |
| 2 | Open 5-stem project | Open the 5-minute song | All five stems listed |
| 3 | Play | Press play | Audio plays, no silence |
| 4 | Sync | Play for 60 s, mute/solo stems | Stems stay aligned |
| 5 | Volume | Move one track fader and master | Audible change |
| 6 | Mute | Mute each stem | Only that stem silences |
| 7 | Solo | Solo each stem | Only that stem (plus soloed) is heard |
| 8 | Pan | Pan hard left/right | Stereo image moves |
| 9 | Pitch | +2 and -2 semitones | Pitch changes, tempo preserved |
| 10 | Seek | Seek to 50% during playback | Continues from the new position |
| 11 | Memory | Record `dumpsys meminfo` before and after 2 min | No unbounded growth; note values |
| 12 | Interruption: call | Receive a call while playing | Pauses; resumes safely after |
| 13 | Interruption: headphones | Unplug headphones while playing | Pauses; does not blast speaker |
| 14 | Screen lock | Lock screen while playing | Behavior recorded (continues or pauses) |
| 15 | Background | Home button, return | State is consistent |

## Result template

```text
Device: <model, Android version, WebView version>
Build: app-debug.apk (<commit>)
Stems: <model used>

1 Login:        Pass/Fail - notes
2 Open:         Pass/Fail - notes
3 Play:         Pass/Fail - notes
4 Sync:         Pass/Fail - notes
5 Volume:       Pass/Fail - notes
6 Mute:         Pass/Fail - notes
7 Solo:         Pass/Fail - notes
8 Pan:          Pass/Fail - notes
9 Pitch:        Pass/Fail - notes
10 Seek:        Pass/Fail - notes
11 Memory:      Pass/Fail - <before> -> <after>
12 Call:        Pass/Fail - notes
13 Headphones:  Pass/Fail - notes
14 Lock:        Pass/Fail - notes
15 Background:  Pass/Fail - notes

Recommendation: GO / NO-GO
Blocking issues:
```

## Go / no-go rule

- **GO** only if playback, sync, mute/solo, pan, pitch, seek and interruptions pass without crashes or runaway memory.
- **NO-GO** if any core playback control fails, stems drift, the app crashes, or memory grows unbounded.
- Any fail must be attached to a new issue before Phase 4 starts.
