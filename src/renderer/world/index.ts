export { CameraRig, type CameraRigProps } from "./CameraRig"
export {
  compileWorldLayout,
  type CompileWorldLayoutOptions
} from "./compileWorldLayout"
export { resolveDayCycle } from "./dayCycle"
export { DEFAULT_CAMERA_ANCHORS, DEFAULT_PANEL_ANCHORS } from "./defaults"
export {
  createCreekGeometry,
  createFoldedGrassGeometry,
  createFoliageBladeGeometry,
  createFoliageTransforms,
  createGrassPatches,
  createGrassTransforms,
  createGroveTransforms,
  createTerracedBasinGeometry,
  createTreeArchetypeGeometry,
  createTreeTransforms,
  createWindGardenTerrainGeometry,
  createWaterRibbonGeometry,
  creekCenterAt,
  sampleWindGardenTerrain,
  terrainHeightAt,
  waterCenterAt
} from "./geometry"
export {
  DEFAULT_WORLD_MODEL,
  type CompiledProjectSite,
  type CompiledSessionInstrument,
  type CompiledWorldLayout,
  type TerrainClearance,
  type WorldClearanceKind,
  type WorldShadowFocus
} from "./model"
export { PanelBridge, type PanelBridgeProps } from "./PanelBridge"
export {
  calculateWorldDpr,
  resolveWorldQuality,
  WORLD_QUALITY_PROFILES
} from "./quality"
export {
  QualityController,
  FrameMetrics,
  ShadowInvalidator
} from "./QualityController"
export type {
  DayCycleInput,
  ResolvedDayCycle,
  WorldCameraAnchor,
  WorldCanvasProps,
  WorldFocus,
  WorldFrameMetrics,
  WorldModel,
  WorldPanelAnchor,
  WorldPanelProjection,
  WorldProjectSite,
  WorldQualityName,
  WorldQualityProfile,
  WorldQualitySetting,
  WorldSessionInstrument,
  WorldVector3
} from "./types"
export { useWorldReducedMotion } from "./useReducedMotion"
export { WorldCanvas } from "./WorldCanvas"
export { WorldScene, type WorldSceneProps } from "./WorldScene"
