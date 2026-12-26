# Сборка Android APK (для локального агента или Android Studio)

Репозиторий подготовлен к упаковке в `.apk` на базе **Capacitor** и не требует использования GitHub.

## 1. (Опционально) Сменить сервер по умолчанию или вшить ссылку-маяк

По умолчанию в приложение уже вшит хост-сервер `https://syns-watch2-2y10.onrender.com`.  
Если нужно переопределить его до сборки или вшить постоянную ссылку-маяк, создайте `.env.local`:

```env
VITE_DEFAULT_SERVER_URL=https://syns-watch2-2y10.onrender.com
VITE_BEACON_URL=https://ваша-постоянная-ссылка/server.txt
```

Даже без этого файла актуальный адрес Render и ссылку-маяк можно поменять прямо на стартовом экране APK или подхватить из инвайт-ссылки.

## 2. Формат файла для ссылки-маяка

Постоянный URL может отдавать либо одну строку текста:

```text
https://new-host.onrender.com
```

либо JSON:

```json
{ "serverUrl": "https://new-host.onrender.com" }
```

## 3. Команды сборки фронтенда для APK (важно!)

Обычный `npm run build` генерирует `.gz` и `.br` файлы для Express-сервера на Render, от которых падает Android AAPT (`Duplicate resources`).  
**Для APK используйте специальный режим сборки без сжатых дубликатов:**

```bash
# 1. Установить зависимости проекта
npm install

# 2. Установить Capacitor (локально в среде сборки, чтобы не утяжелять Render-сервер)
npm install --no-save @capacitor/core @capacitor/cli @capacitor/android

# 3. Собрать чистый dist/ для APK (без .gz и .br)
npm run build:apk

# 4. Добавить Android-проект (только при первом запуске) и синхронизировать
npx cap add android
npx cap sync android
```

## 4. Настройка Android-проекта перед Gradle (если `android/` создаётся с нуля)

1. В `capacitor.config.ts` обязательно сохраняйте `server: { androidScheme: 'https' }` (без этого WebRTC P2P и `crypto.subtle` блокируются в WebView).
2. В `android/app/src/main/AndroidManifest.xml` убедитесь, что добавлены все три разрешения:

```xml
<uses-permission android:name="android.permission.INTERNET" />
<uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />
<uses-permission android:name="android.permission.WAKE_LOCK" />
```

3. Совместимость Gradle / AGP / SDK (для локального **Gradle 9.3.1**):
   - В `android/build.gradle`: используйте совместимую версию `classpath 'com.android.tools.build:gradle:9.1.1'` (AGP 9.4.x требует Gradle 9.6+).
   - В `android/variables.gradle`: если используется `androidx.core:core:1.19.1`, оставляйте `compileSdkVersion = 37` и `targetSdkVersion = 37` (или понижайте обе стороны до `36` согласованно).
   - Для сборки без лишнего скачивания wrapper используйте локальный `gradle.bat` (например `gradle assembleDebug`) или `gradle-9.3.1` в `gradle-wrapper.properties`.

Готовый файл появится по пути:  
`android/app/build/outputs/apk/debug/app-debug.apk`

## 5. Автообновление Web и Android через GitHub Releases

В репозиторий добавлен workflow `.github/workflows/auto-update.yml`:

- **При каждом push в `main`** (тот же коммит, что идёт на Render): автоматически собирается лёгкий OTA веб-бандл `syncwatch-web-bundle.zip` + `update-manifest.json` с SHA-256 и публикуется в скользящий релиз `ota-latest` (бинарники не попадают в git-историю).
- **Для сервера Render** (опционально, в Environment Variables):
  - `GITHUB_REPO=ваш-логин/ваш-репозиторий` (для публичного репозитория токены не нужны).
  - Либо `UPDATE_MANIFEST_URL=https://github.com/.../releases/download/ota-latest/update-manifest.json`.
- **Для автоматической сборки подписанного APK** добавьте 4 секрета в GitHub (**Settings → Secrets and variables → Actions**):
  - `ANDROID_KEYSTORE_BASE64` — содержимое `.jks`/`.keystore` в Base64
  - `ANDROID_KEYSTORE_PASSWORD` — пароль keystore
  - `ANDROID_KEY_ALIAS` — alias ключа
  - `ANDROID_KEY_PASSWORD` — пароль ключа
  После добавления секретов сборка подписанного `syncwatch-party.apk` запускается вручную через **Actions → Run workflow (`build_apk`)** или автоматически при `[apk]` в сообщении коммита (не забудьте увеличить `version` и `versionCode` в `version.json`).

