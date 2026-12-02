# Usagi Todo (Windows)

우사기 테마 Windows 투두 앱.  
`UsagiTodo-Portable.exe` 하나만 받아 실행하면 됩니다.

## 다운로드

Release: https://github.com/faer9876/usagi-todo/releases  
파일: **UsagiTodo-Portable.exe**

SmartScreen이 뜨면 **추가 정보 → 실행**

## 이미지 직접 바꾸기 (소스 수정 없이)

exe와 **같은 폴더**에 `backgrounds`를 만들고 파일을 넣습니다.

```
UsagiTodo-Portable.exe
backgrounds/
  logo.png      # 왼쪽 위 원형 로고
  icon.png      # 창/작업표시줄 아이콘
  my-bg.png     # 배경 (앱에서 "배경"으로 선택)
```

- `logo.png` / `icon.png` → 앱 **재시작** 후 반영  
- 배경 이미지 → 앱 안 **배경** 버튼으로 선택  
- 자세한 내용: `backgrounds/README.txt`

## 기능

- 일정 추가 / 수정 / 삭제 / 완료
- 중요 일정 색 표시
- 알림 시각 → Windows 시스템 알림 (앱 실행 중)
- 새 릴리즈가 있으면 **업데이트** 버튼 표시 (클릭 시 앱 안에서 설치 후 자동 재시작)
- PC 켜면 자동 실행 (하단 **시작 시 실행**으로 on/off)

## 개발 빌드

```bash
npm install
npm run dist   # Windows에서, 또는 GitHub Actions
```
