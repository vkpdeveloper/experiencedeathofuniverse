import { useEffect, useRef } from 'react'
import { navigate } from '../engine/route'
import { scenarios, type ScenarioMeta } from '../scenarios'

/** A looping preview of the ending itself. Only plays while on screen. */
function Tile({ scenario }: { scenario: ScenarioMeta }) {
  const video = useRef<HTMLVideoElement>(null)

  useEffect(() => {
    const el = video.current
    if (!el) return
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) void el.play().catch(() => {})
      else el.pause()
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  return (
    <button
      onClick={() => navigate(scenario.id)}
      className="group relative aspect-[3/4] overflow-hidden bg-black text-left focus-visible:z-10 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-white/70 md:aspect-auto"
    >
      <video
        ref={video}
        src={`/previews/${scenario.id}.mp4`}
        poster={`/previews/${scenario.id}.jpg`}
        muted
        loop
        playsInline
        preload="metadata"
        className="absolute inset-0 size-full object-cover transition duration-700 group-hover:scale-105"
      />
      <span className="absolute inset-x-0 bottom-0 h-1/3 bg-gradient-to-t from-black/80 to-transparent" />
      <span className="absolute bottom-3 left-3 text-base font-light text-white text-shadow-md sm:bottom-4 sm:left-4 sm:text-lg">
        {scenario.title}
      </span>
    </button>
  )
}

export function Menu() {
  return (
    <main className="menu-in grid min-h-dvh grid-cols-2 gap-px bg-white/10 md:h-dvh md:grid-cols-4 md:grid-rows-3">
      {scenarios.map((s) => (
        <Tile key={s.id} scenario={s} />
      ))}
    </main>
  )
}
