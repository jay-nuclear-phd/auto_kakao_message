# 카카오톡 자동화 (auto_kakao_message)

> **현재 방향 (2026-11-10~)**: 카톡 메시지를 감시해서 자동 응답하는 대신, 반원이 직접 입력하는 **결강 현황 웹사이트**로 전환했다.
> 카톡 제어 스크립트(`kakao_*.ps1`)는 보조 도구로 남겨둔다. 감시 방식은 WinEvent 훅으로 시도했으나 대화 목록이 새 메시지에 이벤트를 내지 않아 보류.

## 웹사이트 (docs/, apps_script/)
- 사이트: https://jay-nuclear-phd.github.io/auto_kakao_message/ (repo jay-nuclear-phd/auto_kakao_message, main /docs)
- 입력하는 사람은 모두 결강자라서 "결강 없음/결강" 선택은 없앴다. 저장은 항상 status=absent (서버는 none도 받지만 화면에서는 안 씀).
- `docs/index.html`: 단일 파일 정적 사이트 (GitHub Pages가 `/docs`에서 서빙). **휴대폰 화면 우선** — 390px 폭에서 가로 넘침 없이 확인할 것.
  - 위: 입력 (날짜 ◀▶, 이름, 사유 드롭다운+추가, 08:00~17:30 30분 칸을 하나씩 켜고 끄는 방식 — 떨어진 시간대 여러 개 가능)
  - 조사 중인 날짜가 아니면 입력이 잠기고 관리자 로그인 필요. 서버(Code.gs)에서도 검사한다. 관리자 아이디/비밀번호는 Apps Script **스크립트 속성**(ADMIN_ID, ADMIN_PW)에만 둔다 — 저장소가 공개라서 코드·문서에 비밀번호를 절대 쓰지 말 것.
  - 가운데: 카톡 보고 문구 (초안/최종 토글, 복사 버튼, 총원 수정)
  - 아래: 대시보드 일(타임라인)/주(사람×요일)/월(월~금 달력, 날짜 누르면 일간으로) (결강 시간 구간별 색: ≤1, ≤2, ≤4, <8, ≥8시간 — dataviz 검증된 파란 ordinal 램프)
  - 정오 기준으로 조사 날짜 자동 변경 (정오 이후 → 다음 평일). 주말은 건너뜀.
  - 이전 입력은 기기의 localStorage(`kd_prefs`)에 기억. IP 기반은 쓰지 않음 (같은 Wi-Fi면 IP가 같아 남의 입력이 채워짐 + Apps Script는 IP를 알 수 없음).
  - 이름에 계급이 없으면 `소령 `을 자동으로 붙인다.
  - `CONFIG.API_URL`이 비어 있으면 미리보기 모드(이 기기에만 저장, 샘플 데이터 버튼 표시).
