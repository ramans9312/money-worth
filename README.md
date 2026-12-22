# MoneyWorth

A local-first personal finance app for Android, built with Expo, React Native and TypeScript. It tracks spending and net worth in an on-device SQLite database, and can reconcile bank transactions when its owner supplies their own connection.

This is the public portfolio edition. It contains no credentials or real financial data, and **bank connections are switched off**. Everything else works without an account or a server. The browser build uses invented bank data so the import and review screens can be explored.

## Features

- **Spending:** manual income and expenses, categories, monthly budgets, trends and comparisons
- **Net worth:** assets and liabilities with value history, goals and charts
- **Bank review:** paged imports, pending-to-settled matching, own-account transfer detection, refunds, split decisions and undo
- **Discretionary budget:** matching rules, a daily pace target and an Android home-screen widget
- **Reminders:** optional local review notifications
- **Backup:** versioned, validated JSON export and restore, with a safety copy taken before each restore

Backups are not encrypted. Store them somewhere private.

## Architecture

| Path                    | Purpose                                                                        |
| ----------------------- | ------------------------------------------------------------------------------ |
| `src/app/`              | Expo Router screens                                                            |
| `src/features/`         | Feature modules: expenditure, net worth, banking, backup, reminders            |
| `src/db/`               | SQLite setup and versioned migrations                                          |
| `src/shared/`           | Money and date helpers, charts, theme, UI components                           |
| `src/features/banking/` | Feed client, importer, reconciliation, review and widget                       |
| `scripts/`              | Synthetic UI fixture, private build input, public-content scan, widget harness |

Amounts are stored as integer minor units. The importer depends on a small `FeedClient` interface with three implementations: the Openfeed client, an unavailable client that rejects every call locally, and the synthetic browser client.

## Setup

Use Node 22.16 or later.

```sh
npm ci
npm start
```

Press `w` for the browser version. For a local Android development build, install the Android SDK and run `npm run android`. The sample application ID is `com.example.moneyworth`.

## Checks

```sh
npm run verify          # typecheck, lint and tests
npm run scan:public     # credential and identifier scan
npm run export:web
npm run export:android  # JavaScript bundle, not an APK
```

Database tests run the real migrations and queries against in-memory SQLite. All fixtures are synthetic. The [widget sizing harness](scripts/android-tests/README.md) is a separate, manual emulator check.

## Bank connection and privacy

`src/features/banking/credential.ts` is a committed, empty stub. With it, the Android app reports that banking is unavailable and makes no bank requests.

An owner with their own Openfeed registration can make a private build on their own computer:

1. Outside this repository, create a JSON file with your own values:

   ```json
   {
     "issuer": "https://auth.example.com",
     "resource": "https://api.example.com",
     "clientId": "your-client-id",
     "appId": "your-app-id",
     "kid": "your-key-id",
     "privateKeyFile": "your-private-key.pem"
   }
   ```

   `privateKeyFile` is relative to the JSON file.

2. Set `MONEYWORTH_OPENFEED_CONFIG` to that file's path and run `npm run openfeed:prepare`. This writes the git-ignored `credentials/openfeed/embedded.ts`.
3. Set `MONEYWORTH_PRIVATE_BUILD=1` when bundling or building locally. Without it the empty stub is used, even if the generated file exists.

The environment variables hold a path and a switch, never the key. `.easignore` excludes the generated file, so EAS cloud builds always use the stub.

> **Never distribute a private build.** The key is inside the APK, and anyone with the APK can extract it. Git-ignored files, EAS secrets and `EXPO_PUBLIC_` variables do not change that. A bank-connected app for other people needs a secure backend that holds the signing key, plus per-user authentication and consent.

## Limitations

- The live bank connection cannot be exercised from this repository.
- Transfer and settlement matching includes rules specific to Commonwealth Bank of Australia descriptions.
- Bank dates use the Sydney time zone.
- iOS is not configured, and backup export and restore are Android only.
- App icons are the stock Expo artwork.

No licence has been chosen, so no reuse rights are granted.
