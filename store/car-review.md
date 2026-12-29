# 안드로이드 오토 심사 준비

구글 기준: https://developer.android.com/docs/quality-guidelines/car-app-quality
배포 방법: https://developer.android.com/training/cars/distribute

## 올리는 순서

1. 실제 차나 데스크톱 헤드 유닛(DHU)에서 아래 '직접 확인'을 마친다.
2. 비공개 테스트 트랙에 올려 검토에 보낸다. 그러면 Play Console > 고급 설정 > 폼 팩터에 Android Auto가 저절로 '활성'으로 생긴다(2026-12-23 확인. '+ 폼 팩터 추가' 목록에는 없다. Android Automotive OS는 다른 것이니 고르지 않는다).
3. 비공개 테스트의 결과를 기다린다. 차량 심사를 받지만 지적을 받아도 출시가 막히지 않는다.
   내부 테스트는 차량 심사를 하지 않는다. 공개 테스트와 프로덕션은 떨어지면 폰 업데이트까지 막힌다.
4. 지적이 없으면 프로덕션에 올린다.

## 앱 액세스(심사용 안내)에 붙여 넣을 글

2.7(빌드 27)은 심사관 폰에 트랙이 없어 "Android Auto에서 콘텐츠를 불러오지 못함"으로 거절됐다(2026-12-28 메일). 2.7.1(빌드 28)부터 앱에 샘플 트랙 3개가 들어 있어 준비 없이 바로 시험할 수 있다.

로그인과 준비가 필요 없습니다. 안드로이드 오토에 연결하면 이어 듣기, 폴더, 앨범, 재생목록 탭에 '샘플 트랙'이 나오고, 앱에 들어 있는 트랙 3개를 바로 재생할 수 있습니다. "DIV AUDIO APP에서 샘플 트랙 틀어 줘"처럼 말로 틀 수도 있습니다.
폰의 내 오디오 파일을 들으려면 앱에서 '트랙 폴더 연결'로 폴더를 고릅니다. 그러면 탭에 그 폴더의 작품이 나오고 샘플 트랙은 사라집니다.

No sign-in or setup is required. The app ships with three sample tracks, so content is available in Android Auto right away: open any tab (이어 듣기 Continue listening, 폴더 Folders, 앨범 Albums, 재생목록 Playlists) and choose "샘플 트랙" (Sample tracks), or say "Play sample tracks on DIV AUDIO APP".
The app plays the user's own audio files. To play your own files, open the app on the phone, tap "트랙 폴더 연결" (Connect track folder) and choose a folder with audio files. The tabs then show that folder, and the sample tracks are hidden.

## 기준과 앱의 상태

| 기준 | 앱 |
|---|---|
| VC-1 음성 명령 | 재생목록, 앨범, 최근 폴더, 아티스트, 트랙 이름으로 찾는다. 이름 없이 말하거나 못 찾으면 듣던 것을 잇고, 들은 것이 없으면 첫 작품을 튼다 |
| MA-1 저절로 재생 금지 | 앱이 스스로 재생하지 않는다. 차나 사용자가 보낸 재생 명령에만 반응한다 |
| DR-1~3 반응 시간 | 가상 폰, 트랙 2,100개에서 처음 여는 목록이 1.3초 안 |
| VI-1 폰을 봐야 할 때 | 안내마다 '안전한 곳에 세운 뒤'를 붙인다 |
| VD-1, 2 아이콘 | 흰색 한 가지 |
| IU-1 그림 | 앨범아트만. 없으면 레코드 그림 |
| SA-1, ST-1, AD-1, NA-1 | 움직이는 화면, 흐르는 글자, 광고, 광고 알림 없음(화면은 구글이 그린다) |
| EP-1 설명대로 동작 | 폰에 트랙이 없으면 샘플 트랙 3개(`res/raw/daa_sample*.ogg`)를 보이고 튼다. 파일을 못 열면 까닭을 차 화면에 보인다 |

## 원스토어 검증

기준: https://onestore-dev.gitbook.io/dev/docs/review/android-auto-review-guideline
2.7.1(28)은 "[MEDIA_PLAY_FROM_SEARCH] 명령어 입력 시 해당 앱이 목록에 나타나지 않음"으로 반려됐다(2026-12-29). 올리기 전에 아래를 확인한다.

- [ ] `adb shell am start -a android.media.action.MEDIA_PLAY_FROM_SEARCH`를 넣으면 앱 고르는 창에 앱이 나온다
- [ ] 고르면 10초 안에 재생된다(트랙이 없는 폰은 샘플 트랙)
- [ ] 폰을 보라는 안내에 앱 이름과 '안전한 곳에 세운 뒤'가 함께 있다

## 직접 확인(실제 차나 DHU)

- [ ] 탭 4개와 아이콘, 표지가 보인다
- [ ] 폴더, 앨범, 재생목록에서 골라 재생된다
- [ ] 30초 뒤로·앞으로, 이전, 다음, 일시정지, 북마크 단추(좁은 화면의 작은 카드에는 재생과 30초 이동만 나온다)
- [ ] "Hey Google, DIV AUDIO APP에서 (앨범 이름) 틀어 줘", "일시정지", "다음"
- [ ] 폰에서 앱을 끄고 화면을 잠근 채 연결해도 목록이 나온다
- [ ] 내비게이션 안내가 나올 때 소리가 줄거나 멈췄다가 돌아온다
- [ ] 연결을 끊으면 재생이 멈추고, 다시 연결하면 듣던 곳부터 이어진다
- [ ] 폴더를 연결하지 않은 상태에서 안내가 나온다
