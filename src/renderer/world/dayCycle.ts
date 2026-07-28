import type { DayCycleInput, ResolvedDayCycle, WorldVector3 } from "./types"

const TWO_PI = Math.PI * 2

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value))
}

function smoothstep(edge0: number, edge1: number, value: number): number {
  const progress = clamp01((value - edge0) / (edge1 - edge0))
  return progress * progress * (3 - 2 * progress)
}

function wrapPhase(value: number): number {
  return ((value % 1) + 1) % 1
}

function toDate(instant: DayCycleInput["instant"]): Date {
  const date = instant === undefined ? new Date() : new Date(instant)
  if (!Number.isFinite(date.getTime())) {
    throw new RangeError("Day cycle instant must be a valid date")
  }
  return date
}

function getCivilSeconds(date: Date, timezone: string): {
  seconds: number
  label: string
} {
  const formatter = new Intl.DateTimeFormat("en-GB", {
    timeZone: timezone,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23"
  })
  const parts = formatter.formatToParts(date)
  const values = new Map(parts.map((part) => [part.type, part.value]))
  const hour = Number(values.get("hour"))
  const minute = Number(values.get("minute"))
  const second = Number(values.get("second"))

  return {
    seconds: hour * 3600 + minute * 60 + second,
    label: `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`
  }
}
export function resolveDayCycle(input: DayCycleInput): ResolvedDayCycle {
  const date = toDate(input.instant)
  const civil = getCivilSeconds(date, input.timezone)
  const phase =
    input.phaseOverride === undefined
      ? civil.seconds / 86_400
      : wrapPhase(input.phaseOverride)
  const solarAngle = phase * TWO_PI - Math.PI / 2
  const sunElevation = Math.sin(solarAngle)
  const daylight = smoothstep(-0.1, 0.18, sunElevation)
  const twilight =
    (1 - smoothstep(0.04, 0.32, Math.abs(sunElevation))) *
    smoothstep(-0.24, -0.02, sunElevation)
  const horizontal = Math.sqrt(Math.max(0, 1 - sunElevation * sunElevation))
  const sunDirection: WorldVector3 = [
    Math.cos(solarAngle * 0.72) * horizontal,
    sunElevation,
    Math.sin(solarAngle * 0.72) * horizontal
  ]

  return {
    phase,
    daylight,
    twilight,
    sunElevation,
    sunDirection,
    localTimeLabel: civil.label
  }
}
