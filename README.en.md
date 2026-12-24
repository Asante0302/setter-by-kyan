# Setter by Kyan

**A WhatsApp agent that answers your leads and books meetings in your calendar.** Free, open source, self-hosted. The app and the agent speak French.

[Lire en français](README.md)

![A conversation run by the agent](docs/discussion.png)

## What it does

A lead fills in your form and agrees to be contacted. One to three minutes later the agent writes on WhatsApp, asks one question, offers a free slot and books it in your calendar. Anyone who needs a human lands in a call-back list, with the reason.

It also handles Meta and Google lead forms, people who write first, one profile per niche, 0 to 5 follow-ups with attached files, reference documents, a slow start for new numbers, no-shows, statistics per campaign, email alerts, CRM webhooks in and out, and one space per client with your own branding.

You can tune it from [Claude Code](https://claude.com/claude-code) through the built-in MCP server. Two skills ship in `.claude/skills` (French). Claude can read and configure; it cannot write to a lead or switch the agent on.

## Try it with nothing connected

You need [Node.js](https://nodejs.org) 22.13 or later.

```
npm install
npm run demo
```

Open http://127.0.0.1:3000 and sign in. The leads, WhatsApp and the AI are all fake.

## Run it for real

```
npm install
npm start
```

Then follow the 7 steps on screen: connect [Zernio](https://zernio.com) in one click, choose your WhatsApp number and calendar, describe your company, paste a [Claude API key](https://platform.claude.com/settings/keys), test the agent, submit the message templates to WhatsApp, share your form. There is no webhook to set up.

The machine must stay on. To run it on a server, see [docs/EN-LIGNE.md](docs/EN-LIGNE.md) (French).

## Rules

- Message only people who agreed to it. No bought lists, no cold outreach.
- "Stop" is permanent, enforced in code.
- The agent tells the truth when asked whether it is an AI. In the EU you must tell people they are talking to an AI at the first interaction at the latest: keep the notice in the form, or tick the box that says it in the first message. People who write first are always told.

Full list: [docs/REGLES.md](docs/REGLES.md) (French).

## Status

Version 0.2. The automated tests pass against a fake Zernio. **No real WhatsApp number has been connected yet**, so start with your own phone. Coming from 0.1: your data stays, sign in again and reconnect Zernio to use files and ad forms.

## License

[MIT](LICENSE), Kyan Brew-Smith. Credits in [NOTICE.md](NOTICE.md).
