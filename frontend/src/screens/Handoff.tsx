import type { ReactNode } from 'react'
import { PlayCircle } from 'lucide-react'
import { Button, CamStatusLabel, ReviewLabel, ConfidenceValue, SearchInput, Select, Segmented, Tabs, Toggle, Progress, PlateCrop, Mono, StateMessage, Skeleton, MapSlot } from '../ui'

const colours: [string, string, string][] = [
  ['Page · black', '#000000', 'canvas'], ['Surfaces · near black', '#0E0E0E', 'surface'], ['Text · white', '#F5F5F5', 'ink'],
  ['Red · primary, selected tab', '#E5243B', 'accent'], ['Dark red · selected surface', '#2A0B10', 'accent-soft'], ['Grey · borders', '#262626', 'line'],
  ['Grey · secondary text', '#A3A3A3', 'muted'], ['Healthy · white', '#F5F5F5', 'ok'], ['Review · light red', '#FF8A98', 'warn'], ['Error · red', '#FF4D5E', 'err'],
]
const type: [string, string, string][] = [
  ['Display · serif heading', 'font-serif text-[34px] leading-[1.1] font-semibold tracking-[-0.02em]', 'Coimbatore overview'],
  ['Heading · serif', 'font-serif text-[22px] font-semibold tracking-tight', 'Add recordings to test'],
  ['Section · serif', 'font-serif text-[15px] font-semibold', 'Recent observations'],
  ['Body · DM Sans', 'text-sm', 'Search by number plate or Global Vehicle ID.'],
  ['Data · tables', 'text-[13px]', 'Commercial SUV · Corridor Link'],
  ['Caption', 'text-xs text-muted', 'Plate readings, newest first'],
  ['Mono · plates, IDs, timestamps only', 'font-mono text-[13px]', 'TN38AB1234 · GV_000001 · 10:41:21'],
]

function Section({ title, children }: { title: string; children: ReactNode }) {
  return <section className="border-t border-ink pt-3"><h2 className="mb-5 text-[15px] font-semibold text-ink">{title}</h2>{children}</section>
}
const Li = ({ children }: { children: ReactNode }) => <li className="flex gap-2.5"><span className="mt-[9px] h-px w-2 shrink-0 bg-muted" aria-hidden /><span>{children}</span></li>

