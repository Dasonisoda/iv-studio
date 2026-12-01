import { useEffect, useState } from 'react'
import Stage from './Stage'
import QuickBar from './AudioQuick'
import TileDelete from './TileDelete'
import { fileUrl, timecode } from './edit/model'
import { groupBy, whenGroup } from './Library'
import Loading from './Loading'
import { media } from '../media'
import { CoverPicker, Poster, Rail, StartPicker } from './PosterRails'
import editBlank from '../assets/pages/edit.webp'
import editFilm from '../assets/pages/projects.webp'
import editShots from '../assets/pages/shots.webp'
import editSite from '../assets/workflows/sizzle.webp'

export { default as EditEditor } from './edit/Editor'

// Edit's "New edit / keep cutting" (Matthew 2026-11-30): Start new (a blank timeline, a film's cut, your shots end to
// end, a promo from a website) and Continue (the newest edits). An edit's cover is the first picture or frame on its
// timeline unless the person picked one.
const EDIT_POSTERS = [
  { id: 'blank', name: 'A blank timeline', sub: 'Drop in shots, songs, lines and titles.', icon: 'clock', art: editBlank },
  { id: 'film', name: "From a film's cut", sub: 'A project from Projects, cut and ready to fine-tune.', icon: 'film', art: editFilm },
  { id: 'shots', name: 'From your shots', sub: 'Pick shots; they go end to end on the timeline.', icon: 'clapper', art: editShots },
  { id: 'site', name: 'A promo from your website', sub: 'A sizzle film made from your site.', icon: 'screen', art: editSite }
]
const len = (s) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`
function EditRails({ list, create, openEdit, go, notify, reload }) {
  const [covering, setCovering] = useState(null)
  const [picking, setPicking] = useState(null) // { kind: 'film' | 'shots', items }
  const recent = (list || []).slice(0, 12)
  const pick = async (kind) => {
    setPicking({ kind, items: null })
    try {
      if (kind === 'film') {
        const films = await window.ivstudio.productions.list()
        setPicking({ kind, items: films.map((p) => ({ id: p.id, name: p.name, art: p.cover ? fileUrl(p.cover) : null, sub: p.editorCut ? "The editor's cut" : p.editId ? 'Its rough cut' : 'Cut it now' })) })
      } else {
        const shots = (await window.ivstudio.projects.list()).filter((p) => p.finals || p.previews)
        setPicking({ kind, items: shots.map((p) => ({ id: p.id, name: p.name, video: p.cover ? media(p.cover) : null })) })
      }
    } catch (err) {
      notify(err.message)
      setPicking(null)
    }
  }
  const startFrom = async (ids) => {
    const kind = picking.kind
    setPicking(null)
    try {
      if (kind === 'film') {
        const p = (await window.ivstudio.productions.list()).find((x) => x.id === ids[0])
        openEdit(p.editId || (await window.ivstudio.productions.roughCut(p.id)).editId)
      } else openEdit((await window.ivstudio.edits.fromShots(ids, 'Untitled edit')).id)
    } catch (err) {
      notify(err.message)
    }
  }
  const start = (k) => (k === 'blank' ? create() : k === 'site' ? go('sizzle') : pick(k))
  return (
    <div className="proj-rails">
      <Rail label="Start new">
        {EDIT_POSTERS.map((k, n) => (
          <Poster key={k.id} n={n} kind="new" art={k.art} icon={k.icon} plus="+ New edit" name={k.name} sub={k.sub} onClick={() => start(k.id)} />
        ))}
      </Rail>
      {recent.length > 0 && (
        <Rail label="Continue">
          {recent.map((e, n) => (
            <Poster
              key={e.id}
              n={n}
              art={e.cover?.kind === 'picture' ? fileUrl(e.cover.path) : !e.cover ? editBlank : null}
              cover={e.cover?.kind === 'picture'}
              video={e.cover?.kind === 'video' ? fileUrl(e.cover.path) : null}
              aspect={e.cover?.picked ? null : e.format}
              plus={`${e.clips} clip${e.clips === 1 ? '' : 's'}${e.exports ? ` · exported ${e.exports === 1 ? 'once' : `${e.exports} times`}` : ''}`}
              name={e.name}
              sub={`${len(e.seconds)} · ${e.format}`}
              onClick={() => openEdit(e.id)}
              onCover={() => setCovering(e)}
            />
          ))}
        </Rail>
      )}
      {covering && (
        <CoverPicker
          name={covering.name}
          picked={covering.coverPicked}
          current={covering.cover?.path}
          load={() => window.ivstudio.edits.coverChoices(covering.id)}
          save={(file) => window.ivstudio.edits.setCover(covering.id, file)}
          empty="The timeline is empty: pick a picture from this PC, or add clips first."
          notify={notify}
          onSaved={reload}
          onClose={() => setCovering(null)}
        />
      )}
      {picking && (
        <StartPicker
          title={picking.kind === 'film' ? "Which film's cut?" : 'Which shots?'}
          items={picking.items}
          many={picking.kind === 'shots'}
          goLabel="Make the edit"
          empty={picking.kind === 'film' ? 'No films yet: start one on Projects.' : 'No shots with takes yet: make one on Create.'}
          onPick={startFrom}
          onClose={() => setPicking(null)}
        />
      )}
    </div>
  )
}

export function EditList({ openEdit, notify, go }) {
  const [list, setList] = useState(null)
  const [q, setQ] = useState('')
  const reload = () => window.ivstudio.edits.list().then(setList)
  useEffect(() => {
    reload()
  }, [])
  async function create() {
    try {
      openEdit((await window.ivstudio.edits.create('Untitled edit')).id)
    } catch (err) {
      notify(err.message)
    }
  }
  const shown = (list || []).filter((e) => !q.trim() || e.name.toLowerCase().includes(q.trim().toLowerCase()))
  const groups = groupBy(shown, (e) => whenGroup(e.updatedAt))
  return (
    <div className="edits shelf-page">
      <Stage effect="snip" art="edit" title="Edit" kicker="Infinite Variance">
        <QuickBar search label="Search edits" placeholder="Search your edits" value={q} onChange={setQ} results=".shelf-bar" found={shown.length} noun="edit" alt={{ label: '+ New edit', onClick: create }} />
      </Stage>
      <EditRails list={list} create={create} openEdit={openEdit} go={go} notify={notify} reload={reload} />
      <p className="lede">
        Cut your shots and sequences together.
        <span className="lede-small dim">A multi-track timeline with trims, fades, titles and sound, played live and exported as one MP4.</span>
      </p>
      <div className="shelf-bar">
        <span className="shelf-count mono">
          {list ? `${list.length} edit${list.length === 1 ? '' : 's'}` : ''}
        </span>
      </div>
      {list === null && <Loading label="Loading your edits" />}
      {list?.length === 0 && (
        <div className="shelf-blank">
          <p>No edits yet. Start one, then drop your shots, songs and lines onto its timeline.</p>
          <button className="btn btn-primary" onClick={create}>
            Start an edit
          </button>
        </div>
      )}
      {list?.length > 0 && shown.length === 0 && <p className="dim">No edits match.</p>}
      {groups.map(([label, items]) => (
        <section key={label} className="shelf-group">
          <h2 className="shelf-group-head mono">
            {label} <span className="dim">{items.length}</span>
          </h2>
          <div className="shelf-grid">
            {items.map((e) => (
              <div key={e.id} className="tile-wrap shelf-item">
                <button className="shelf-tile" onClick={() => openEdit(e.id)}>
                  <span className="shelf-media">
                    {e.cover ? e.cover.kind === 'picture' ? <img src={fileUrl(e.cover.path)} alt="" loading="lazy" /> : <video src={`${fileUrl(e.cover.path)}#t=${(e.cover.at || 0) + 0.3}`} muted preload="metadata" /> : <span className="shelf-empty mono">Empty timeline</span>}
                    <span className="shelf-status mono edit-len">{timecode(e.seconds)}</span>
                    {e.format && <span className="shelf-format mono">{e.format}</span>}
                  </span>
                  <span className="shelf-body">
                    <span className="shelf-name">{e.name}</span>
                    <span className="shelf-meta mono">
                      <span>
                        {e.clips} clip{e.clips === 1 ? '' : 's'} · {e.exports} export{e.exports === 1 ? '' : 's'}
                      </span>
                      <span>{new Date(e.updatedAt).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</span>
                    </span>
                  </span>
                </button>
                <TileDelete name={e.name} keeps="Its media files and exported videos stay on disk." notify={notify} onDelete={async () => (await window.ivstudio.edits.delete(e.id), setList(await window.ivstudio.edits.list()))} />
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  )
}
