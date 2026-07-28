import { useEffect, useState } from "react"

export function useWorldReducedMotion(explicit?: boolean): boolean {
  const [systemPreference, setSystemPreference] = useState(() =>
    typeof window === "undefined"
      ? false
      : window.matchMedia("(prefers-reduced-motion: reduce)").matches
  )

  useEffect(() => {
    if (explicit !== undefined || typeof window === "undefined") return
    const query = window.matchMedia("(prefers-reduced-motion: reduce)")
    const update = (): void => setSystemPreference(query.matches)
    update()
    query.addEventListener("change", update)
    return () => query.removeEventListener("change", update)
  }, [explicit])

  return explicit ?? systemPreference
}
