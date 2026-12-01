#!/usr/bin/env bash
# lg.com 요청 방법 비교 — Railway 운영과 같은 리전의 '측정 전용 빈 서비스'에서 (운영 변수 없음, 쓰기 없음)
#   BENCH_MODE=full(기본): 1회차 → BENCH_GAP 초 쉼 → 2회차(순서 반대) — A·B·C·D·E (페이지 919 · 이미지 1,200) + 브라우저 ③
#   BENCH_MODE=firecrawl: F(Firecrawl)만 작은 표본(페이지 20 · 이미지 20)
#   결과는 로그로: 'BENCH ...' 한 줄 요약, 'BENCHJSON <회차> <JSON>' 분석 결과 (analyze.cjs)
cd "$(dirname "$0")"
export REPO=/app PYTHONUNBUFFERED=1
OUT=/tmp/bench; mkdir -p $OUT
awk 'NR%46==1' pages.txt > $OUT/f-pages.txt; awk 'NR%60==1' images.txt > $OUT/f-images.txt
cg=/sys/fs/cgroup
log() { echo "BENCH $(date -u +%H:%M:%S) $*"; }
log "start mode=${BENCH_MODE:-full} region=$RAILWAY_REPLICA_REGION ip=$(curl -s -m 10 https://api.ipify.org) org=$(curl -s -m 10 https://ipinfo.io/org) cpus=$(nproc) mem=$(free -m | awk '/Mem/{print $2}')MB"
log "sizes curl_cffi=$(du -sm $(python3 -c 'import curl_cffi,os;print(os.path.dirname(curl_cffi.__file__))') | cut -f1)MB patchright=$(du -sm $(python3 -c 'import patchright,os;print(os.path.dirname(patchright.__file__))') | cut -f1)MB chrome=$(du -sm /opt/google/chrome 2>/dev/null | cut -f1)MB ms-playwright=$(du -sm ${PLAYWRIGHT_BROWSERS_PATH:-/ms-playwright} 2>/dev/null | cut -f1)MB patchright-cache=$(du -sm /root/.cache/ms-playwright 2>/dev/null | cut -f1)MB"
python3 -c 'import curl_cffi,patchright;print("BENCH versions curl_cffi",curl_cffi.__version__)' 2>&1
google-chrome --version 2>&1 | sed 's/^/BENCH chrome /'

one() {  # one <round> <method> <kind> <list> <conc>
  local R=$1 M=$2 K=$3 L=$4 C=$5 f=$OUT/res-$1-$2-$3
  local cpu0=$(awk '/usage_usec/{print $2}' $cg/cpu.stat 2>/dev/null) peak=0 pid
  ( while true; do cat $cg/memory.current 2>/dev/null; sleep 0.5; done ) > $f.mem & pid=$!
  local t0=$(date +%s.%N)
  case $M in
    A|B) [ $M = B ] && python3 -c 'import sys,json;sys.path.insert(0,"/app/crawler-py");import lg_worker as W;json.dump(W.browser_cookies("sg"),open("/tmp/jarB.json","w"))' 2>&1 | tail -1
         timeout 1800 node bench_ab.cjs $M $K $L $f.jsonl $C /tmp/jarB.json 2> $f.stat ;;
    *)   timeout 1800 python3 bench_lg.py $M $K $L $f.jsonl $C 2> $f.stat ;;
  esac
  kill $pid 2>/dev/null
  local cpu1=$(awk '/usage_usec/{print $2}' $cg/cpu.stat 2>/dev/null)
  peak=$(sort -n $f.mem | tail -1)
  echo "{\"cg_cpu_s\":$(( (${cpu1:-0} - ${cpu0:-0}) / 1000000 )),\"cg_mem_peak_mb\":$(( ${peak:-0} / 1048576 ))}" >> $f.stat
  log "$R $M $K n=$(wc -l < $f.jsonl) wall=$(python3 -c "import time;print(round(time.time()-$t0,1))")s blocked=$(grep -c '"blocked": *true' $f.jsonl) status=$(grep -o '"status": *[0-9]*' $f.jsonl | sed 's/.*: *//' | sort | uniq -c | tr '\n' ' ') $(tail -c 300 $f.stat | tr '\n' ' ')"
  sleep ${BENCH_PAUSE:-60}
}
report() {  # report <round>
  FSAMPLE=$OUT/f-pages.txt,$OUT/f-images.txt node analyze.cjs $OUT > $OUT/analysis-$1.json 2> $OUT/analysis-$1.err
  echo "BENCHJSON $1 $(cat $OUT/analysis-$1.json)"; tail -3 $OUT/analysis-$1.err
}

