# RivalHub Demo Uploader

A pywebview desktop client that exports local `.dem` recordings as 3.1 Research ZIPs or accepts existing 3.0 and 3.1 ZIPs from cs2df. After RivalHub confirms `rivalhub-demo-evidence/1`, the uploader sends the original ZIP bytes, with a 10 MiB archive limit. If archive storage fails, the confirmed result and any review issues stay visible. Retrying with the same demo SHA-256 sends just the ZIP when RivalHub reports a missing archive. An archive 404 from a server that omits archive status leaves the Evidence result intact. The package shares the evidence, matching, and HTTP client code with DAK Studio.

## Development

From the workspace root:

```sh
pnpm dev:uploader
pnpm build:uploader
```

The Vite page shows a preview. File selection, parsing, secure credential storage, and network calls require the desktop bridge.

## Package the desktop app

```sh
bash scripts/package-uploader.sh
```

This builds an unsigned macOS app and DMG on macOS. On Windows it builds the
recommended `RivalHub-Demo-Uploader-Setup-X.Y.Z.exe` offline installer and a
`rivalhub-demo-uploader-windows-X.Y.Z.zip` fallback containing the complete onedir
runtime. Outputs are in `python/dist/`. A matching native machine and Python
environment are required for each platform; Windows also needs Inno Setup 6.4+.
See [Windows installation and acceptance](../../docs/uploader-windows.md) for
prerequisites, logs, and the remaining manual checks. Automated build/startup
checks do not establish a complete real-device authorization, parsing, matching,
upload, and website-confirmation pass.

## User support

The window explains the connection and upload steps. Each failed item shows its diagnostic code and a suggested next step; the upload list can open the connected RivalHub site. The **Export diagnostic log** button saves a rotating log from the user's application data directory. The log records task IDs, phases, parser errors, and HTTP status codes; it does not record bearer tokens, evidence bodies, or Demo contents.

macOS stores the token in Keychain. Windows stores it in Credential Manager. Only the RivalHub address and pairing ID are kept in the application data directory. The app exports or copies each ZIP into its temporary directory and removes it after each upload attempt or when the app closes.