- 사유 유형: 청원휴가=휴가, 육아시간·자녀돌봄=시간 사용. 문구에서는 종일·반일 휴가자를 사유 이름 항목 하나(예: `나. 청원휴가 : 2명`)에 같이 적고, 휴가 유형 항목은 출근현황 바로 다음에 둔다.
- **출근 제외 판정** (2026-12-03 변경): 사유 유형과 관계없이 그 사람의 그날 줄을 모두 합쳐 08:30~17:30 전체(점심 제외 8시간)를 덮으면 출근에서 뺀다 (예: 기술유지비행 파견). 출근현황 줄에는 사유 이름에 `파견`·`기술유지비행`이 들어간 줄이 있는 사람은 `파견 N명`, 아니면 `휴가 N명`으로 센다 (사용자 지정, 휴가 먼저; index.html `isDispatch` = kakao_report.py `DISPATCH_RE`). 문구 항목 순서: 휴가 유형 → 파견 → 시간 사용. 파견 사유는 자동 복사하지 않는다.
- **지운 사유** (Code.gs `REASON_RENAMES`, 2026-12-03): `기술유지비행 파견`(휴가 유형)을 지우고 그 입력은 `기술유지비행 (파견)`으로 옮긴다. 재배포 뒤 첫 `list` 요청 때 한 번 실행. 예: `총원 45명, 휴가 1명, 파견 1명, 출근 43명`. 사유 항목(`라. 기술유지비행 : 1명`)은 그대로 사유 이름으로 나온다. 하루 전체가 아니면 휴가라도 출근 유지.
- 결강 시간 계산에서 점심시간 12:00~13:00은 뺀다 (08:30~17:30 = 8시간).
- **사유 여러 개** (2026-11-26): 한 사람이 같은 날 시간대마다 다른 사유를 쓸 수 있다 (예: 08:00~08:30 조기출근 미실시 + 15:30~17:30 육아시간). 시트에는 사유마다 한 줄, 저장은 `setDay`(그 사람의 그날 줄을 통째로 교체; 사유 하나면 기존 `upsert`). 문구에서는 각 사유 항목에 따로 나오고, 결강 인원·대시보드는 사람 단위로 합친다. 종일 휴가 판정은 그 사람의 휴가 유형 줄을 합쳐서 한다.
- 0명인 항목은 문구에서 뺀다. 예외: 초안(16시)에는 육아시간만 0명이어도 표시.
- `apps_script/Code.gs`: 구글 시트에 붙여 웹앱으로 배포하는 저장 API. GET `?action=list&from&to`, POST(text/plain JSON) `login/upsert/setDay/remove/addReason/setTotal` (+`auth:{id,pw}`). 시트 열: date|name|status|reason|times|updatedAt, times 예 `08:00~08:30,15:30~17:30`. 값 앞에 `'`를 붙여 텍스트로 저장. Code.gs를 바꾸면 사용자가 붙여넣고 **새 버전으로 재배포**해야 반영된다 — 서버 형식이 바뀌는 변경은 재배포 확인 후 사이트를 푸시할 것.
- **이전 입력 자동 복사** (Code.gs `carryForward`, 2026-11-16, 2026-11-26 변경): `list` 요청 때 조사 날짜가 새로 열렸으면 한 번 복사. **지난주 같은 요일**에서 복사하고, 그날 입력이 하나도 없으면 휴일로 보고 한 주씩 더 거슬러 감(최대 4주). 휴가 유형(청원휴가 등)은 복사 안 함, 이미 입력한 사람은 건너뜀. 복사한 날짜는 config `carried`에 기록(지운 입력이 되살아나지 않게).
- **오늘의 한마디**: `docs/quotes.json`([문장, 말한 사람])을 사이트와 kakao_report.py가 같이 쓴다. 고르는 규칙: `(2*날짜일수 + (final?1:0)) % 개수` → 초안·최종 문구 끝(사이트 주소 앞)에 `오늘의 한마디: "…" - 누구`.
- 미리보기: 사이트 주소에 `?demo`를 붙이면 서버 대신 기기에만 저장.
- 로컬 미리보기: `cd docs && python3 -m http.server 8765` 후 Playwright로 390x844 확인.

## 환경
- Claude Code는 WSL에서 돌고, 카카오톡은 Windows 데스크톱 앱(`C:\Program Files\Kakao\KakaoTalk\KakaoTalk.exe`)이다.
- WSL에서 `powershell.exe`로 Win32 API를 호출해 제어한다. 프로젝트 경로는 Windows에서 `C:\Users\staro\Github\auto_kakao_message`.
- 사용자는 3반 소령 서정원. 단톡방 반장(소령 김주연)의 인원 종합 업무를 자동화하는 것이 목표.

## 자동 보고 (automation/) — **켜져 있음** (2026-11-12 재등록)
- 등록/재등록: `powershell.exe -NoProfile -ExecutionPolicy Bypass -File 'C:\Users\staro\Github\auto_kakao_message\automation\register_tasks.ps1'` (`-Test 3` 이면 3분 뒤 초안·5분 뒤 최종을 한 번만 실행하는 Test_* 작업 등록 — 시험 뒤 지울 것). 배터리에서도 실행되게 설정.
- `automation/kakao_report.py --kind draft|final [--dry-run] [--room 방] [--date YYYY-MM-DD] [--force]`
  - Apps Script에서 데이터를 받아 문구를 만들고 `kakao_send.ps1`로 전송. 문구 규칙은 `docs/index.html`의 `buildMessage`와 **똑같아야 한다** (한쪽을 바꾸면 다른 쪽도 바꾸고, 사이트 `?demo`에 같은 데이터를 넣어 출력 비교).
  - draft = 내일, final = 오늘. 대상 날짜가 주말이거나 `skip_dates.txt`에 있으면 보내지 않음 → 초안은 일~목, 최종은 월~금.
  - 받는 방: `automation/config.json`의 `room` (창 제목과 정확히 일치). 로그: `automation/logs/report.log`.
