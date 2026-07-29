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
  CatmullRomCurve3,
  CircleGeometry,
  Color,
  DoubleSide,
  DynamicDrawUsage,
  Float32BufferAttribute,
  InstancedMesh,
  LineBasicMaterial,
  LineSegments,
  MeshStandardMaterial,
  Object3D,
  ShaderMaterial,
  SphereGeometry,
  StaticDrawUsage,
  TubeGeometry,
  Vector3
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
  "needs-you": "#ef9a78",
  failed: "#d66a5d",
  working: "#eabd5d",
  quiet: "#90b485",
  unavailable: "#a8b7ae"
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
  target: Color,
  selectedProjectId: string | null = null
): Color {
  target.set(STATUS_COLORS[instrument.status])
  if (instrument.freshness === "stale") target.lerp(new Color("#879087"), 0.2)
  if (instrument.freshness === "unavailable" || instrument.freshness === "error") {
    target.lerp(new Color("#7e8882"), 0.44)
  }
  if (selectedProjectId && instrument.projectId !== selectedProjectId) {
    target.lerp(new Color("#6c7b71"), 0.6)
  }
  if (!instrument.owned) target.multiplyScalar(0.96)
  return target
}

function buildLinkGeometry(layout: CompiledWorldLayout): {
  readonly projectRoots: BufferGeometry
  readonly hierarchy: BufferGeometry
} {
  const projectRootPositions: number[] = []
  const hierarchyPositions: number[] = []
  const byId = new Map<string, CompiledSessionInstrument>()
  for (const site of layout.sites) {
    for (const instrument of site.instruments) byId.set(instrument.sessionId, instrument)
  }
  const appendCurve = (
    positions: number[],
    start: Vector3,
    end: Vector3,
    lift: number
  ): void => {
    const distance = start.distanceTo(end)
    const midpoint = start.clone().lerp(end, 0.5)
    midpoint.y = Math.max(start.y, end.y) + Math.max(lift, distance * 0.35)
    const curve = new CatmullRomCurve3([start, midpoint, end])
    let previous = curve.getPoint(0)
    for (let segment = 1; segment <= 10; segment += 1) {
      const next = curve.getPoint(segment / 10)
      positions.push(previous.x, previous.y, previous.z, next.x, next.y, next.z)
      previous = next
    }
  }
  for (const site of layout.sites) {
    for (const instrument of site.instruments) {
      const childLift = instrument.depth === 0 ? 0.9 : 0.52
      const end = new Vector3(
        instrument.position[0],
        instrument.position[1] + (instrument.depth === 0 ? 0.78 : 0.62 + (instrument.depth - 1) * 0.16),
        instrument.position[2]
      )
      if (!instrument.parentSessionId) {
        appendCurve(
          projectRootPositions,
          new Vector3(site.center[0], site.center[1] + 0.18, site.center[2]),
          end,
          0.34
        )
        continue
      }
      const parent = byId.get(instrument.parentSessionId)
      if (!parent) continue
      appendCurve(
        hierarchyPositions,
        new Vector3(
          parent.position[0],
          parent.position[1] + (parent.depth === 0 ? 0.84 : 0.66 + (parent.depth - 1) * 0.16),
          parent.position[2]
        ),
        end,
        childLift
      )
    }
  }
  const projectRoots = new BufferGeometry()
  projectRoots.setAttribute("position", new Float32BufferAttribute(projectRootPositions, 3))
  projectRoots.computeBoundingSphere()
  const hierarchy = new BufferGeometry()
  hierarchy.setAttribute("position", new Float32BufferAttribute(hierarchyPositions, 3))
  hierarchy.computeBoundingSphere()
  return { projectRoots, hierarchy }
}

