#!/bin/bash
# Throwaway: ten passes of the fix's unit tests, then each break they should catch, then the app's whole suite.
K=app/src/main/kotlin/com/getinfinitary/app/KeyboardComesUp.kt
cp ../probe-fix.txt $K
run() { ./gradlew :app:testDebugUnitTest --rerun --tests '*KeyboardComesUpTest' > out.txt 2>&1; code=$?; python3 - "$1" $code <<'P'
import sys,glob,re
for f in glob.glob('app/build/test-results/testDebugUnitTest/*KeyboardComesUpTest.xml'):
    s=open(f).read(); print('UNIT',sys.argv[1],'exit',sys.argv[2],re.search(r'tests="\d+" skipped="\d+" failures="\d+"',s)[0])
    for n,m in re.findall(r'<testcase name="([^"]+)"[^>]*>\s*<failure message="([^"]{0,160})',s): print('   FAILED',n,'-',m)
P
[ $code = 0 ] || grep -E "^e: " out.txt | head -5; }
for i in 1 2 3 4 5 6 7 8 9 10; do rm -f app/build/test-results/testDebugUnitTest/*.xml; run "pass $i"; done
try() { rm -f app/build/test-results/testDebugUnitTest/*.xml; python3 - "$K" "$2" "$3" <<'P'
import sys
p,a,b=sys.argv[1:]; s=open(p).read(); assert s.count(a)==1,(a,s.count(a)); open(p,'w').write(s.replace(a,b))
P
run "break: $1"; cp ../probe-fix.txt $K; }
try "never asks again" "if (!keyboard.up(view) &&" "if (false && !keyboard.up(view) &&"
try "shows with no hide first" "                keyboard.hide(view)
" ""
try "trusts a keyboard seen up once" "            delay(ASKED_AGAIN_MS)
            val view = nextHandler.view
            if (" "            val view = nextHandler.view
            val came = kotlinx.coroutines.withTimeoutOrNull(ASKED_AGAIN_MS) { while (!keyboard.up(view)) delay(50) }
            if (came == null && "
try "keeps looking after its one look" "        launch {
            delay(ASKED_AGAIN_MS)
            val view = nextHandler.view
            if (" "        launch {
            val view = nextHandler.view
            while (true) { delay(ASKED_AGAIN_MS); if (!keyboard.up(view)) { keyboard.hide(view); keyboard.show(view) } }
            if ("
try "asks after the field let go" "        launch {" "        kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.currentCoroutineContext().minusKey(kotlinx.coroutines.Job)).launch {"
./gradlew --stacktrace :kit:build :app:assembleDebug :app:testDebugUnitTest "$@" > out.txt 2>&1; echo "UNIT whole suite exit $?"; grep -E "FAILED|tests completed|BUILD|^e: " out.txt | head
true