- Windows Python: `C:\Users\staro\AppData\Local\Python\pythoncore-3.14-64\pythonw.exe` (`python` 명령은 Store 스텁이라 쓰지 말 것).
- 작업 스케줄러: `KakaoReport\Draft_1600`(일~목 16:00), `KakaoReport\Final_0700`(월~금 07:00), "Interactive only". 백그라운드 실행에서도 전송되는 것 확인함 (kakao_send.ps1의 Alt 키 + SetForegroundWindow 재시도).
- 실행 조건: PC 켜짐 + Windows 로그인 + **화면 잠금 해제 상태**(키 입력 방식이라 잠금 화면에서는 실패) + 카톡 로그인 (방 창은 닫혀 있으면 자동으로 연다). 꺼져 있던 시간은 나중에 몰아서 보내지 않는다.
- 잠금 대책 (2026-11-12 설정): 전원·배터리 모두 30분 뒤 화면만 꺼짐, 절전·최대 절전 안 함, 깨어날 때 로그인 요구 안 함(CONSOLELOCK=0, 관리자 권한으로 변경), 화면 보호기 끔. 노트북 덮개를 닫으면 절전(LIDACTION=1)되고, Win+L로 직접 잠그면 전송 실패.
- 2026-11-12 사용자 허락으로 받는 방을 소통방(`26-3기 소통방(교관님 미포함)`)으로 바꿨다 (초안·최종 모두). 시험은 `--room 서정원`으로 할 것.

## 스크립트
- `kakao_send.ps1 -Title <방 제목> -TextFile <UTF-8 텍스트 파일>`: 메시지 전송
- `kakao_read.ps1 -Title <방 제목> [-Last N]`: 대화 내용 읽기 (마지막 N줄)
- `kakao_open.ps1 -Title <방 제목>`: 방 창이 없으면 메인 창 채팅 목록 검색으로 연다. 열린 창 제목이 정확히 일치해야 성공 (일부만 맞는 이름·없는 방은 실패). `kakao_report.py`가 전송 전에 자동 호출.
- 실행 예 (WSL에서):
  ```bash
  powershell.exe -NoProfile -STA -ExecutionPolicy Bypass -File 'C:\Users\staro\Github\auto_kakao_message\kakao_send.ps1' -Title "서정원" -TextFile 'C:\...\msg.txt'
  ```
