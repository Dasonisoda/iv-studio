// Sound for a stretch of an edit (issue #60): right-click a clip in Edit, pick a stretch of it, describe an effect or an
// ambience, and Stable Audio 3 makes it on this PC's ComfyUI (sounds.js). When it's done it lands on an audio track at
// that spot, cut to that length. Plain functions here so tests can check them without Electron.
//
//   stretchAround(clip, at)       the stretch the dialog opens with: 5 s around where the person clicked, inside the clip
//   checkStretch(from, to)        the stretch as numbers, or an error a person can read
//   freeAudioTrack(edit, from, to) the first audio track with nothing on it there (A2 and up first, then A1, else a new one)
//   placeSound(edit, media, place) the clip that puts a finished sound there

import { clipEnd, tracksOf, nextTrackId } from './timeline.js'

export const STRETCH = { min: 1, max: 30, start: 5 }
export const STRETCH_KINDS = ['sfx', 'ambience']

const r2 = (n) => Math.round(n * 100) / 100

export function stretchAround(clip, at) {
  const start = clip.start
  const end = clipEnd(clip)
  const len = Math.min(STRETCH.start, end - start)
  const from = Math.max(start, Math.min(at - len / 2, end - len))
  return { from: r2(from), to: r2(from + len) }
}

export function checkStretch(from, to) {
  const a = Number(from)
  const b = Number(to)
  if (!Number.isFinite(a) || !Number.isFinite(b) || a < 0) throw new Error('Give the stretch as two times in seconds.')
  const len = r2(b - a)
  if (len < STRETCH.min) throw new Error(`The stretch needs to be at least ${STRETCH.min} s.`)
  if (len > STRETCH.max) throw new Error(`A sound here can be up to ${STRETCH.max} s. Make a longer one on the Sounds page.`)
  return { from: r2(a), to: r2(b), length: len }
}

const overlaps = (c, from, to) => c.start < to - 1e-3 && clipEnd(c) > from + 1e-3

export function freeAudioTrack(edit, from, to) {
  const tracks = tracksOf(edit)
  const audio = tracks.filter((t) => t.kind === 'audio').sort((a, b) => Number(a.id.slice(1)) - Number(b.id.slice(1)))
  // A1 usually holds the song or the lines, so sounds go on A2 and up first
  const order = [...audio.filter((t) => t.id !== 'A1'), ...audio.filter((t) => t.id === 'A1')]
  const free = order.find((t) => !t.locked && !(edit.clips || []).some((c) => c.track === t.id && overlaps(c, from, to)))
  return free ? free.id : nextTrackId(tracks, 'audio')
}

// place: { at, length, soundId }. An ambience fades in and out; an effect starts on the frame.
export function placeSound(edit, media, { at, length, soundId, kind = 'sfx' }) {
  const len = Math.min(length, media.duration || length)
  const track = freeAudioTrack(edit, at, at + len)
  const soft = kind === 'ambience'
  const clip = { id: `snd${soundId}`, track, media: media.id, start: r2(at), in: 0, out: r2(len), fadeIn: soft ? 0.5 : 0, fadeOut: soft ? 0.5 : 0.05, volume: 1, muted: false }
  return { clip, clips: [...(edit.clips || []).filter((c) => c.id !== clip.id), clip] }
}
