# Aleppo Atlas — Field Assessments (mobile)

Expo (SDK 58) app for field engineers: the buildings in their assigned neighbourhoods, photos, damage assessments
(draft → submitted → approved / rejected) and an AI damage suggestion computed by the API. It works offline and
syncs when the network returns.

Runs in **Expo Go** on Android and iOS: no development build, no prebuild, no EAS. Arabic (default, right to left)
and English; light and dark; Western digits everywhere. The API is [`../backend`](../backend).

## Features

- **Home**: today's work, progress per neighbourhood, items waiting to sync and new AI results.
- **Buildings**: the buildings of your neighbourhoods, searchable, cached for offline use, with a detail screen and
  "show on map" (the console's 3D map embedded in a WebView).
- **Assess**: damage level and percentage, notes, photos from the camera or gallery, GPS position and time, and a
  repair-cost estimate.
- **My assessments**: drafts, submitted, approved and rejected (with the reviewer's reason; edit and resubmit), and
  the sync queue.
- **AI suggestion**: after upload the API classifies each photo (intact / partial / severe). The app shows the
  averaged result with three bars and per-photo heatmaps. Below the model's confidence threshold it says "Needs
  engineer judgement" and pre-selects nothing. Photos that do not show a building are refused by the API.
- **Settings**: language, theme, server address, password.

## Run it on your phone (Expo Go, same Wi-Fi)

1. Start the API in `../backend` with `npm run dev`. It listens on every interface (`HOST=0.0.0.0`), port 8000.
   On Windows, allow Node.js through the firewall for private networks if asked.
2. Find the computer's LAN address (Windows: `ipconfig`; macOS/Linux: `ip addr` or `ifconfig`), e.g. `192.168.1.10`.
3. In `mobile/`:
   ```bash
   npm install
   npx expo start            # add --tunnel only if the phone cannot reach the computer directly
   ```
4. Install **Expo Go** on the phone and scan the QR code (Android: inside Expo Go; iOS: with the Camera app).
5. Server address: by default the app uses the computer that serves it, at `http://<that IP>:8000/api/v1`. To set it
   yourself, either
   - create `mobile/.env` with `EXPO_PUBLIC_API_URL=http://192.168.1.10:8000/api/v1` and restart `npx expo start`, or
   - tap **Change server** on the sign-in screen (or Settings → Server address).
6. Sign in with a field engineer account, e.g. the test account `field.engineer@test.aleppo.local` (created by
   `npm run db:seed-test-users` in `../backend`). Accounts without the `assessments.submit` permission are told to use
   the web console.

**Map on the phone**: "Show on map" loads the console's `/embed/map` page. Run the console on the LAN
(`npm run dev` in `../frontend`, with `ALLOWED_DEV_ORIGINS` set to the computer's address) and add
`http://<LAN IP>:3000` to `CORS_ORIGIN` in `../backend/.env`.

## How it works

- **Offline first.** Assessments and photos are written to SQLite and app files first, then synced through a visible
  queue with automatic retry and backoff. Each assessment and photo carries a client id, so a retried upload never
  creates a duplicate. Areas and buildings are cached for offline viewing.
- **Photos** are resized to 1600 px, JPEG 70 %, before upload.
- **AI** runs on the server, not on the phone. Assessments recorded offline are classified when their photos sync,
  and the app announces the new results.
- **Sign-in** tokens are kept in the secure store. Accounts with a password below the policy must change it in the
  app before anything else.

## Code layout

```
src/
  app/              screens (Expo Router)
    (tabs)/         Home, Buildings, My assessments, Settings
    assess/         new assessment for a building
    assessment/     assessment detail
    building/       building detail
    map/            embedded 3D map
    login.tsx, password.tsx, change-password.tsx, pick-building.tsx
  components/       UI kit, AI result card, overlays
  lib/              API client, auth, SQLite store, sync, photo capture, i18n, RTL, theme, money formatting
```

## Checks

```bash
npx tsc --noEmit   # type check
npm run lint       # expo lint
```
