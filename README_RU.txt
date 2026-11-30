# TRIZ BCI Board — GitHub source package

Этот архив собран из исходного ZIP, присланного владельцем проекта, и предоставленных им файлов Cloudflare Worker и Firestore Rules.

## Структура

- `index.html` — основное приложение. В нём уже находится значительная часть интерфейса, включая текущий общий чат, календарь, задачи, опросы и экран участников.
- `profiles.js` — отдельный модуль API профиля. В исходном `index.html` на момент сборки он напрямую не импортируется; экран профиля реализован встроенным кодом в `index.html`. Не подключайте модуль повторно без отдельной интеграции.
- `firebase-messaging-sw.js` — service worker для Firebase Messaging.
- `manifest.webmanifest`, `3z-icon.png` — PWA manifest и иконка.
- `cloudflare/worker.js` — предоставленный Cloudflare Worker.
- `firebase/firestore.rules` — предоставленные Firestore Rules.
- `docs/ARCHITECTURE_AND_STATUS_RU.md` — карта текущих функций и ограничений.

## Важно перед публикацией

Это комплект исходников для размещения в GitHub и дальнейшей разработки, НЕ подтверждённый production-релиз.

1. Не заменяйте Firestore Rules без тестирования: текущие правила разрешают всем активным участникам чтение boards, objects и messages. Они не реализуют приватность отдельных досок.
2. Worker требует Cloudflare secret `FIREBASE_SERVICE_ACCOUNT`. Никогда не помещайте JSON service account или private key в GitHub.
3. Не включайте реальные секреты, пароли, токены или закрытые ключи в этот репозиторий.
4. До выкладки проверьте настройки Firebase Authentication, Firestore и Cloudflare Worker.
5. Сначала публикуйте в ветку `develop-2-0-2`, не меняя `main`.

## Как загрузить в GitHub

Загрузите содержимое архива в корень репозитория `triz-board-test`, находясь в ветке `develop-2-0-2`. Существующие файлы заменяйте только соответствующими файлами из архива. Папки `cloudflare` и `firebase` храните как исходники конфигурации; их появление в GitHub само по себе не обновляет Cloudflare или Firebase.
