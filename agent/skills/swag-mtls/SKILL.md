---
name: swag-mtls
description: Issue, renew, verify, test or diagnose SWAG mTLS client certificates on the Paragraph Mac. Use for the encrypted private CA, MacBook Keychain identity, shared PEM credentials for Docker agents, or OpenSSL CA passphrase errors.
compatibility: macOS, Bash 3.2+, OpenSSL 3 or 4, curl. Live tests require WireGuard and private DNS.
---

# SWAG mTLS

Reply in the user's language. Give one action at a time. Wait for the result before continuing. Never request a password, private key, P12 file, `.env`, or terminal transcript with secrets. Do not inspect `~/.secrets` with tools. Do not run these commands in Pi: the user enters passwords directly in a local Mac terminal.

Use the action supplied after `/skill:swag-mtls`. If missing, ask which action. Show the user the corresponding command, replacing `ACTION` with an allowed action below. Do not interpolate arbitrary user input. Resolve the script relative to this skill's directory.

```bash
bash ~/.pi/agent/skills/swag-mtls/scripts/mtls.sh ACTION
```

- `diagnose` — Check the existing CA key and certificate. Use first after a signing failure. Expect `CA key and certificate match.`
- `verify` — Check CA and existing client certificate dates and chains. No signing or password prompt. Missing profiles are reported separately.
- `init` — Only for a new installation when the user explicitly requests a new CA. Create an encrypted RSA 4096 CA for 3650 days. Back up `ca.key` privately on the Mac and keep its passphrase in a password manager. Only `ca.crt` goes to `/opt/appdata/swag/keys/mtls/ca.crt`. Never replace an existing CA to fix a password error.
- `issue macbook` / `issue agents` — Sign a new 1095-day RSA 3072 client identity with the existing CA. The Mac P12 needs a separate nonempty export password. Agents use one shared unencrypted PEM key, not the Mac identity. If an earlier failed agent issuance left only `agents/client.key` and a CSR, the script checks and reuses the key and builds a fresh CSR. Never overwrite an existing certificate or key.
- `renew macbook` / `renew agents` — Generate a new key and certificate in a separate directory. Keep the current files intact. Use the printed directory for testing and deployment. The script does not activate or revoke certificates.
- `test` — Check that an anonymous GET to `https://dozzle.paragraph.red/` returns the specific missing-client-certificate error. Then ask the user to open the URL in Safari and select `Paragraph MacBook`. Confirm that Dozzle opens. A generic 400, a 405 from HEAD, a timeout or a DNS failure is not proof of enforcement.
- `test agents` / `test macbook` — Also test the selected local identity with curl. Expect HTTP 200. For P12 use the export password if prompted. For a renewal, append the exact absolute directory printed by the script as a quoted argument. Do not disable server certificate verification.

## After signing

1. Check for the script's success message. On failure stop; do not deploy partial files. If the CA expires before the requested end date, stop and discuss CA rotation separately.
2. Mac: ask the user to open the printed `macbook.p12` in Keychain Access and import it into `login`. After a renewal, select the new identity by date. Test before removing any old identity.
3. Agents: test the new pair first. Transfer **only** `client.crt` and `client.key` securely to `/opt/appdata/mtls/agents/`. Mount that directory read-only at `/mtls` only for clients that need it. Restrict key access to the service account. Configure each application to present both files. A mount alone does not enable mTLS. Confirm each client works. A shared key gives every holder the same access; replacing it does not invalidate the old certificate.
4. After a successful renewal, keep the old files as a protected backup and have the user move the tested files into the original profile paths before using default `verify` or `test` again. Never remove an old key automatically. Client issuance with the same CA needs no SWAG reload. Do not modify Let's Encrypt files.

## Troubleshooting

For `bad decrypt`, `empty password` or `Could not find or decode CA private key`, ask for `diagnose` in a real terminal. The prompt needs the original CA passphrase, not the P12 password or the Mac login password. Input is invisible. If it fails, check the saved passphrase and correct CA backup locally. Do not guess, reset, or request the passphrase. If it succeeds, retry the original action. If only a partial output remains, have the user preserve it outside the target path before retrying. Do not delete the CA or overwrite files.
