import { useState } from 'react'
import { useStore } from '../store.jsx'
import { useConfirm } from './ui.jsx'

export default function Settings({ ws }) {
  const { state, dispatch, say } = useStore()
  const [name, setName] = useState(ws.name)
  const [description, setDescription] = useState(ws.description)
  const [confirmNode, ask] = useConfirm()

  const save = async (e) => {
    e.preventDefault()
    if (!name.trim()) return
    if (await dispatch({ type: 'updateWorkspace', wsId: ws.id, patch: { name: name.trim(), description: description.trim() } })) say('Workspace saved')
  }

  return (
    <form className="settings" onSubmit={save}>
      <div className="section-head"><h2>Workspace settings</h2></div>
      <div className="field">
        <label>Name</label>
        <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
      </div>
      <div className="field">
        <label>Description</label>
        <textarea className="textarea" value={description} onChange={(e) => setDescription(e.target.value)} />
      </div>
      <div><button className="btn blue" type="submit">Save changes</button></div>

      {ws.ownerId === state.me.id && (
      <div className="danger-zone" style={{ marginTop: 24 }}>
        <div>
          <b>Delete workspace</b>
          <div className="muted" style={{ fontSize: 13 }}>Removes its channels, messages and tasks. Can’t be undone.</div>
        </div>
        <button type="button" className="btn danger sm"
          onClick={async () => (await ask({
            title: `Delete ${ws.name}?`,
            message: 'All its channels, messages and tasks are deleted, and teammates lose access. This can’t be undone.',
            confirmLabel: 'Delete workspace',
          })) && dispatch({ type: 'deleteWorkspace', wsId: ws.id })}>
          Delete
        </button>
      </div>
      )}
      {confirmNode}
    </form>
  )
}
