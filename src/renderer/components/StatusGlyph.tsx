import {
  THREAD_STATUS_LABELS,
  type ThreadStatusKind,
} from "../../shared/domain";
import "./control-room.css";

export interface StatusGlyphProps {
  kind: ThreadStatusKind;
  label?: string;
  showLabel?: boolean;
  className?: string;
}

export function StatusGlyph({
  kind,
  label = THREAD_STATUS_LABELS[kind],
  showLabel = true,
  className = "",
}: StatusGlyphProps) {
  return (
    <span
      className={`cr-status-glyph cr-status-glyph--${kind} ${className}`.trim()}
      data-status={kind}
    >
      <span className="cr-status-glyph__shape" aria-hidden="true" />
      <span className={showLabel ? "cr-status-glyph__label" : "cr-visually-hidden"}>
        {label}
      </span>
    </span>
  );
}
