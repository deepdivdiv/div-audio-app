# DIV AUDIO APP: Claude 작업 안내

오디오북·오디오 드라마 플레이어 앱이다(음악 플레이어가 아니다). Capacitor 8 하나로 Android, iOS, PWA를 만든다.
이 파일은 Claude가 작업 전에 읽는 안내다. 작업이 끝나면 맨 아래 '작업 기록'에 한 줄씩 더한다.

## 사용자와 일하는 방식

- 답은 항상 **한국어**로 한다. 코드, 경로, 식별자는 그대로 둔다.
- 화면에 보이는 글자에 '음악', '곡'을 쓰지 않는다. 항상 **'트랙'**이라고 쓴다.
- 디자인 요청은 레퍼런스 이미지와 함께 오는 경우가 많다. 미리보기 화면(스크린샷)으로 확인한 뒤 폰에 설치해서 보여 준다.
- 커밋과 푸시는 사용자가 말할 때만 한다.

## 폴더

- `www/`: 앱 화면(웹). `app.js`(대부분의 로직), `bridge.js`(네이티브 연결 + 브라우저용 가짜 데이터), `index.html`, `style.css`, `theme.css`(색상 테마, 디자인 테마, 유리 효과)
- `android/app/src/main/java/com/snet/musicapk/`: Android 네이티브(Java). `MusicPlayerPlugin`, `ResumeStore`(이어 듣기 위치), `PlaybackService`(media3)
- `ios/App/App/Native/`: iOS 네이티브(Swift). Android와 같은 메서드를 맞춰 둔다.
- `pwa/webbridge.js`: PWA용 브리지
- `store/`, `docs/`: 스토어 소개 문구, 개인정보처리방침, 웹 페이지
- 파일 줄바꿈은 CRLF다. 고칠 때 줄바꿈을 바꾸지 않는다.

## 빌드

Android 제품 종류(flavor), `android/app/build.gradle`:

| flavor | 패키지 | 용도 |
|---|---|---|
| personal | `com.snet.musicapk` | 테스트용(디버그 키) |
| store | `com.snet.divaudio` | Google Play. AAB 업로드 |
| onestore | `com.snet.divaudio.onestore` | 원스토어. 업로드 키로 서명한 APK 업로드 |

- 서명 키: `keystore/keystore.properties`와 키 파일(`keystore/` 폴더, git에서 빠져 있음). 이 폴더가 있어야 store/onestore release가 서명된다. 없으면 서명 안 된 파일이 나오고 Play Console이 거절한다.
- 키는 회사 PC에 있다. 집 PC(`D:\git_home`)에는 없다.
- 웹 파일을 반영한 뒤 빌드: `npx cap copy android` → `cd android` → `./gradlew bundleStoreRelease assembleOnestoreRelease`
  - `npx cap sync`는 `capacitor.build.gradle`, `capacitor.settings.gradle`의 줄바꿈을 바꾼다. 바뀌면 `git checkout`으로 되돌린다.
- 결과물: `android/app/build/outputs/bundle/storeRelease/app-store-release.aab`, `android/app/build/outputs/apk/onestore/release/`
- 버전: `versionCode`, `versionName`(build.gradle). 스토어에 올린 번호는 다시 못 쓰므로 출시마다 올린다. 커밋 제목도 `2.5 (빌드 17): ...` 식으로 맞춘다.

## 폰 테스트

- 사용자 폰에는 원스토어 버전이 깔려 있고 북마크가 들어 있다. **절대 지우거나 덮어 설치하지 않는다.**
- 테스트는 personal 빌드를 따로 설치해서 한다. 앱 이름은 'DAA TEST'이고 패키지가 달라 나란히 깔린다. 스토어판과 같은 조건(R8)으로 보려면 `assemblePersonalRelease`, WebView 검사도 하려면 `-PwebDebug`, R8을 끄고 비교하려면 `-PnoR8`을 붙인다. 디버그 빌드(`assemblePersonalDebug`)에는 R8이 걸리지 않는다.
- 집 PC 환경: JDK 21 `C:/Users/deep/.jdks/jdk-21.0.13.1+2`, Android SDK `C:/Users/deep/AppData/Local/Android/Sdk`(adb는 `platform-tools`), Git Bash에서는 `MSYS_NO_PATHCONV=1`을 붙인다.
- 폴더블 폰이라 화면이 둘이다. `screencap`에 `-d <디스플레이 id>`를 준다.
- WebView 검사: `adb forward tcp:9444 localabstract:webview_devtools_remote_<pid>` 뒤 CDP로 식을 실행한다. 끝나면 forward를 지운다.
- 브라우저 미리보기: `www/`를 정적 서버로 띄우고 헤드리스 Chrome으로 찍는다. `bridge.js`의 가짜 데이터(폴더 Music, 영어 듣기, 강의 녹음)가 쓰인다.

