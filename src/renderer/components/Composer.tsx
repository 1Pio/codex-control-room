import { useId, type FormEvent, type KeyboardEvent } from "react";
import "./control-room.css";

export interface ComposerProps {
  threadLabel?: string;
  value: string;
  disabled?: boolean;
  disabledReason?: string;
  sending?: boolean;
  maxLength?: number;
  onValueChange: (value: string) => void;
  onSubmit: (value: string) => void;
  onEscape?: () => void;
}

export function Composer({
  threadLabel,
  value,
  disabled = false,
  disabledReason,
  sending = false,
  maxLength,
  onValueChange,
  onSubmit,
  onEscape,
}: ComposerProps) {
  const descriptionId = useId();
  const cannotSend = disabled || sending || !value.trim();
  const placeholder = threadLabel
    ? `Steer ${threadLabel}`
    : "Select a task to steer";

  const submit = () => {
    const nextValue = value.trim();
    if (!cannotSend && nextValue) onSubmit(nextValue);
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    submit();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Escape") {
      event.currentTarget.blur();
      onEscape?.();
      return;
    }

    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      submit();
    }
  };

  return (
    <form className="cr-composer" onSubmit={handleSubmit} aria-label="Steer selected task">
      <label className="cr-visually-hidden" htmlFor={`${descriptionId}-input`}>
        {placeholder}
      </label>
      <textarea
        id={`${descriptionId}-input`}
        className="cr-composer__input"
        rows={2}
        value={value}
        maxLength={maxLength}
        placeholder={placeholder}
        disabled={disabled || sending}
        aria-describedby={descriptionId}
        onChange={(event) => onValueChange(event.target.value)}
        onKeyDown={handleKeyDown}
      />
      <button
        className="cr-composer__submit"
        type="submit"
        disabled={cannotSend}
      >
        {sending ? "Sending" : "Send"}
      </button>
      <p id={descriptionId} className="cr-composer__description">
        {disabledReason ??
          (threadLabel
            ? `Text will be sent only to ${threadLabel}. Shift Enter adds a line.`
            : "Choose one task before sending text.")}
      </p>
    </form>
  );
}
