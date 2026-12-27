# PortDeck — Port Manager & EADDRINUSE Killer for VS Code

See what's listening on your ports, find out which process owns a busy port,
and free it — without leaving VS Code. Everything runs locally.

## Features

- **Show Listening Ports** — pick a port and kill its process (with confirmation)
- **Kill Process on Port...** — type a port number (e.g. `3000`) to free it instantly
- Works on Windows (`netstat`/`tasklist`), macOS and Linux (`lsof`)
- **Scan Project Ports (Pro)** — detects the ports your project uses from
  `package.json` scripts, framework defaults (Vite, Next, Angular, …) and
  `PORT=` entries in `.env`, shows which are in use, and stops them in bulk
- **Save Profile (Pro)** — remember a project's port set under a name

## Free vs Pro

| Feature | Free | Pro |
|---|:---:|:---:|
| List listening ports & kill one process | ✓ | ✓ |
| Kill by port number | ✓ | ✓ |
| Project port detection (scripts/env/frameworks) | — | ✓ |
| Bulk-stop project ports | — | ✓ |
| Saved port profiles | — | ✓ |

Pro is a one-time purchase licence sold through Gumroad:
<https://tabulane.gumroad.com/l/portdeck-pro>. Buy the licence there,
then run **PortDeck: Activate License Key** and paste the key from your receipt.
The Marketplace listing itself never asks for your legal name or address.

## Commands

- `PortDeck: Show Listening Ports`
- `PortDeck: Kill Process on Port...`
- `PortDeck: Scan Project Ports (Pro)`
- `PortDeck: Save Current Project Ports as Profile (Pro)`
- `PortDeck: Activate License Key`
- `PortDeck: Show License Status`

## Privacy

- Port and process information is read from your own machine and never leaves it.
- The only network request is license verification against Gumroad.
- The license key is stored in VS Code **SecretStorage**.
- Gumroad is the merchant of record; buyers see only the store/profile name
  and a support email.

## License & Terms

The source code in this repository is MIT licensed (see `LICENSE`).

Pro features are commercial software licensed to the purchaser through Gumroad:
one license key per purchaser (or per seat, where seat purchase is enabled),
for use on your own machines. Redistributing the packaged extension (.vsix),
sharing or reselling license keys, and removing copyright notices are not
permitted. Gumroad can revoke keys for purchases that are refunded or charged back.