- 메시지 텍스트 파일은 Windows 경로에서 읽을 수 있는 곳(예: `C:\Users\staro\AppData\Local\Temp\`)에 UTF-8로 두고, 쓰고 나면 지운다.

## 동작 방식 (검증된 방법만)
- **전송**: 방 창을 앞으로 → 입력창(`RICHEDIT50W`)에 포커스 → 클립보드에 텍스트 → Ctrl+A, Ctrl+V → Enter(`keybd_event`). 끝나면 원래 클립보드 복원.
- **읽기**: 방 창을 앞으로 → 대화 목록(`EVA_VH_ListControl_Dblclk`)에 포커스(AttachThreadInput+SetFocus) → Ctrl+A, Ctrl+C → 클립보드 읽기.
  - 출력 형식: `[보낸사람] [오후 4:19 → 4:19 PM] 내용`, 날짜 구분선 `Monday, November 9, 2026`.
  - 창에 로드된 범위(대체로 최근)만 복사된다.
- 창 찾기: 클래스 `EVA_Window_Dblclk` + 창 제목 **정확히 일치**. 메인 창 제목은 `KakaoTalk`.

## 새 메시지 감지 (창을 앞으로 가져오지 않고)
- `PrintWindow(list, hdc, 2)`로 대화 목록 컨트롤을 캡처하면 창이 뒤에 있어도 캡처된다. **`SetProcessDPIAware()`를 먼저 호출**해야 잘리지 않는다.
- 캡처 이미지의 해시가 바뀌면 새 메시지로 보고, 그때만 Ctrl+A/C로 정확한 텍스트를 읽는다 (창이 앞으로 오는 건 변화가 있을 때만).
- 스크롤 정보(`GetScrollInfo`)는 커스텀 컨트롤이라 값이 안 나온다.
- Windows 한국어 OCR(`Windows.Media.Ocr`, ko)은 쓸 수 있지만 오인식이 많아(출근→줄근, 명→몀, 15:30→1530) 데이터 추출용으로는 쓰지 않는다.

## 안 되는 방법 (다시 시도하지 말 것)
- **키보드 없이(윈도우 메시지만으로) 전송** — 화면 잠금 대응용으로 2026-11-10 시험, 실패:
  - 입력창에 글 넣기는 WM_SETTEXT / EM_REPLACESEL / WM_CHAR / WM_PASTE 모두 된다 (WM_GETTEXT로 확인 가능, GetWindowTextLength는 0을 돌려줘서 못 씀).
  - 그러나 Enter를 PostMessage/SendMessage(WM_KEYDOWN, WM_CHAR), 가짜 WM_ACTIVATE/WM_SETFOCUS, AttachThreadInput+SetFocus, SetKeyboardState(VK_RETURN) 어떤 조합으로 보내도 전송되지 않음 (가끔 입력창이 줄바꿈으로 바뀌기만 함). 우연히 2번 성공했지만 재현 안 됨 → 카톡은 실제 키 입력을 요구하는 것으로 판단.
- 입력창에 `WM_SETTEXT`: 전송 버튼이 활성화되지 않고 한글이 공백으로 들어감.
- `PostMessage`로 Enter 전송: 카카오톡이 무시함.
- UI Automation: 카카오 자체 컨트롤이라 목록 내용을 못 읽음.

## 주의사항
- **채팅방 창이 열려 있어야** 읽기/전송이 가능하다. 닫혀 있으면 `kakao_open.ps1`로 연다.
  - 방법 (2026-11-12 검증): 메인 창(`KakaoTalk`) → 자식 창 `ChatRoomListView_*` 안의 `Edit`(채팅 목록 검색칸)에 WM_SETTEXT로 방 이름 → PostMessage(WM_KEYDOWN/UP, VK_RETURN) → 방 창이 열림. 메인 창이 숨겨져(트레이) 있어도, 친구 탭이 보이는 상태여도 되고 창을 앞으로 가져오지 않는다. 끝나면 검색칸을 비운다.
- PowerShell 스크립트는 **UTF-8 BOM**으로 저장해야 한글 문자열이 깨지지 않는다 (Windows PowerShell 5.1). 출력은 `[Console]::OutputEncoding = UTF8`.
- 클립보드 사용 때문에 `-STA`로 실행한다.
- 키 입력 전에 항상 포그라운드 창이 대상 방인지 확인하고, 아니면 중단한다 (다른 창으로 오전송 방지).
- 전송 순간 카톡 창이 맨 앞으로 올라온다 (사용자 작업 방해 가능).
- **테스트는 `서정원` 방(사용자 본인 방)에서만** 한다. `26-3기 소통방(교관님 미포함)`에는 사용자가 명시적으로 허락하기 전까지 절대 전송하지 않는다.

## 인원 종합 업무 사양
- 일~목 16:00 — 다음 날 현황 초안 전송 (금요일에는 보내지 않고 일요일에 월요일 것을 보냄):
  ```
  저는 김주연 소령(봇) 입니다. 
  이 메세지는 매일 16시에 발송됩니다.
  이전 주 기준 현황은 다음과 같습니다. 

  '26.11.10.(화)  <3반>
  가. 출근현황 : 총원 45명, 출근 45명
  나. 육아시간 : 0명
  다. 모성보호시간: 0명
  라. 건강상태 : 이상무

  변경 사항있다면 아래 링크로 의견 부탁드립니다!
  ```
- 이후 다른 사람이 변동사항(휴가, 육아시간 등)을 보내면 반영해서 업데이트된 현황을 답장으로 다시 보냄.
- 다음 날 07:00 — 종합된 최종 현황 전송:
  ```
  저는 김주연 소령(봇) 입니다. 
  이 메세지는 매일 07시에 발송됩니다.

  '26.11.9.(월)  <3반>
  가. 출근현황 : 총원 45명, 출근 45명
  나. 육아시간 : 1명
   * 소령 서정원(15:30~17:30)
  다. 건강상태 : 이상무

  더 이상 변경 사항이 없으면 위에 현황으로 보고하겠습니다!
  추가 변경사항은 아래의 링크에서 입력해주시기 바랍니다.
  ```
- 휴가자가 있으면 `총원 45명, 휴가 1명, 출근 44명` + `나. 청원휴가 : 1명\n * 소령 OOO(08:30~17:30)` 처럼 항목이 추가되고 이후 항목 기호(나/다/라…)가 밀린다.
- 날짜 형식: `'YY.M.D.(요일)` 뒤에 공백 두 칸 + `<3반>`.
- 초안·최종 문구 맨 끝에 빈 줄 + `결강 입력: https://jay-nuclear-phd.github.io/auto_kakao_message/` (사이트 CONFIG.SITE_URL, kakao_report.py SITE_URL).

### 변동사항 반영 규칙 (사용자 지정)
- 항목은 메시지의 기호(가/나/다)가 아니라 **항목 이름**(휴가, 육아시간, 모성보호시간 등)으로 매칭한다.
- 휴가(청원휴가 등) 인원이 생기면: `나. 청원휴가`처럼 사유 이름 항목을 출근현황 바로 다음에 넣고, 육아시간 등 이후 항목 기호를 한 칸씩 미룬다(나→다, 다→라…). 출근 인원에서 휴가 인원만큼 빼고, 출근현황 줄에 `휴가 N명`을 넣는다.
- 육아시간·모성보호시간은 출근 인원에서 빼지 않는다 (출근은 함). 단, 어떤 사유든 08:30~17:30 전체를 빠지면 출근에서 뺀다 (위 "출근 제외 판정").
- 인원이 있는 항목은 `N명` 뒤 줄마다 ` * 소령 OOO(HH:MM~HH:MM)` 형식으로 명단을 붙인다.
