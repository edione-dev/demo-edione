# Install your own copy

For people, and for AI agents that help them.

**If you are an agent:** first ask the user which one they want, and wait for the answer:

1. **On this computer** (recommended to try it): free, about 5 minutes, only this computer can open it.
2. **On PocketHost:** on the internet, so partners can send messages to it. PocketHost is a paid service
   ([prices](https://pockethost.io/pricing)); the user needs an account there.

Rules for agents:

- Say what a command does before you run it, and ask before you install a program.
- The user creates accounts and types passwords, in their browser. Never ask for a password in the chat.
- Never print, read aloud or commit `secrets.env` or its values.
- After each step, check that it worked. If something fails, show the error; don't delete `pb_data` or `secrets.env`.

## What runs where

| | On this computer | On PocketHost |
|---|---|---|
| X12, XML and JSON flows, the mapping editor | yes | yes |
| EDIFACT flows | yes, with the EDIFACT directory | yes, with the EDIFACT directory |
| Validation (XRechnung, EN 16931) | yes, with the validation rules | yes, with the validation rules |
| AS2 | not tested yet | yes, after you set up your AS2 identity |

The EDIFACT directory (United Nations) and the validation rules (KoSIT, CEN) belong to others and aren't in this
repository. The steps below get each with one command.

## First, for both

You need [Node](https://nodejs.org) 18 or later (`node --version`) and git.

```sh
git clone https://github.com/edione-dev/demo-edione.git
cd demo-edione
```

## On this computer

1. Prepare it. This gets PocketOne (the version this app was tested with, checked, only into this folder) and makes two
   secrets in the file `secrets.env`. Keep a copy of that file: without it, stored messages can't be read any more.

   ```sh
   node tools/setup.cjs local
   ```

2. Start it, and leave it running (Ctrl+C stops it):

   ```sh
   node tools/setup.cjs start
   ```

   The first time it shows a link that starts with `http://127.0.0.1:8090/_/`. Open it and create your account, a
   superuser. Then sign in at http://127.0.0.1:8090/app/. Is port 8090 taken? Add `--port 8091`.

3. For EDIFACT, get the directory D.96A (it opens a download in your browser and waits for it), then start the app
   again:

   ```sh
   node tools/unece.cjs D96A
   ```

4. Try it. This order comes back unchanged, and you see it on the page Messages:

   ```sh
   curl http://127.0.0.1:8090/api/flows/aza/echo -H 'Content-Type: application/json' --data '{"order":"4711"}'
   ```

   Then go on with [Check it](#check-it).

## On PocketHost

1. Create an account and an instance in the browser: [Getting started](https://pockethost.io/docs/getting-started).
   Use a new, empty instance: the deploy makes its hooks, pages and migrations the same as in this folder, so it can
   **delete or overwrite** other files there.
2. Install PocketHost's command line tool: [the CLI's page](https://pockethost.io/docs/cli). You need 5.0.0-alpha.15 or
   later (`pockethost --version`): older ones don't know `--remote`.
3. Make the secrets:

   ```sh
   node tools/setup.cjs pockethost
   ```

   In the PocketHost dashboard, open the instance → Secrets, and add `DATA_KEY` and `AS2_MASTER_KEY` (the user does
   this). These commands copy a value to the clipboard and don't show it:

   ```sh
   node tools/setup.cjs copy DATA_KEY
   node tools/setup.cjs copy AS2_MASTER_KEY
   ```

   Then power the instance off and on. Keep a copy of the file `secrets.env`.
4. Get the EDIFACT directory (it opens a download in your browser and waits for it) and the validation rules:

   ```sh
   node tools/unece.cjs D96A
   node tools/rules.cjs
   ```

5. Connect this folder with the instance (it opens the browser to sign in), then look before you deploy. The last two
   commands change nothing:

   ```sh
   pockethost link https://<your instance>.pockethost.io
   pockethost link             # the address: is it the right instance?
   pockethost pull --dry-run   # the files that are on the instance now
   ```

   A new instance has no files, or almost none. A deploy can overwrite or delete the files in this list, and
   `pockethost deploy --dry-run` doesn't warn about that: it only lists what would be sent. Agents: show the user the
   address and the list, and wait for their OK.
6. Deploy, then restart the app:

   ```sh
   pockethost deploy --restart
   pockethost restart --remote
   ```

   `--restart` alone isn't enough: it restarts only when migrations or packages changed (then the deploy says
   "Restarted."). Without a restart the app can go on with old code that it keeps in memory.

7. Sign in at `https://<your instance>.pockethost.io/app/` with the instance's superuser, and try the `curl` command
   above with this address. Then go on with [Check it](#check-it).

## Check it

The Partners page has the partner AZA with its example flows. Open a flow: it runs its own tests and shows the results.

| Flow | Needs |
|---|---|
| `echo`, `x12-json`, `proact-globex`, `order-globex` | nothing |
| `o2c-1-orders`, `o2c-2-desadv`, `o2c-3-invoic`, `order-edifact` | the EDIFACT directory D.96A |
| `invoice-xrechnung` | the validation rules, and PocketHost (see the table at the top) |

If a flow fails, look at its message on the page Messages: the error says what is missing.
`pockethost logs --remote` shows the app's log on PocketHost; it runs until you stop it (Ctrl+C), so agents should run it in the background.

**Before real messages:** some example flows have no login (`auth: "none"`), so anyone on the internet can call them.
Remove them or give them a role ([FLOWS.md](FLOWS.md)).

## A new version

PocketOne is young, and a new release can break this app. So the file `P1_VERSION` names the release that was tested, and
`tools/setup.cjs` uses only that one. Don't upgrade PocketOne on its own.

The user menu (top right) shows your version. When a newer one is published, it gets a dot and the line "Update to …".
For this the app's server reads one small file from GitHub, at most once a day; it sends nothing about you or your data.
The environment variable `UPDATE_CHECK=0` turns it off (on PocketHost: a secret with this name).

First read what is new: [CHANGELOG.md](CHANGELOG.md). It says when a version needs a step by hand.

**On this computer**

1. Stop the app and copy the folder `pb_data`.
2. `git pull`, then `node tools/setup.cjs local` and `node tools/setup.cjs start`.

If it doesn't work: go back to the old commit **and** put the copy of `pb_data` back.

**On PocketHost**

1. Make a backup: `https://<your instance>.pockethost.io/_/` → Settings → Backups. Wait until it is finished.
2. In your folder: `git pull`, then `pockethost link` (is it the right address?),
   `pockethost deploy --restart` and `pockethost restart --remote` (always, also when the deploy doesn't say
   "Restarted."). These need the command line tool 5.0.0-alpha.15 or later: `pockethost --version`.

If it doesn't work: go back to the old commit, deploy it, restart, and restore the backup.

PocketHost upgrades PocketOne on its instances by itself. If the app breaks there, look for a new version here, and open
an issue.

For developers: `node tests/p1.cjs latest` tries the app on the newest PocketOne, in a temporary folder. GitHub does it
every morning ([p1.yml](.github/workflows/p1.yml)). When it passes, put the new version into `P1_VERSION`.
