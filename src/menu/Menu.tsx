import { CinematicEffects } from '../engine/CinematicEffects'
import { navigate } from '../engine/route'
import { Stage } from '../engine/Stage'
import { Backdrop } from '../engine/universe/Backdrop'
import { groups, scenarios } from '../scenarios'

export function Menu() {
  return (
    <>
      <Stage interactive={false}>
        <Backdrop />
        <CinematicEffects bloom={1} />
      </Stage>

      <main className="menu-in relative min-h-dvh overflow-y-auto px-4 py-10 sm:px-8 sm:py-16">
        <h1 className="mx-auto max-w-6xl text-3xl font-light tracking-tight text-white sm:text-5xl">How does it end?</h1>

        <div className="mx-auto mt-10 grid max-w-6xl gap-8 sm:mt-14 md:grid-cols-2 xl:grid-cols-4">
          {groups.map((group) => (
            <section key={group.id}>
              <h2 className="text-[11px] font-medium tracking-[0.18em] text-white/45 uppercase">{group.title}</h2>
              <ul className="mt-3 flex flex-col gap-2">
                {scenarios
                  .filter((s) => s.group === group.id)
                  .map((s) => (
                    <li key={s.id}>
                      <button
                        onClick={() => navigate(s.id)}
                        className="group w-full rounded-2xl bg-white/[0.04] p-4 text-left ring-1 ring-white/10 backdrop-blur-sm transition hover:bg-white/[0.09] hover:ring-white/25 focus-visible:outline-2 focus-visible:outline-white/60"
                      >
                        <span className="flex items-baseline gap-3">
                          <span className="text-xs tabular-nums text-white/35">{String(s.number).padStart(2, '0')}</span>
                          <span className="text-lg text-white">{s.title}</span>
                        </span>
                        <span className="mt-1 block pl-8 text-sm leading-snug text-white/55 group-hover:text-white/75">{s.line}</span>
                      </button>
                    </li>
                  ))}
              </ul>
            </section>
          ))}
        </div>
      </main>
    </>
  )
}
