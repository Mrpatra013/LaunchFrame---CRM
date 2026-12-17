# LaunchFrame CRM — private agency dashboard

Workspaces, teammates with roles and permissions, channels for chat, and tasks with a timeline. Private: one owner, and teammate logins that only the owner creates. Backed by Supabase (auth, Postgres with Row Level Security, realtime, one edge function).

## How access works

- **No public sign-up.** It's hidden in the app and switched off in Supabase (Authentication → Sign In / Providers → "Allow new users to sign up" = off).
- **Owner:** the first account created in the project is the owner automatically (`profiles.is_owner`). Only the owner can create workspaces and teammate logins.
- **Teammates:** in a workspace's *Members* tab the owner clicks **Add teammate** and fills in name, email, password and their permissions. The login is created in Supabase Auth by the `manage-member` edge function. The password is shown once to copy and send, and is stored hashed only, so it can't be read back. The owner can set a new one at any time.
- Teammates sign in with **email + password** and only see the workspaces they've been added to. Their account is created already confirmed, so no email is sent to them.
- **Remember me** on the sign-in page keeps you signed in on that device. Untick it and the session ends when the browser closes.
- Removing a teammate from their last workspace also deletes their login.

## Setup (already done for the current project)

1. Supabase project → SQL Editor: run [`0001_init.sql`](supabase/migrations/0001_init.sql), [`0002_private_team.sql`](supabase/migrations/0002_private_team.sql), [`0003_member_perms.sql`](supabase/migrations/0003_member_perms.sql), [`0004_message_delete.sql`](supabase/migrations/0004_message_delete.sql), [`0005_message_reads.sql`](supabase/migrations/0005_message_reads.sql), [`0006_rename_channels.sql`](supabase/migrations/0006_rename_channels.sql), [`0007_tasks_view_only.sql`](supabase/migrations/0007_tasks_view_only.sql), [`0008_message_reactions.sql`](supabase/migrations/0008_message_reactions.sql), then [`0009_co_owners.sql`](supabase/migrations/0009_co_owners.sql), [`0010_cofounder_view.sql`](supabase/migrations/0010_cofounder_view.sql), [`0011_direct_messages.sql`](supabase/migrations/0011_direct_messages.sql), [`0012_start_task.sql`](supabase/migrations/0012_start_task.sql), [`0013_notifications.sql`](supabase/migrations/0013_notifications.sql), then [`0014_push_notifications.sql`](supabase/migrations/0014_push_notifications.sql), then [`0015_instant_away.sql`](supabase/migrations/0015_instant_away.sql), [`0016_edit_messages.sql`](supabase/migrations/0016_edit_messages.sql), [`0017_push_retry.sql`](supabase/migrations/0017_push_retry.sql), [`0018_message_replies.sql`](supabase/migrations/0018_message_replies.sql), then [`0019_dm_per_workspace.sql`](supabase/migrations/0019_dm_per_workspace.sql), then [`0020_schedule.sql`](supabase/migrations/0020_schedule.sql), then [`0021_meetings.sql`](supabase/migrations/0021_meetings.sql), then [`0022_clients.sql`](supabase/migrations/0022_clients.sql), then [`0023_expenses.sql`](supabase/migrations/0023_expenses.sql), then [`0024_client_portal.sql`](supabase/migrations/0024_client_portal.sql), then [`0025_credentials.sql`](supabase/migrations/0025_credentials.sql).
2. Edge Functions → Deploy a new function → via editor: name `manage-member`, paste [`supabase/functions/manage-member/index.ts`](supabase/functions/manage-member/index.ts), then click Deploy.
3. Authentication → Sign In / Providers: turn **off** "Allow new users to sign up" and "Confirm email".
4. Authentication → Users → **Add user → Create new user**: your email + password, with "Auto Confirm User" ticked. This first account becomes the owner.
5. `agency-hub/.env.local`:
   ```
   VITE_SUPABASE_URL=https://xxxx.supabase.co
   VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
   ```
6. `npm install && npm run dev`, then open http://localhost:5180.

## Online status

- **Dots:** every avatar has a green (online, app open) or grey (offline) dot, using Realtime presence. Hover for "Last seen 12 min ago"; Members and Inbox show it as text too.
- **Away for notifications:** the moment the app is closed or switched away from it calls `go_away()`; while on screen it calls `heartbeat()` every 20 s. No signal for 90 s (app killed, no network) also counts as offline.

## Phone push notifications