if [ "${BENCH_MODE:-full}" = probe ]; then
  # 2회차와 같이 도는 가벼운 확인: 이미지 바이트가 머리에 따라 바뀌는지 + 같은 8장을 진짜 Chrome(E2) · B 로 + Firecrawl 표본(키가 있을 때만)
  python3 probe_img.py images.txt 2>&1 | grep BENCHPROBE
  head -8 images.txt > $OUT/p8.txt
  python3 bench_lg.py E2 image $OUT/p8.txt $OUT/res-p-E2-image.jsonl 4 2> $OUT/res-p-E2-image.stat
  python3 -c 'import sys,json;sys.path.insert(0,"/app/crawler-py");import lg_worker as W;json.dump(W.browser_cookies("sg"),open("/tmp/jarB.json","w"))' 2>&1 | tail -1
  node bench_ab.cjs B image $OUT/p8.txt $OUT/res-p-B-image.jsonl 4 /tmp/jarB.json 2> $OUT/res-p-B-image.stat
  python3 bench_lg.py D image $OUT/p8.txt $OUT/res-p-D-image.jsonl 4 2> $OUT/res-p-D-image.stat
  for f in $OUT/res-p-*-image.jsonl; do echo "BENCHP8 $(basename $f) $(python3 -c "import json,sys;print(json.dumps([[d.get('status'),(d.get('sha') or '')[:10],d.get('size'),d.get('dims'),d.get('sniff')] for d in map(json.loads,open(sys.argv[1]))]))" $f)"; done
  if [ -n "$FIRECRAWL_API_KEY" ]; then one p F page $OUT/f-pages.txt 4; one p F image $OUT/f-images.txt 4; report p; fi
elif [ "${BENCH_MODE:-full}" = extra ]; then
  # 3회차(다른 시각) + 공정성 보완: E2(캡처와 같은 차림의 Chrome 안 fetch)를 정답 기준으로, 이미지 바이트가 갈린 B·C·D 를 다시.
  #   Firecrawl(F)은 운영 키를 참조 변수로 받았을 때만, 표본 페이지 20 · 이미지 20 (40 크레딧)
  python3 probe_img.py images.txt 2>&1 | grep BENCHPROBE
  for m in E2 C D A B; do one r3 $m page pages.txt 6; done
  for m in E2 D C B A; do one r3 $m image images.txt 6; done
  if [ -n "$FIRECRAWL_API_KEY" ]; then one r3 F page $OUT/f-pages.txt 4; one r3 F image $OUT/f-images.txt 4; fi
  report r3
else
  for m in A C D B E; do one r1 $m page pages.txt 6; done
  for m in A C D B E; do one r1 $m image images.txt 6; done
  one r1 shotPW shot shots.txt 1; one r1 shotPR shot shots.txt 1
  report r1
  log "gap ${BENCH_GAP:-2400}s"; sleep ${BENCH_GAP:-2400}
  for m in E B D C A; do one r2 $m page pages.txt 6; done
  for m in E B D C A; do one r2 $m image images.txt 6; done
  one r2 shotPR shot shots.txt 1; one r2 shotPW shot shots.txt 1
  report r2
fi
log "done"
sleep infinity
