#!/bin/bash
# Builds bike-ride-group.apk for Android phones. Needs only Docker: the Android tools run inside it.
# The first build takes a while and about 15 GB of disk; later ones reuse most of it.
set -euo pipefail
cd "$(dirname "$0")"

if ! grep -qs '^EXPO_PUBLIC_RIDE_SERVER=http' .env.local; then
  echo 'No ride server in .env.local, so group rides will be off in this build. See README.md.'
fi
if ! grep -qs '^GOOGLE_MAPS_API_KEY=.' .env.local; then
  echo 'No Google Maps key in .env.local, so the maps will be empty in this build. See README.md.'
fi

docker run --rm --memory 9g \
  -v "$PWD:/project" -v bike-ride-build:/build -v bike-ride-gradle:/root/.gradle \
  reactnativecommunity/react-native-android:latest bash -euo pipefail -c '
    # Work on a copy, so no build files end up in the project.
    # Start the native project fresh, or settings from an earlier build would stay in it.
    rm -rf /build/android /build/src /build/assets
    cd /project
    tar --exclude=./node_modules --exclude=./server --exclude=./.expo --exclude="./*.apk" -cf - . | tar -xf - -C /build
    cd /build
    if ! cmp -s package-lock.json .installed; then
      npm ci --no-audit --no-fund
      cp package-lock.json .installed
    fi
    CI=1 npx --no-install expo prebuild --platform android --no-install
    sed -i "s/^org.gradle.jvmargs=.*/org.gradle.jvmargs=-Xmx3072m -XX:MaxMetaspaceSize=768m/" android/gradle.properties
    cd android
    ./gradlew assembleRelease -PreactNativeArchitectures=arm64-v8a --max-workers=6 --console=plain
    cp app/build/outputs/apk/release/app-release.apk /project/bike-ride-group.apk
    chown "$(stat -c %u:%g /project)" /project/bike-ride-group.apk
  '
echo "Done: $PWD/bike-ride-group.apk"
