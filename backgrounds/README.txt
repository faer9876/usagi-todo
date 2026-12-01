【이미지 직접 바꾸기 — Portable exe】

exe와 같은 폴더에 backgrounds 폴더를 만들고 파일을 넣습니다.

  UsagiTodo-Portable.exe
  backgrounds\
    logo.png     ← 왼쪽 위 원형 로고 (헤더)
    icon.png     ← 창/작업표시줄 아이콘
    usagi.png    ← 배경 후보 (아무 이름이나 OK)

1) 로고(헤더 원형 아이콘)
   - 파일명 고정: logo.png (jpg/webp/svg 가능)
   - 앱 재시작 후 반영

2) 창 아이콘(작업표시줄)
   - 파일명 고정: icon.png 또는 icon.ico
   - 없으면 logo.png 를 창 아이콘으로도 씀
   - 앱 재시작 후 반영
   - ※ exe 파일 자체의 아이콘(탐색기에서 보이는 아이콘)은
     다시 빌드해야 바뀝니다. 실행 중 창 아이콘만 바뀝니다.

3) 배경
   - logo/icon 이 아닌 이미지들
   - 앱에서 "배경" 버튼으로 선택

다른 PC에 줄 때 ZIP 예시:

  UsagiTodo\
    UsagiTodo-Portable.exe
    backgrounds\
      logo.png
      icon.png
      my-bg.png