function configureInstance(
  mesh: InstancedMesh | null,
  index: number,
  instrument: CompiledSessionInstrument,
  kind: "head" | "root-crown" | "core" | "stalk" | "selected" | "owned" | "aura",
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
  if (kind === "head") {
    const root = instrument.depth === 0
    dummy.position.y += (root ? 1.26 : 0.48 + (instrument.depth - 1) * 0.1) * scale
    const childScale = instrument.depth === 1 ? 0.3 : 0.22
    dummy.scale.multiplyScalar((root ? 1.04 : childScale) * pulse)
    dummy.scale.y *= root ? 1.24 : 0.66
    dummy.rotation.y = instrument.slot * 0.83
    dummy.rotation.z += Math.sin(instrument.slot * 1.7) * 0.09
    if (instrument.status === "failed") dummy.rotation.z = Math.PI * 0.18
    if (instrument.status === "unavailable") dummy.scale.multiplyScalar(0.82)
  } else if (kind === "root-crown") {
    dummy.position.y += 1.26 * scale
    dummy.rotation.y = instrument.slot * 0.83 + Math.PI / 9
    dummy.rotation.z = Math.sin(instrument.slot * 1.7) * 0.055
    dummy.scale.multiplyScalar(1.13)
    dummy.scale.x *= 1.16
    dummy.scale.y *= 1.48
  } else if (kind === "core") {
    const root = instrument.depth === 0
    dummy.position.y += (root ? 1.26 : 0.48 + (instrument.depth - 1) * 0.1) * scale
    dummy.scale.multiplyScalar((root ? 0.54 : instrument.depth === 1 ? 0.19 : 0.14) * pulse)
    dummy.scale.y *= root ? 1.52 : 0.76
  } else if (kind === "stalk") {
    dummy.position.y += 0.04
    dummy.scale.set(scale * 1.08, scale * 1.34, scale * 1.08)
  } else if (kind === "selected") {
    dummy.position.y += 0.035
    dummy.rotation.x = -Math.PI / 2
    dummy.scale.multiplyScalar(0.72 + height * 0.14)
  } else {
    if (kind === "aura") {
      dummy.position.y += 0.038
      dummy.rotation.x = -Math.PI / 2
      dummy.scale.multiplyScalar(instrument.depth === 0 ? 0.82 : 0.52)
    } else {
      dummy.position.y += 0.12 * scale
      dummy.scale.multiplyScalar(0.22)
    }
  }
  dummy.updateMatrix()
  mesh.setMatrixAt(index, dummy.matrix)
  mesh.setColorAt(index, color)
}

function headGeometry(status: ThreadStatusKind): BufferGeometry {
  const positions: number[] = []
  const uvs: number[] = []
  const indices: number[] = []
  const finCount = status === "needs-you" ? 4 : 3
  const segments = 7
  const opening =
    status === "working" ? 0.34 : status === "needs-you" ? 0.43 : status === "failed" ? 0.28 : status === "quiet" ? 0.17 : 0.1
  const height =
    status === "working" ? 1.05 : status === "needs-you" ? 0.9 : status === "failed" ? 0.84 : status === "quiet" ? 0.7 : 0.56
  for (let fin = 0; fin < finCount; fin += 1) {
    const angle = (fin / finCount) * Math.PI * 2 + (status === "failed" && fin === 0 ? 0.24 : 0)
    const offset = positions.length / 3
    for (let segment = 0; segment <= segments; segment += 1) {
      const progress = segment / segments
      const body = Math.pow(Math.sin(progress * Math.PI), 0.72)
      const radius = opening * body
      const centerX = Math.cos(angle) * radius
      const centerZ = Math.sin(angle) * radius
      const halfWidth = (0.025 + body * 0.22) * (status === "needs-you" && fin === 0 ? 1.22 : 1)
      const widthX = Math.cos(angle + Math.PI / 2) * halfWidth
      const widthZ = Math.sin(angle + Math.PI / 2) * halfWidth
      const y = (progress - 0.5) * height
      positions.push(
        centerX - widthX, y, centerZ - widthZ,
        centerX + widthX, y, centerZ + widthZ
      )
      uvs.push(0, progress, 1, progress)
    }
    for (let segment = 0; segment < segments; segment += 1) {
      const start = offset + segment * 2
      indices.push(start, start + 2, start + 1, start + 1, start + 2, start + 3)
    }
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3))
  geometry.setAttribute("uv", new Float32BufferAttribute(uvs, 2))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  geometry.computeBoundingBox()
  geometry.computeBoundingSphere()
  return geometry
}

