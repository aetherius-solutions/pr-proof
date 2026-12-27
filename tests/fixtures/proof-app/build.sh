#!/bin/sh
# Builds the sample app with the SDK tools and Android Studio's Kotlin compiler: no Gradle, nothing downloaded.
set -e
BT=$(ls -d "$ANDROID_HOME"/build-tools/*/ | sort -V | tail -1)
JAR=$(ls -d "$ANDROID_HOME"/platforms/android-3[3-6]/android.jar | tail -1)
rm -rf out; mkdir -p out/gen out/cls
"$BT/aapt2" compile --dir app/src/main/res -o out/res.zip
"$BT/aapt2" link -I "$JAR" --manifest app/src/main/AndroidManifest.xml --java out/gen -o out/app.zip out/res.zip
KT="${KOTLINC:-/Applications/Android Studio.app/Contents/plugins/Kotlin/kotlinc}"
[ -f "$KT/lib/kotlin-compiler.jar" ] || { echo "error: no Kotlin compiler on this machine"; exit 1; }
java -cp "$KT/lib/kotlin-compiler.jar" org.jetbrains.kotlin.cli.jvm.K2JVMCompiler -kotlin-home "$KT" -no-reflect -nowarn -jvm-target 11 -cp "$JAR" -d out/cls app/src/main/java out/gen
javac -nowarn --release 11 -cp "$JAR" -d out/cls $(find out/gen -name '*.java')
"$BT/d8" --min-api 26 --lib "$JAR" --output out $(find out/cls -name '*.class') "$KT/lib/kotlin-stdlib.jar" > out/d8.log 2>&1 || { cat out/d8.log; exit 1; }
(cd out && zip -q app.zip classes*.dex)
"$BT/zipalign" -f 4 out/app.zip out/aligned.zip
[ -f "$HOME/.android/debug.keystore" ] || { echo "error: no Android debug key on this machine"; exit 1; }
"$BT/apksigner" sign --ks "$HOME/.android/debug.keystore" --ks-pass pass:android --key-pass pass:android --out out/proof.apk out/aligned.zip
