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

1. Supabase project → SQL Editor: run [`0001_init.sql`](supabase/migrations/0001_init.sql), [`0002_private_team.sql`](supabase/migrations/0002_private_team.sql), [`0003_member_perms.sql`](supabase/migrations/0003_member_perms.sql), [`0004_message_delete.sql`](supabase/migrations/0004_message_delete.sql), [`0005_message_reads.sql`](supabase/migrations/0005_message_reads.sql), [`0006_rename_channels.sql`](supabase/migrations/0006_rename_channels.sql), [`0007_tasks_view_only.sql`](supabase/migrations/0007_tasks_view_only.sql), [`0008_message_reactions.sql`](supabase/migrations/0008_message_reactions.sql), then [`0009_co_owners.sql`](supabase/migrations/0009_co_owners.sql).
2. Edge Functions → Deploy a new function → via editor: name `manage-member`, paste [`supabase/functions/manage-member/index.ts`](supabase/functions/manage-member/index.ts), then click Deploy.
3. Authentication → Sign In / Providers: turn **off** "Allow new users to sign up" and "Confirm email".
4. Authentication → Users → **Add user → Create new user**: your email + password, with "Auto Confirm User" ticked. This first account becomes the owner.
5. `agency-hub/.env.local`:
   ```
   VITE_SUPABASE_URL=https://xxxx.supabase.co
   VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
   ```
6. `npm install && npm run dev`, then open http://localhost:5180.

## Owners and co-owners

- Whoever creates a workspace is its **main owner**. Nobody can remove or demote the main owner, and only they can delete the workspace.
- The main owner can click **Make owner** on any teammate in Members (and **Remove owner** to undo it).
- Co-owners get the Owner tag and every permission in that workspace: settings, channels, tasks, adding teammates, editing their permissions, new passwords and removing them. They can't change or remove other owners.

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