function createRootCrownGeometry(): BufferGeometry {
  const finCount = 6
  const segments = 8
  const positions: number[] = []
  const uvs: number[] = []
  const indices: number[] = []

  for (let fin = 0; fin < finCount; fin += 1) {
    const angle = (fin / finCount) * Math.PI * 2
    const offset = positions.length / 3
    for (let segment = 0; segment <= segments; segment += 1) {
      const progress = segment / segments
      const body = Math.pow(Math.sin(progress * Math.PI), 0.66)
      const radial = body * (0.5 + Math.sin(fin * 1.91) * 0.035)
      const halfWidth = 0.025 + body * 0.17
      const centerX = Math.cos(angle) * radial
      const centerZ = Math.sin(angle) * radial
      const widthX = Math.cos(angle + Math.PI / 2) * halfWidth
      const widthZ = Math.sin(angle + Math.PI / 2) * halfWidth
      const y = (progress - 0.5) * 0.72
      positions.push(
        centerX - widthX, y, centerZ - widthZ,
        centerX + widthX, y, centerZ + widthZ
      )
      uvs.push(0, progress, 1, progress)
    }
    for (let segment = 0; segment < segments; segment += 1) {
      const start = offset + segment * 2
      indices.push(start, start + 2, start + 1, start + 1, start + 2, start + 3)
    }
  }

  const geometry = new BufferGeometry()
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3))
  geometry.setAttribute("uv", new Float32BufferAttribute(uvs, 2))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  geometry.computeBoundingBox()
  geometry.computeBoundingSphere()
  return geometry
}

function createRootStalkGeometry(): BufferGeometry {
  const sources = [
    new TubeGeometry(
      new CatmullRomCurve3([
        new Vector3(0, 0, 0),
        new Vector3(0.035, 0.28, 0.015),
        new Vector3(-0.028, 0.58, 0.02),
        new Vector3(0.02, 0.9, 0)
      ]),
      8,
      0.035,
      8,
      false
    ),
    new TubeGeometry(
      new CatmullRomCurve3([
        new Vector3(0, 0.38, 0),
        new Vector3(-0.11, 0.52, 0.035),
        new Vector3(-0.19, 0.68, 0.07)
      ]),
      5,
      0.022,
      7,
      false
    ),
    new TubeGeometry(
      new CatmullRomCurve3([
        new Vector3(0.012, 0.5, 0),
        new Vector3(0.12, 0.61, -0.035),
        new Vector3(0.2, 0.74, -0.065)
      ]),
      5,
      0.021,
      7,
      false
    )
  ]
  const positions: number[] = []
  const normals: number[] = []
  const uvs: number[] = []
  const indices: number[] = []
  for (const source of sources) {
    const offset = positions.length / 3
    const sourcePosition = source.getAttribute("position")
    const sourceNormal = source.getAttribute("normal")
    const sourceUv = source.getAttribute("uv")
    for (let index = 0; index < sourcePosition.count; index += 1) {
      positions.push(sourcePosition.getX(index), sourcePosition.getY(index), sourcePosition.getZ(index))
      normals.push(sourceNormal.getX(index), sourceNormal.getY(index), sourceNormal.getZ(index))
      uvs.push(sourceUv.getX(index), sourceUv.getY(index))
    }
    const sourceIndex = source.getIndex()
    if (sourceIndex) {
      for (let index = 0; index < sourceIndex.count; index += 1) {
        indices.push(offset + sourceIndex.getX(index))
      }
    }
    source.dispose()
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3))
  geometry.setAttribute("normal", new Float32BufferAttribute(normals, 3))
  geometry.setAttribute("uv", new Float32BufferAttribute(uvs, 2))
  geometry.setIndex(indices)
  geometry.computeBoundingBox()
  geometry.computeBoundingSphere()
  return geometry
}