- The bell in the sidebar footer opens **Phone notifications** → "Turn on for this device". Each person turns it on once on every phone or computer they use.
- **iPhone:** works only after Safari → Share → **Add to Home Screen** (iOS 16.4+), then opening LaunchFrame from that icon. **Android:** works in Chrome directly.
- Who gets a ping, only when they're offline:
  - channel message: everyone else who can read the channel
  - private message: the recipient
  - task assigned: the new assignee (not when you assign yourself)
- Every message pings (no limit). The phone keeps one notification per conversation, updated to the newest message, so the lock screen doesn't fill up. (`notification_log` from 0013 is no longer used.)
- No lost pings when a phone loses internet: pings for someone who still looks online wait in `push_pending`, and a database timer (pg_cron, every minute) sends them if that person went quiet without checking back in. A phone with no internet gets its pings when it reconnects (held for 24 h). iPhones keep only the newest one, so each ping also carries the other conversations that got new messages since the person was last in the app.

## Replies and Inbox

- ⋮ → Reply on any message (channels and Inbox) quotes it above your message, like WhatsApp. Tap the quote to jump to the original. Replies must stay in the same channel or conversation (checked by the database, 0018). If the original is deleted, the quote disappears.
- Each workspace is a private space. Its Inbox lists only that workspace's members and only the private messages sent in that workspace (`direct_messages.workspace_id`, 0019). Talking to the same person in another workspace is a separate conversation there. Messages from before 0019 were filed under the oldest workspace the two people share.

## @mentions (channels)

- Type `@` in a channel to pick someone who can see that channel (arrows + Enter/Tab, or click). Mentions are plain text (`@Ranit`) and are highlighted in messages; mentions of you stand out. A mentioned person's phone ping reads "Sahil mentioned you in #general". Helpers: `MessageText`, `mentionAtCursor`, `mentionRegex` in `src/components/ui.jsx`; `mentions()` in the notify function.

## Editing messages

- Anyone can edit their own messages (channels and Inbox) for 15 minutes after sending: ⋮ → Edit. Edited messages show "edited". Edits don't send notifications. The time limit is checked on the server (`edit_message` / `edit_dm` in 0016).
- Database triggers call the `notify` Edge Function through `pg_net` with just the row id (`0013_notifications.sql`). Deploy it with **Verify JWT off**. No email is sent (removed); the old `GMAIL_APP_PASSWORD` secret isn't used and can be deleted.
- Tapping a notification opens the app. Signing out removes that device, so the next person on it doesn't get your pings.
- How it works: the app is installable (`public/manifest.webmanifest`, icons, `public/sw.js` shows the notifications). Devices are saved with `save_push_subscription()` into `push_subscriptions` (server-only table). The `notify` function sends the pings with its own Web Push code (`supabase/functions/notify/webpush.ts`, standard encryption + VAPID, no outside library). The app's push keys are created automatically on first use and kept in `push_config`, which only the server can read.

## Start button (task workflow)

- When a task is in **To do**, its assigned teammate sees a small blue **▶ GO** pill at the top-right of the card, in the list and in the task dialog. Nobody else gets it, the founder included.
- Go moves the task to **In progress** and records the time (shown as "Started 16:28" on the card and "Started … by …" in the dialog). It works even for teammates whose tasks are otherwise view only.
- The founder then moves it to **Review** after the work is submitted, then **Done**. Moving a task back to To do clears the start time.
- The database enforces it: `start_task()` only works for the assignee, and the start time can't be edited by hand.

## Inbox (private messages)

- The **Inbox** tab, next to Channels, holds one-to-one conversations with anyone you share a workspace with.
- A conversation is readable **only by its two people**. The Founder and co-founders can't see other people's chats; the database enforces this (`direct_messages` row-level security), not just the screen.
- Red unread counts on the tab and each person, a "new messages" divider, ✓ sent / blue ✓✓ seen, emoji, and Delete for your own messages within 5 hours.
- On iPhone it works like WhatsApp: the list first, then the chat full screen with a back arrow.

## Founder and co-founders

- You are the **Founder** (`profiles.is_founder`, the first account). You're the protected main owner of each one (`workspaces.owner_id`), and only you can delete it.
- Tap a teammate's name in Members to open their dialog: permission switches, **★ Make co-founder**, **New password** and **Remove**. Only the Founder sees Make / Remove co-founder.
- Co-founders see the same app as you (Co-founder dashboard, + New workspace, the full team list). A workspace a co-founder creates still belongs to you (`owner_id`), with them as its co-founder.
- **Co-founders** (`workspace_members.role = 'owner'`) get every permission in that workspace: settings, channels, tasks, adding teammates, editing their permissions, new passwords and removing them. They can't change co-founders, remove the Founder or delete the workspace.
- Tags next to names: **FOUNDER** (solid blue) and **CO-FOUNDER** (light blue), in Members and chat.

