# CLIA Content Hub — 배포 이미지 (Railway · Render · Google Cloud Run 등 Docker 지원 클라우드 공통)
#   Node.js 20 (서버·Puppeteer) + Python 3.12 (크롤러) + Chromium (Playwright·Puppeteer) 를 모두 설치한다.
#   API 키는 이미지에 넣지 않는다 — 클라우드 관리 화면의 환경 변수로 주입 (DEPLOY.md 참고).
FROM mcr.microsoft.com/playwright/python:v1.55.0-noble

# Node.js 20
RUN apt-get update \
 && apt-get install -y --no-install-recommends curl ca-certificates gnupg \
 && curl -fsSL https://deb.nodesource.com/setup_20.x | bash - \
 && apt-get install -y --no-install-recommends nodejs ffmpeg tini \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Node 의존성 (Puppeteer 가 자체 Chrome 을 내려받음)
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

# Python 크롤러 의존성 + Playwright Chromium (버전 정합)
COPY crawler-py/requirements.txt crawler-py/requirements.txt
RUN pip install --no-cache-dir --break-system-packages -r crawler-py/requirements.txt \
 && python3 -m playwright install chromium \
 && (python3 -m patchright install chrome || echo 'patchright chrome 설치 실패 — Playwright Chromium 으로 진행')
# ↑ 2026-12-01: Patchright 가 쓰는 실제 Google Chrome (channel=chrome — lg.com Akamai 쿠키 받기 · 크롤 · 슬라이스). 실패해도 빌드는 계속 (browsers.py 가 Playwright 로)

# 앱 소스 + 크롤링 캐시
COPY . .
RUN chmod +x docker-entrypoint.sh

# GOOGLE_GENAI_API_VERSION=beta: google-genai 3.x 는 기본 API 판이 v1 로 바뀌어 gemini-2.5 모델의 시스템 지시문·JSON 스키마 호출이
#   거절된다(400 "Developer instruction is not enabled for api version v1") → 예전처럼 v1beta 를 쓰게 한다
ENV NODE_ENV=production \
    PORT=3001 \
    CRAWLER_PYTHON=python3 \
    PYTHONIOENCODING=utf-8 \
    GOOGLE_GENAI_API_VERSION=beta
EXPOSE 3001

# tini 를 PID 1 로: node 는 PID 1 일 때 고아 자식(Chromium 등)을 거두지 않아 좀비가 쌓인다
ENTRYPOINT ["/usr/bin/tini", "--", "./docker-entrypoint.sh"]
CMD ["node", "server.js"]