## 주요 설계

- 이어 듣기 저장(ResumeStore): `p:<uri>` 위치, `d:<uri>` 다 들음, `f:<폴더>` 마지막 트랙, `last` 마지막 폴더. `resetResume(folder, uris)`로 폴더 청취 기록을 지운다(Android, iOS, PWA 모두 있음).
- 색상 테마: 화이트, 블랙, 핑크, 연블루(`THEMES`, `theme.css`). 블랙 테마 배경은 앨범아트에서 대표 색 3개를 뽑아 깐다(`tintFromArt`).
- 디자인 테마(설정 '디자인 테마', `prefs.artShape`): 기본 / LP. LP는 앨범아트가 레코드 전체에 보이는 픽처 디스크, 톤암 SVG(`index.html`의 `.tonearm`, 색은 `--ta-*`, `--tb-*` 변수), 재생 중에만 돈다(`html.isPlaying`). 예전 CD 형태는 없앴다(저장값 cd는 lp로 바꾼다).
- 앨범 탭 보기(`prefs.albumView`): 격자 보기 / 넘겨 보기(캐러셀, `#shelf`). 정렬 단추 옆 `#libView`로 고른다. 넘겨 보기에서는 재생 중인 앨범의 LP판이 돈다.
- 재생 중 아이콘(`EQ_ICON`): 막대 3개가 1-2-3-2-1 순서로 파도처럼 오르내린다.
- 북마크 이미지 내보내기: 제목 입력 → 전체/1부/2부 탭(부 = 폴더 이름) → 트랙 → `00:00 메모`. 파일 경로는 보이지 않는다.

## 작업 기록

