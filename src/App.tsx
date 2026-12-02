import { Intro } from './intro/Intro'
import { Menu } from './menu/Menu'
import { Player } from './player/Player'
import { useRoute } from './engine/route'
import { findScenario } from './scenarios'

export default function App() {
  const route = useRoute()
  if (route.path === '') return <Intro />
  const scenario = findScenario(route.path)
  if (scenario) return <Player key={scenario.id} meta={scenario} route={route} />
  return <Menu />
}
