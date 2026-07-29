import { useEffect, useId, useRef, type KeyboardEvent } from "react";
import type { CommandItem } from "./types";
import "./control-room.css";

export interface CommandPaletteProps {
  open: boolean;
  query: string;
  commands: readonly CommandItem[];
  activeCommandId?: string | null;
  emptyMessage?: string;
  resultLabel?: string;
  onQueryChange: (query: string) => void;
  onActiveCommandChange: (commandId: string) => void;
  onExecute: (commandId: string) => void;
  onClose: () => void;
}

export function CommandPalette({
  open,
  query,
  commands,
  activeCommandId,
  emptyMessage = "No matching commands.",
  resultLabel,
  onQueryChange,
  onActiveCommandChange,
  onExecute,
  onClose,
}: CommandPaletteProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const listId = useId();
  const enabledCommands = commands.filter((command) => !command.disabled);
  const activeCommand =
    enabledCommands.find((command) => command.id === activeCommandId) ??
    enabledCommands[0];

  useEffect(() => {
    if (!open) return;
    previousFocusRef.current = document.activeElement as HTMLElement | null;
    inputRef.current?.focus();

    return () => {
      previousFocusRef.current?.focus();
    };
  }, [open]);

  if (!open) return null;

  const moveActive = (offset: -1 | 1) => {
    if (!enabledCommands.length) return;
    const currentIndex = Math.max(
      0,
      enabledCommands.findIndex((command) => command.id === activeCommand?.id),
    );
    const nextIndex =
      (currentIndex + offset + enabledCommands.length) % enabledCommands.length;
    onActiveCommandChange(enabledCommands[nextIndex].id);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
      return;
    }

    if (event.key === "Tab") {
      event.preventDefault();
      inputRef.current?.focus();
      return;
    }

    if (event.key === "ArrowDown") {
      event.preventDefault();
      moveActive(1);
      return;
    }

    if (event.key === "ArrowUp") {
      event.preventDefault();
      moveActive(-1);
      return;
    }

    if (event.key === "Enter" && activeCommand && !activeCommand.disabled) {
      event.preventDefault();
      onExecute(activeCommand.id);
    }
  };

  return (
    <div className="cr-command-palette__backdrop" onKeyDown={handleKeyDown}>
      <div
        className="cr-command-palette"
        role="dialog"
        aria-modal="true"
        aria-label="Search and commands"
      >
        <label className="cr-visually-hidden" htmlFor={`${listId}-input`}>
          Search commands
        </label>
        <input
          ref={inputRef}
          id={`${listId}-input`}
          className="cr-command-palette__input"
          type="text"
          role="combobox"
          autoComplete="off"
          spellCheck={false}
          value={query}
          placeholder="Search tasks and commands"
          aria-expanded="true"
          aria-controls={listId}
          aria-activedescendant={
            activeCommand ? `${listId}-${activeCommand.id}` : undefined
          }
          onChange={(event) => onQueryChange(event.target.value)}
        />

        <ul id={listId} className="cr-command-palette__list" role="listbox">
          {commands.length ? (
            commands.map((command) => {
              const active = command.id === activeCommand?.id;
              return (
                <li
                  key={command.id}
                  id={`${listId}-${command.id}`}
                  className={`cr-command-palette__option ${active ? "cr-command-palette__option--active" : ""}`.trim()}
                  role="option"
                  aria-selected={active}
                  aria-disabled={command.disabled || undefined}
                  onMouseEnter={() => {
                    if (!command.disabled) onActiveCommandChange(command.id);
                  }}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => {
                    if (!command.disabled) onExecute(command.id);
                  }}
                >
                  <span className="cr-command-palette__copy">
                    <span className="cr-command-palette__label">{command.label}</span>
                    {command.description ? (
                      <span className="cr-command-palette__description">
                        {command.description}
                      </span>
                    ) : null}
                  </span>
                  {command.shortcut?.length ? (
                    <span className="cr-command-palette__shortcut" aria-label={command.shortcut.join(" ")}>
                      {command.shortcut.map((key) => (
                        <kbd key={key}>{key}</kbd>
                      ))}
                    </span>
                  ) : null}
                </li>
              );
            })
          ) : (
            <li className="cr-command-palette__empty">{emptyMessage}</li>
          )}
        </ul>
        <p className="cr-command-palette__hint" role="status">
          {resultLabel ? `${resultLabel} ` : ""}Arrow keys choose. Enter runs. Escape closes.
        </p>
      </div>
    </div>
  );
}