- 2.4 (빌드 16): 들은 만큼 표시, 북마크 이미지 내보내기, 라이브러리 꾹 눌러 태그 편집, 남은 시간 보기
- 2.5 (빌드 17), 2026-12-13, 커밋 47d24eb: LP 디자인 테마, 앨범 넘겨 보기, 블랙 테마 앨범아트 색 배경, 폴더 진행률과 이어 듣기 줄, 청취 기록 초기화, 재생목록 ... 메뉴, 북마크 이미지 내보내기 개편, '트랙' 표기 통일. 집 PC에 서명 키가 없어 스토어 업로드는 회사 PC에서 빌드해야 한다.
- 남은 일: Play/원스토어에 올리기. iOS는 이번 변경을 빌드·테스트하지 않았다.
- 2026-12-13: 스토어 소개 문구(`store/listing.md`), 개인정보처리방침, 웹 페이지, 출시 점검표의 '음악', '곡'을 '트랙'으로 바꾸고 2.5 새 기능을 소개 문구에 넣었다. Play 카테고리 이름 '음악 및 오디오'는 구글이 정한 이름이라 그대로 둔다.
- 2026-12-14: 회사 PC에서 2.5 (빌드 17) 서명 빌드. `release/DIV_AUDIO_APP-2.5(17).aab`, `release/DIV_AUDIO_APP_onestore-2.5(17).apk`. 회사 PC에는 `keystore/`가 있다. PC 프로그램(`D:/git_home/div_audio_pc`)에 `npm run port`로 LP 디자인 테마를 옮기고 1.7.0으로 빌드(`dist/DIV_AUDIO_APP_Setup_1.7.0.exe`, Portable). 폰 코드가 바뀌어 `tools/port-www.js`의 고칠 자리 10곳과 잘려 나간 변수(`browsing`, `nowArtist`, `libTagEdit` 등)를 맞췄다.
- 2026-12-14: 재생목록 끌기 손잡이를 점 6개로(평소 옅게, 마우스 올리면·끄는 중 진하게), LP 판 가장자리 계단 현상 없앰. PC 1.7.0에 재생목록 저장·불러오기, 도구줄 개편(추가 ▾, 재생목록 ▾, 정렬·비우기 아이콘), 재생 중인 폴더 표시(아이콘 자리 막대, 시안 B), 좁은 창에서 패널 아이콘으로 창 넓혀 보기를 넣고 `dist/1.7.0`에 다시 빌드. PC 코드는 바깥 저장소(`D:/git_home`)에 `div_audio_pc` 폴더만 커밋한다(다른 프로젝트 변경이 섞여 있다).
- 2026-12-14: 2.5.1 (빌드 18): 설정 맨 아래 '전체 내보내기'(재생 기록, 이어 듣기 위치·다 들음, 북마크, 재생목록, 설정을 JSON 하나로)와 '전체 들여오기'(기록·북마크는 합치고 같은 날 같은 트랙은 긴 쪽, 이어 듣기는 없는 것만 채움). 네이티브 `exportResume`/`importResume`(Android, iOS, PWA). 원스토어판에서 Play판으로 옮기려고 넣었다. 사용자 요청으로 폰의 원스토어판을 2.3→2.5.1로 `adb install -r` 업데이트(같은 키, 데이터 유지 확인). `release/DIV_AUDIO_APP-2.5.1(18).aab`, `release/DIV_AUDIO_APP_onestore-2.5.1(18).apk`. Play 포그라운드 서비스 선언용 데모 영상 `release/DIV_AUDIO_APP_백그라운드재생_데모.mp4`.
- 2026-12-14: 2.5.2 (빌드 19): 설정 '앨범아트 숨기기'(기본: 흐리게+가운데 음표, 재생 중 트랙 소리의 비트마다 원 둘레에 물결. 네이티브 `BeatScanner`가 30초씩 미리 풀어 비트 시각을 찾고 JS가 재생 위치로 맞춘다. LP: 검은 바이닐+크림색 라벨), '앨범아트가 없을 때' 그림 고르기(음표/내 이미지, `localStorage.noArtImage`), Play·원스토어판에서 폴더를 연결하면 라이브러리(트랙·앨범·아티스트)에 그 폴더 아래만 나오게(`TreeBrowser.rootPaths`). 테스트용 personal은 아이콘 배경을 검게 하고, `-PstoreMode`로 빌드하면 스토어판처럼(폴더 연결) 동작한다. `release/DIV_AUDIO_APP-2.5.2(19).aab`, `release/DIV_AUDIO_APP_onestore-2.5.2(19).apk`. iOS는 비트 분석이 없어 일정한 박자로 대신한다(빌드·테스트 안 함).
- 2026-12-15: Play 새 요구사항(2027-02-15부터 DEX 10MB 초과 앱은 최적화 25% 이상, 메모리 기준) 대응. release에 R8을 켜서 DEX 14.0MB→2.6MB(AAB 8.8→6.8MB, 원스토어 APK 17.7→6.4MB). 규칙은 `proguard-rules.pro`(jaudiotagger는 이름으로 클래스를 찾으므로 프레임 클래스를 남긴다). 목록의 작은 앨범아트는 같은 그림을 함께 쓰게 해(`keepThumb`) 트랙 1,270개 목록의 웹 화면 메모리 113→96MB, 위젯이 없으면 위젯 그림을 놓는다. personal 앱 이름을 'DAA TEST'로. 폰에서 기능 확인(16배속은 R8과 상관없이 폰 디코더 한계로 9배 안팎). 폰에는 이제 Play판(`com.snet.divaudio`)이 깔려 있다.
- 2026-12-15: 북마크 하나를 이미지로 내보낼 때 배경으로 움짤(GIF, 움직이는 WebP)을 고르면 미리보기가 움직이고 GIF로 저장·공유된다. 읽기·만들기는 `www/gif.js`(외부 라이브러리 없음, 프레임을 한 장씩 처리). 프레임 수에 따라 640/540/480px, 최대 150프레임. `saveImage`는 이름이 .gif면 GIF로 저장한다(Android, iOS, PWA). 여러 북마크 이미지(가이드)는 그대로 JPG. iOS는 빌드·테스트 안 함. PC 프로그램에는 아직 안 옮겼다(`port-www.js`에 `gif.js` 복사와 고칠 자리 추가 필요).
- 2026-12-15: 2.5.3 (빌드 20): 위의 R8, 메모리, 움짤 내보내기를 묶어 서명 빌드. `release/DIV_AUDIO_APP-2.5.3(20).aab`, `release/DIV_AUDIO_APP_onestore-2.5.3(20).apk`. 스토어 업로드는 아직.
