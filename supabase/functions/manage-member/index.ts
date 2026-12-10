// Supabase Edge Function: the owner creates and manages teammate logins.
//
// Teammates sign in with the email + password the owner sets here. The account
// is created already confirmed, so no email is sent. Passwords live only in
// Supabase Auth, hashed. They are never stored or returned anywhere else.
//
// Actions (POST JSON, called with the signed-in owner's session):
//   { action: 'create',  workspaceId, email, password, fullName, perms }
//   { action: 'add',     workspaceId, userId, perms }  existing person → another workspace
//   { action: 'password', userId, password }           set a new password
//   { action: 'remove',  workspaceId, userId }         remove; deletes the login if no workspaces remain
//
// Only owners (main or co-owner) of a workspace may manage its teammates. Owners themselves
// can never be changed or removed through here.

import { createClient } from 'jsr:@supabase/supabase-js@2'

const PERMS = ['manageChannels', 'renameChannels', 'createTasks', 'assignTasks', 'editAllTasks', 'viewTimeline']
// keep only known permission keys, as true/false
const cleanPerms = (p: unknown) =>
  Object.fromEntries(PERMS.map((k) => [k, !!(p && typeof p === 'object' && (p as Record<string, unknown>)[k] === true)]))
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })
const fail = (error: string, status = 400) => json({ error }, status)

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return fail('Method not allowed', 405)

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { autoRefreshToken: false, persistSession: false },
  })

  // Who is calling?
  const jwt = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '')
  if (!jwt) return fail('Not signed in', 401)
  const { data: who, error: whoErr } = await admin.auth.getUser(jwt)
  if (whoErr || !who.user) return fail('Not signed in', 401)
  const callerId = who.user.id

  const body = await req.json().catch(() => ({}))
  // caller is an owner (main or co-owner) of this workspace
  const ownsWorkspace = async (wsId: unknown) => {
    if (typeof wsId !== 'string') return false
    const { data } = await admin.from('workspace_members').select('role').eq('workspace_id', wsId).eq('user_id', callerId).maybeSingle()
    return data?.role === 'owner'
  }
  // workspaces the caller owns (main or co-owner)
  const ownedIds = async () => {
    const { data } = await admin.from('workspace_members').select('workspace_id').eq('user_id', callerId).eq('role', 'owner')
    return (data ?? []).map((r) => r.workspace_id)
  }
  // a teammate (never an owner) of a workspace the caller owns, and not an owner anywhere the caller is
  const ownsTeammate = async (userId: unknown) => {
    if (typeof userId !== 'string' || userId === callerId) return false
    const ids = await ownedIds()
    if (!ids.length) return false
    const { data } = await admin.from('workspace_members').select('role').eq('user_id', userId).in('workspace_id', ids)
    return !!data?.length && data.every((r) => r.role === 'member')
  }
  const checkPassword = (p: unknown) => typeof p === 'string' && p.length >= 8 && p.length <= 72

  switch (body.action) {
    case 'create': {
      const email = String(body.email ?? '').trim().toLowerCase()
      const fullName = String(body.fullName ?? '').trim().slice(0, 80)
      if (!(await ownsWorkspace(body.workspaceId))) return fail('Workspace not found', 404)
      if (!fullName) return fail('Enter their name')
      if (!EMAIL_RE.test(email) || email.length > 254) return fail('Enter a valid email address')
      if (!checkPassword(body.password)) return fail('Password must be 8–72 characters')

      const { data: taken } = await admin.from('profiles').select('id').eq('email', email).maybeSingle()
      if (taken) return fail('That email already has a login', 409)

      const { data: created, error } = await admin.auth.admin.createUser({
        email,
        password: body.password,
        email_confirm: true,
        user_metadata: { full_name: fullName },
      })
      if (error || !created.user) return fail(error?.message ?? 'Could not create the login', 500)

      const { error: memberErr } = await admin
        .from('workspace_members')
        .insert({ workspace_id: body.workspaceId, user_id: created.user.id, role: 'member', perms: cleanPerms(body.perms) })
      if (memberErr) {
        await admin.auth.admin.deleteUser(created.user.id) // don't leave an orphan login
        return fail(memberErr.message, 500)
      }
      return json({ ok: true, userId: created.user.id, email })
    }

    // Founder: can add anyone; an existing co-founder joins as co-founder (the founder chose them).
    // Co-founder: can add people they already work with, always as a teammate (only the founder
    // picks co-founders). Nobody already in the workspace can be added again, so a co-founder is
    // never quietly turned back into a teammate.
    case 'add': {
      if (!(await ownsWorkspace(body.workspaceId))) return fail('Workspace not found', 404)
      if (typeof body.userId !== 'string' || body.userId === callerId) return fail('Teammate not found', 404)
      const [{ data: caller }, { data: target }, { data: already }] = await Promise.all([
        admin.from('profiles').select('is_founder').eq('id', callerId).single(),
        admin.from('profiles').select('id, is_owner, is_founder').eq('id', body.userId).maybeSingle(),
        admin.from('workspace_members').select('role').eq('workspace_id', body.workspaceId).eq('user_id', body.userId).maybeSingle(),
      ])
      if (!target || target.is_founder) return fail('Teammate not found', 404)
      if (already) return fail('They’re already in this workspace', 409)
      const isFounder = caller?.is_founder === true
      if (!isFounder) {
        // must share a workspace with the caller
        const { data: mine } = await admin.from('workspace_members').select('workspace_id').eq('user_id', callerId)
        const ids = (mine ?? []).map((r) => r.workspace_id)
        const { count } = ids.length
          ? await admin.from('workspace_members').select('*', { count: 'exact', head: true }).eq('user_id', body.userId).in('workspace_id', ids)
          : { count: 0 }
        if (!count) return fail('Teammate not found', 404)
      }
      const role = isFounder && target.is_owner ? 'owner' : 'member'
      const { error } = await admin
        .from('workspace_members')
        .insert({ workspace_id: body.workspaceId, user_id: body.userId, role, perms: cleanPerms(body.perms) })
      if (error) return fail(error.message, 500)
      return json({ ok: true, role })
    }

    case 'password': {
      if (!(await ownsTeammate(body.userId))) return fail('Teammate not found', 404)
      if (!checkPassword(body.password)) return fail('Password must be 8–72 characters')
      const { error } = await admin.auth.admin.updateUserById(body.userId, { password: body.password })
      if (error) return fail(error.message, 500)
      return json({ ok: true })
    }

    case 'remove': {
      if (!(await ownsWorkspace(body.workspaceId))) return fail('Workspace not found', 404)
      if (typeof body.userId !== 'string' || body.userId === callerId) return fail('Can’t remove the owner')
      const { data: target } = await admin.from('workspace_members').select('role').eq('workspace_id', body.workspaceId).eq('user_id', body.userId).maybeSingle()
      if (!target) return fail('Teammate not found', 404)
      if (target.role === 'owner') return fail('Owners can’t be removed. The main owner can remove their owner role first.', 403)
      const { error } = await admin.from('workspace_members').delete().eq('workspace_id', body.workspaceId).eq('user_id', body.userId)
      if (error) return fail(error.message, 500)
      const { count } = await admin.from('workspace_members').select('*', { count: 'exact', head: true }).eq('user_id', body.userId)
      let deleted = false
      if (!count) {
        await admin.auth.admin.deleteUser(body.userId)
        deleted = true
      }
      return json({ ok: true, loginDeleted: deleted })
    }

    default:
      return fail('Unknown action')
  }
})
