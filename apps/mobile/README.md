# Bot Two Team

The Android companion for Bot Two staff. The preview APK uses the existing Railway Preview API. Sign in with an account in that environment.

- Inbox across connected channels, search, status indicators, unread counts, text replies, takeover and release, and conversation history.
- Send supported images, PDF, audio files and MP4 via the existing attachment API. The connected provider can impose additional restrictions.
- Internal notes, customer contact details, task creation from chat, and editable quick replies.
- Approved text-based WhatsApp templates, subject to the workspace's sending policy and customer consent.
- CRM tasks and manager-only orders. Server authorization controls access.

The inbox refreshes in the foreground. Background push notifications, microphone recording, and templates with media or buttons require further implementation. The Android preview uses a development signing certificate and ARM64. It is intended for installation by testers.

## Work on the Android preview

Use Node 24, Java 21 and Android SDK build tools. Run from this directory.

```sh
npm ci
npm run typecheck
export EXPO_PUBLIC_API_URL=https://boat-preview-api-preview.up.railway.app
npx expo prebuild --platform android --no-install
cd android
./gradlew :app:assembleRelease -PreactNativeArchitectures=arm64-v8a
```

GitHub Actions builds the matching preview APK. The workflow does not deploy or modify the server.