## Permissions (no roles)

You're the owner and can do everything. Each teammate has their **own** permissions in each workspace. You pick them with switches when you add the teammate, and change them any time by clicking the teammate's name in *Members*. They're **enforced in the database** by Row Level Security, so a teammate can't give themselves more.

| Permission | What it unlocks |
|---|---|
| Create tasks | add tasks (assigned to nobody or themselves) |
| Assign tasks to others | pick any member as assignee |
| Edit any task & change status | edit, delete and move (change status of) tasks. Without it, every task is view only for them, including ones assigned to them or that they created |
| See everyone's tasks & timeline | without it they only see tasks assigned to or created by them |
| Create & edit channels | create, rename and delete channels, see private channels |
| Rename channels | rename channels they can see (nothing else) |

Only you can add, edit or remove teammates. A new teammate starts with *Create tasks* and *See everyone's tasks & timeline* switched on.

**Chat messages:** hover a message and click **⋮** for **Info** and **Delete**.
- **Delete:** you can delete any message, any time. Teammates can delete only their own messages, and only within 5 hours of sending. This is enforced in the database too.
- **Info:** shows who has seen the message (with the time they first saw it) and who hasn't yet. Teammates can see Info for their own messages; you can see it for any message.
- **Reactions:** hover a message (or tap ☺ on a phone) to react with 👍 ❤️ 😂 😮 😢 🙏, or ＋ for more. One reaction per person per message; tap your reaction again to remove it. Hover a reaction to see who reacted.
- **Ticks** on your own messages: ✓ sent, grey ✓✓ seen by some, blue ✓✓ seen by everyone in the channel. Channels with unread messages show a red count (also on the Channels tab), and an open channel shows a red **N new messages** divider above the first message you hadn't seen.

## Project layout

- `src/store.jsx`: all data access (Supabase queries, realtime, actions)
- `src/lib/supabase.js`: client and "remember me" storage
- `src/components/`: screens (Login, Overview, Channels, Tasks, Timeline, Members, Settings)
- `supabase/migrations/`: database schema and security rules
- `supabase/functions/manage-member/`: creates / updates / deletes teammate logins (owner only)

Palette: electric blue `#1f37f0`, cream `#f1ead9`, paper `#fbf8f1`, ink `#0d0d16`. Fonts: Anton, Inter Tight, JetBrains Mono.

## Schedule (calendar)

- **Schedule** sits in the left menu above the workspaces. It is a calendar with Month, Week and Day views (phones open on Day). Click an empty slot or day to make an event; click an event to open it.
- An event has a title, start and end (or all day), guests, a place or meeting link, notes and a colour. It is private: only the person who made it and the guests they invited can see it (`events`, `event_guests`, 0020). Guests can be anyone you share a workspace with.
- Only the person who made an event can change or delete it. Guests answer Yes / Maybe / No (`set_rsvp`). Unanswered invites are outlined and declined ones are faded.
- Phone pings: a guest gets one when invited (`invite`), and everyone going gets one 10 minutes before a timed event (pg_cron job `event-reminders` → notify `reminders`). Moving an event sends the reminder again for the new time.

## Meetings (voice & video calls)

