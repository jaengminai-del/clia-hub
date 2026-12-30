# lg.com 전용 IP 중계 서버

Railway 고정 IP 는 다른 고객과 같이 쓸 수 있다. 전용 IP 를 가진 AWS Lightsail 서버 2대(Squid)를 두고 lg.com · lge.com 으로 가는 요청만 거기로 내보낸다. 코드는 `lg-relay.js`.

## 서버 만들기 (2대 모두 같은 방법)

1. Lightsail → Create instance. Region **Singapore** (클리아 서버와 같은 곳), Linux → OS Only → **Ubuntu 24.04**, **$7** 요금제(2TB).
2. 「Launch script」 에 `scripts/lg-relay-setup.sh` 를 붙여 넣고 `PASS` 를 바꾼다. 이름은 `clia-relay-1`, `clia-relay-2`.
3. Networking → **Attach static IP**. 붙이지 않으면 껐다 켤 때 IP 가 바뀐다.
4. Networking → IPv4 Firewall: HTTP(80) 규칙을 지우고, Custom TCP **3128** 을 더해 Railway 고정 IP(변수 `LG_EGRESS_IPS` 의 지금 값)만 허용한다. IPv6 는 끈다.

## 켜기 (LG 가 새 IP 를 허용한 뒤)

운영 `clia-hub` 의 Railway 변수:

- `LG_RELAYS` = `http://clia:<비밀번호>@<IP1>:3128,http://clia:<비밀번호>@<IP2>:3128`
- `LG_EGRESS_IPS` = 새 IP 2개 (쉼표). 시작 로그가 이 값과 대조한다.

켜진 뒤 로그의 `[lg-relay] 시작: 중계 N 출구 IP … — LG 허용 IP 맞음` 을 두 줄 확인한다. Railway 고정 IP 는 끄지 않는다: 방화벽이 그 IP 만 받고, 중계 서버가 모두 멈추면 그 IP 로 직접 나간다(`LG_RELAY_DIRECT=0` 이면 직접 가지 않는다).

되돌리기: `LG_RELAYS` 를 지우고 `LG_EGRESS_IPS` 를 예전 값으로.

## 동작

- 두 서버를 **연결마다** 번갈아 쓴다. 한 연결로 여러 요청이 가므로 IP 마다 정확히 절반은 아니다. 닿지 않는 서버는 1분, lg.com 이 막은 서버는 10분 뺀다.
- 속도 상한(`LG_RATE`)은 IP 수와 상관없이 모두 합쳐 센다.
- 켜져 있는 동안 막혀도 다시 배포하지 않는다(`lg-restart.js` 는 Railway IP 일 때만).
