# CLIA 개인정보 암호화: AWS KMS 설정 안내

CLIA는 사용자 이름과 이메일을 암호화해서 저장합니다. 암호화 키의 원본은 AWS KMS에 두고, CLIA 서버는 켜질 때 한 번만 KMS에 요청합니다. 아래는 AWS 관리자가 할 일입니다.

## 만들 것

| | 스테이징 | 운영 |
|---|---|---|
| KMS 키 | `clia-staging` | `clia-production` |
| IAM 사용자 (콘솔 로그인 없음) | `clia-staging-kms` | `clia-production-kms` |

스테이징과 운영은 키와 사용자를 꼭 따로 만들어 주세요.

## 1. KMS 키

- 리전: `ap-southeast-1` (싱가포르). CLIA 서버와 같은 지역입니다.
- 종류: 대칭(Symmetric), 암호화 및 복호화(Encrypt and decrypt)
- 키 관리자와 삭제 권한은 한두 명에게만 주세요.
- 자동 교체(Automatic rotation)는 켜도 됩니다. CLIA에서 바꿀 것은 없습니다.
- 만든 뒤 키 ARN을 적어 두세요. `arn:aws:kms:ap-southeast-1:<계정 번호>:key/<키 ID>` 형식이고, 별칭(alias)은 쓸 수 없습니다.

## 2. IAM 사용자 권한

각 사용자에게 아래 정책만 붙이고, `<키 ARN>`에는 그 환경의 키를 넣습니다. 다른 AWS 권한은 주지 않습니다.

운영용:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["kms:GenerateDataKey", "kms:Decrypt"],
      "Resource": "<키 ARN>",
      "Condition": {
        "StringEquals": { "kms:EncryptionContext:app": "clia" },
        "IpAddress": {
          "aws:SourceIp": ["208.77.246.240/32", "208.77.246.241/32", "208.77.246.242/32"]
        }
      }
    }
  ]
}
```

스테이징용: 위에서 `IpAddress` 부분을 뺍니다. 스테이징 서버는 고정 IP를 쓰지 않아서 IP가 바뀔 수 있습니다.

KMS 키 정책은 기본값을 그대로 쓰면 됩니다. 기본값을 바꿨다면 이 IAM 사용자의 권한이 막히지 않는지 확인해 주세요.

## 3. 접속 정보

각 사용자의 액세스 키를 하나씩 만들어 Railway의 해당 환경(staging 또는 production) `clia-hub` 서비스 Variables에 직접 넣습니다. 메일이나 채팅으로 보내지 마세요.

| 변수 | 값 |
|---|---|
| `CLIA_KMS_KEY_ARN` | 키 ARN |
| `CLIA_KMS_ACCESS_KEY_ID` | 액세스 키 ID |
| `CLIA_KMS_SECRET_ACCESS_KEY` | 비밀 액세스 키 |

세 개를 모두 넣어야 합니다. 일부만 있으면 서버가 켜지지 않습니다.

이미 있는 `ACCESS_KEY_ID`와 `SECRET_ACCESS_KEY`는 파일 저장소용입니다. 바꾸지 마세요.

## 꼭 알아둘 것

- **KMS 키가 완전히 삭제되면 모든 계정 정보를 다시 읽을 수 없습니다.** 삭제 대기 기간(7~30일) 안에는 취소할 수 있습니다.
- KMS 권한을 끊어도 이미 켜져 있는 서버는 계속 동작합니다. 새로 켜지는 서버부터 막힙니다.
- KMS에 연결되지 않으면 새로 켜지는 서버는 연결될 때까지 접속을 받지 않습니다.
- 운영의 고정 IP는 Railway의 다른 고객도 쓸 수 있는 주소입니다. IP 제한은 추가 보호이고, 액세스 키는 그대로 비밀로 지켜야 합니다.

## 데이터 키 교체

유출이 의심되거나 정기 교체가 필요할 때 씁니다.

1. 액세스 키가 유출됐다면 AWS에서 먼저 새 액세스 키로 바꾸고 옛 것을 끕니다.
2. Railway Variables에서 `CLIA_DATA_KEY_ROTATE`에 새 단어(예: `2027-01`)를 넣고 배포합니다.
3. 새 데이터 키가 만들어지고, 계정과 작업 기록이 새 키로 다시 암호화됩니다. 이미 유출된 파일은 이 방법으로 보호되지 않습니다.

로그에 `[keys] 암호화 키 준비`와 `[people-seal] … 실패 0`이 나오면 끝난 것입니다.
