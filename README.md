# Usagi Todo (Windows)

우사기 테마 Windows 투두 앱.  
`UsagiTodo-Portable.exe` 하나만 받아 실행하면 됩니다.

## 다운로드

Release: https://github.com/faer9876/usagi-todo/releases  
파일: **UsagiTodo-Portable.exe**

SmartScreen이 뜨면 **추가 정보 → 실행**

## 배경 이미지 직접 바꾸기 (소스 수정 없이)

1. exe와 **같은 폴더**에 `backgrounds` 폴더 만들기
2. 원하는 이미지(PNG/JPG 등) 넣기
3. 앱 실행 → 오른쪽 위 **배경** 버튼에서 선택

```
UsagiTodo-Portable.exe
backgrounds/
  my-image.png
```

자세한 내용: `backgrounds/README.txt`

## 기능

- 일정 추가 / 수정 / 삭제 / 완료
- 중요 일정 색 표시
- 알림 시각 → Windows 시스템 알림 (앱 실행 중)

## 개발 빌드

```bash
npm install
npm run dist   # Windows에서, 또는 GitHub Actions
```
