-- LaunchFrame CRM: who can delete chat messages. Run once in Supabase → SQL Editor, after 0003.
--
-- • The workspace owner can delete any message, any time.
-- • Teammates can delete only their own messages, and only within 5 hours of posting.

drop policy if exists messages_delete on public.messages;
create policy messages_delete on public.messages for delete to authenticated
  using (
    public.member_role(workspace_id) = 'owner'
    or (user_id = auth.uid() and created_at > now() - interval '5 hours')
  );
