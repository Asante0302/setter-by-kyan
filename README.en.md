# Setter by Kyan

**A WhatsApp agent that answers your leads and books meetings in your calendar.** Free, open source, self-hosted. The app and the agent speak French.

[Lire en français](README.md)

![A conversation run by the agent](docs/discussion.png)

## What it does

A lead fills in your form and agrees to be contacted. One to three minutes later the agent writes on WhatsApp, asks what bothers them, offers a free slot and books it in your calendar. Anyone who needs a human lands in a call-back list, with the reason.

It also handles Meta and Google lead forms, people who write first, one profile per niche, 0 to 5 follow-ups with attached files, reference documents, a slow start for new numbers, no-shows, statistics per campaign, email alerts, CRM webhooks in and out, and one space per client with your own branding.

## Install it with one line

You need [Claude Code](https://claude.com/claude-code) and [Node.js](https://nodejs.org) 22.13 or later. Paste this in your terminal, or in PowerShell on Windows:

```
claude plugin install setter --marketplace Asante0302/setter-by-kyan; claude "/setter:demarrer"
```

Claude asks the questions one by one, installs the app, fills in your profile, lets you play the lead, then guides you through connecting WhatsApp. Stop whenever you like: it picks up where you left off.

The line is not recognised? Update Claude Code with `claude update`, then try again.

| Skill | What it does |
|---|---|
| `/setter:demarrer` | Questions, install, connections, up to the first message |
| `/setter:essayer` | You play the lead, the agent answers. Nothing to connect, nothing is sent |
| `/setter:regler` | Writes your profiles, tests the agent, reads your numbers |

The skills are written in French. Claude can read and configure; it cannot write to a lead or switch the agent on.

You will need a [Zernio](https://zernio.com) account, the WhatsApp **Business** app, a Google or Outlook calendar and a [Claude API key](https://platform.claude.com/settings/keys). There is no webhook to set up. The machine must stay on; to run it on a server, see [docs/EN-LIGNE.md](docs/EN-LIGNE.md) (French).

Without Claude Code: `npm install`, then `npm start` (or `npm run demo` with fake leads), and open http://127.0.0.1:3000.

## Rules

- Message only people who agreed to it. No bought lists, no cold outreach.
- "Stop" is permanent, enforced in code.
- The agent tells the truth when asked whether it is an AI. In the EU you must tell people they are talking to an AI at the first interaction at the latest: keep the notice in the form, or tick the box that says it in the first message. People who write first are always told.

Full list: [docs/REGLES.md](docs/REGLES.md) (French).

## Status

Version 0.3. The automated tests pass against a fake Zernio. **No real WhatsApp number has been connected yet**, so start with your own phone. The one-line install was tested on Linux only. Coming from 0.1: your data stays, sign in again and reconnect Zernio to use files and ad forms.

## License

[MIT](LICENSE), Kyan Brew-Smith. Credits in [NOTICE.md](NOTICE.md).
