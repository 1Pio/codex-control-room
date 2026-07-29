import { useFrame, type ThreeEvent } from "@react-three/fiber"
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  type ReactElement
} from "react"
import {
  BufferGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DynamicDrawUsage,
  Float32BufferAttribute,
  InstancedMesh,
  LineBasicMaterial,
  LineSegments,
  Matrix4,
  MeshStandardMaterial,
  Object3D,
  OctahedronGeometry,
  SphereGeometry,
  StaticDrawUsage,
  TorusGeometry
} from "three"
import type {
  CompiledSessionInstrument,
  CompiledWorldLayout
} from "./model"
import type { ThreadStatusKind } from "../../shared/domain"

const STATUS_ORDER: readonly ThreadStatusKind[] = [
  "needs-you",
  "failed",
  "working",
  "quiet",
  "unavailable"
]

const STATUS_COLORS: Readonly<Record<ThreadStatusKind, string>> = {
  "needs-you": "#e99a82",
  failed: "#c95e52",
  working: "#d8ae61",
  quiet: "#86a77f",
  unavailable: "#aeb7ad"
}

function instrumentHeight(instrument: CompiledSessionInstrument): number {
  const base =
    instrument.lifecycle === "working"
      ? 1.45
      : instrument.lifecycle === "waiting"
        ? 1.72
        : instrument.lifecycle === "failed"
          ? 1.2
          : instrument.lifecycle === "completed"
            ? 0.82
            : instrument.lifecycle === "interrupted"
              ? 1.02
              : instrument.lifecycle === "idle"
                ? 0.92
                : 1.08
  return base + (instrument.attentionKind === "pending-action" ? 0.24 : 0)
}

function instrumentColor(
  instrument: CompiledSessionInstrument,
  target: Color
): Color {
  target.set(STATUS_COLORS[instrument.status])
  if (instrument.freshness === "stale") target.lerp(new Color("#879087"), 0.34)
  if (instrument.freshness === "unavailable" || instrument.freshness === "error") {
    target.lerp(new Color("#7e8882"), 0.58)
  }
  if (!instrument.owned) target.multiplyScalar(0.86)
  return target
}

function buildLinkGeometry(layout: CompiledWorldLayout): BufferGeometry {
  const positions: number[] = []
  const byId = new Map<string, CompiledSessionInstrument>()
  for (const site of layout.sites) {
    for (const instrument of site.instruments) byId.set(instrument.sessionId, instrument)
  }
  for (const instrument of byId.values()) {
    if (!instrument.parentSessionId) continue
    const parent = byId.get(instrument.parentSessionId)
    if (!parent) continue
    const parentHeight = instrumentHeight(parent) * parent.scale
    const childHeight = instrumentHeight(instrument) * instrument.scale
    positions.push(
      parent.position[0],
      parent.position[1] + parentHeight * 0.5,
      parent.position[2],
      instrument.position[0],
      instrument.position[1] + childHeight * 0.5,
      instrument.position[2]
    )
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3))
  geometry.computeBoundingSphere()
  return geometry
}

function configureInstance(
  mesh: InstancedMesh | null,
  index: number,
  instrument: CompiledSessionInstrument,
  kind: "base" | "stem" | "head" | "selected" | "owned",
  dummy: Object3D,
  color: Color,
  pulse = 1
): void {
  if (!mesh) return
  const height = instrumentHeight(instrument)
  const scale = instrument.scale
  dummy.position.set(...instrument.position)
  dummy.rotation.set(0, 0, 0)
  dummy.scale.setScalar(scale)
  if (kind === "base") {
    dummy.position.y += 0.07 * scale
  } else if (kind === "stem") {
    dummy.position.y += (height * scale) / 2
    dummy.scale.set(scale, height * scale, scale)
  } else if (kind === "head") {
    dummy.position.y += height * scale
    dummy.scale.multiplyScalar(pulse)
    if (instrument.status === "failed") dummy.rotation.z = Math.PI * 0.24
    if (instrument.status === "unavailable") dummy.rotation.y = Math.PI * 0.25
  } else if (kind === "selected") {
    dummy.position.y += 0.12 * scale
    dummy.rotation.x = Math.PI / 2
  } else {
    dummy.position.y += Math.min(0.54, height * 0.38) * scale
    dummy.rotation.x = Math.PI / 2
  }
  dummy.updateMatrix()
  mesh.setMatrixAt(index, dummy.matrix)
  mesh.setColorAt(index, color)
}

