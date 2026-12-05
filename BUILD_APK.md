# Сборка Android APK (для локального агента или Android Studio)

Репозиторий уже подготовлен к упаковке в `.apk` на базе **Capacitor** и не требует использования GitHub.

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

## 3. Команды сборки APK

Выполните в корне проекта (требуется Node.js 20+, Java 17 и Android SDK):

```bash
# 1. Установить зависимости проекта
npm install

# 2. Установить Capacitor (достаточно 1 раз в среде сборки, чтобы не утяжелять Render-сервер)
npm install --no-save @capacitor/core @capacitor/cli @capacitor/android

# 3. Собрать фронтенд (dist/)
npm run build

# 4. Добавить Android-проект (только при первом запуске) и синхронизировать файлы
npx cap add android
npx cap sync android
```

После `npx cap add android` убедитесь, что в `android/app/src/main/AndroidManifest.xml` есть базовые разрешения:

```xml
<uses-permission android:name="android.permission.INTERNET" />
<uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />
<uses-permission android:name="android.permission.WAKE_LOCK" />
```

И соберите готовый `.apk`:

```bash
cd android
./gradlew assembleDebug
```

Готовый файл появится по пути:  
`android/app/build/outputs/apk/debug/app-debug.apk`