function configureHearthInstance(
  mesh: InstancedMesh | null,
  index: number,
  site: CompiledWorldLayout["sites"][number],
  selectedProjectId: string | null,
  dummy: Object3D,
  color: Color
): void {
  if (!mesh) return
  const selected = site.projectId === selectedProjectId
  dummy.position.set(site.center[0], site.center[1] + 0.032, site.center[2])
  dummy.rotation.set(-Math.PI / 2, 0, site.slot * 0.17)
  dummy.scale.setScalar(site.radius * (selected ? 0.72 : 0.55))
  dummy.updateMatrix()
  color.set(selected ? "#e5c486" : STATUS_COLORS[site.status])
  if (!selected) color.lerp(new Color("#667a6e"), 0.66)
  mesh.setMatrixAt(index, dummy.matrix)
  mesh.setColorAt(index, color)
}

function beaconMaterial(status: ThreadStatusKind): MeshStandardMaterial {
  const material = new MeshStandardMaterial({
    color: "#dce7df",
    roughness: status === "unavailable" ? 0.58 : 0.28,
    metalness: 0.04,
    emissive: STATUS_COLORS[status],
    emissiveIntensity: status === "working" ? 0.44 : status === "needs-you" ? 0.38 : 0.28,
    transparent: true,
    opacity: status === "unavailable" ? 0.56 : 0.82,
    vertexColors: true,
    side: DoubleSide
  })
  const baseCompile = material.onBeforeCompile
  material.onBeforeCompile = (shader, renderer) => {
    baseCompile(shader, renderer)
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        "#include <common>\nvarying float vBeaconHeight;\nvarying vec3 vBeaconLocal;"
      )
      .replace(
        "#include <begin_vertex>",
        "#include <begin_vertex>\nvBeaconHeight = position.y;\nvBeaconLocal = position;"
      )
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        "#include <common>\nvarying float vBeaconHeight;\nvarying vec3 vBeaconLocal;"
      )
      .replace(
        "#include <emissivemap_fragment>",
        /* glsl */ `
          #include <emissivemap_fragment>
          float beaconFacing = abs(dot(normalize(normal), normalize(vViewPosition)));
          float beaconFresnel = pow(1.0 - beaconFacing, 2.4);
          float beaconHeart = smoothstep(-0.22, 0.34, vBeaconHeight) * (1.0 - beaconFresnel);
          float beaconSeam = exp(-abs(vBeaconLocal.x) * 38.0) *
            smoothstep(0.34, 0.04, abs(vBeaconLocal.z));
          totalEmissiveRadiance += diffuseColor.rgb *
            (beaconFresnel * 0.32 + beaconHeart * 0.1 + beaconSeam * 0.58);
        `
      )
  }
  material.customProgramCacheKey = () => `session-seed:${status}:v2`
  return material
}

function groundVeilMaterial(strength: number): ShaderMaterial {
  return new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    vertexColors: true,
    vertexShader: /* glsl */ `
      varying vec3 vVeilColor;
      varying vec2 vVeilUv;
      void main() {
        vVeilColor = color;
        vVeilUv = uv;
        vec4 instancePosition = vec4(position, 1.0);
        #ifdef USE_INSTANCING
          instancePosition = instanceMatrix * instancePosition;
        #endif
        gl_Position = projectionMatrix * modelViewMatrix * instancePosition;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vVeilColor;
      varying vec2 vVeilUv;
      void main() {
        float distanceFromCenter = length(vVeilUv - 0.5) * 2.0;
        float veil = 1.0 - smoothstep(0.04, 1.0, distanceFromCenter);
        float inner = 1.0 - smoothstep(0.0, 0.58, distanceFromCenter);
        gl_FragColor = vec4(vVeilColor, veil * (${strength.toFixed(3)} + inner * ${(
          strength * 0.45
        ).toFixed(3)}));
      }
    `
  })
}

