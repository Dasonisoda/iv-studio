// A commercial in Projects (wizard plan W2, src/service/adbrief.js and productions.js): the brief, where it runs,
// the call to action, the ad writer's rules, and the check that an ad says nothing the person didn't. A stand-in writer;
// nothing is filmed or spent. node test/commercial.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { AD_RULES, adBrief, adLogline, adUser, ctaLine, inventedClaims, PLATFORMS } from '../src/service/adbrief.js'
import { Productions } from '../src/service/productions.js'

let n = 0
let failed = 0
async function ok(name, fn) {
  n++
  try {
    await fn()
    console.log(`ok ${name}`)
  } catch (err) {
    failed++
    console.log(`FAIL ${name} - ${err.stack || err.message}`)
  }
}
const KILN = { product: { name: 'Kiln Club', what: 'pottery classes for beginners in Leeds' }, cta: { action: 'visit', words: 'Book a class at', link: 'kilnclub.co.uk' } }

await ok('the brief is tidied: platforms, calls to action, two brand colours, eight photos at most', () => {
  const a = adBrief({ platform: 'nope', cta: { action: 'nope' }, brand: { colors: ['#ff0000', 'red', '#00FF00', '#0000ff'] }, product: { pictures: Array.from({ length: 12 }, (_, i) => `p${i}.jpg`) } })
  assert.equal(a.platform, 'reels')
  assert.equal(a.cta.action, 'visit')
  assert.equal(a.cta.words, 'Find out more at')
  assert.deepEqual(a.brand.colors, ['#ff0000', '#00FF00'])
  assert.equal(a.product.pictures.length, 8)
  assert.equal(PLATFORMS.youtube.aspect, '16:9')
  assert.equal(PLATFORMS.feed.aspect, '1:1')
  assert.equal(adLogline(KILN), 'A commercial for Kiln Club: pottery classes for beginners in Leeds.')
  assert.equal(ctaLine(KILN), 'Book a class at kilnclub.co.uk')
})

await ok('the writer is told the five parts, the call to action word for word, and to invent nothing', () => {
  assert.match(AD_RULES, /the hook .*the moment or the problem, the product in use, the payoff, and the call to action/)
  assert.match(AD_RULES, /Use ONLY the facts the person gave about the product\. Never invent claims, numbers, percentages, prices, discounts/)
  assert.match(AD_RULES, /urgency and scarcity/)
  assert.match(AD_RULES, /The call to action is said exactly in the words given/)
  assert.match(AD_RULES, /No on-screen text, captions, logos or slogans in the beats/)
  const u = adUser({ ad: KILN, targetSeconds: 15 }, 4)
  assert.match(u, /^Product: Kiln Club\nWhat it is, in the person's words: pottery classes for beginners in Leeds\nCall to action, word for word: Book a class at kilnclub\.co\.uk\nWhere it runs: Instagram Reels \(9:16\)\nBeats: exactly 4 in all, for about 15 seconds\.$/)
})

await ok('an ad that says what you never told us is caught; your own words are not', () => {
  const bad = inventedClaims('The best class in town, 50% off today only! Rated 5 stars. Money-back guarantee. Trusted by thousands of potters.', KILN)
  assert.deepEqual(bad.map((c) => c.words), ['50%', '5 stars', '% off', 'best', 'Money-back', 'guarantee', 'Rated', 'Trusted by', 'thousands of', 'today only'])
  assert.deepEqual([...new Set(bad.map((c) => c.what))], ['a number or price', 'an offer', 'a superlative', 'a guarantee', 'proof or praise', 'urgency or scarcity'])
  assert.deepEqual(inventedClaims('Tess lifts her first bowl off the wheel and laughs. Book a class at kilnclub.co.uk', KILN), [])
  // the person's own facts are allowed: they said "free" and "best" themselves
  assert.deepEqual(inventedClaims('The best free tasting in York.', { product: { name: 'Bean', what: 'the best free tasting in York' } }), [])
})

await ok('a commercial is its own kind: its brief sets the shape and the idea; a film has no brief', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iv-ad-'))
  const films = new Productions({ dataDir: dir, studio: () => ({ characters: () => [], listJobs: () => [] }) })
  let p = films.create({ kind: 'ad' })
  assert.equal(p.kind, 'ad')
  assert.equal(p.name, 'Untitled commercial')
  assert.equal(p.aspect, '9:16')
  assert.equal(p.targetSeconds, 15)
  p = films.update(p.id, { ad: { ...KILN, platform: 'youtube' } })
  assert.equal(p.aspect, '16:9', 'YouTube makes it widescreen')
  assert.equal(p.logline, 'A commercial for Kiln Club: pottery classes for beginners in Leeds.')
  p = films.update(p.id, { ad: { brand: { colors: ['#112233'] } } })
  assert.deepEqual(p.ad.brand.colors, ['#112233'])
  assert.equal(p.ad.product.name, 'Kiln Club', 'a brand change keeps the product')
  assert.equal(films.list()[0].kind, 'ad')
  const f = films.create({ name: 'A film' })
  assert.equal(f.kind, 'short')
  assert.throws(() => films.update(f.id, { ad: KILN }), /Only a commercial has a product brief/)
  fs.rmSync(dir, { recursive: true, force: true })
})

