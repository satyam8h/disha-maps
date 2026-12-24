#!/usr/bin/env bash
# The Android app as it is, but pointed at a copy of the site on this machine (through adb reverse), under a
# name of its own, and open to the test.
set -euo pipefail
cd "$(dirname "$0")/../.."
j=android/app/src/main/java/app/disha/maps/MainActivity.java
sed -i 's#"https://satyam8h.github.io/disha-maps/"#"http://localhost:8099/disha-maps/"#; s#HOST = "satyam8h.github.io"#HOST = "localhost"#; s#return "https".equals(u.getScheme()) \&\& HOST#return HOST#; s#web = new WebView(this);#web = new WebView(this); WebView.setWebContentsDebuggingEnabled(true);#' $j
sed -i 's#usesCleartextTraffic="false"#usesCleartextTraffic="true"#' android/app/src/main/AndroidManifest.xml
sed -i "s#applicationId 'app.disha.maps'#applicationId 'app.disha.maps.test'#" android/app/build.gradle
git diff --stat
gradle -p android assembleDebug --no-daemon -q
cp android/app/build/outputs/apk/debug/app-debug.apk "$1"
git checkout -q android
