# Usagi Todo (Windows)

우사기 테마 Windows 투두 앱.  
`UsagiTodo-Portable.exe` 하나만 전달하면 받는 사람이 바로 실행할 수 있습니다.

## 받는 사람

1. `UsagiTodo-Portable.exe` 받기 (GitHub Actions Artifact / Releases)
2. 더블클릭 실행
3. SmartScreen이 뜨면 **추가 정보 → 실행**

## 기능

- 일정 추가 / 수정 / 삭제 / 완료
- 중요 일정 색 표시
- 알림 시각 → Windows 시스템 알림 (앱 실행 중)
- 오리지널 토끼 배경 + `backgrounds/` 커스텀

## 빌드 (GitHub Actions)

`main` push 또는 Actions에서 **Build Windows Portable** 수동 실행  
→ Artifact `UsagiTodo-Portable.exe`

태그 예: `git tag v1.0.0 && git push --tags` → Release에도 업로드

## 로컬 (Windows)

```bash
npm install
npm run dist
```

결과: `release/UsagiTodo-Portable.exe`
