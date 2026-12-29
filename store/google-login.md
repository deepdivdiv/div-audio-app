# 구글 로그인 등록 (북마크 연동)

Play Console과 별개로 Google Cloud Console에 한 번 등록한다. 무료다. 화면 이름은 구글이 바꿀 수 있다.
쓰는 권한은 `drive.appdata` 하나다. 구글이 '민감하지 않음'으로 분류해서 앱 확인(심사)은 의무가 아니다. 다만 확인을 받지 않으면 로그인 화면에 앱 이름 대신 도메인이 나올 수 있다.

## 1. 프로젝트와 드라이브 켜기
1. https://console.cloud.google.com 에 로그인하고 위쪽 프로젝트 목록 > 새 프로젝트. 이름 `DIV AUDIO APP`
2. 만든 프로젝트를 고른 뒤 API 및 서비스 > 라이브러리에서 `Google Drive API`를 찾아 사용 설정

## 2. 로그인 화면 정보 (Google 인증 플랫폼 > 시작하기)
- 앱 이름 `DIV AUDIO APP`, 사용자 지원 이메일은 로그인 화면에 공개된다
- 대상: 외부
- 브랜딩: 홈페이지 `https://deepdivdiv.github.io/div-audio-app/`, 개인정보처리방침 `https://deepdivdiv.github.io/div-audio-app/privacy.html`, 승인된 도메인 `deepdivdiv.github.io`. 로고는 비워 둔다(넣으면 확인을 받아야 보인다)
- 데이터 액세스: 범위 추가에서 `https://www.googleapis.com/auth/drive.appdata`
- 대상 > **앱 게시**를 눌러 '프로덕션'으로 바꾼다. '테스트'로 두면 7일마다 로그인이 풀리고 100명까지만 쓸 수 있다

## 3. 앱 등록 (클라이언트 > 클라이언트 만들기)

| 종류 | 이름 | 패키지 | SHA-1 |
|---|---|---|---|
| Android | DAA TEST | `com.snet.musicapk` | `55:76:85:3E:13:70:AF:98:5A:CD:71:2D:2E:B7:9A:3E:4D:D1:57:3D` |
| Android | 원스토어 | `com.snet.divaudio.onestore` | `86:47:DD:42:A9:4A:24:78:93:2D:19:47:F1:AD:D4:0E:F5:79:08:ED` |
| Android | Play | `com.snet.divaudio` | Play Console > 앱 무결성 > 앱 서명의 '앱 서명 키 인증서' SHA-1 (업로드 키가 아니다) |
| 데스크톱 앱 | PC | | |

- Android는 만들기만 하면 되고 앱에 넣을 값이 없다.
- 데스크톱 앱은 만든 뒤 JSON을 내려받아 `D:/git_home/div_audio_pc/src/google-client.json`으로 저장한다. 저장소가 공개라 git에 올리지 않는다(`.gitignore`에 있음).

## 4. 출시 전에
- 위 표의 Play, 원스토어 클라이언트를 먼저 등록한다. 등록하지 않으면 로그인할 때 '아직 등록되지 않았습니다'가 나온다(앱을 다시 빌드할 필요는 없다)
- 고친 개인정보처리방침이 웹에 올라갔는지 확인한다(main에 푸시하면 올라간다)
- 끝난 일: DAA TEST와 PC 클라이언트 등록, 게시, `CLOUD` 켜기(2.8), 실제 계정으로 폰과 PC가 같은 저장 칸을 보는 것 확인(2026-12-29)