await ok('Write it for me: the ad writer gets the brief; a draft with invented claims is asked again, and anything left is shown', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iv-ad-'))
  const films = new Productions({ dataDir: dir, studio: () => ({ characters: () => [], listJobs: () => [], gpuBusy: async () => false }) })
  const asked = []
  const script = (lines) => ({ title: 'X', scenes: [{ place: 'Pottery studio', time: 'DAY', inside: true, looks: 'Brick walls.', beats: lines.map((t) => ({ kind: 'action', action: t, speaker: '', delivery: '', words: '' })) }] })
  let p = films.create({ kind: 'ad' })
  await assert.rejects(films.draftScript(p.id), /Say what you’re selling and what it does first/)
  films.update(p.id, { ad: KILN })
  // first draft: "the best", "50% off"; second: only "the best"
  const drafts = [script(['The best class in town.', 'Half the price: 50% off.', 'Tess laughs.']), script(['The best class in town.', 'Tess lifts her first bowl.', 'Book a class at kilnclub.co.uk'])]
  films.askWriter = async (writer, a) => (asked.push(a), drafts.shift())
  p = await films.draftScript(p.id)
  assert.equal(asked.length, 2)
  assert.equal(asked[0].system, AD_RULES)
  assert.match(asked[0].user, /^Product: Kiln Club/)
  assert.match(asked[1].user, /Your last draft said things the person never told you: "50%" \(a number or price\), "% off" \(an offer\), "best" \(a superlative\)\. Write it again without them\./)
  assert.deepEqual(p.script.claims.map((c) => c.words), ['best'], 'what the writer kept is shown, not hidden')
  assert.equal(p.name, 'Untitled commercial', 'the writer’s title doesn’t rename it')
  // a hand edit is checked again on save
  p = films.setScript(p.id, 'INT. POTTERY STUDIO - DAY\n\nTess lifts her first bowl. Book a class at kilnclub.co.uk\n')
  assert.deepEqual(p.script.claims, [])
  fs.rmSync(dir, { recursive: true, force: true })
})

await ok('the window: Commercial makes one, its own questions and brand kit, and the claims warning', () => {
  const src = fs.readFileSync(new URL('../src/renderer/src/components/Projects.jsx', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
  assert.match(src, /onAd=\{\(\) => \(setChoosing\(false\), create\('ad'\)\)\}/)
  const adIdea = src.slice(src.indexOf('function AdIdea('), src.indexOf('// ---------- 2 · Story ----------'))
  assert.deepEqual([...adIdea.matchAll(/key: '(\w+)'/g)].map((m) => m[1]), ['product', 'cta', 'where', 'long'])
  assert.match(adIdea, /ready: !!name\.trim\(\) && !!what\.trim\(\)/)
  assert.match(src, /The script says things you didn’t tell us:/)
  assert.match(src, /function BrandKit\(/)
  assert.match(src, /aria-label="The end card, as it will look"/)
})

console.log(failed ? `${failed} of ${n} failed` : `${n} of ${n} passed`)
process.exit(failed ? 1 : 0)