Under **Plan → Meetings**. Calls are carried by [LiveKit Cloud](https://livekit.io) (free plan: 5,000 call minutes a month, counted per person).

- Only the Founder and co-founders can start a meeting, add people and end it for everyone; teammates can answer, decline, join and leave (`meetings`, `meeting_members`, 0021; every change goes through database functions).
- Everyone added is rung: a full-screen call card with a ringtone in the app, and a call ping on their phone every 5 seconds until they answer or decline, then "Missed call" after 45 seconds (`notify`, type `ring`). Tapping the ping opens Meetings.
- In a call: camera, mute, screen share (computer), add people, minimise to a small bar, leave, or end for all. The app checks in every 20 s; a minute sweep (`meeting-sweep` cron) marks people who vanished as left and ends empty meetings.
- The `livekit-token` Edge Function gives a pass to the call room only to people who joined the meeting.

Setup: create a LiveKit Cloud project, then in Supabase → Edge Functions → Secrets add `LIVEKIT_URL` (`wss://…livekit.cloud`), `LIVEKIT_API_KEY` and `LIVEKIT_API_SECRET`.

## Finance (AI invoices and tracker)

**Finance** sits at the top of the left menu, above Plan: **Invoices** (one page: AI invoice writer, summary cards, filters, invoice list with details, clients; the business profile opens from the sliders button) and **Tracker**. Only the Founder and co-founders see it; the database refuses everyone else (`clients`, `invoices`, `business_profile` in 0022, `expenses` in 0023). All founders share one set of data.

**Tracker** (`src/components/Finance.jsx`, maths in `src/lib/finance.js`):
- **MRR** for a month = paid invoices whose paid date falls in that month, counted without tax (total − tax).
- **Expenses** are added by hand: salaries, subscriptions, marketing, office & rent, freelancers, other. One-off expenses count in their month; recurring ones count every month from their start month until their end month (or for good).
- **Profit** = MRR − expenses for the month, with margin. The growth chart shows 12 months of revenue, expenses and profit; click a month to look at it. Only the business profile's currency is counted.

- **Write an invoice with AI:** describe it in plain words ("3 logo designs for Acme at ₹5,000, due in 15 days"). The `ai-invoice` Edge Function asks Google Gemini for a draft and matches saved clients. Nothing is saved until you check it in the editor and press Save.
- **Editor:** bill-to (pick a saved client or type a new one and tick "Save to my clients"), line items, dates, currency, tax %, discount, notes. Totals update as you type; the database works them out again on save, so they can't be wrong.
- **Status:** Draft → Save & issue (unpaid) → Mark paid. An unpaid invoice past its due date shows as Overdue. Numbers count up per year: `PREFIX-2026-0001`.
- **Preview / Download PDF:** an A4 invoice in the CRM's colours. Download PDF opens the print dialog; choose "Save as PDF". Only the invoice is printed.
- **Business profile:** name, address, GSTIN, bank/UPI details, logo, stamp and signature, default currency, tax and number prefix. Each invoice keeps a copy of these details, so changing the profile never changes old invoices.

Setup: get a free API key at [Google AI Studio](https://aistudio.google.com/apikey), then in Supabase → Edge Functions → Secrets add `GEMINI_API_KEY` (optional: `GEMINI_MODEL`; otherwise the function asks Google for the newest stable Gemini Flash model the key can use, since Google retires old model names). Deploy `supabase/functions/ai-invoice`.

## Clients and the client portal

**Clients** sits at the top of the left menu (founders only). **Add client** saves the same details an invoice uses (name, company, email, phone, address, GSTIN, note) plus a **login email and password**. The client list is shared with Invoices: a client added on either page shows up on both.

Adding a client (Edge Function `manage-member`, action `createClient`):
- creates their login, already confirmed, so no email is sent. The password is shown **once** to pass on, and is kept only hashed in Supabase Auth. **Reset password** sets a new one.
- creates their own workspace, named after the company, with the Founder and you as founders and two fixed channels: **Work** (client, founders and the teammates you add) and **Founders** (client and founders only). These can't be renamed or deleted.

A client who signs in sees only their workspace, with five tabs: **Work · Founders · Tasks · Deliverables · Invoices**. No other channels, no Inbox (they can't send or receive private messages), no Schedule, Meetings or Finance.

Tasks in a client workspace: **To do → In progress → Review / Revisions → Delivered**.
- The client can add To do tasks; they arrive unassigned and a founder picks the teammate.
- The teammate starts the task (In progress) and shares the video link in Work.
- Only founders move a task to Review or Delivered (the database refuses teammates, migration 0024).
- In Review the client presses **Approve** (→ Delivered) or **Revisions** (→ back to In progress, and their note is posted in Work).
- **Deliverables** lists delivered tasks by month (`tasks.done_at`).
- **Invoices** shows the client their issued invoices (never drafts) and what's due.

Card menu on the Clients page: Edit details, New invoice, Give login, Reset password, Remove login and **Remove client**.
- **Remove login** deletes their login **and their workspace** (Work and Founders chats, tasks, deliverables). Their details and invoices stay, and you can give them a new login later.
- **Remove client** deletes their login, their workspace, **all their invoices** (which also leave the Tracker's revenue) and their details. You type their name to confirm.
- Deleting a client from the Invoices page also deletes their invoices.

## Credentials (founders only)

**Credentials** in the left menu stores the logins for the websites and apps the agency uses: name, website link, category, username, email, password and notes. Founders add them by hand and can see, copy, edit and delete them; teammates and clients never see the page or the data.

- **Passwords are encrypted.** They're kept in Supabase Vault, not in the `credentials` table, and leave the database only when a founder presses show (👁) or copy (`reveal_credential`). A shown password hides itself again after 30 seconds.
- Every change goes through database functions that check you're a founder (`save_credential`, `delete_credential`); nothing else can write to the table (migration 0025).
- Editing a credential fills in its saved password so you can see or change it. **Generate** makes a strong 16-character password.
- Deleting a credential also deletes its encrypted password, and can't be undone.
- Search covers name, link, username, email and notes; category chips filter the list.

