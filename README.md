<p align="center"><img src="assets/icon.png" width="96" alt="autopost icon"></p>

<h1 align="center">autopost</h1>

<p align="center">by <a href="https://github.com/hearth-studio">Hearth</a></p>

Scheduled and repeating posts for Discord servers. Set up announcements, reminders and weekly check-ins once, and autopost sends them on time: once, every day, every week, every month, or every few hours. Write the message in a pop-up, pick a role to ping, and pause, edit or test any post whenever you like.

**[Add autopost to your server](https://discord.com/oauth2/authorize?client_id=1580794544793067697)**

Built with discord.js v14 and TypeScript.

## Run it

1. `npm install`
2. Copy the bot token (Developer Portal → Bot → Reset Token), then run `scripts/setup-env.sh` to write `.env`. Or copy `.env.example` to `.env` and fill it in by hand.
3. `npm run deploy` registers commands.
4. `npm run dev` starts the bot with auto-reload.

## Commands

| Command | What it does |
| --- | --- |
| `/post schedule` | Pick a channel, a time (`tomorrow 9am`, `friday 18:00`, `2026-12-31 21:00`), how often to repeat and an optional role to ping, then write the message. |
| `/post edit` | Change a post's message, channel, time, repeat or ping. |
| `/post list` | Every scheduled post with its next send time. |
| `/post pause` · `resume` · `delete` | Manage a post. |
| `/post now` | Send a post right away, for testing. Its schedule stays the same. |
| `/post timezone` | Set the server's default time zone. |
| `/help` | How it works. |

The `/post` commands need **Manage Server** by default. Server admins can change that under Server Settings → Integrations → autopost.

Free tier: 5 scheduled posts per server.

## How scheduling works

- Repeats are counted from the first post time in its time zone, so a 9:00 post stays at 9:00 across daylight saving, and a monthly post on the 31st lands on the last day of shorter months.
- If autopost was offline when a post was due, it sends it once when it's back and skips the rest of what it missed.
- If a post fails 3 times in a row (channel deleted, permissions removed), it's paused and `/post list` shows why.
- Only the role you pick gets pinged. Mentions typed into the message show up but don't notify anyone.

## Data stored

Per post: server, channel, the user who created it, the message text, the ping role, time zone and schedule, and the last error if sending failed. Per server: the default time zone. One-time posts are deleted after they're sent, and everything for a server is deleted when autopost is removed from it.

## Permissions

View Channels and Send Messages. Gateway intents: Guilds only. To ping a role that isn't set as mentionable, autopost also needs Mention @everyone, @here and All Roles (optional).

Invite scopes: `bot applications.commands`, permissions integer `3072`.