export function SessionGarden({
  layout,
  reducedMotion,
  daylight = 1,
  twilight = 0,
  onSelectSession
}: {
  layout: CompiledWorldLayout
  reducedMotion: boolean
  daylight?: number
  twilight?: number
  onSelectSession?: (sessionId: string) => void
}): ReactElement | null {
  const instruments = useMemo(
    () => layout.sites.flatMap((site) => site.instruments),
    [layout]
  )
  const selected = useRef<InstancedMesh>(null)
  const owned = useRef<InstancedMesh>(null)
  const cores = useRef<InstancedMesh>(null)
  const stalks = useRef<InstancedMesh>(null)
  const rootCrowns = useRef<InstancedMesh>(null)
  const auras = useRef<InstancedMesh>(null)
  const hearths = useRef<InstancedMesh>(null)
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
  const rootInstruments = useMemo(
    () => instruments.filter((instrument) => instrument.depth === 0),
    [instruments]
  )
  const selectedGeometry = useMemo(() => new CircleGeometry(0.82, 32), [])
  const ownedGeometry = useMemo(() => new SphereGeometry(0.22, 16, 10), [])
  const coreGeometry = useMemo(() => {
    const geometry = new SphereGeometry(0.24, 18, 12)
    geometry.scale(0.68, 1.35, 0.68)
    return geometry
  }, [])
  const stalkGeometry = useMemo(() => createRootStalkGeometry(), [])
  const rootCrownGeometry = useMemo(() => createRootCrownGeometry(), [])
  const auraGeometry = useMemo(() => new CircleGeometry(0.94, 32), [])
  const hearthGeometry = useMemo(() => new CircleGeometry(1, 48), [])
  const headGeometries = useMemo(
    () =>
      new Map(STATUS_ORDER.map((status) => [status, headGeometry(status)] as const)),
    []
  )
  const headMaterials = useMemo(
    () =>
      new Map(
        STATUS_ORDER.map((status) => [
          status,
          beaconMaterial(status)
        ] as const)
      ),
    []
  )
  const selectedMaterial = useMemo(
    () => groundVeilMaterial(0.12),
    []
  )
  const auraMaterial = useMemo(() => groundVeilMaterial(0.075), [])
  const hearthMaterial = useMemo(
    () => new MeshStandardMaterial({
      color: "#f3f0df",
      emissive: "#68765d",
      emissiveIntensity: 0.22,
      roughness: 0.95,
      metalness: 0,
      vertexColors: true,
      side: DoubleSide
    }),
    []
  )
  const coreMaterial = useMemo(
    () =>
      new MeshStandardMaterial({
        color: "#f7f3dc",
        emissive: "#d7bf82",
        emissiveIntensity: 0.88,
        roughness: 0.24,
        vertexColors: true
      }),
    []
  )
  const stalkMaterial = useMemo(
    () =>
      new MeshStandardMaterial({
        color: "#9da99c",
        emissive: "#596c61",
        emissiveIntensity: 0.18,
        roughness: 0.78,
        vertexColors: true
      }),
    []
  )
  const rootCrownMaterial = useMemo(
    () => new MeshStandardMaterial({
      color: "#d2ddd3",
      emissive: "#43594e",
      emissiveIntensity: 0.1,
      roughness: 0.56,
      metalness: 0.02,
      vertexColors: true,
      side: DoubleSide
    }),
    []
  )
  const ownedMaterial = useMemo(
    () => new MeshStandardMaterial({ color: "#edf3e8", emissive: "#9ebda8", emissiveIntensity: 0.5, roughness: 0.28, vertexColors: true }),
    []
  )
  const linkGeometries = useMemo(() => buildLinkGeometry(layout), [layout])
  const projectRootLinkMaterial = useMemo(
    () => new LineBasicMaterial({
      color: "#dec58e",
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
      fog: false
    }),
    []
  )
  const hierarchyLinkMaterial = useMemo(
    () => new LineBasicMaterial({
      color: "#d6e4d7",
      transparent: true,
      opacity: 0.56,
      depthWrite: false,
      fog: false
    }),
    []
  )
  const projectRootLinks = useMemo(
    () => new LineSegments(linkGeometries.projectRoots, projectRootLinkMaterial),
    [linkGeometries.projectRoots, projectRootLinkMaterial]
  )
  const hierarchyLinks = useMemo(
    () => new LineSegments(linkGeometries.hierarchy, hierarchyLinkMaterial),
    [hierarchyLinkMaterial, linkGeometries.hierarchy]
  )

  const populate = (): void => {
    layout.sites.forEach((site, index) => {
      configureHearthInstance(
        hearths.current,
        index,
        site,
        layout.selectedProjectId,
        dummy,
        color
      )
    })
    instruments.forEach((instrument, index) => {
      instrumentColor(instrument, color, layout.selectedProjectId)
      configureInstance(cores.current, index, instrument, "core", dummy, color)
      configureInstance(auras.current, index, instrument, "aura", dummy, color)
    })
    rootInstruments.forEach((instrument, index) => {
      instrumentColor(instrument, color, layout.selectedProjectId).lerp(new Color("#75887d"), 0.5)
      configureInstance(stalks.current, index, instrument, "stalk", dummy, color)
      instrumentColor(instrument, color, layout.selectedProjectId).lerp(new Color("#768a7e"), 0.6)
      configureInstance(rootCrowns.current, index, instrument, "root-crown", dummy, color)
    })
    selectedInstruments.forEach((instrument, index) => {
      instrumentColor(instrument, color, layout.selectedProjectId)
      configureInstance(selected.current, index, instrument, "selected", dummy, color)
    })
    ownedInstruments.forEach((instrument, index) => {
      instrumentColor(instrument, color, layout.selectedProjectId)
      configureInstance(owned.current, index, instrument, "owned", dummy, color)
    })
    for (const status of STATUS_ORDER) {
      const mesh = heads.current.get(status)
      byStatus[status].forEach((instrument, index) => {
        instrumentColor(instrument, color, layout.selectedProjectId)
        configureInstance(mesh ?? null, index, instrument, "head", dummy, color)
      })
    }
    for (const mesh of [
      selected.current,
      owned.current,
      cores.current,
      stalks.current,
      rootCrowns.current,
      auras.current,
      hearths.current,
      ...heads.current.values()
    ]) {
      if (!mesh) continue
      mesh.instanceMatrix.needsUpdate = true
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
      mesh.computeBoundingSphere()
    }
  }

  useLayoutEffect(() => {
    populate()
    if (selected.current) selected.current.instanceMatrix.setUsage(StaticDrawUsage)
    if (owned.current) owned.current.instanceMatrix.setUsage(StaticDrawUsage)
    if (cores.current) cores.current.instanceMatrix.setUsage(DynamicDrawUsage)
    if (stalks.current) stalks.current.instanceMatrix.setUsage(StaticDrawUsage)
    if (rootCrowns.current) rootCrowns.current.instanceMatrix.setUsage(StaticDrawUsage)
    if (auras.current) auras.current.instanceMatrix.setUsage(StaticDrawUsage)
    if (hearths.current) hearths.current.instanceMatrix.setUsage(StaticDrawUsage)
    for (const [status, mesh] of heads.current) {
      mesh.instanceMatrix.setUsage(status === "working" ? DynamicDrawUsage : StaticDrawUsage)
    }
  }, [byStatus, instruments, layout.sites, ownedInstruments, rootInstruments, selectedInstruments])

  useFrame(({ clock }) => {
    if (reducedMotion) return
    const mesh = heads.current.get("working")
    if (!mesh) return
    byStatus.working.forEach((instrument, index) => {
      const phase = (instrument.slot * 0.73 + instrument.depth * 0.41) % (Math.PI * 2)
      const pulse = 1 + Math.sin(clock.elapsedTime * 2.62 + phase) * 0.075
      instrumentColor(instrument, color, layout.selectedProjectId)
      configureInstance(mesh, index, instrument, "head", dummy, color, pulse)
    })
    mesh.instanceMatrix.needsUpdate = true
    instruments.forEach((instrument, index) => {
      if (instrument.status !== "working") return
      const phase = (instrument.slot * 0.73 + instrument.depth * 0.41) % (Math.PI * 2)
      const pulse = 1 + Math.sin(clock.elapsedTime * 2.08 + phase) * 0.055
      instrumentColor(instrument, color, layout.selectedProjectId)
      configureInstance(cores.current, index, instrument, "core", dummy, color, pulse)
    })
    if (cores.current) cores.current.instanceMatrix.needsUpdate = true
  })

  useEffect(
    () => () => {
      selectedGeometry.dispose()
      ownedGeometry.dispose()
      coreGeometry.dispose()
      stalkGeometry.dispose()
      rootCrownGeometry.dispose()
      auraGeometry.dispose()
      hearthGeometry.dispose()
      for (const geometry of headGeometries.values()) geometry.dispose()
      for (const material of headMaterials.values()) material.dispose()
      selectedMaterial.dispose()
      auraMaterial.dispose()
      hearthMaterial.dispose()
      coreMaterial.dispose()
      stalkMaterial.dispose()
      rootCrownMaterial.dispose()
      ownedMaterial.dispose()
      linkGeometries.projectRoots.dispose()
      linkGeometries.hierarchy.dispose()
      projectRootLinkMaterial.dispose()
      hierarchyLinkMaterial.dispose()
    },
    [
      headGeometries,
      headMaterials,
      coreGeometry,
      coreMaterial,
      stalkGeometry,
      stalkMaterial,
      rootCrownGeometry,
      rootCrownMaterial,
      auraGeometry,
      auraMaterial,
      hearthGeometry,
      hearthMaterial,
      linkGeometries,
      projectRootLinkMaterial,
      hierarchyLinkMaterial,
      ownedGeometry,
      ownedMaterial,
      selectedGeometry,
      selectedMaterial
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

  if (layout.sites.length === 0) return null
  const night = Math.max(0, Math.min(1, 1 - daylight * 1.28 - twilight * 0.62))
  const illuminatedSites = layout.sites
    .filter((site) => site.status === "needs-you" || site.status === "failed" || site.status === "working")
    .slice(0, 3)
  return (
    <group name="session-instruments">
      <instancedMesh
        ref={hearths}
        args={[hearthGeometry, hearthMaterial, layout.sites.length]}
        receiveShadow
      />
      <primitive object={projectRootLinks} renderOrder={5} />
      <primitive object={hierarchyLinks} renderOrder={6} />
      <instancedMesh
        ref={auras}
        args={[auraGeometry, auraMaterial, instruments.length]}
        renderOrder={4}
        onPointerDown={(event) => choose(event, instruments)}
      />
      <instancedMesh
        ref={stalks}
        args={[stalkGeometry, stalkMaterial, rootInstruments.length]}
        castShadow
        onPointerDown={(event) => choose(event, rootInstruments)}
      />
      <instancedMesh
        ref={rootCrowns}
        args={[rootCrownGeometry, rootCrownMaterial, rootInstruments.length]}
        castShadow
        receiveShadow
        onPointerDown={(event) => choose(event, rootInstruments)}
      />
      {STATUS_ORDER.map((status) => (
        <instancedMesh
          key={status}
          ref={(mesh) => {
            if (mesh) heads.current.set(status, mesh)
            else heads.current.delete(status)
          }}
          args={[headGeometries.get(status), headMaterials.get(status), byStatus[status].length]}
          castShadow
          receiveShadow
          onPointerDown={(event) => choose(event, byStatus[status])}
        />
      ))}
      <instancedMesh
        ref={cores}
        args={[coreGeometry, coreMaterial, instruments.length]}
        onPointerDown={(event) => choose(event, instruments)}
      />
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
      {illuminatedSites.map((site) => (
        <pointLight
          key={`site-light:${site.projectId}`}
          position={[site.center[0], site.center[1] + 1.15, site.center[2]]}
          color={STATUS_COLORS[site.status]}
          intensity={0.08 + twilight * 0.55 + night * 0.9}
          distance={7.5}
          decay={2}
        />
      ))}
    </group>
  )
}
