# Finanzas

A desktop app for your personal finances. It downloads your bank transactions **read-only**,
keeps them **only on your computer**, and shows where your money goes.

- **Every bank account in one place:** balances, net worth over time, and every transaction,
  from the banks across Europe that [Enable Banking](https://enablebanking.com) connects to (PSD2).
- **Automatic categories:** rules sort transactions as they arrive; fix one by hand and it can
  become a rule for the rest.
- **Transfers between your own accounts** are detected and left out of income and spending.
- **Charts** of spending by category, monthly income, spending and savings, and net worth.
- **Investments:** funds, ETFs and shares valued at their latest price, with graphs of how each one
  and the total evolve. [How to set them up](#investments).
- **Your data stays yours:** no account, no server, no tracking. Backups, CSV export, and a
  report you can paste into Claude to ask about your finances.
- **English, Spanish and French**, on **Windows, macOS and Linux**.

Finanzas can only read your accounts: it can't make payments.

## Download

Get the latest version from the [Releases page](../../releases/latest).

| System | File | First launch |
| --- | --- | --- |
| Windows | `Finanzas-Setup-<version>.exe` | The installer isn't code-signed, so Windows SmartScreen warns you: click **More info → Run anyway**. |
| macOS (Apple Silicon) | `Finanzas-<version>-mac-arm64.dmg` | The app isn't notarised by Apple. Open it once, then go to **System Settings → Privacy & Security** and click **Open Anyway**. |
| macOS (Intel) | `Finanzas-<version>-mac-x64.dmg` | Same as above. |
| Linux | `Finanzas-<version>-linux-amd64.deb` or `…-x86_64.AppImage` | The .deb installs like any package. The AppImage runs as is (make it executable first). |

When a new version is out, Finanzas shows a banner with an **Update** button. On Windows and
with the AppImage it installs it and restarts; on macOS and with the .deb it downloads it and
opens it for you to finish. Your data is kept. You can turn the check off in Settings → Data and
security.

## Setting up

Finanzas talks to your bank through Enable Banking, with an Enable Banking application of your
own. Setting it up takes about ten minutes, once:

1. Sign up at the [Enable Banking Control Panel](https://enablebanking.com/cp/) and go to
   **Applications → Register new application**.
2. Choose **Production** and add this redirect URL:
   `https://finanzas.augustomessina.dev/callback`
3. Let the Control Panel generate a key. It downloads a `.pem` file: keep it somewhere safe.
   Note the **Application ID**.
4. On the new application, click **Activate by linking accounts** and log in to each of your
   banks. This "restricted mode" is meant for your own accounts, and only the accounts linked
   here can ever be read.
5. Open Finanzas, enter the Application ID and pick the `.pem` file. Then connect your banks:
   each one opens its login page in your browser and brings you back to the app.

**Prefer not to depend on our callback page?** The page your bank sends you back to is a single
static file in [`apps/callback`](apps/callback). Host it anywhere with https, register that URL in
step 2 instead, and enter it in Finanzas under "Hosting your own callback page?" (or later in
Settings → Data and security).

The key is stored encrypted on your computer (Windows DPAPI, macOS Keychain or the Linux
keyring) and never leaves it except to sign requests to Enable Banking.

## Investments

Optional, and separate from your banks: it works with any broker, because you enter what you hold.

1. For automatic prices, sign up at [EODHD](https://eodhd.com/register) and copy your API key into
   **Settings → Data and security → Investment prices**. The free plan is enough for about 20
   investments and gives you a year of past prices. The key is stored encrypted on your computer.
2. In **Investments → Add investment**, enter the ISIN, how many units you hold and since when.
3. When you buy or sell, open the investment and click **Add purchase or sale**.

Without a key, you can type prices in by hand. Prices in other currencies are converted to euros
at the European Central Bank's daily rates. Gains are estimates: they use the closing price on the
day of each purchase, not what you actually paid.

## Privacy

Your transactions go from your bank to Enable Banking to your computer, and nowhere else. If you
set up automatic investment prices, EODHD receives the ISINs you follow, never your units or
amounts; exchange rates come from the European Central Bank. The only website of ours involved, [finanzas.augustomessina.dev](https://finanzas.augustomessina.dev/privacy),
hosts the page your bank sends you back to; it passes the one-time code to the app and stores
nothing. Read the [privacy notice](https://finanzas.augustomessina.dev/privacy).

Your data lives in a single file, `finanzas.db`, in the app data folder:

- Windows: `%APPDATA%\Finanzas`
- macOS: `~/Library/Application Support/Finanzas`
- Linux: `~/.config/Finanzas`

Settings → Data and security can export a backup, open that folder, or move your data to
another computer.

## Contributing

Bug reports, translations and bank-specific fixes are welcome. [docs/development.md](docs/development.md)
explains how the code is organised, how to run it, and how to add a language.

```sh
corepack enable
pnpm install
pnpm test
pnpm dev:fresh   # runs the app with an empty profile
```

## License

Copyright (c) 2026 Augusto Messina.

Finanzas is free software under the [GNU Affero General Public License, version 3 only](LICENSE)
(AGPL-3.0-only). You can use, change and share it. If you distribute a modified version, or let
others use one over a network, you must offer those users its source code under the same license.