function headGeometry(status: ThreadStatusKind): BufferGeometry {
  if (status === "needs-you") return new ConeGeometry(0.38, 1.1, 5, 1)
  if (status === "failed") return new OctahedronGeometry(0.47, 0)
  if (status === "working") return new TorusGeometry(0.4, 0.115, 6, 18)
  if (status === "unavailable") return new TorusGeometry(0.4, 0.065, 5, 12)
  return new SphereGeometry(0.39, 10, 7)
}

export function SessionGarden({
  layout,
  reducedMotion,
  onSelectSession
}: {
  layout: CompiledWorldLayout
  reducedMotion: boolean
  onSelectSession?: (sessionId: string) => void
}): ReactElement | null {
  const instruments = useMemo(
    () => layout.sites.flatMap((site) => site.instruments),
    [layout]
  )
  const bases = useRef<InstancedMesh>(null)
  const stems = useRef<InstancedMesh>(null)
  const selected = useRef<InstancedMesh>(null)
  const owned = useRef<InstancedMesh>(null)
  const heads = useRef(new Map<ThreadStatusKind, InstancedMesh>())
  const dummy = useMemo(() => new Object3D(), [])
  const color = useMemo(() => new Color(), [])
  const byStatus = useMemo(
    () =>
      Object.fromEntries(
        STATUS_ORDER.map((status) => [
          status,
          instruments.filter((instrument) => instrument.status === status)
        ])
      ) as Record<ThreadStatusKind, CompiledSessionInstrument[]>,
    [instruments]
  )
  const selectedInstruments = useMemo(
    () => instruments.filter((instrument) => instrument.selected),
    [instruments]
  )
  const ownedInstruments = useMemo(
    () => instruments.filter((instrument) => instrument.owned),
    [instruments]
  )
  const baseGeometry = useMemo(() => new CylinderGeometry(0.34, 0.42, 0.14, 12), [])
  const stemGeometry = useMemo(() => new CylinderGeometry(0.055, 0.1, 1, 6), [])
  const selectedGeometry = useMemo(() => new TorusGeometry(0.58, 0.045, 6, 20), [])
  const ownedGeometry = useMemo(() => new TorusGeometry(0.18, 0.035, 5, 12), [])
  const headGeometries = useMemo(
    () =>
      new Map(STATUS_ORDER.map((status) => [status, headGeometry(status)] as const)),
    []
  )
  const baseMaterial = useMemo(
    () => new MeshStandardMaterial({ color: "#3b4b43", roughness: 0.78, metalness: 0.14, vertexColors: true }),
    []
  )
  const stemMaterial = useMemo(
    () => new MeshStandardMaterial({ color: "#718276", roughness: 0.74, metalness: 0.08, vertexColors: true }),
    []
  )
  const headMaterial = useMemo(
    () =>
      new MeshStandardMaterial({
        color: "#ffffff",
        roughness: 0.46,
        metalness: 0.12,
        emissive: "#5a4329",
        emissiveIntensity: 0.12,
        vertexColors: true
      }),
    []
  )
  const selectedMaterial = useMemo(
    () => new MeshStandardMaterial({ color: "#e6d5a3", emissive: "#aa824a", emissiveIntensity: 0.34, roughness: 0.42, vertexColors: true }),
    []
  )
  const ownedMaterial = useMemo(
    () => new MeshStandardMaterial({ color: "#a7c7b0", emissive: "#557b62", emissiveIntensity: 0.2, roughness: 0.48, vertexColors: true }),
    []
  )
  const linkGeometry = useMemo(() => buildLinkGeometry(layout), [layout])
  const linkMaterial = useMemo(
    () => new LineBasicMaterial({ color: "#82968a", transparent: true, opacity: 0.42 }),
    []
  )
  const links = useMemo(
    () => new LineSegments(linkGeometry, linkMaterial),
    [linkGeometry, linkMaterial]
  )

  const populate = (): void => {
    instruments.forEach((instrument, index) => {
      instrumentColor(instrument, color)
      configureInstance(bases.current, index, instrument, "base", dummy, color)
      configureInstance(stems.current, index, instrument, "stem", dummy, color)
    })
    selectedInstruments.forEach((instrument, index) => {
      instrumentColor(instrument, color)
      configureInstance(selected.current, index, instrument, "selected", dummy, color)
    })
    ownedInstruments.forEach((instrument, index) => {
      instrumentColor(instrument, color)
      configureInstance(owned.current, index, instrument, "owned", dummy, color)
    })
    for (const status of STATUS_ORDER) {
      const mesh = heads.current.get(status)
      byStatus[status].forEach((instrument, index) => {
        instrumentColor(instrument, color)
        configureInstance(mesh ?? null, index, instrument, "head", dummy, color)
      })
    }
    for (const mesh of [bases.current, stems.current, selected.current, owned.current, ...heads.current.values()]) {
      if (!mesh) continue
      mesh.instanceMatrix.needsUpdate = true
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
      mesh.computeBoundingSphere()
    }
  }

  useLayoutEffect(() => {
    populate()
    if (bases.current) bases.current.instanceMatrix.setUsage(StaticDrawUsage)
    if (stems.current) stems.current.instanceMatrix.setUsage(StaticDrawUsage)
    for (const [status, mesh] of heads.current) {
      mesh.instanceMatrix.setUsage(status === "working" ? DynamicDrawUsage : StaticDrawUsage)
    }
  }, [byStatus, instruments, ownedInstruments, selectedInstruments])

  useFrame(({ clock }) => {
    if (reducedMotion) return
    const mesh = heads.current.get("working")
    if (!mesh) return
    byStatus.working.forEach((instrument, index) => {
      const phase = (instrument.slot * 0.73 + instrument.depth * 0.41) % (Math.PI * 2)
      const pulse = 1 + Math.sin(clock.elapsedTime * 2.62 + phase) * 0.075
      instrumentColor(instrument, color)
      configureInstance(mesh, index, instrument, "head", dummy, color, pulse)
    })
    mesh.instanceMatrix.needsUpdate = true
  })

  useEffect(
    () => () => {
      baseGeometry.dispose()
      stemGeometry.dispose()
      selectedGeometry.dispose()
      ownedGeometry.dispose()
      for (const geometry of headGeometries.values()) geometry.dispose()
      baseMaterial.dispose()
      stemMaterial.dispose()
      headMaterial.dispose()
      selectedMaterial.dispose()
      ownedMaterial.dispose()
      linkGeometry.dispose()
      linkMaterial.dispose()
    },
    [
      baseGeometry,
      baseMaterial,
      headGeometries,
      headMaterial,
      linkGeometry,
      linkMaterial,
      ownedGeometry,
      ownedMaterial,
      selectedGeometry,
      selectedMaterial,
      stemGeometry,
      stemMaterial
    ]
  )

  const choose = (
    event: ThreeEvent<PointerEvent>,
    source: readonly CompiledSessionInstrument[]
  ): void => {
    if (event.instanceId === undefined) return
    const instrument = source[event.instanceId]
    if (!instrument) return
    event.stopPropagation()
    onSelectSession?.(instrument.sessionId)
  }

  if (instruments.length === 0) return null
  return (
    <group name="session-instruments">
      <primitive object={links} />
      <instancedMesh
        ref={bases}
        args={[baseGeometry, baseMaterial, instruments.length]}
        castShadow
        receiveShadow
        onPointerDown={(event) => choose(event, instruments)}
      />
      <instancedMesh
        ref={stems}
        args={[stemGeometry, stemMaterial, instruments.length]}
        castShadow
        onPointerDown={(event) => choose(event, instruments)}
      />
      {STATUS_ORDER.map((status) => (
        <instancedMesh
          key={status}
          ref={(mesh) => {
            if (mesh) heads.current.set(status, mesh)
            else heads.current.delete(status)
          }}
          args={[headGeometries.get(status), headMaterial, byStatus[status].length]}
          castShadow
          receiveShadow
          onPointerDown={(event) => choose(event, byStatus[status])}
        />
      ))}
      <instancedMesh
        ref={selected}
        args={[selectedGeometry, selectedMaterial, selectedInstruments.length]}
        receiveShadow
        onPointerDown={(event) => choose(event, selectedInstruments)}
      />
      <instancedMesh
        ref={owned}
        args={[ownedGeometry, ownedMaterial, ownedInstruments.length]}
        onPointerDown={(event) => choose(event, ownedInstruments)}
      />
    </group>
  )
}
