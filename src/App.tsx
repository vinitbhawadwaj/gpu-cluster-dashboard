import { useEffect, useMemo, useRef } from 'react'
import './App.css'
import { Area, AreaChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { create } from 'zustand'
import dayjs from 'dayjs'

type TelemetryPoint = {
  t: number
  gpu_util: number
  mem_util: number
  temp_c: number
  power_w: number
  net_gbps: number
}

type Node = {
  id: string
  rack: string
  row: string
  model: 'H100' | 'H200' | 'GB200'
  status: 'OK' | 'WARN' | 'ALERT'
  last: TelemetryPoint
  history: TelemetryPoint[]
}

type Store = {
  running: boolean
  speed: 1 | 2 | 4
  nodes: Node[]
  selectedId: string
  setSelected: (id: string) => void
  toggle: () => void
  setSpeed: (s: 1 | 2 | 4) => void
  tick: () => void
}

function clamp(n: number, lo: number, hi: number) { return Math.max(lo, Math.min(hi, n)) }
function jitter(n: number, amt: number) { return n + (Math.random() * 2 - 1) * amt }

function nextPoint(prev: TelemetryPoint, base: { util: number; temp: number; power: number; net: number }): TelemetryPoint {
  const gpu = clamp(jitter(prev.gpu_util, 6) * 0.7 + base.util * 0.3, 0, 100)
  const mem = clamp(jitter(prev.mem_util, 5) * 0.7 + (base.util - 8) * 0.3, 0, 100)
  const temp = clamp(jitter(prev.temp_c, 0.8) * 0.8 + (base.temp + gpu * 0.12) * 0.2, 22, 95)
  const power = clamp(jitter(prev.power_w, 18) * 0.75 + (base.power + gpu * 4.2) * 0.25, 150, 3200)
  const net = clamp(jitter(prev.net_gbps, 0.8) * 0.7 + (base.net + gpu * 0.03) * 0.3, 0, 120)
  return { t: Date.now(), gpu_util: gpu, mem_util: mem, temp_c: temp, power_w: power, net_gbps: net }
}

function statusFor(p: TelemetryPoint): Node['status'] {
  if (p.temp_c > 82 || p.power_w > 2800) return 'ALERT'
  if (p.temp_c > 75 || p.gpu_util > 92) return 'WARN'
  return 'OK'
}

function makeNodes(): Node[] {
  const rows = ['A', 'B', 'C']
  const racks = Array.from({ length: 8 }, (_, i) => `R${String(i + 1).padStart(2, '0')}`)
  const models: Node['model'][] = ['H100', 'H200', 'GB200']
  const nodes: Node[] = []
  let idx = 0
  for (const row of rows) {
    for (const rack of racks) {
      const id = `${row}-${rack}`
      const model = models[idx % models.length]
      const base = model === 'GB200'
        ? { util: 72, temp: 34, power: 900, net: 18 }
        : model === 'H200'
          ? { util: 64, temp: 33, power: 820, net: 14 }
          : { util: 58, temp: 32, power: 760, net: 12 }
      const start: TelemetryPoint = { t: Date.now(), gpu_util: base.util, mem_util: base.util - 10, temp_c: base.temp + 8, power_w: base.power + 400, net_gbps: base.net }
      const history = Array.from({ length: 90 }, (_, i) => ({ ...start, t: Date.now() - (90 - i) * 1000 }))
      nodes.push({ id, rack, row, model, status: 'OK', last: history.at(-1)!, history })
      idx++
    }
  }
  return nodes
}

const useStore = create<Store>((set, get) => ({
  running: true,
  speed: 1,
  nodes: makeNodes(),
  selectedId: 'A-R01',
  setSelected: (id) => set({ selectedId: id }),
  toggle: () => set(s => ({ running: !s.running })),
  setSpeed: (speed) => set({ speed }),
  tick: () => {
    const { nodes } = get()
    const next = nodes.map(n => {
      const base = n.model === 'GB200'
        ? { util: 74, temp: 34, power: 920, net: 20 }
        : n.model === 'H200'
          ? { util: 66, temp: 33, power: 840, net: 16 }
          : { util: 60, temp: 32, power: 780, net: 14 }

      // Inject occasional "hot" events
      const hot = Math.random() < 0.015
      const boost = hot ? 22 : 0
      const p = nextPoint(n.last, { util: base.util + boost, temp: base.temp + (hot ? 10 : 0), power: base.power + (hot ? 420 : 0), net: base.net + (hot ? 12 : 0) })
      const h = [...n.history.slice(-119), p]
      return { ...n, last: p, history: h, status: statusFor(p) }
    })
    set({ nodes: next })
  }
}))

function Badge({ s }: { s: Node['status'] }) {
  const cls = s === 'OK' ? 'ok' : s === 'WARN' ? 'warn' : 'alert'
  return <span className={`badge ${cls}`}>{s}</span>
}

function fmt(ts: number) { return dayjs(ts).format('HH:mm:ss') }

export default function App() {
  const running = useStore(s => s.running)
  const speed = useStore(s => s.speed)
  const nodes = useStore(s => s.nodes)
  const selectedId = useStore(s => s.selectedId)
  const setSelected = useStore(s => s.setSelected)
  const toggle = useStore(s => s.toggle)
  const setSpeed = useStore(s => s.setSpeed)
  const tick = useStore(s => s.tick)

  const timer = useRef<number | null>(null)

  useEffect(() => {
    if (!running) return
    const ms = 1000 / speed
    timer.current = window.setInterval(tick, ms)
    return () => { if (timer.current) window.clearInterval(timer.current) }
  }, [running, speed, tick])

  const selected = useMemo(() => nodes.find(n => n.id === selectedId) ?? nodes[0], [nodes, selectedId])

  const summary = useMemo(() => {
    const counts = { OK: 0, WARN: 0, ALERT: 0 }
    nodes.forEach(n => counts[n.status]++)
    return counts
  }, [nodes])

  return (
    <div className="page">
      <header className="topbar">
        <div className="brand">
          <div className="dot" />
          <div>
            <div className="title">GPU Fleet Observability</div>
            <div className="subtitle">Demo: realtime telemetry + alerts + drilldowns</div>
          </div>
        </div>

        <div className="controls">
          <div className="pill">OK {summary.OK}</div>
          <div className="pill warn">WARN {summary.WARN}</div>
          <div className="pill alert">ALERT {summary.ALERT}</div>

          <button className="btn" onClick={toggle}>{running ? 'Pause' : 'Play'}</button>
          <div className="seg">
            {[1, 2, 4].map(v => (
              <button key={v} className={`segBtn ${speed === v ? 'on' : ''}`} onClick={() => setSpeed(v as 1 | 2 | 4)}>{v}x</button>
            ))}
          </div>
        </div>
      </header>

      <main className="grid">
        <section className="panel">
          <div className="panelTitle">Fleet</div>
          <div className="tableWrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Node</th>
                  <th>Model</th>
                  <th>Status</th>
                  <th>GPU%</th>
                  <th>Temp</th>
                  <th>Power</th>
                  <th>Net</th>
                </tr>
              </thead>
              <tbody>
                {nodes.map(n => (
                  <tr key={n.id} className={n.id === selectedId ? 'selected' : ''} onClick={() => setSelected(n.id)}>
                    <td>{n.id}</td>
                    <td>{n.model}</td>
                    <td><Badge s={n.status} /></td>
                    <td>{n.last.gpu_util.toFixed(0)}</td>
                    <td>{n.last.temp_c.toFixed(1)}°C</td>
                    <td>{n.last.power_w.toFixed(0)}W</td>
                    <td>{n.last.net_gbps.toFixed(1)}Gbps</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="panel">
          <div className="panelTitle">Node: {selected.id} <span className="muted">({selected.row}/{selected.rack} • {selected.model})</span></div>

          <div className="kpis">
            <div className="kpi"><div className="k">GPU</div><div className="v">{selected.last.gpu_util.toFixed(0)}%</div></div>
            <div className="kpi"><div className="k">Mem</div><div className="v">{selected.last.mem_util.toFixed(0)}%</div></div>
            <div className="kpi"><div className="k">Temp</div><div className="v">{selected.last.temp_c.toFixed(1)}°C</div></div>
            <div className="kpi"><div className="k">Power</div><div className="v">{selected.last.power_w.toFixed(0)}W</div></div>
            <div className="kpi"><div className="k">Net</div><div className="v">{selected.last.net_gbps.toFixed(1)}Gbps</div></div>
            <div className="kpi"><div className="k">Status</div><div className="v"><Badge s={selected.status} /></div></div>
          </div>

          <div className="charts">
            <div className="chart">
              <div className="chartTitle">GPU Utilization (last 120s)</div>
              <ResponsiveContainer width="100%" height={180}>
                <AreaChart data={selected.history.map(p => ({ ...p, ts: fmt(p.t) }))} margin={{ left: 8, right: 8 }}>
                  <defs>
                    <linearGradient id="g" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#38bdf8" stopOpacity={0.6} />
                      <stop offset="100%" stopColor="#38bdf8" stopOpacity={0.05} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid stroke="#1f2a44" strokeDasharray="3 3" />
                  <XAxis dataKey="ts" hide />
                  <YAxis domain={[0, 100]} tick={{ fill: '#9fb0d0', fontSize: 12 }} />
                  <Tooltip contentStyle={{ background: '#0b1220', border: '1px solid #223055', color: '#e6eefc' }} />
                  <Area type="monotone" dataKey="gpu_util" stroke="#38bdf8" fill="url(#g)" />
                </AreaChart>
              </ResponsiveContainer>
            </div>

            <div className="chart">
              <div className="chartTitle">Thermals & Power</div>
              <ResponsiveContainer width="100%" height={180}>
                <LineChart data={selected.history.map(p => ({ ...p, ts: fmt(p.t) }))} margin={{ left: 8, right: 8 }}>
                  <CartesianGrid stroke="#1f2a44" strokeDasharray="3 3" />
                  <XAxis dataKey="ts" hide />
                  <YAxis yAxisId="l" tick={{ fill: '#9fb0d0', fontSize: 12 }} domain={[20, 95]} />
                  <YAxis yAxisId="r" orientation="right" tick={{ fill: '#9fb0d0', fontSize: 12 }} domain={[0, 3200]} />
                  <Tooltip contentStyle={{ background: '#0b1220', border: '1px solid #223055', color: '#e6eefc' }} />
                  <Line yAxisId="l" type="monotone" dataKey="temp_c" stroke="#fb7185" dot={false} strokeWidth={2} />
                  <Line yAxisId="r" type="monotone" dataKey="power_w" stroke="#fbbf24" dot={false} strokeWidth={2} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="note">
            This is a portfolio demo with synthetic telemetry. The point is UX: drilldowns, alert surfacing, and fleet-level scanning.
          </div>
        </section>
      </main>
    </div>
  )
}
