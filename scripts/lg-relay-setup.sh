#!/bin/bash
# CLIA 전용 중계 서버 (Squid) — AWS Lightsail Ubuntu 24.04 의 「Launch script」 칸에 붙여 넣는다. 설명은 docs/lg-relay.md
# lg.com · lge.com 의 443 만, 비밀번호가 맞을 때만 통과시킨다.
PASS='CHANGE_ME'   # 영문 · 숫자 24자 이상. 저장소에 적지 않는다
set -eu
case "$PASS" in *[!A-Za-z0-9]*) echo 'PASS: letters and digits only' >&2; exit 1;; esac
[ "${#PASS}" -ge 24 ] || { echo 'PASS: 24 characters or more' >&2; exit 1; }
export DEBIAN_FRONTEND=noninteractive
for i in $(seq 30); do apt-get -o DPkg::Lock::Timeout=120 update && break; sleep 10; done   # 첫 부팅의 자동 업데이트와 겹칠 수 있다
apt-get -o DPkg::Lock::Timeout=300 install -y squid apache2-utils unattended-upgrades
printf '%s\n' "$PASS" | htpasswd -icB /etc/squid/passwd clia
chown root:proxy /etc/squid/passwd; chmod 640 /etc/squid/passwd
cat > /etc/squid/squid.conf <<'CONF'
http_port 3128
auth_param basic program /usr/lib/squid/basic_ncsa_auth /etc/squid/passwd
auth_param basic credentialsttl 2 hours
acl clia proxy_auth REQUIRED
acl lg dstdomain .lg.com .lge.com api.ipify.org
acl https port 443
acl CONNECT method CONNECT
http_access deny !CONNECT
http_access deny !https
http_access deny !lg
http_access allow clia
http_access deny all
cache deny all
via off
forwarded_for delete
shutdown_lifetime 5 seconds
CONF
# Lightsail 은 IPv6 도 준다. LG 에 등록하는 것은 IPv4 라 IPv6 로 나가지 않게 한다
sysctl -w net.ipv6.conf.all.disable_ipv6=1 net.ipv6.conf.default.disable_ipv6=1
printf 'net.ipv6.conf.all.disable_ipv6=1\nnet.ipv6.conf.default.disable_ipv6=1\n' > /etc/sysctl.d/90-clia.conf
squid -k parse
systemctl enable squid
systemctl restart squid