export default function Handoff({ onReplayIntro, canReplay }: { onReplayIntro: () => void; canReplay: boolean }) {
  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-[1280px] space-y-14 px-4 pt-10 pb-16 lg:px-8">
        <header>
          <p className="text-[13px] text-muted">NETRA · SIH Prototype · Fonts are public stand-ins for Claude's typefaces (Anthropic's serif and Styrene are proprietary)</p>
          <h1 className="mt-1 text-[34px] leading-[1.1] font-semibold tracking-[-0.02em] text-ink">Design system &amp; handoff</h1>
        </header>

        <div className="grid grid-cols-1 gap-14 lg:grid-cols-2">
          <Section title="Colour">
            <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {colours.map(([n, hex, token]) => (
                <li key={hex} className="flex items-center gap-3"><span className="size-8 shrink-0 rounded-[4px] border border-line" style={{ background: hex }} aria-hidden /><span><span className="block text-[13px] text-ink">{n}</span><Mono className="text-xs text-muted">{hex} · {token}</Mono></span></li>
              ))}
            </ul>
            <p className="mt-4 text-xs text-muted">Black background with white text and greys as neutrals; red is the only colour. Red marks primary actions, selection and errors. Because statuses share red and black, each one has its own icon and text label.</p>
          </Section>
          <Section title="Typography · Source Serif 4, DM Sans, JetBrains Mono">
            <ul className="divide-y divide-line">
              {type.map(([n, cls, sample]) => (
                <li key={n} className="flex items-baseline justify-between gap-4 py-2.5 first:pt-0"><span className={`${cls} min-w-0 truncate text-ink`}>{sample}</span><span className="shrink-0 text-xs text-muted">{n}</span></li>
              ))}
            </ul>
          </Section>
        </div>

        <Section title="Components">
          <div className="grid grid-cols-1 gap-10 md:grid-cols-2 xl:grid-cols-3">
            <div className="space-y-3"><p className="text-xs text-muted">Buttons — primary, secondary, ghost, destructive, disabled</p>
              <div className="flex flex-wrap gap-2"><Button variant="primary">Start processing</Button><Button>Secondary</Button><Button variant="ghost">Ghost</Button></div>
              <div className="flex flex-wrap gap-2"><Button variant="danger">Remove</Button><Button variant="primary" disabled>Disabled</Button><Button variant="link">Text link</Button></div>
            </div>
            <div className="space-y-3"><p className="text-xs text-muted">Source and review status (icon + label)</p>
              <div className="flex flex-wrap gap-4"><CamStatusLabel status="live" /><CamStatusLabel status="recorded" /><CamStatusLabel status="simulated" /><CamStatusLabel status="offline" /></div>
              <div className="flex flex-wrap gap-4"><ReviewLabel status="tentative" /><ReviewLabel status="review" /><ReviewLabel status="confirmed" /></div>
            </div>
            <div className="space-y-3"><p className="text-xs text-muted">Confidence values</p>
              <div className="flex flex-wrap items-center gap-6 text-[13px]"><span>0–1 contract: <ConfidenceValue c={{ value: 0.8646, scale: '0-1' }} /></span><span>Unverified: <ConfidenceValue c={{ value: 0.7, scale: 'unverified' }} /></span><span><ConfidenceValue c={{ value: null, scale: '0-1' }} /></span></div>
            </div>
            <div className="space-y-3"><p className="text-xs text-muted">Search and filters</p>
              <SearchInput value="" onChange={() => {}} label="Example search" placeholder="Plate or Global Vehicle ID" />
              <div className="flex flex-wrap gap-2"><Select label="Example" value="a" onChange={() => {}} className="w-36" options={[{ value: 'a', label: 'All cameras' }]} /><Segmented label="Example" value="a" onChange={() => {}} options={[{ value: 'a', label: 'Today' }, { value: 'b', label: '7 days' }]} /></div>
            </div>
            <div className="space-y-3"><p className="text-xs text-muted">Tabs, toggle, progress (determinate / indeterminate)</p>
              <div className="border-b border-line"><Tabs label="Example" value="a" onChange={() => {}} tabs={[{ value: 'a', label: 'Vehicles', count: 4 }, { value: 'b', label: 'Plate readings', count: 3 }]} /></div>
              <Toggle checked onChange={() => {}} label="Detection overlay" />
              <Progress value={62} label="Determinate example" /><Progress value={null} label="Indeterminate example" />
            </div>
            <div className="space-y-3"><p className="text-xs text-muted">Plate crop stand-in · interaction states</p>
              <div className="flex gap-2"><PlateCrop text="TN38AB1234" size="sm" /><PlateCrop text="TN38AB1234" /></div>
              <p className="text-xs leading-relaxed text-muted">Hover: light grey fill. Focus: 2px red outline with 2px offset. Selected: pale red with a red edge. Disabled: 45% opacity.</p>
            </div>
          </div>
        </Section>

        <Section title="Data states">
          <div className="grid grid-cols-1 gap-6 md:grid-cols-2 xl:grid-cols-4">
            <div className="space-y-2 rounded-[6px] border border-line bg-surface p-4"><p className="text-xs text-muted">Loading</p><Skeleton className="h-6 w-16" /><Skeleton className="h-3.5 w-40" /><Skeleton className="h-3.5 w-28" /></div>
            <div className="rounded-[6px] border border-line bg-surface"><StateMessage compact kind="empty" title="No observations yet" body="Readings appear as cameras detect plates." /></div>
            <div className="rounded-[6px] border border-line bg-surface"><StateMessage compact kind="error" title="Search is unavailable" body="The tracking service returned an error." /></div>
            <div className="rounded-[6px] border border-dashed border-line-strong"><StateMessage compact kind="unavailable" title="Not available yet" body="Shown for features that need more data or a backend." /></div>
          </div>
          <p className="mt-3 text-xs text-muted">When <Mono className="text-xs">VITE_DEMO_MODE=true</Mono> is enabled, switch screens between populated, loading, empty, error and offline from the account menu → Demo data state.</p>
        </Section>

        <div className="grid grid-cols-1 gap-14 lg:grid-cols-2">
          <Section title="Opening animation · 1.8 s">
            <ol className="mb-4 space-y-1.5 text-[13px]">
              {[['0–150 ms', 'White layer fades in'], ['150–900 ms', 'Mask travels right → left revealing NETRA; letters settle 28 px right → left'], ['700–1050 ms', '“Traffic Intelligence” fades in'], ['1050–1350 ms', 'Hold'], ['1350–1800 ms', 'Layer fades out; app fades in, rising 8 px']].map(([t, d]) => (
                <li key={t} className="grid grid-cols-[7rem_minmax(0,1fr)] gap-3"><Mono className="text-xs text-muted">{t}</Mono><span className="text-ink">{d}</span></li>
              ))}
            </ol>
            <ul className="mb-5 space-y-1.5 text-[13px] text-muted">
              <Li>“Skip intro” receives focus on start; Esc, Enter and Space also skip.</Li>
              <Li>Plays once per tab session (<Mono className="text-xs">sessionStorage: netra.intro.played</Mono>). Route changes never replay it.</Li>
              <Li>Replay from the account menu. Disabled when reduced motion is on.</Li>
              <Li>prefers-reduced-motion: no intro, the app opens immediately.</Li>
              <Li>The overlay unmounts at 1800 ms, or 180 ms after skipping. Nothing remains on top of the app.</Li>
              <Li>Data loading is shown separately with skeletons; the intro is never used as a loading screen.</Li>
            </ul>
            <Button variant="primary" disabled={!canReplay} onClick={onReplayIntro}><PlayCircle aria-hidden />{canReplay ? 'Play introduction' : 'Reduced motion is on'}</Button>
          </Section>
          <Section title="Data integrity">
            <ul className="space-y-1.5 text-[13px] text-ink">
              <Li>Confidence is formatted only from the scale documented for its source. Video Lab: 0–1, so 0.8646 shows as 86.46%.</Li>
              <Li>The ANPR stream and re-identification scores have no documented scale. They are shown exactly as received (e.g. <Mono className="text-xs">0.7</Mono>, <Mono className="text-xs">92.1</Mono>) with a “scale unverified” flag. <span className="font-medium">Verify with the API contract before converting.</span></Li>
              <Li>Low readings are never replaced with more plausible values.</Li>
              <Li>OCR confidence and human review status are separate fields. The old “Verified” label (implied registry checks) is mapped to Tentative.</Li>
              <Li>No registry verification, government affiliation, live connection or speed measurement is shown.</Li>
              <Li>Real API mode is the default; demonstration fixtures are isolated in <Mono className="text-xs">demoFixtures.ts</Mono> and never activate automatically on API failure.</Li>
            </ul>
          </Section>
        </div>

        <Section title="Interface motion">
          <div className="grid grid-cols-1 gap-x-10 gap-y-2 text-[13px] md:grid-cols-2">
            {[
              ['Page and sub-view change', 'Fade in, rising 6 px · 320 ms'],
              ['Drawers', 'Slide in from the right 24 px with fade · 260 ms; backdrop fades'],
              ['Menus', 'Drop 4 px and scale from 98% · 160 ms'],
              ['Navigation and tab underline', 'Grows from the centre · 280 ms'],
              ['Lists, tables, stat strip', 'Staggered fade-up, 50 ms apart, capped at 350 ms'],
              ['Figures', 'Count up from the previous value · 700 ms, ease-out'],
              ['Trend chart', 'Lines reveal left to right · 900 ms'],
              ['Bars and class mix', 'Grow from the left, staggered · 600 ms'],
              ['Camera switch', 'Frame crossfades · 260 ms'],
              ['Cards and timeline stops', 'Lift 2 px on hover'],
            ].map(([k, d]) => <div key={k} className="grid grid-cols-[13rem_minmax(0,1fr)] gap-3 border-b border-line py-2"><span className="text-ink">{k}</span><span className="text-muted">{d}</span></div>)}
          </div>
          <p className="mt-3 text-xs text-muted">All easing is ease-out with no bounce. Animations end with no leftover transform, so fixed drawers are never trapped. With reduced motion on, everything appears instantly and numbers show their final value.</p>
        </Section>

        <Section title="Map integration boundary">
          <div className="grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,1fr)_440px]">
            <ul className="space-y-1.5 text-[13px] text-ink">
              <Li>Every map surface is a <Mono className="text-xs">MapSlot</Mono> with <Mono className="text-xs">data-integration="existing-maplibre-map"</Mono>: Overview, Monitor (map view), Investigate workspace and Analytics density.</Li>
              <Li>Mount the existing MapLibre GL JS component there unchanged: OpenFreeMap Liberty and its other style options, Coimbatore centre, camera coordinates, markers, labels, popups, routes and trajectory behaviour.</Li>
              <Li>Keep its zoom, compass, 3D, geolocate, fullscreen and style controls, and its attribution. Surrounding UI never overlays the right-hand control column.</Li>
              <Li>Inputs the layout passes in: selected camera ID (Monitor), selected Global Vehicle ID and sighting index (Investigate), Heatmap mode (Analytics). The map renders them with its existing layers.</Li>
              <Li>Slots are flex children with <Mono className="text-xs">min-height: 0</Mono>. Call <Mono className="text-xs">map.resize()</Mono> when drawers open or close.</Li>
              <Li>This slot mounts the preserved <Mono className="text-xs">MapLibreTrackingMap</Mono> component directly with OpenFreeMap Liberty/Bright/Positron styles and disabled unverified corridor predictions.</Li>
            </ul>
            <MapSlot className="h-64 rounded-[6px] border border-line" />
          </div>
        </Section>

        <Section title="Responsive layouts">
          <div className="grid grid-cols-1 gap-6 text-[13px] md:grid-cols-2 xl:grid-cols-4">
            {[
              ['Wide · 1800 px+', 'Wider inspectors (400–440 px) and taller maps. Content max width 1680 px.'],
              ['Desktop · 1440 px', 'Full horizontal navigation with data-source indicator. Overview map beside a 340 px activity column.'],
              ['Tablet · 1024 px', 'Navigation stays horizontal; the data-source text hides. Drawers overlay instead of docking. Overview activity moves below the map.'],
              ['Below 1024 px', 'Navigation collapses into a labelled menu. Workspaces stack: map or video first, then panels. Tables scroll inside their containers.'],
            ].map(([k, d]) => <div key={k}><p className="font-medium text-ink">{k}</p><p className="mt-1 leading-relaxed text-muted">{d}</p></div>)}
          </div>
        </Section>
      </div>
    </div>
  )
}
